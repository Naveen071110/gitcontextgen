import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyDraftEdit,
  buildDocumentDraftKey,
  buildHeredocCommand,
  cancelEditSession,
  countDraftsForScope,
  createInitialSessionState,
  enterEditSession,
  exitSessionToPreview,
  getAuthoritativeContent,
  getSafeDownloadFilename,
  resetDraftKey,
  resetDraftsForScope,
  resetSessionToGenerated,
  syncSessionOnTargetChange,
} from '../src/components/codeViewerState';

console.log('==============================================================================');
console.log('🧪 Phase 2B.2B: CodeViewer Edit Propagation & State Integrity Suite');
console.log('==============================================================================');

// TEST 1: Authoritative parent draft map & editing back to base clears modified state
{
  const scopeLatest = 'latest:owner/repo:2026-12-28T00:00:00Z';
  const claudeStdKey = buildDocumentDraftKey(scopeLatest, 'claude:standard');
  const baseClaude = '# CLAUDE.md\nOriginal';
  let drafts: Record<string, string> = {};

  assert.equal(getAuthoritativeContent(drafts, claudeStdKey, baseClaude), baseClaude);
  assert.equal(countDraftsForScope(drafts, scopeLatest), 0);

  drafts = applyDraftEdit(drafts, claudeStdKey, '# CLAUDE.md\nEdited locally', baseClaude);
  assert.equal(getAuthoritativeContent(drafts, claudeStdKey, baseClaude), '# CLAUDE.md\nEdited locally');
  assert.equal(countDraftsForScope(drafts, scopeLatest), 1);

  // Editing text back to exact generated base clears draft cleanly
  drafts = applyDraftEdit(drafts, claudeStdKey, baseClaude, baseClaude);
  assert.equal(countDraftsForScope(drafts, scopeLatest), 0);
  assert.equal(Object.prototype.hasOwnProperty.call(drafts, claudeStdKey), false);
  console.log('✅ PASS [1]: Authoritative parent draft propagation and revert-to-base verified.');
}

// TEST 2: Exiting Edit mode to Preview preserves local draft (fixes destructive Preview bug)
{
  const docKey = buildDocumentDraftKey('latest:owner/repo:t1', 'claude:standard');
  const base = '# CLAUDE.md\nBase';
  let session = createInitialSessionState(docKey, base);
  session = enterEditSession(session, base);
  session = { ...session, localDraft: '# CLAUDE.md\nUpdated Draft' };
  session = exitSessionToPreview(session);

  assert.equal(session.isEditing, false);
  assert.equal(session.localDraft, '# CLAUDE.md\nUpdated Draft');
  assert.equal(session.editStartSnapshot, null);
  console.log('✅ PASS [2]: Preview preserves edited content instead of resetting to base.');
}

// TEST 3: Safe download filenames and collision-safe heredoc output
{
  assert.equal(getSafeDownloadFilename('CLAUDE.md (Generated Preview)'), 'CLAUDE.md');
  assert.equal(getSafeDownloadFilename('CLAUDE.md (Harmonized Invariant)'), 'CLAUDE.md');
  assert.equal(getSafeDownloadFilename('.cursor/rules/nextjs.mdc'), 'nextjs.mdc');
  assert.equal(getSafeDownloadFilename('C:\\repo\\.cursor\\rules\\win.mdc'), 'win.mdc');
  assert.equal(getSafeDownloadFilename('..', 'fallback.md'), 'fallback.md');
  assert.equal(getSafeDownloadFilename('a:b*c?.md'), 'a-b-c-.md');

  const normalHeredoc = buildHeredocCommand('CLAUDE.md', '# Hello\nnpm test');
  assert.equal(normalHeredoc, "cat << 'EOF' > CLAUDE.md\n# Hello\nnpm test\nEOF");

  const collidingContent = '# Contains terminator\nEOF\nStill inside file';
  const safeHeredoc = buildHeredocCommand('CLAUDE.md (Generated Preview)', collidingContent);
  assert.match(safeHeredoc, /^cat << 'GITCONTEXTGEN_EOF' > CLAUDE\.md\n/);
  assert.match(safeHeredoc, /\nGITCONTEXTGEN_EOF$/);
  console.log('✅ PASS [3]: Download basename sanitization and collision-safe heredoc verified.');
}

// TEST 4: Switching files, modes, rules, or snapshots cannot bleed edits
{
  const scopeLatest = 'latest:owner/repo:t1';
  const scopePrior = 'prior:owner/repo:t0';
  const claudeStdKey = buildDocumentDraftKey(scopeLatest, 'claude:standard');
  const claudeMinKey = buildDocumentDraftKey(scopeLatest, 'claude:minimal');
  const agentsStdKey = buildDocumentDraftKey(scopeLatest, 'agents:standard');
  const cursor0Key = buildDocumentDraftKey(scopeLatest, 'cursor:.cursor/rules/one.mdc');
  const cursor1Key = buildDocumentDraftKey(scopeLatest, 'cursor:.cursor/rules/two.mdc');
  const priorClaudeKey = buildDocumentDraftKey(scopePrior, 'claude:standard');

  let drafts: Record<string, string> = {};
  drafts = applyDraftEdit(drafts, claudeStdKey, 'EDITED CLAUDE STD', 'BASE CLAUDE STD');
  drafts = applyDraftEdit(drafts, cursor0Key, 'EDITED RULE 0', 'BASE RULE 0');

  assert.equal(getAuthoritativeContent(drafts, claudeMinKey, 'BASE CLAUDE MIN'), 'BASE CLAUDE MIN');
  assert.equal(getAuthoritativeContent(drafts, agentsStdKey, 'BASE AGENTS STD'), 'BASE AGENTS STD');
  assert.equal(getAuthoritativeContent(drafts, cursor1Key, 'BASE RULE 1'), 'BASE RULE 1');
  assert.equal(getAuthoritativeContent(drafts, priorClaudeKey, 'PRIOR CLAUDE'), 'PRIOR CLAUDE');

  // Active editor session switches from Claude Std (while editing) to Agents Std
  let session = createInitialSessionState(claudeStdKey, 'BASE CLAUDE STD');
  session = enterEditSession(session, 'EDITED CLAUDE STD');
  session = { ...session, localDraft: 'IN-PROGRESS CLAUDE EDIT' };
  session = syncSessionOnTargetChange(session, agentsStdKey, 'BASE AGENTS STD');

  assert.equal(session.docKey, agentsStdKey);
  assert.equal(session.isEditing, false);
  assert.equal(session.editStartSnapshot, null);
  assert.equal(session.localDraft, 'BASE AGENTS STD');
  console.log('✅ PASS [4]: Switching files/modes/rules/snapshots isolates edits cleanly.');
}

