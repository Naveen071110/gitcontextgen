#!/usr/bin/env python3
"""
TEMPORARY PHASE C.2J-B.22 VALIDATION HARNESS
Tests supabase/migrations/202701020001_initial_bootstrap_schema.sql against an
ephemeral, isolated PostgreSQL 17 service container.

NOT production code. Uses ONLY minimal local test shims for auth.users and
auth.uid() — does NOT reproduce Supabase Auth, PostgREST, Supabase-managed
event triggers, or Security Advisor lints.

Never prints or stores database credentials, connection strings, or env vars.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import psycopg2

EXPECTED_MIGRATION_PATH = "supabase/migrations/202701020001_initial_bootstrap_schema.sql"
EXPECTED_MIGRATION_SHA256 = "CD864F7F315134B26820026CDCFD1BFA5A1075846EF266CCF9EAE13FC258ED07"

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"
USER_C = "33333333-3333-4333-8333-333333333333"
USER_D = "44444444-4444-4444-8444-444444444444"

MAIN_DB = "gcg_b22_test"
ROLLBACK_DB = "gcg_b22_rollback_test"
ROLLBACK_MIG_DB = "gcg_b22_rollback_mig_test"

REQUIRED_TESTS = [
    "server_is_postgres_17",
    "migration_sha256_exact_match",
    "migration_executed_successfully",
    "migration_idempotent_rerun",
    "exactly_9_tables",
    "exactly_8_foreign_keys",
    "exactly_10_named_indexes",
    "public_projects_security_invoker",
    "public_projects_excludes_sensitive_cols",
    "column_contract_verified",
    "audience_tone_5_valid_1_rejected",
    "rls_enabled_all_9_tables",
    "exactly_13_policies",
    "no_using_or_with_check_true",
    "all_policies_authenticated_only",
    "zero_cache_store_policies",
    "anon_zero_table_access",
    "auth_zero_cache_store_access",
    "auth_select_only_billing_and_subs",
    "service_role_full_all_9_tables",
    "no_public_role_table_grants",
    "token_hash_hidden_from_auth_and_anon",
    "enforce_fn_hardened",
    "rls_auto_enable_absent_locally_false_branch_passed",
    "mcp_token_trigger_exists_and_enabled",
    "subscriber_case_insensitive_unique",
    "anon_denied_all_runtime_ops",
    "user_a_sees_own_rows_and_blocked_from_forbidden",
    "user_b_isolated_from_user_a",
    "service_role_admin_ops_work",
    "five_token_sequential_enforced",
    "concurrency_user_c_cap_5_of_12",
    "concurrency_user_d_cap_3_of_10",
    "generic_ddl_rollback_clean",
    "guarded_revoke_true_branch_dummy_fn_works",
    "full_bootstrap_rollback_leaves_public_empty",
]

EXPECTED_TABLES = sorted(
    [
        "cache_store",
        "dfy_onboardings",
        "doc_assets",
        "project_memories",
        "projects",
        "releases",
        "subscribers",
        "user_mcp_tokens",
        "user_subscriptions",
    ]
)

EXPECTED_COLUMNS: dict[str, set[str]] = {
    "projects": {
        "id", "user_id", "repo_name", "repo_url", "slug", "status",
        "analysis_results", "branding_color", "audience_tone",
        "webhook_secret", "created_at",
    },
    "doc_assets": {"id", "project_id", "type", "content", "updated_at"},
    "releases": {"id", "project_id", "version_tag", "commit_summary", "generated_notes", "created_at"},
    "subscribers": {"id", "project_id", "email", "created_at"},
    "user_subscriptions": {
        "id", "user_id", "customer_id", "subscription_id", "tier",
        "status", "current_period_end", "created_at", "updated_at",
    },
    "dfy_onboardings": {
        "id", "user_id", "payment_id", "customer_email", "customer_name",
        "status", "meeting_url", "notes", "created_at", "updated_at",
    },
    "cache_store": {"id", "repo_key", "analysis_results", "created_at"},
    "project_memories": {
        "id", "user_id", "repo_key", "topic", "category", "content",
        "commit_sha", "source_agent", "created_at", "updated_at",
    },
    "user_mcp_tokens": {
        "id", "user_id", "label", "token_prefix", "token_hash",
        "last_used_at", "created_at",
    },
}


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().upper()


def connect_db(dbname: str, autocommit: bool = False):
    host = os.environ.get("PGHOST", "127.0.0.1")
    port = int(os.environ.get("PGPORT", "5432"))
    user = os.environ.get("PGUSER", "postgres")
    # Never print connection parameters; ephemeral runner loopback container only.
    conn = psycopg2.connect(host=host, port=port, dbname=dbname, user=user)
    conn.autocommit = autocommit
    return conn


def wait_for_postgres(timeout_sec: int = 60) -> None:
    deadline = time.time() + timeout_sec
    last_err = None
    while time.time() < deadline:
        try:
            c = connect_db(MAIN_DB, autocommit=True)
            cur = c.cursor()
            cur.execute("SELECT 1")
            cur.close()
            c.close()
            return
        except psycopg2.Error as exc:
            last_err = type(exc).__name__
            time.sleep(1)
    raise RuntimeError(f"PostgreSQL failed readiness check within {timeout_sec}s ({last_err})")


def expect_sql_error(cur, query: str, params=None, expected_codes: set[str] | None = None) -> dict:
    cur.execute("SAVEPOINT sp_expect_err")
    try:
        cur.execute(query, params)
        cur.execute("RELEASE SAVEPOINT sp_expect_err")
        return {"errored": False, "sqlstate": None, "code_matched": False, "message": None}
    except psycopg2.Error as exc:
        cur.execute("ROLLBACK TO SAVEPOINT sp_expect_err")
        cur.execute("RELEASE SAVEPOINT sp_expect_err")
        matched = True if not expected_codes else (exc.pgcode in expected_codes)
        msg = (exc.pgerror or str(exc)).strip().splitlines()[0]
        return {"errored": True, "sqlstate": exc.pgcode, "code_matched": matched, "message": msg}


def apply_test_shims(cur, seed_users: bool = True) -> None:
    """
    Minimal TEST-ONLY compatibility shims so the bootstrap migration can run
    outside Supabase. Does NOT replicate Supabase Auth, PostgREST, managed
    event triggers, or Security Advisor.
    """
    cur.execute(
        """
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
            CREATE ROLE anon NOLOGIN NOINHERIT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            CREATE ROLE authenticated NOLOGIN NOINHERIT;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
            CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
          END IF;
        END $$;
        """
    )
    # Mirror Supabase live public default ACLs observed in C.2J-B.19
    cur.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;")
    cur.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;")
    cur.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO anon, authenticated, service_role;")

    cur.execute("CREATE SCHEMA IF NOT EXISTS auth;")
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS auth.users (
          id UUID PRIMARY KEY,
          email TEXT,
          created_at TIMESTAMPTZ DEFAULT now()
        );
        """
    )
    cur.execute(
        """
        CREATE OR REPLACE FUNCTION auth.uid()
        RETURNS UUID
        LANGUAGE sql
        STABLE
        AS $$
          SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
        $$;
        """
    )
    cur.execute("GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;")
    cur.execute("GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;")

    if seed_users:
        for uid, email in [
            (USER_A, "user-a@example.test"),
            (USER_B, "user-b@example.test"),
            (USER_C, "user-c@example.test"),
            (USER_D, "user-d@example.test"),
        ]:
            cur.execute(
                "INSERT INTO auth.users (id, email) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING;",
                (uid, email),
            )


