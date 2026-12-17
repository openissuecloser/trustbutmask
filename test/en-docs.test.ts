// The English docs and their Korean sources (scripts/en-docs.ts, docs/i18n.md "범위"): a source section
// that changed fails here until the English is brought along and the hash written again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { check, englishDocs, hashOf, OUTLINE, sectionOf, sourcesOf, update } from '../scripts/en-docs.ts';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('en-docs: the English docs match their Korean sources (after changing one: fix the English, then npm run en-docs -- --update)', () => {
  assert.ok(englishDocs().length > 0, 'docs/en has English docs');
  const problems = check();
  assert.deepEqual(
    problems.map((p) => `${p.doc}: ${p.source.file} "${p.source.heading}" ${p.why}`),
    [],
  );
});

test('en-docs: a section runs to the next heading of any level, past headings inside code fences', () => {
  const md = ['# Top', 'intro', '## A', 'a text', '```sh', '# not a heading', '```', 'more a', '### A1', 'sub', '## B', 'b'].join('\n');
  assert.equal(sectionOf(md, '## A'), ['## A', 'a text', '```sh', '# not a heading', '```', 'more a'].join('\n'));
  assert.equal(sectionOf(md, '### A1'), '### A1\nsub');
  assert.equal(sectionOf(md, '## B'), '## B\nb');
  assert.equal(sectionOf(md, '# Top'), '# Top\nintro');
  assert.equal(sectionOf(md, '## C'), undefined);
  assert.equal(sectionOf(md, '## A1'), undefined, 'the level is part of the heading');
  assert.equal(sectionOf('## A\nx\n## A\ny', '## A'), 'duplicate');
  // A longer fence holds a shorter one; a closing fence has nothing after it.
  const nested = ['## A', '````md', '```sh', '# not a heading', '```', '````', 'after', '## B'].join('\n');
  assert.equal(sectionOf(nested, '## A'), ['## A', '````md', '```sh', '# not a heading', '```', '````', 'after'].join('\n'));
  assert.equal(sectionOf('## A\n~~~\n# x\n```\n~~~\nend\n## B', '## A'), '## A\n~~~\n# x\n```\n~~~\nend');
  assert.equal(sectionOf('## A\n```sh\n# x\n``` not closed\n```\nend\n## B', '## A'), '## A\n```sh\n# x\n``` not closed\n```\nend');
  assert.equal(sectionOf('## A\n    ```\n## B\nb', '## B'), '## B\nb', 'indented 4 spaces: code, not a fence');
  assert.equal(sectionOf('## A\n``` a`b\n# x\n## B', '## A'), '## A\n``` a`b', 'a backtick in a backtick info string: not a fence');
  assert.equal(sectionOf('## A\n```\n    ```\n# x\n```\nend\n## B', '## A'), '## A\n```\n    ```\n# x\n```\nend', 'a closer indented 4 spaces does not close');
  assert.equal(sectionOf('## A\n```\n## B\nb', '## B'), undefined, 'an unclosed fence runs to the end');
});

test('en-docs: the outline is the heading lines in order, so a section added after a listed one is seen', () => {
  const md = '# G\n\n## One\none\n\n```\n## not a heading\n```\n';
  assert.equal(sectionOf(md, OUTLINE), '# G\n## One');
  assert.notEqual(hashOf(sectionOf(md + '\n## Two\ntwo\n', OUTLINE) as string), hashOf(sectionOf(md, OUTLINE) as string));
  assert.equal(hashOf(sectionOf(md + '\n## Two\ntwo\n', '## One') as string), hashOf(sectionOf(md, '## One') as string), 'the section alone does not see it');
});

test('en-docs: trailing spaces and blank lines do not change the hash; any other change does', () => {
  assert.equal(hashOf('## A\ntext'), hashOf('## A  \ntext\n\n\n'));
  assert.notEqual(hashOf('## A\ntext'), hashOf('## A\ntext.'));
  assert.match(hashOf('x'), /^[0-9a-f]{12}$/);
});

