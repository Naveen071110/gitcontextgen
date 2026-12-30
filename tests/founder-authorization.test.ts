import assert from 'node:assert/strict';
import {
  changelogEnabled,
  getFounderTestUserIds,
  isAuthorizedFounderTestUser,
  isTestHarnessEnabled,
  paymentsEnabled,
} from '../src/lib/env';

// Synthetic canonical UUIDs only — never commit real founder identifiers in tests.
const UUID_A_LOWER = '11111111-2222-4333-8444-555555555555';
const UUID_A_UPPER = '11111111-2222-4333-8444-555555555555'.toUpperCase();
const UUID_B_MIXED = 'AaBbCcDd-1234-4567-89Ab-CcDdEeFf0011';
const UUID_B_LOWER = 'aabbccdd-1234-4567-89ab-ccddeeff0011';
const UUID_OTHER = '99999999-8888-4777-8666-555555555555';
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

function withFounderEnv(value: string | undefined, fn: () => void): void {
  const hadKey = Object.prototype.hasOwnProperty.call(process.env, 'FOUNDER_TEST_USER_IDS');
  const prevValue = process.env.FOUNDER_TEST_USER_IDS;
  try {
    if (value === undefined) {
      delete process.env.FOUNDER_TEST_USER_IDS;
    } else {
      process.env.FOUNDER_TEST_USER_IDS = value;
    }
    fn();
  } finally {
    if (hadKey && prevValue !== undefined) {
      process.env.FOUNDER_TEST_USER_IDS = prevValue;
    } else {
      delete process.env.FOUNDER_TEST_USER_IDS;
    }
  }
}

function withThrowingFounderEnv(fn: () => void): void {
  const prevEnvDescriptor = Object.getOwnPropertyDescriptor(process, 'env');
  try {
    const fakeEnv = {
      get FOUNDER_TEST_USER_IDS(): string {
        throw new Error('simulated env access failure');
      },
    };
    Object.defineProperty(process, 'env', {
      value: fakeEnv,
      configurable: true,
      enumerable: true,
      writable: true,
    });
    fn();
  } finally {
    if (prevEnvDescriptor) {
      Object.defineProperty(process, 'env', prevEnvDescriptor);
    }
  }
}

console.log('==============================================================================');
console.log('🧪 Phase 2C-1C-C.2H: Founder Authorization Foundation Unit Test Suite');
console.log('==============================================================================');

let passed = 0;
function test(label: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`✅ PASS [${passed}]: ${label}`);
}

// 1. Valid single UUID
test('Valid single UUID parses cleanly', () => {
  withFounderEnv(UUID_A_LOWER, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER]);
  });
});

// 2. Valid comma-separated UUID entries
test('Valid comma-separated UUID entries parse in order', () => {
  withFounderEnv(`${UUID_A_LOWER},${UUID_B_LOWER}`, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER, UUID_B_LOWER]);
  });
});

// 3. Whitespace around entries
test('Whitespace around comma-separated config entries is trimmed', () => {
  withFounderEnv(`  ${UUID_A_LOWER}  ,\t${UUID_B_LOWER}\n,   `, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER, UUID_B_LOWER]);
  });
});

// 4. Case normalization
test('Uppercase and mixed-case UUIDs normalize to lowercase', () => {
  withFounderEnv(`${UUID_A_UPPER}, ${UUID_B_MIXED}`, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER, UUID_B_LOWER]);
    assert.equal(isAuthorizedFounderTestUser(UUID_A_UPPER), true);
    assert.equal(isAuthorizedFounderTestUser(UUID_B_MIXED), true);
  });
});

// 5. Duplicate removal
test('Duplicate UUIDs across casing and whitespace are deduplicated', () => {
  withFounderEnv(`${UUID_A_LOWER}, ${UUID_A_UPPER}, ${UUID_B_LOWER}, ${UUID_B_MIXED}`, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER, UUID_B_LOWER]);
  });
});

// 6. Malformed entry dropped while valid entries remain
test('Malformed entries are dropped individually while valid entries remain', () => {
  withFounderEnv(
    `not-a-uuid, ${UUID_A_LOWER}, 12345, ${UUID_A_LOWER.slice(0, -1)}, ${UUID_B_LOWER}, founder@example.com, ${UUID_A_LOWER}x`,
    () => {
      assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER, UUID_B_LOWER]);
    }
  );
});

// 7. Empty environment variable
test('Empty FOUNDER_TEST_USER_IDS returns empty list', () => {
  withFounderEnv('', () => {
    assert.deepEqual(getFounderTestUserIds(), []);
  });
});

// 8. Missing environment variable
test('Missing/unset FOUNDER_TEST_USER_IDS returns empty list', () => {
  withFounderEnv(undefined, () => {
    assert.deepEqual(getFounderTestUserIds(), []);
  });
});