// TEST 5: Cancel reverts current edit session; Reset clears back to generated base; Reset scope clears active scope only
{
  const scopeA = 'latest:owner/repo:t1';
  const scopeB = 'prior:owner/repo:t0';
  const keyA1 = buildDocumentDraftKey(scopeA, 'claude:standard');
  const keyA2 = buildDocumentDraftKey(scopeA, 'cursor:.cursor/rules/a.mdc');
  const keyB1 = buildDocumentDraftKey(scopeB, 'claude:standard');

  let session = createInitialSessionState(keyA1, 'GEN_A');
  // Session 1: accept draft B
  session = enterEditSession(session, 'GEN_A');
  session = { ...session, localDraft: 'DRAFT_B' };
  session = exitSessionToPreview(session);
  assert.equal(session.localDraft, 'DRAFT_B');

  // Session 2: modify to C, then Cancel -> restores B (not GEN_A)
  session = enterEditSession(session, 'DRAFT_B');
  session = { ...session, localDraft: 'DRAFT_C' };
  const cancelled = cancelEditSession(session, 'GEN_A');
  assert.equal(cancelled.restoreValue, 'DRAFT_B');
  assert.equal(cancelled.nextState.localDraft, 'DRAFT_B');
  assert.equal(cancelled.nextState.isEditing, false);

  // Reset restores GEN_A
  const reset = resetSessionToGenerated(cancelled.nextState, 'GEN_A');
  assert.equal(reset.localDraft, 'GEN_A');
  assert.equal(reset.isEditing, false);

  // Parent draft map resets single key and scope cleanly
  let drafts: Record<string, string> = {};
  drafts = applyDraftEdit(drafts, keyA1, 'DRAFT_A1', 'GEN_A');
  drafts = applyDraftEdit(drafts, keyA2, 'DRAFT_A2', 'GEN_R');
  drafts = applyDraftEdit(drafts, keyB1, 'DRAFT_B1', 'GEN_B');

  drafts = resetDraftKey(drafts, keyA1);
  assert.equal(countDraftsForScope(drafts, scopeA), 1);
  assert.equal(countDraftsForScope(drafts, scopeB), 1);

  drafts = resetDraftsForScope(drafts, scopeA);
  assert.equal(countDraftsForScope(drafts, scopeA), 0);
  assert.equal(countDraftsForScope(drafts, scopeB), 1);
  console.log('✅ PASS [5]: Cancel, Reset, and scoped Reset All Drafts behave predictably.');
}

// TEST 6: Source wiring invariants across CodeViewer.tsx and RepoWorkspaceView.tsx
{
  const repoRoot = path.resolve(__dirname, '..');
  const viewerSrc = fs.readFileSync(path.join(repoRoot, 'src/components/CodeViewer.tsx'), 'utf8');
  const workspaceSrc = fs.readFileSync(path.join(repoRoot, 'src/components/RepoWorkspaceView.tsx'), 'utf8');

  assert.doesNotMatch(viewerSrc, /adjusts your download\/clipboard package/);
  assert.match(viewerSrc, /Not saved to GitHub or your repository/);
  assert.match(viewerSrc, /Local draft \(unsaved\)/);
  assert.match(viewerSrc, /getSafeDownloadFilename\(downloadFilename \?\? filename\)/);
  assert.match(viewerSrc, /flex items-center gap-2 flex-wrap w-full justify-start/);

  const viewerMounts = workspaceSrc.match(/<CodeViewer[\s\S]*?\/>/g) || [];
  assert.equal(viewerMounts.length, 4, `Expected 4 CodeViewer mounts, found ${viewerMounts.length}`);
  for (const mount of viewerMounts) {
    assert.match(mount, /value=/);
    assert.match(mount, /onChange=/);
    assert.match(mount, /onReset=/);
    assert.match(mount, /documentKey=/);
    assert.match(mount, /downloadFilename=/);
  }

  // Ensure external Cursor actions no longer read unedited activeCursorRule.content directly
  assert.doesNotMatch(workspaceSrc, /handleDownloadCursorRule\(activeCursorRule\.filename,\s*activeCursorRule\.content\)/);
  assert.doesNotMatch(workspaceSrc, /handleCopy\(activeCursorRule\.content,/);
  assert.match(workspaceSrc, /buildHeredocCommand\('CLAUDE\.md',\s*claudeMd\)/);
  assert.match(workspaceSrc, /Excel, CSV, JSON, Universal Primer, and Shareable Summary still use the generated snapshot/);
  console.log('✅ PASS [6]: All 4 CodeViewer mounts and workspace copy/download/export disclosures verified.');
}

console.log('==============================================================================');
console.log('🎉 PHASE 2B.2B: CODEVIEWER STATE SUITE PASSED 100% (6/6 TEST GROUPS)');
console.log('==============================================================================');