test('en-docs: the source list is read from the comment, and a malformed one throws', () => {
  const doc = '# Guide\n\n<!-- en-docs sources: note\ndocs/guide.md * = 0a\ndocs/guide.md ## 막혔을 때 = abc123\n\ndocs/operations.md ### 키 보관 위치 = ?\n-->\n';
  assert.deepEqual(sourcesOf(doc), [
    { file: 'docs/guide.md', heading: OUTLINE, hash: '0a' },
    { file: 'docs/guide.md', heading: '## 막혔을 때', hash: 'abc123' },
    { file: 'docs/operations.md', heading: '### 키 보관 위치', hash: '?' },
  ]);
  assert.throws(() => sourcesOf('# Guide\n'), /en-docs sources/);
  assert.throws(() => sourcesOf('<!-- en-docs sources:\ndocs/guide.md 막혔을 때 = x\n-->'), /막혔을 때/);
  assert.throws(() => sourcesOf('<!-- en-docs sources:\ndocs/guide.md ## A = ?\ndocs/guide.md ## A = ?\n-->'), /## A/, 'the same line twice');
  assert.throws(() => sourcesOf('<!-- en-docs sources:\ndocs/guide.md ## A  = ?\n-->'), /모양/, 'a heading cannot end in a space (it would never be found)');
});

test('en-docs: check finds changed and missing sources; update writes the new hashes and leaves the missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'tbm-en-docs-'));
  try {
    mkdirSync(join(root, 'docs', 'en'), { recursive: true });
    writeFileSync(join(root, 'docs', 'guide.md'), '# G\n\n## One\none\n\n## Two\ntwo\n');
    const doc = 'docs/en/guide.md';
    writeFileSync(join(root, doc), '# Guide\n\n<!-- en-docs sources:\ndocs/guide.md ## One = ?\ndocs/guide.md ## Two = ?\ndocs/guide.md ## Three = ?\n-->\n\nText.\n');
    assert.deepEqual(englishDocs(root), [doc]);
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [['## One', 'changed'], ['## Two', 'changed'], ['## Three', 'missing']]);
    const { left, written } = update(root);
    assert.deepEqual(left.map((p) => p.source.heading), ['## Three']);
    assert.equal(written, 2);
    assert.equal(update(root).written, 0, 'nothing more to write');
    assert.deepEqual(check(root).map((p) => p.source.heading), ['## Three']);
    assert.match(readFileSync(join(root, doc), 'utf8'), /\nText\.\n$/, 'the rest of the doc is left as it was');
    // A change to one source section fails only that line.
    writeFileSync(join(root, 'docs', 'guide.md'), '# G\n\n## One\none, changed\n\n## Two\ntwo\n');
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [['## One', 'changed'], ['## Three', 'missing']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('en-docs: with the outline listed, a new section must get a line of its own; a heading there twice is reported, not thrown', () => {
  const root = mkdtempSync(join(tmpdir(), 'tbm-en-docs-'));
  try {
    mkdirSync(join(root, 'docs', 'en'), { recursive: true });
    const source = join(root, 'docs', 'guide.md');
    writeFileSync(source, '# G\n\n## One\none\n');
    const doc = join(root, 'docs', 'en', 'guide.md');
    // The block's own text also appears earlier in the doc: update writes into the block only.
    const block = 'docs/guide.md * = ?\ndocs/guide.md # G = ?\ndocs/guide.md ## One = ?\n';
    writeFileSync(doc, `# Guide\n\n${block}\n<!-- en-docs sources:\n${block}-->\n`);
    assert.equal(update(root).left.length, 0);
    assert.ok(readFileSync(doc, 'utf8').startsWith(`# Guide\n\n${block}\n<!-- en-docs sources:\n`), 'the text before the block is left as it was');
    assert.deepEqual(check(root), []);
    writeFileSync(source, '# G\n\n## One\none\n\n## Two\ntwo\n');
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [['## Two', 'unlisted'], [OUTLINE, 'changed']]);
    assert.deepEqual(update(root).left.map((p) => [p.source.heading, p.why]), [['## Two', 'unlisted']], '--update leaves it');
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [['## Two', 'unlisted']], 'still failing after --update until the line is added');
    writeFileSync(source, '# G\n\n## One\none\n\n## One\nagain\n');
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [[OUTLINE, 'changed'], ['## One', 'duplicate']]);
    writeFileSync(source, '# G\n\n## One\none\n\n## Two\ntwo\n\n## Two\nagain\n');
    assert.deepEqual(check(root).map((p) => [p.source.heading, p.why]), [['## Two', 'duplicate'], [OUTLINE, 'changed']], 'not listed and there twice: reported once, as there twice');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('en-docs: every section the English screen text names is a heading of the English guide', () => {
  const guide = read('docs/en/guide.md');
  const headings = new Set([...guide.matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1].trim()));
  const tables = read('hooks/text-en.mjs') + read('src/dashboard/text-en.js');
  const named = new Set<string>();
  for (const m of tables.matchAll(/(?:\$\{enGuide\(doc\)\}|docs\/en\/guide\.md) "([^"]+)"|"([^"]+)" in the guide/g)) named.add(m[1] ?? m[2]);
  assert.ok(named.size >= 6, [...named].join(', '));
  for (const title of named) assert.ok(headings.has(title), `no heading "${title}" in docs/en/guide.md`);
  // "the Cowork section of the guide"
  assert.ok([...headings].some((h) => /Cowork/.test(h)), 'a Cowork section');
  // The English text points to the English guide, not a Korean doc, when it names a section, and
  // a doc path a caller passes always goes through enGuide.
  assert.doesNotMatch(tables, /docs\/(?:guide|operations|configuration)\.md "/);
  assert.doesNotMatch(read('hooks/text-en.mjs'), /\$\{doc\}/);
});