// 9. Whitespace-only environment variable
test('Whitespace-only and comma-only FOUNDER_TEST_USER_IDS returns empty list', () => {
  for (const val of ['   ', '\t\n  ', ',,,', ' , , ']) {
    withFounderEnv(val, () => {
      assert.deepEqual(getFounderTestUserIds(), []);
    });
  }
});

// 10. Nil UUID rejection (config and caller)
test('Nil UUID is rejected in both configuration and caller checks', () => {
  withFounderEnv(NIL_UUID, () => {
    assert.deepEqual(getFounderTestUserIds(), []);
    assert.equal(isAuthorizedFounderTestUser(NIL_UUID), false);
  });
  withFounderEnv(`${NIL_UUID}, ${UUID_A_LOWER}`, () => {
    assert.deepEqual(getFounderTestUserIds(), [UUID_A_LOWER]);
    assert.equal(isAuthorizedFounderTestUser(NIL_UUID), false);
    assert.equal(isAuthorizedFounderTestUser(UUID_A_LOWER), true);
  });
});

// 11. Invalid, null, undefined, empty, whitespace-padded, and non-string userId rejection
test('Invalid, null, undefined, empty, whitespace-padded, and non-string userIds return false', () => {
  withFounderEnv(UUID_A_LOWER, () => {
    const invalidInputs: unknown[] = [
      null,
      undefined,
      '',
      '   ',
      ` ${UUID_A_LOWER}`,
      `${UUID_A_LOWER} `,
      `${UUID_A_LOWER}\n`,
      UUID_A_LOWER.slice(0, 35),
      UUID_A_LOWER.slice(0, 12),
      `${UUID_A_LOWER}0`,
      `prefix-${UUID_A_LOWER}`,
      UUID_A_LOWER.replace(/-/g, ''),
      'zzzzzzzz-zzzz-4zzz-8zzz-zzzzzzzzzzzz',
      'founder@example.com',
      'octocat',
      123,
      {},
      [UUID_A_LOWER],
    ];
    for (const bad of invalidInputs) {
      assert.equal(
        isAuthorizedFounderTestUser(bad as string | null | undefined),
        false,
        `Expected caller identity to be rejected: ${typeof bad}`
      );
    }
  });
});

// 12. Exact-match authorization succeeds
test('Exact normalized match authorizes founder user', () => {
  withFounderEnv(`${UUID_B_MIXED}, ${UUID_A_UPPER}`, () => {
    assert.equal(isAuthorizedFounderTestUser(UUID_A_LOWER), true);
    assert.equal(isAuthorizedFounderTestUser(UUID_A_UPPER), true);
    assert.equal(isAuthorizedFounderTestUser(UUID_B_LOWER), true);
  });
});

// 13. Non-matching UUID authorization fails
test('Valid non-matching UUID is denied', () => {
  withFounderEnv(`${UUID_A_LOWER}, ${UUID_B_LOWER}`, () => {
    assert.equal(isAuthorizedFounderTestUser(UUID_OTHER), false);
  });
});

// 14. Empty, missing, or malformed allowlist fails closed
test('Missing, empty, malformed-only, and throwing env fail closed', () => {
  for (const val of [undefined, '', '   ', 'invalid,also-bad', NIL_UUID]) {
    withFounderEnv(val, () => {
      assert.equal(isAuthorizedFounderTestUser(UUID_A_LOWER), false);
    });
  }
  withThrowingFounderEnv(() => {
    assert.deepEqual(getFounderTestUserIds(), []);
    assert.equal(isAuthorizedFounderTestUser(UUID_A_LOWER), false);
  });
});

// 15. Fresh-copy mutation isolation
test('Returned array is a fresh copy isolated from caller mutations', () => {
  withFounderEnv(UUID_A_LOWER, () => {
    const first = getFounderTestUserIds();
    first.push(UUID_OTHER);
    first[0] = UUID_B_LOWER;

    const second = getFounderTestUserIds();
    assert.notEqual(first, second);
    assert.deepEqual(second, [UUID_A_LOWER]);
    assert.equal(isAuthorizedFounderTestUser(UUID_OTHER), false);
    assert.equal(isAuthorizedFounderTestUser(UUID_A_LOWER), true);
  });
});

// 16. Existing env.ts exports remain intact
test('Existing env.ts helper exports remain functional', () => {
  assert.equal(typeof isTestHarnessEnabled, 'function');
  assert.equal(typeof paymentsEnabled, 'function');
  assert.equal(typeof changelogEnabled, 'function');
});

console.log('==============================================================================');
console.log(`🎉 FOUNDER AUTHORIZATION SUITE PASSED 100% (${passed}/${passed} TESTS)`);
console.log('==============================================================================');
