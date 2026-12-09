// `npm run typecheck`: type-check the code with the TypeScript compiler: src, scripts and hooks
// (tsconfig.json), then the tests (test/tsconfig.json). Node runs the .ts files by stripping the
// types and checks none of them; this does. npm test runs it too when the compiler is installed
// (test/typecheck.test.ts), and CI always does.
//
// The compiler is not a dependency of the proxy. It is installed on demand, pinned to the versions
// below, into .cache/typecheck of the main working folder (git ignores it; every worktree finds it
// there):
//   npm install --ignore-scripts --no-save --prefix <main working folder>/.cache/typecheck typescript@7.0.2 @types/node@24.19.4 undici-types@7.24.6
// This prints the command with the folder filled in when the compiler is missing.
// Exit 0 when both pass, 1 on type errors, 2 when the check itself failed (no compiler, other versions
// or an unreadable package.json in the cache, an error in the setup such as tsconfig, a crash).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, shellWord } from './cache.ts';
import { printHelp, unknownArg, unknownArgText } from './help.ts';

/** The pinned versions; CI installs the same (test/typecheck.test.ts compares). */
export const PINNED: Readonly<Record<string, string>> = { typescript: '7.0.2', '@types/node': '24.19.4', 'undici-types': '7.24.6' };
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROJECTS = ['tsconfig.json', 'test/tsconfig.json'];
/**
 * Errors about the setup, not the code, told by where tsc reports them: on no file (the type roots,
 * no input files, a project that is not there) or on a tsconfig.json (its syntax, an option, an
 * extends or a listed file that is not there). By number they cannot be told: TS5076 is code, TS6053
 * is a file list.
 */
const SETUP_ERROR = /^(?:error TS\d+|(?:.*[\\/])?tsconfig\.json\(\d+,\d+\): error TS\d+)/m;

export function installCommand(prefix: string): string {
  return `npm install --ignore-scripts --no-save --prefix ${shellWord(prefix)} ${Object.entries(PINNED).map(([p, v]) => `${p}@${v}`).join(' ')}`;
}

/** Why the compiler in `prefix` cannot be used, or undefined when every pinned package is there at its version. */
export function missing(prefix: string): string | undefined {
  for (const [name, want] of Object.entries(PINNED)) {
    const pkg = join(prefix, 'node_modules', name, 'package.json');
    if (!existsSync(pkg)) return `${name}이(가) 없습니다`;
    let have: unknown;
    try {
      have = (JSON.parse(readFileSync(pkg, 'utf8')) as { version?: unknown } | null)?.version;
    } catch {
      return `${name}의 package.json을 읽을 수 없습니다`;
    }
    if (have !== want) return `${name} ${String(have)}이(가) 있습니다(${want}이어야 함)`;
  }
  return undefined;
}

export function main(argv = process.argv.slice(2)): number {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, []);
  if (bad !== undefined) {
    console.error(unknownArgText(bad, 'npm run typecheck'));
    return 2;
  }
  const prefix = cacheDir('typecheck');
  const why = missing(prefix);
  if (why) {
    console.error(`타입 검사기를 쓸 수 없습니다: ${why}. 먼저 받으세요:\n  ${installCommand(prefix)}`);
    return 2;
  }
  const tsc = join(prefix, 'node_modules', 'typescript', 'bin', 'tsc');
  const typeRoots = join(prefix, 'node_modules', '@types');
  let failed = false;
  for (const project of PROJECTS) {
    // One thread: npm test runs it beside the tests that judge by CPU time (0.4 s instead of 0.2).
    const r = spawnSync(process.execPath, [tsc, '-p', project, '--typeRoots', typeRoots, '--pretty', 'false', '--singleThreaded'], { cwd: ROOT, encoding: 'utf8' });
    if (r.error) {
      console.error(`타입 검사기를 실행하지 못했습니다: ${r.error.message}`);
      return 2;
    }
    const out = `${r.stdout}${r.stderr}`.trim();
    if (r.status === 0) continue;
    // tsc exits 1 or 2 with errors in the code; anything else (a crash, a signal, a setup error) is the check failing.
    if (!/error TS\d+/.test(out) || SETUP_ERROR.test(out)) {
      console.error(`타입 검사기가 실패했습니다(${project}, 종료 ${r.status ?? r.signal}):\n${out}`);
      return 2;
    }
    console.log(`${project}:\n${out}`);
    failed = true;
  }
  if (!failed) console.log('타입 오류 없음.');
  return failed ? 1 : 0;
}

// Real paths on both sides: run through a link, a gate that skipped main would pass by saying nothing.
// argv[1] need not be a file (a test runner's glob when this is imported).
const script = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(resolve(process.argv[1])) : undefined;
if (script === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main();