def evaluate_required_gate(checks: list[dict], required: list[str]) -> tuple[bool, list[str], list[str]]:
    by_name = {c["name"]: c for c in checks}
    missing = [name for name in required if name not in by_name]
    failed = [name for name in required if name in by_name and not by_name[name]["passed"]]
    return (len(missing) == 0 and len(failed) == 0), missing, failed


def run_self_test() -> int:
    # 1. Confirm wrong expected SHA fails validation
    actual = sha256_file(EXPECTED_MIGRATION_PATH)
    wrong_ok = actual == "0" * 64
    if wrong_ok:
        print("SELF_TEST_FAIL: bad SHA unexpectedly matched")
        return 1
    # 2. Confirm missing required test triggers failure
    ok_missing, missing, _ = evaluate_required_gate([{"name": "a", "passed": True}], ["a", "b"])
    if ok_missing or missing != ["b"]:
        print("SELF_TEST_FAIL: missing required test did not fail gate")
        return 1
    # 3. Confirm failed required test triggers failure
    ok_failed, _, failed = evaluate_required_gate([{"name": "a", "passed": False}], ["a"])
    if ok_failed or failed != ["a"]:
        print("SELF_TEST_FAIL: failed required test did not fail gate")
        return 1
    print("SELF_TEST_PASS: bad_sha_rejected, missing_required_rejected, failed_required_rejected")
    return 0


