import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ruleRegexes, ruleSources } from '../src/detect.ts';
import { checkFlags, regexHash } from '../scripts/regex-check.ts';

test('regex-check: flags recheck refuses are dropped, the hash follows flags and source', () => {
  assert.equal(checkFlags('dgiy'), 'i');
  assert.equal(checkFlags('gimsu'), 'imsu');
  assert.equal(regexHash('i', 'a+'), regexHash('i', 'a+'));
  assert.notEqual(regexHash('i', 'a+'), regexHash('', 'a+'));
  assert.notEqual(regexHash('i', 'a+'), regexHash('i', 'a*'));
  assert.match(regexHash('', 'x'), /^[0-9a-f]{12}$/);
});

test('regex-check: the named rule list is the one redos-scan reads', () => {
  const named = ruleRegexes();
  assert.deepEqual(named.map((r) => r.re.source), ruleSources());
  assert.deepEqual(named.slice(-3).map((r) => r.name), ['PAIR_FIELD', 'YAML_FIELD', 'YAML_KEY']);
});
