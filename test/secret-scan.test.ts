import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { prePushRange } from '../scripts/secret-scan.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

test('secret-scan: a pre-push scans each pushed tip back to what the remote has', () => {
  const stdin = `refs/heads/main ${A} refs/heads/main ${B}\nrefs/tags/v1 ${B} refs/tags/v1 ${ZERO}\n`;
  assert.deepEqual(prePushRange(stdin, 'origin', ['origin']), [A, B, '--not', '--remotes=origin']);
});

test('secret-scan: a deleted ref pushes nothing, and an unknown remote scans all history', () => {
  assert.deepEqual(prePushRange(`(delete) ${ZERO} refs/heads/old ${A}\n`, 'origin', ['origin']), []);
  assert.deepEqual(prePushRange('', 'origin', ['origin']), []);
  // A push straight to a URL has no remote-tracking refs to stop at: everything reachable is checked.
  assert.deepEqual(prePushRange(`refs/heads/main ${A} refs/heads/main ${ZERO}\n`, 'https://example.com/r.git', ['origin']), [A]);
});