def main() -> int:
    if "--self-test" in sys.argv:
        return run_self_test()

    out_json = os.environ.get("B22_OUT_JSON", "b22-pg17-results.json")
    results: dict = {
        "phase": "C.2J-B.22",
        "server_info": {},
        "migration_path": EXPECTED_MIGRATION_PATH,
        "migration_sha256_expected": EXPECTED_MIGRATION_SHA256,
        "migration_sha256_actual": None,
        "migration_execution": {},
        "objects": {},
        "rls": {},
        "grants": {},
        "owner_isolation": {},
        "functions": {},
        "five_token_sequential": {},
        "five_token_concurrency": {},
        "rollback_tests": {},
        "checks": [],
        "missing_required_tests": [],
        "failed_required_tests": [],
        "summary": {},
        "supabase_not_reproduced": [
            "Supabase Auth service and real JWT signing/validation (auth.uid() is a local test shim)",
            "PostgREST HTTP schema cache and RPC routing",
            "Supabase-managed event triggers (ensure_rls, pgrst_ddl_watch, pgrst_drop_watch, issue_pg_*)",
            "Supabase Security Advisor lint rules (0028/0029)",
            "supabase_mcp apply_migration server-side transaction wrapper and 14-digit schema_migrations version assignment",
        ],
    }

    def rec(name: str, passed: bool, detail=None) -> None:
        results["checks"].append({"name": name, "passed": bool(passed), "detail": detail})

    def finalize(exit_code: int) -> int:
        gate_ok, missing, failed = evaluate_required_gate(results["checks"], REQUIRED_TESTS)
        results["missing_required_tests"] = missing
        results["failed_required_tests"] = failed
        results["summary"] = {
            "required_count": len(REQUIRED_TESTS),
            "executed_count": len(results["checks"]),
            "passed_count": sum(1 for c in results["checks"] if c["passed"]),
            "failed_count": len(failed),
            "missing_or_skipped_count": len(missing),
            "all_required_passed": gate_ok,
        }
        with open(out_json, "w", encoding="utf-8") as f:
            json.dump(results, f, indent=2, default=str)
        print(json.dumps(results["summary"], indent=2))
        if failed:
            print("FAILED_TESTS:", json.dumps(failed))
        if missing:
            print("MISSING_OR_SKIPPED_TESTS:", json.dumps(missing))
        return 0 if (exit_code == 0 and gate_ok) else 1

    wait_for_postgres(60)

    # Create separate disposable databases for rollback testing
    admin_conn = connect_db(MAIN_DB, autocommit=True)
    admin_cur = admin_conn.cursor()
    for extra_db in (ROLLBACK_DB, ROLLBACK_MIG_DB):
        admin_cur.execute(f"DROP DATABASE IF EXISTS {extra_db};")
        admin_cur.execute(f"CREATE DATABASE {extra_db};")
    admin_cur.close()
    admin_conn.close()

    conn = connect_db(MAIN_DB, autocommit=False)
    cur = conn.cursor()

    # Server info
    cur.execute("SELECT version()")
    results["server_info"]["version"] = cur.fetchone()[0]
    cur.execute("SHOW server_version")
    results["server_info"]["server_version"] = cur.fetchone()[0]
    cur.execute("SHOW port")
    results["server_info"]["port"] = cur.fetchone()[0]
    cur.execute("SELECT current_database()")
    results["server_info"]["current_database"] = cur.fetchone()[0]
    cur.execute("SELECT current_user")
    results["server_info"]["current_user"] = cur.fetchone()[0]
    rec(
        "server_is_postgres_17",
        results["server_info"]["server_version"].startswith("17."),
        results["server_info"]["server_version"],
    )

    # Verify migration SHA-256 immediately before execution
    actual_sha = sha256_file(EXPECTED_MIGRATION_PATH)
    results["migration_sha256_actual"] = actual_sha
    rec(
        "migration_sha256_exact_match",
        actual_sha == EXPECTED_MIGRATION_SHA256,
        {"expected": EXPECTED_MIGRATION_SHA256, "actual": actual_sha},
    )
    if actual_sha != EXPECTED_MIGRATION_SHA256:
        results["migration_execution"] = {"status": "aborted_hash_mismatch"}
        cur.close()
        conn.close()
        return finalize(1)

    with open(EXPECTED_MIGRATION_PATH, "r", encoding="utf-8") as f:
        mig_sql = f.read()

    # Apply minimal compatibility shims first (separate transaction)
    apply_test_shims(cur, seed_users=True)
    conn.commit()

    # Execute the exact unchanged migration in a controlled transaction
    try:
        cur.execute(mig_sql)
        conn.commit()
        results["migration_execution"] = {"status": "committed", "rolled_back": False, "sqlstate": None}
        rec("migration_executed_successfully", True, results["migration_execution"])
    except psycopg2.Error as exc:
        conn.rollback()
        results["migration_execution"] = {
            "status": "failed",
            "rolled_back": True,
            "sqlstate": exc.pgcode,
            "error": (exc.pgerror or str(exc)).strip(),
        }
        rec("migration_executed_successfully", False, results["migration_execution"])
        cur.close()
        conn.close()
        return finalize(1)

    # Idempotency check: execute the exact same migration a second time
    try:
        cur.execute(mig_sql)
        conn.commit()
        rec("migration_idempotent_rerun", True, "Second execution committed cleanly")
    except psycopg2.Error as exc:
        conn.rollback()
        rec("migration_idempotent_rerun", False, {"sqlstate": exc.pgcode, "error": str(exc).strip()})

    # ------------------------------------------------------------------
    # A. OBJECTS
    # ------------------------------------------------------------------
    cur.execute("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
    tables = [r[0] for r in cur.fetchall()]
    results["objects"]["tables"] = tables
    rec("exactly_9_tables", tables == EXPECTED_TABLES, tables)

    cur.execute(
        """
        SELECT tc.table_name, kcu.column_name,
               ccu.table_schema AS ref_schema, ccu.table_name AS ref_table, ccu.column_name AS ref_column,
               rc.delete_rule
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
        JOIN information_schema.referential_constraints rc
          ON tc.constraint_name = rc.constraint_name AND tc.constraint_schema = rc.constraint_schema
        JOIN information_schema.constraint_column_usage ccu
          ON rc.unique_constraint_name = ccu.constraint_name AND rc.unique_constraint_schema = ccu.constraint_schema
        WHERE tc.table_schema = 'public' AND tc.constraint_type = 'FOREIGN KEY'
        ORDER BY tc.table_name, kcu.column_name;
        """
    )
    fks = [dict(zip(["table", "column", "ref_schema", "ref_table", "ref_column", "delete_rule"], r)) for r in cur.fetchall()]
    results["objects"]["foreign_keys"] = fks
    rec("exactly_8_foreign_keys", len(fks) == 8, fks)

    cur.execute(
        """
        SELECT tablename, indexname
        FROM pg_indexes
        WHERE schemaname = 'public' AND indexname LIKE 'idx_%'
        ORDER BY indexname;
        """
    )
    indexes = [dict(zip(["table", "index"], r)) for r in cur.fetchall()]
    results["objects"]["indexes"] = indexes
    rec("exactly_10_named_indexes", len(indexes) == 10, [i["index"] for i in indexes])

    cur.execute(
        """
        SELECT c.relname, c.relkind, c.reloptions
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'public_projects';
        """
    )
    view_row = cur.fetchone()
    results["objects"]["public_projects"] = {
        "relname": view_row[0] if view_row else None,
        "relkind": view_row[1] if view_row else None,
        "reloptions": view_row[2] if view_row else None,
    }
    rec(
        "public_projects_security_invoker",
        bool(view_row and view_row[1] == "v" and view_row[2] and "security_invoker=true" in view_row[2]),
        results["objects"]["public_projects"],
    )

    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'public_projects'
        ORDER BY ordinal_position;
        """
    )
    view_cols = [r[0] for r in cur.fetchall()]
    results["objects"]["public_projects_columns"] = view_cols
    rec(
        "public_projects_excludes_sensitive_cols",
        not any(c in view_cols for c in ("user_id", "webhook_secret", "analysis_results")) and len(view_cols) == 8,
        view_cols,
    )

    cur.execute(
        """
        SELECT table_name, column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY(%s)
        ORDER BY table_name, ordinal_position;
        """,
        (EXPECTED_TABLES,),
    )
    col_rows = cur.fetchall()
    actual_cols: dict[str, set[str]] = {}
    for tbl, col, _dtype, _nullable, _default in col_rows:
        actual_cols.setdefault(tbl, set()).add(col)
    results["objects"]["column_count"] = len(col_rows)
    col_mismatch = {
        t: {"missing": sorted(EXPECTED_COLUMNS[t] - actual_cols.get(t, set())), "extra": sorted(actual_cols.get(t, set()) - EXPECTED_COLUMNS[t])}
        for t in EXPECTED_TABLES
        if actual_cols.get(t, set()) != EXPECTED_COLUMNS[t]
    }
    rec("column_contract_verified", len(col_mismatch) == 0, col_mismatch or {"total_columns": len(col_rows)})

    for tone in ["technical", "executive", "client", "developer", "marketing"]:
        cur.execute(
            "INSERT INTO public.projects (user_id, repo_name, repo_url, slug, audience_tone) VALUES (%s, %s, %s, %s, %s)",
            (USER_A, f"r-{tone}", f"https://github.com/a/r-{tone}", f"slug-tone-{tone}", tone),
        )
    bad_tone = expect_sql_error(
        cur,
        "INSERT INTO public.projects (user_id, repo_name, repo_url, slug, audience_tone) VALUES (%s, 'bad', 'https://github.com/a/bad', 'slug-bad-tone', 'casual')",
        (USER_A,),
        expected_codes={"23514"},
    )
    rec("audience_tone_5_valid_1_rejected", bad_tone["errored"] and bad_tone["code_matched"], bad_tone)
    conn.rollback()

    # ------------------------------------------------------------------
    # B. ROW-LEVEL SECURITY
    # ------------------------------------------------------------------
    cur.execute("SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
    rls_rows = [{"table": r[0], "rowsecurity": r[1]} for r in cur.fetchall()]
    results["rls"]["tables"] = rls_rows
    rec("rls_enabled_all_9_tables", len(rls_rows) == 9 and all(r["rowsecurity"] for r in rls_rows), rls_rows)

    cur.execute(
        """
        SELECT tablename, policyname, permissive, roles, cmd, qual, with_check
        FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname;
        """
    )
    policies = [dict(zip(["table", "policy", "permissive", "roles", "cmd", "qual", "with_check"], r)) for r in cur.fetchall()]
    results["rls"]["policies"] = policies
    rec("exactly_13_policies", len(policies) == 13, len(policies))
    has_true = any(
        str(p["qual"] or "").strip().lower() == "true" or str(p["with_check"] or "").strip().lower() == "true"
        for p in policies
    )
    rec("no_using_or_with_check_true", not has_true, has_true)
    non_auth = [p for p in policies if list(p["roles"]) != ["authenticated"]]
    rec("all_policies_authenticated_only", len(non_auth) == 0, non_auth)
    cache_pol = [p for p in policies if p["table"] == "cache_store"]
    rec("zero_cache_store_policies", len(cache_pol) == 0, cache_pol)

    # ------------------------------------------------------------------
    # C. GRANTS
    # ------------------------------------------------------------------
    privs = ["SELECT", "INSERT", "UPDATE", "DELETE"]
    grant_matrix: dict = {}
    for role in ["anon", "authenticated", "service_role", "postgres"]:
        grant_matrix[role] = {}
        for tbl in EXPECTED_TABLES + ["public_projects"]:
            grant_matrix[role][tbl] = {}
            for pr in privs:
                cur.execute("SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{tbl}", pr))
                grant_matrix[role][tbl][pr] = cur.fetchone()[0]
    results["grants"]["table_matrix"] = grant_matrix
    rec("anon_zero_table_access", not any(grant_matrix["anon"][t][p] for t in EXPECTED_TABLES + ["public_projects"] for p in privs))
    rec("auth_zero_cache_store_access", not any(grant_matrix["authenticated"]["cache_store"][p] for p in privs), grant_matrix["authenticated"]["cache_store"])
    rec(
        "auth_select_only_billing_and_subs",
        all(
            grant_matrix["authenticated"][t]["SELECT"]
            and not any(grant_matrix["authenticated"][t][p] for p in ["INSERT", "UPDATE", "DELETE"])
            for t in ["subscribers", "user_subscriptions", "dfy_onboardings"]
        ),
    )
    rec(
        "service_role_full_all_9_tables",
        all(all(grant_matrix["service_role"][t][p] for p in privs) for t in EXPECTED_TABLES),
    )

    cur.execute(
        """
        SELECT relname, relacl::text
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND relname = ANY(%s)
        ORDER BY relname;
        """,
        (EXPECTED_TABLES + ["public_projects"],),
    )
    acls = cur.fetchall()
    results["grants"]["relacl"] = [{"object": r[0], "acl": r[1]} for r in acls]
    # In PostgreSQL aclitem[], PUBLIC grants have an empty grantee immediately after '{' or ','
    public_grant = any(
        r[1] and (re.search(r"(?:^|[{,])=", r[1]) is not None or re.search(r"(?:^|[{,])anon=", r[1]) is not None)
        for r in acls
    )
    rec("no_public_role_table_grants", not public_grant, acls)

    cur.execute(
        """
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'user_mcp_tokens'
        ORDER BY ordinal_position;
        """
    )
    tok_cols = [r[0] for r in cur.fetchall()]
    tok_col_privs: dict = {}
    for role in ["anon", "authenticated", "service_role"]:
        tok_col_privs[role] = {}
        for c in tok_cols:
            cur.execute("SELECT has_column_privilege(%s, 'public.user_mcp_tokens', %s, 'SELECT')", (role, c))
            s_priv = cur.fetchone()[0]
            cur.execute("SELECT has_column_privilege(%s, 'public.user_mcp_tokens', %s, 'UPDATE')", (role, c))
            u_priv = cur.fetchone()[0]
            tok_col_privs[role][c] = {"SELECT": s_priv, "UPDATE": u_priv}
    results["grants"]["user_mcp_tokens_columns"] = tok_col_privs
    rec(
        "token_hash_hidden_from_auth_and_anon",
        (
            not tok_col_privs["authenticated"]["token_hash"]["SELECT"]
            and not tok_col_privs["authenticated"]["token_hash"]["UPDATE"]
            and not tok_col_privs["anon"]["token_hash"]["SELECT"]
            and all(tok_col_privs["authenticated"][c]["SELECT"] for c in ["id", "user_id", "label", "token_prefix", "last_used_at", "created_at"])
            and all(not tok_col_privs["authenticated"][c]["UPDATE"] for c in tok_cols)
            and tok_col_privs["service_role"]["token_hash"]["SELECT"]
        ),
        tok_col_privs,
    )

    # ------------------------------------------------------------------
    # E. SECURITY DEFINER FUNCTIONS & TRIGGERS
    # ------------------------------------------------------------------
    cur.execute(
        """
        SELECT p.proname, pg_get_userbyid(p.proowner), p.prosecdef, p.proconfig, p.proacl::text,
               has_function_privilege('public', p.oid, 'EXECUTE'),
               has_function_privilege('anon', p.oid, 'EXECUTE'),
               has_function_privilege('authenticated', p.oid, 'EXECUTE'),
               has_function_privilege('service_role', p.oid, 'EXECUTE'),
               has_function_privilege('postgres', p.oid, 'EXECUTE')
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('enforce_max_mcp_tokens_per_user', 'rls_auto_enable')
        ORDER BY p.proname;
        """
    )
    fn_rows = [
        dict(zip(["proname", "owner", "prosecdef", "proconfig", "proacl", "pub_exec", "anon_exec", "auth_exec", "sr_exec", "pg_exec"], r))
        for r in cur.fetchall()
    ]
    results["functions"]["public_functions"] = fn_rows
    enforce_fn = next((f for f in fn_rows if f["proname"] == "enforce_max_mcp_tokens_per_user"), None)
    rec(
        "enforce_fn_hardened",
        bool(
            enforce_fn
            and enforce_fn["owner"] == "postgres"
            and enforce_fn["prosecdef"] is True
            and enforce_fn["proconfig"] == ['search_path=""']
            and not enforce_fn["pub_exec"]
            and not enforce_fn["anon_exec"]
            and not enforce_fn["auth_exec"]
            and enforce_fn["pg_exec"]
        ),
        enforce_fn,
    )
    rec(
        "rls_auto_enable_absent_locally_false_branch_passed",
        not any(f["proname"] == "rls_auto_enable" for f in fn_rows),
        "Guarded DO block took FALSE branch cleanly (Supabase ensure_rls trigger not present locally)",
    )

    cur.execute(
        """
        SELECT tgname, tgenabled, pg_get_triggerdef(oid)
        FROM pg_trigger
        WHERE tgrelid = 'public.user_mcp_tokens'::regclass AND NOT tgisinternal;
        """
    )
    trigs = [dict(zip(["name", "enabled", "def"], r)) for r in cur.fetchall()]
    results["functions"]["triggers"] = trigs
    rec(
        "mcp_token_trigger_exists_and_enabled",
        len(trigs) == 1 and trigs[0]["name"] == "trg_enforce_max_mcp_tokens" and trigs[0]["enabled"] == "O",
        trigs,
    )

    # ------------------------------------------------------------------
    # D. SEED & OWNER ISOLATION
    # ------------------------------------------------------------------
    cur.execute(
        "INSERT INTO public.projects (user_id, repo_name, repo_url, slug, webhook_secret) VALUES (%s, 'proj-a', 'https://github.com/a/proj-a', 'proj-a-slug', 'whsec_test_a') RETURNING id",
        (USER_A,),
    )
    proj_a_id = cur.fetchone()[0]
    cur.execute("INSERT INTO public.doc_assets (project_id, type, content) VALUES (%s, 'context', 'doc-a')", (proj_a_id,))
    cur.execute("INSERT INTO public.releases (project_id, version_tag, commit_summary, generated_notes) VALUES (%s, 'v1.0.0', 'sum-a', 'notes-a')", (proj_a_id,))
    cur.execute("INSERT INTO public.subscribers (project_id, email) VALUES (%s, 'sub-a@example.test')", (proj_a_id,))
    cur.execute("INSERT INTO public.user_subscriptions (user_id, tier, status) VALUES (%s, 'PRO', 'active')", (USER_A,))
    cur.execute("INSERT INTO public.dfy_onboardings (user_id, payment_id, status) VALUES (%s, 'pay_test_a', 'pending_scheduling')", (USER_A,))
    cur.execute("INSERT INTO public.cache_store (repo_key, analysis_results) VALUES ('a/proj-a', '{\"ok\":true}'::jsonb)")
    cur.execute("INSERT INTO public.project_memories (user_id, repo_key, topic, category, content) VALUES (%s, 'a/proj-a', 't-a', 'architecture', 'mem-a')", (USER_A,))
    cur.execute("INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, 'tok-a', 'gcg_mcp_aaaa...', 'hash_test_a')", (USER_A,))
    conn.commit()

    dup_sub = expect_sql_error(
        cur,
        "INSERT INTO public.subscribers (project_id, email) VALUES (%s, 'SUB-A@EXAMPLE.TEST')",
        (proj_a_id,),
        expected_codes={"23505"},
    )
    rec("subscriber_case_insensitive_unique", dup_sub["errored"] and dup_sub["code_matched"], dup_sub)
    conn.commit()

    # anon
    cur.execute("SET ROLE anon")
    anon_errs = {}
    for t in EXPECTED_TABLES + ["public_projects"]:
        anon_errs[t] = expect_sql_error(cur, f"SELECT 1 FROM public.{t}", expected_codes={"42501"})
    anon_errs["cache_insert"] = expect_sql_error(cur, "INSERT INTO public.cache_store (repo_key, analysis_results) VALUES ('x/y', '{}'::jsonb)", expected_codes={"42501"})
    anon_errs["fn_exec"] = expect_sql_error(cur, "SELECT public.enforce_max_mcp_tokens_per_user()", expected_codes={"42501"})
    cur.execute("RESET ROLE")
    results["owner_isolation"]["anon"] = anon_errs
    rec("anon_denied_all_runtime_ops", all(v["errored"] and v["sqlstate"] == "42501" for v in anon_errs.values()), anon_errs)

    # User A
    cur.execute("SET ROLE authenticated")
    cur.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (USER_A,))
    ua: dict = {}
    for t in ["projects", "public_projects", "doc_assets", "releases", "subscribers", "user_subscriptions", "dfy_onboardings", "project_memories"]:
        cur.execute(f"SELECT COUNT(*) FROM public.{t}")
        ua[t] = cur.fetchone()[0]
    cur.execute("SELECT id, user_id, label, token_prefix, last_used_at, created_at FROM public.user_mcp_tokens")
    ua["user_mcp_tokens_safe_cols"] = len(cur.fetchall())
    ua["token_hash_select_err"] = expect_sql_error(cur, "SELECT token_hash FROM public.user_mcp_tokens", expected_codes={"42501"})
    ua["token_star_select_err"] = expect_sql_error(cur, "SELECT * FROM public.user_mcp_tokens", expected_codes={"42501"})
    ua["token_update_err"] = expect_sql_error(cur, "UPDATE public.user_mcp_tokens SET label = 'hack'", expected_codes={"42501"})
    ua["cache_store_select_err"] = expect_sql_error(cur, "SELECT * FROM public.cache_store", expected_codes={"42501"})
    ua["cache_store_insert_err"] = expect_sql_error(cur, "INSERT INTO public.cache_store (repo_key, analysis_results) VALUES ('z/z', '{}'::jsonb)", expected_codes={"42501"})
    ua["sub_insert_err"] = expect_sql_error(cur, "INSERT INTO public.subscribers (project_id, email) VALUES (%s, 'x@example.test')", (proj_a_id,), expected_codes={"42501"})
    ua["billing_insert_err"] = expect_sql_error(cur, "INSERT INTO public.user_subscriptions (user_id, tier, status) VALUES (%s, 'AGENCY', 'active')", (USER_A,), expected_codes={"42501"})
    ua["dfy_insert_err"] = expect_sql_error(cur, "INSERT INTO public.dfy_onboardings (user_id, payment_id) VALUES (%s, 'fake_pay')", (USER_A,), expected_codes={"42501"})
    ua["fn_exec_err"] = expect_sql_error(cur, "SELECT public.enforce_max_mcp_tokens_per_user()", expected_codes={"42501"})
    cur.execute("RESET ROLE")
    results["owner_isolation"]["user_a"] = ua
    rec(
        "user_a_sees_own_rows_and_blocked_from_forbidden",
        (
            all(ua[t] == 1 for t in ["projects", "public_projects", "doc_assets", "releases", "subscribers", "user_subscriptions", "dfy_onboardings", "project_memories", "user_mcp_tokens_safe_cols"])
            and all(
                ua[k]["errored"] and ua[k]["sqlstate"] == "42501"
                for k in [
                    "token_hash_select_err", "token_star_select_err", "token_update_err",
                    "cache_store_select_err", "cache_store_insert_err", "sub_insert_err",
                    "billing_insert_err", "dfy_insert_err", "fn_exec_err",
                ]
            )
        ),
        ua,
    )

    # User B
    cur.execute("SET ROLE authenticated")
    cur.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (USER_B,))
    ub: dict = {}
    for t in ["projects", "public_projects", "doc_assets", "releases", "subscribers", "user_subscriptions", "dfy_onboardings", "project_memories"]:
        cur.execute(f"SELECT COUNT(*) FROM public.{t}")
        ub[t] = cur.fetchone()[0]
    cur.execute("SELECT id, user_id, label, token_prefix FROM public.user_mcp_tokens")
    ub["user_mcp_tokens_safe_cols"] = len(cur.fetchall())
    cur.execute("UPDATE public.projects SET repo_name = 'pwned' WHERE id = %s", (proj_a_id,))
    ub["update_proj_a_rowcount"] = cur.rowcount
    cur.execute("DELETE FROM public.projects WHERE id = %s", (proj_a_id,))
    ub["delete_proj_a_rowcount"] = cur.rowcount
    cur.execute("DELETE FROM public.project_memories WHERE user_id = %s", (USER_A,))
    ub["delete_mem_a_rowcount"] = cur.rowcount
    cur.execute("DELETE FROM public.user_mcp_tokens WHERE user_id = %s", (USER_A,))
    ub["delete_tok_a_rowcount"] = cur.rowcount
    ub["spoof_project_insert"] = expect_sql_error(cur, "INSERT INTO public.projects (user_id, repo_name, repo_url, slug) VALUES (%s, 'spoof', 'https://github.com/a/s', 'spoof-slug')", (USER_A,), expected_codes={"42501"})
    ub["spoof_doc_asset_insert"] = expect_sql_error(cur, "INSERT INTO public.doc_assets (project_id, type, content) VALUES (%s, 'context', 'spoof')", (proj_a_id,), expected_codes={"42501"})
    ub["spoof_release_insert"] = expect_sql_error(cur, "INSERT INTO public.releases (project_id, version_tag, commit_summary, generated_notes) VALUES (%s, 'v9', 's', 'n')", (proj_a_id,), expected_codes={"42501"})
    ub["spoof_mem_insert"] = expect_sql_error(cur, "INSERT INTO public.project_memories (user_id, repo_key, topic, category, content) VALUES (%s, 'a/b', 't', 'architecture', 'c')", (USER_A,), expected_codes={"42501"})
    ub["spoof_tok_insert"] = expect_sql_error(cur, "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, 's', 'p', 'hash_spoof')", (USER_A,), expected_codes={"42501"})
    cur.execute("RESET ROLE")
    results["owner_isolation"]["user_b"] = ub
    rec(
        "user_b_isolated_from_user_a",
        (
            all(ub[t] == 0 for t in ["projects", "public_projects", "doc_assets", "releases", "subscribers", "user_subscriptions", "dfy_onboardings", "project_memories", "user_mcp_tokens_safe_cols", "update_proj_a_rowcount", "delete_proj_a_rowcount", "delete_mem_a_rowcount", "delete_tok_a_rowcount"])
            and all(
                ub[k]["errored"] and ub[k]["sqlstate"] == "42501"
                for k in [
                    "spoof_project_insert", "spoof_doc_asset_insert", "spoof_release_insert",
                    "spoof_mem_insert", "spoof_tok_insert",
                ]
            )
        ),
        ub,
    )
    conn.commit()

    # service_role
    cur.execute("SET ROLE service_role")
    cur.execute("SELECT COUNT(*) FROM public.cache_store")
    sr_cache = cur.fetchone()[0]
    cur.execute("SELECT id, user_id FROM public.user_mcp_tokens WHERE token_hash = 'hash_test_a'")
    sr_tok = cur.fetchone()
    cur.execute("UPDATE public.user_mcp_tokens SET last_used_at = now() WHERE id = %s", (sr_tok[0],))
    sr_upd = cur.rowcount
    cur.execute("RESET ROLE")
    conn.commit()
    rec(
        "service_role_admin_ops_work",
        sr_cache == 1 and str(sr_tok[1]) == USER_A and sr_upd == 1,
        {"cache_count": sr_cache, "tok_user_matches_a": str(sr_tok[1]) == USER_A, "upd": sr_upd},
    )

    # ------------------------------------------------------------------
    # F. FIVE-TOKEN SEQUENTIAL & CONCURRENCY
    # ------------------------------------------------------------------
    seq: dict = {"user_a": {"inserted": 0}, "user_b": {"inserted": 0}}
    cur.execute("SET ROLE authenticated")
    cur.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (USER_A,))
    for i in range(4):
        cur.execute(
            "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, %s, %s, %s) RETURNING id, user_id, label, token_prefix, last_used_at, created_at",
            (USER_A, f"a-{i}", f"gcg_mcp_a{i}...", f"hash_seq_a_{i}"),
        )
        assert len(cur.fetchone()) == 6
        seq["user_a"]["inserted"] += 1
    seq["user_a"]["rejected"] = expect_sql_error(
        cur,
        "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, 'a-6', 'gcg_mcp_a6...', 'hash_seq_a_6')",
        (USER_A,),
        expected_codes={"P0001"},
    )
    cur.execute("SELECT COUNT(*) FROM public.user_mcp_tokens")
    seq["user_a"]["final_count"] = cur.fetchone()[0]

    cur.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (USER_B,))
    for i in range(5):
        cur.execute(
            "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, %s, %s, %s) RETURNING id",
            (USER_B, f"b-{i}", f"gcg_mcp_b{i}...", f"hash_seq_b_{i}"),
        )
        seq["user_b"]["inserted"] += 1
    seq["user_b"]["rejected"] = expect_sql_error(
        cur,
        "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, 'b-6', 'gcg_mcp_b6...', 'hash_seq_b_6')",
        (USER_B,),
        expected_codes={"P0001"},
    )
    cur.execute("SELECT COUNT(*) FROM public.user_mcp_tokens")
    seq["user_b"]["final_count"] = cur.fetchone()[0]
    cur.execute("RESET ROLE")
    conn.commit()
    results["five_token_sequential"] = seq
    rec(
        "five_token_sequential_enforced",
        (
            seq["user_a"]["inserted"] == 4
            and seq["user_a"]["final_count"] == 5
            and seq["user_a"]["rejected"]["errored"]
            and seq["user_a"]["rejected"]["sqlstate"] == "P0001"
            and seq["user_b"]["inserted"] == 5
            and seq["user_b"]["final_count"] == 5
            and seq["user_b"]["rejected"]["errored"]
            and seq["user_b"]["rejected"]["sqlstate"] == "P0001"
        ),
        seq,
    )
    cur.close()
    conn.close()

    def run_concurrent_batch(user_id: str, n_conns: int, tag: str) -> dict:
        barrier = threading.Barrier(n_conns)

        def worker(idx: int) -> dict:
            c = connect_db(MAIN_DB, autocommit=False)
            wcur = c.cursor()
            try:
                wcur.execute("SET ROLE authenticated")
                wcur.execute("SELECT set_config('request.jwt.claim.sub', %s, true)", (user_id,))
                barrier.wait(timeout=15)
                wcur.execute(
                    "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, %s, %s, %s) RETURNING id",
                    (user_id, f"c-{tag}-{idx}", f"gcg_mcp_c{idx}...", f"hash_conc_{tag}_{idx}"),
                )
                wcur.fetchone()
                c.commit()
                return {"ok": True, "sqlstate": None, "error": None}
            except psycopg2.Error as exc:
                c.rollback()
                return {
                    "ok": False,
                    "sqlstate": exc.pgcode,
                    "error": (exc.pgerror or str(exc)).strip().splitlines()[0],
                }
            finally:
                wcur.close()
                c.close()

        with ThreadPoolExecutor(max_workers=n_conns) as ex:
            outcomes = list(ex.map(worker, range(n_conns)))

        check_c = connect_db(MAIN_DB, autocommit=True)
        ccur = check_c.cursor()
        ccur.execute("SELECT COUNT(*) FROM public.user_mcp_tokens WHERE user_id = %s", (user_id,))
        final_count = ccur.fetchone()[0]
        ccur.close()
        check_c.close()

        succeeded = sum(1 for o in outcomes if o["ok"])
        rejected = sum(1 for o in outcomes if not o["ok"])
        states = sorted({o["sqlstate"] for o in outcomes if not o["ok"]})
        deadlocks = sum(1 for o in outcomes if o["sqlstate"] == "40P01")
        return {
            "connections": n_conns,
            "attempted": n_conns,
            "succeeded": succeeded,
            "rejected": rejected,
            "rejected_sqlstates": states,
            "deadlock_count": deadlocks,
            "final_count": final_count,
        }

    batch1 = run_concurrent_batch(USER_C, 12, "empty")
    cd = connect_db(MAIN_DB, autocommit=True)
    cdcur = cd.cursor()
    for i in range(2):
        cdcur.execute(
            "INSERT INTO public.user_mcp_tokens (user_id, label, token_prefix, token_hash) VALUES (%s, %s, %s, %s)",
            (USER_D, f"pre-{i}", f"gcg_mcp_d{i}...", f"hash_pre_d_{i}"),
        )
    cdcur.close()
    cd.close()
    batch2 = run_concurrent_batch(USER_D, 10, "pre2")
    results["five_token_concurrency"] = {"user_c_from_0": batch1, "user_d_from_2": batch2}
    rec(
        "concurrency_user_c_cap_5_of_12",
        batch1["succeeded"] == 5 and batch1["rejected"] == 7 and batch1["final_count"] == 5 and batch1["rejected_sqlstates"] == ["P0001"] and batch1["deadlock_count"] == 0,
        batch1,
    )
    rec(
        "concurrency_user_d_cap_3_of_10",
        batch2["succeeded"] == 3 and batch2["rejected"] == 7 and batch2["final_count"] == 5 and batch2["rejected_sqlstates"] == ["P0001"] and batch2["deadlock_count"] == 0,
        batch2,
    )

    # ------------------------------------------------------------------
    # G. TRANSACTION ROLLBACK & DUMMY GUARDED REVOKE
    # ------------------------------------------------------------------
    rb_conn = connect_db(ROLLBACK_DB, autocommit=False)
    rb_cur = rb_conn.cursor()
    apply_test_shims(rb_cur, seed_users=False)
    rb_cur.execute("CREATE TABLE public.preexisting_marker (id INT PRIMARY KEY, label TEXT)")
    rb_cur.execute("INSERT INTO public.preexisting_marker VALUES (1, 'intact')")
    rb_conn.commit()

    tx_err = None
    try:
        rb_cur.execute("CREATE TABLE public.rollback_probe_table (id INT PRIMARY KEY)")
        rb_cur.execute("INSERT INTO public.rollback_probe_table VALUES (42)")
        rb_cur.execute("SELECT 1 / 0")
        rb_conn.commit()
    except psycopg2.Error as exc:
        tx_err = {"sqlstate": exc.pgcode, "message": (exc.pgerror or str(exc)).strip().splitlines()[0]}
        rb_conn.rollback()

    rb_cur.execute("SELECT to_regclass('public.rollback_probe_table')")
    probe_after = rb_cur.fetchone()[0]
    rb_cur.execute("SELECT COUNT(*) FROM public.preexisting_marker")
    marker_after = rb_cur.fetchone()[0]
    results["rollback_tests"]["generic_ddl_rollback"] = {
        "error": tx_err,
        "probe_table_after_rollback": probe_after,
        "preexisting_marker_rows": marker_after,
    }
    rec(
        "generic_ddl_rollback_clean",
        tx_err is not None and tx_err["sqlstate"] == "22012" and probe_after is None and marker_after == 1,
        results["rollback_tests"]["generic_ddl_rollback"],
    )

    # Clearly labeled dummy rls_auto_enable() TRUE-branch privilege test ONLY
    # (does NOT replicate Supabase's real ensure_rls event trigger)
    rb_cur.execute(
        """
        CREATE OR REPLACE FUNCTION public.rls_auto_enable() RETURNS event_trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$ BEGIN NULL; END; $$;
        """
    )
    rb_cur.execute("GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO PUBLIC, anon, authenticated, service_role;")
    rb_cur.execute(
        """
        DO $$
        BEGIN
          IF pg_catalog.to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
            EXECUTE 'REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated';
          END IF;
        END;
        $$;
        """
    )
    rb_cur.execute(
        """
        SELECT has_function_privilege('public', p.oid, 'EXECUTE'),
               has_function_privilege('anon', p.oid, 'EXECUTE'),
               has_function_privilege('authenticated', p.oid, 'EXECUTE'),
               has_function_privilege('service_role', p.oid, 'EXECUTE'),
               has_function_privilege('postgres', p.oid, 'EXECUTE')
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'rls_auto_enable';
        """
    )
    dummy_privs = dict(zip(["public", "anon", "authenticated", "service_role", "postgres"], rb_cur.fetchone()))
    rb_conn.commit()
    rb_cur.close()
    rb_conn.close()
    results["rollback_tests"]["dummy_rls_auto_enable_true_branch"] = dummy_privs
    rec(
        "guarded_revoke_true_branch_dummy_fn_works",
        not dummy_privs["public"] and not dummy_privs["anon"] and not dummy_privs["authenticated"] and dummy_privs["service_role"] and dummy_privs["postgres"],
        dummy_privs,
    )

    # Full bootstrap migration + deliberate appended exception in fresh DB
    rm_conn = connect_db(ROLLBACK_MIG_DB, autocommit=False)
    rm_cur = rm_conn.cursor()
    apply_test_shims(rm_cur, seed_users=False)
    rm_conn.commit()

    mig_fail_err = None
    try:
        rm_cur.execute(mig_sql + "\nDO $$ BEGIN RAISE EXCEPTION 'deliberate_b22_rollback_test'; END $$;")
        rm_conn.commit()
    except psycopg2.Error as exc:
        mig_fail_err = {"sqlstate": exc.pgcode, "message": (exc.pgerror or str(exc)).strip().splitlines()[0]}
        rm_conn.rollback()

    rm_cur.execute(
        """
        SELECT
          (SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'),
          (SELECT COUNT(*) FROM pg_views WHERE schemaname = 'public'),
          (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public'),
          (SELECT COUNT(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public')
        """
    )
    rm_after = dict(zip(["tables", "views", "policies", "functions"], rm_cur.fetchone()))
    rm_cur.close()
    rm_conn.close()
    results["rollback_tests"]["full_bootstrap_migration_rollback"] = {"error": mig_fail_err, "after": rm_after}
    rec(
        "full_bootstrap_rollback_leaves_public_empty",
        mig_fail_err is not None and mig_fail_err["sqlstate"] == "P0001" and all(v == 0 for v in rm_after.values()),
        results["rollback_tests"]["full_bootstrap_migration_rollback"],
    )

    return finalize(0)


if __name__ == "__main__":
    raise SystemExit(main())
