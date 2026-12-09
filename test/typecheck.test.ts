import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cacheDir, mainRoot, shellWord } from '../scripts/cache.ts';
import { installCommand, missing, PINNED } from '../scripts/typecheck.ts';
import { tempDir } from './tmp.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const prefix = cacheDir('typecheck');
const absent = missing(prefix);

// Merges are fast-forwarded locally and CI runs only on push, so a type error would reach main
// before CI saw it: npm test checks too, where the compiler is installed.
test('the code type-checks (npm run typecheck)', { skip: absent && `타입 검사기 없음, 받으려면: ${installCommand(prefix)}` }, () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'typecheck.ts')], { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

test('typecheck: CI and the header install the pinned versions', () => {
  const pins = Object.entries(PINNED).map(([p, v]) => `${p}@${v}`).join(' ');
  assert.ok(installCommand('X').endsWith(` --prefix X ${pins}`));
  assert.ok(readFileSync(join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8').includes(installCommand('.cache/typecheck')));
  assert.ok(readFileSync(join(ROOT, 'scripts', 'typecheck.ts'), 'utf8').includes(installCommand('X').replace(' X ', ' <main working folder>/.cache/typecheck ')));
});

test('typecheck: a missing package or another version is named, the install line shown', () => {
  const dir = tempDir('trustbutmask-typecheck-');
  assert.match(missing(dir) ?? '', /^typescript이\(가\) 없습니다/);
  for (const [name, version] of Object.entries(PINNED)) {
    mkdirSync(join(dir, 'node_modules', name), { recursive: true });
    writeFileSync(join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ version: name === '@types/node' ? '24.0.0' : version }));
  }
  assert.equal(missing(dir), `@types/node 24.0.0이(가) 있습니다(${PINNED['@types/node']}이어야 함)`);
  writeFileSync(join(dir, 'node_modules', '@types/node', 'package.json'), '{broken');
  assert.equal(missing(dir), '@types/node의 package.json을 읽을 수 없습니다');
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'typecheck.ts'), '--nope'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});

test('cache: tools are kept in the main working folder, or here outside git', () => {
  const dir = tempDir('trustbutmask-cache-');
  assert.equal(mainRoot(dir), dir);
  assert.equal(cacheDir('x', dir), join(dir, '.cache', 'x'));
  // From a worktree, the clone's first working folder (git worktree list) holds it.
  const first = spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout.match(/^worktree (.+)$/m)?.[1];
  if (first) assert.equal(mainRoot(), first);
  // The printed install line stays one word per path, wherever the clone is.
  assert.equal(shellWord('/Users/a/src/trustbutmask/.cache/x'), '/Users/a/src/trustbutmask/.cache/x');
  assert.equal(shellWord("/Users/a/My Projects/it's/.cache"), `'/Users/a/My Projects/it'\\''s/.cache'`);
  assert.ok(installCommand('/a b').includes("--prefix '/a b' "));
});
