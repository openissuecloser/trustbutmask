// `npm run regex-check -- [--json]`: static slow-regex check of the built-in rules with recheck
// (https://makenowjust-labs.github.io/recheck/). Each built regex (src/detect.ts ruleRegexes, the
// composed source, not the pieces in the code) is analyzed for backtracking that grows faster than
// the input. It takes about a minute, where redos-scan takes about twenty, and it found a quadratic
// rule (JWT) that redos-scan's repeated shapes never tried.
//
// It does not replace redos-scan: recheck cannot read some rules (a lookbehind of unbounded length,
// a big alternation that times out), and it judges a regex alone, without the gate, check function
// or context Detector runs it with, so some of its findings are linear in practice. Those were
// checked in Detector by hand and are listed in REVIEWED by a hash of the regex: a rule whose
// source changes drops out of the list and is shown again. Exit 1 when a rule is not judged safe
// and not reviewed, 2 when the check itself failed.
//
// recheck is not a dependency of the proxy. It is installed on demand into .cache/regex-check of
// the main working folder (git ignores it; every worktree finds it there, scripts/cache.ts), pinned
// to RECHECK below:
//   npm install --prefix <main working folder>/.cache/regex-check recheck@4.6.2
// This prints the command with the folder filled in when recheck is missing.
// Output names the rule kind, its index and a hash; attack strings are recheck's synthetic inputs.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, shellWord } from './cache.ts';
import { printHelp, unknownArg, unknownArgText } from './help.ts';
import { ruleRegexes } from '../src/detect.ts';

const RECHECK = '4.6.2';
const PREFIX = cacheDir('regex-check');
const INSTALL = `npm install --prefix ${shellWord(PREFIX)} recheck@${RECHECK}`;
/** Per rule: the two big ones time out either way, and a longer wait only slows the run. */
const TIMEOUT_MS = 10_000;

/**
 * Rules recheck does not judge safe that were checked in Detector: hash → why it is fine. When a
 * listed rule changes, its hash changes and it is shown again; check it again (redos-scan, or the
 * attack string at growing sizes through Detector.detect) before putting the new hash here. The
 * hash covers the regex only: a reason that leans on Detector code (the `value` gate before
 * PAIR_FIELD, braceFields) is not shown again when that code changes, so check it with the code.
 */
const REVIEWED: Record<string, string> = {
  // recheck cannot read them: the `(?-i:…)` modifier in SECRET_NAME (the secret key name rules).
  'fcb7626d0efa': 'SECRET <…password…>: (?-i:) modifier unsupported; covered by redos-scan',
  'b45ee1df7ae4': 'SECRET <…password…> (CDATA form): (?-i:) modifier unsupported; covered by redos-scan',
  '2d87409e9436': 'SECRET key|name = "…password…": (?-i:) modifier unsupported; covered by redos-scan',
  'df0badbb075c': 'SECRET password name + value: (?-i:) modifier unsupported; covered by redos-scan',
  'e746fb0ac55f': 'SECRET password name + value (second form): (?-i:) modifier unsupported; covered by redos-scan',
  // Too big to finish in time.
  a06ca1001482: 'SECRET Azure Functions ?code=: nested bounded lookbehind times out; covered by redos-scan',
  d22681a0a6d8: 'SECRET service token alternation: times out; covered by redos-scan',
  '73c6b1fcd36e': 'ADDRESS: safe (fuzz) given 120 s, 9.4 s, over the 10 s here; side-road pieces linear in Detector (kr-address.test.ts), covered by redos-scan',
  // Polynomial by fuzz, linear in Detector (measured with the attack string at 4k-480k characters).
  c61673952017: 'SECRET IDENTIFIED BY: the value is capped at 254 and the lookbehind at 200, bounded work per start',
  '64dea8cb3961': 'AWS_ACCOUNT "…" in a list: the lookbehind is capped at 1000, bounded work per quoted number',
  '0718f87338bc': 'SECRET 비밀번호: the value is capped at 127; the lookbehind reads back over at most two blank runs per keyword',
  '077b8abcd5fb': 'SECRET WIFI:…;P:…: at most 10 fields of 200 before P, bounded work per WIFI: (attack string and WIFI: nested in fields, 46k-6.9M characters: 60 ns/char over the rest)',
  b4c7b9d07586: 'PAIR_FIELD: sticky, run once per field of one {…}, every part capped at 512/1000',
  '8233ac12c190': 'EMAIL defanged: at most 32 parts on each side, starts only at a part start (attack string at 205k-3.3M characters: 110 ns/char, about twice plain text)',
};

type Result = {
  status: 'safe' | 'vulnerable' | 'unknown';
  complexity?: { summary?: string };
  attack?: { pattern?: string };
  error?: { kind?: string };
};
type Check = (source: string, flags: string, params: { timeout: number }) => Promise<Result>;

export type Finding = {
  index: number;
  name: string;
  hash: string;
  status: Result['status'];
  detail: string;
  attack?: string;
  reviewed?: string;
};

/** Short stable id of a built regex (its own flags + source). */
export function regexHash(flags: string, source: string): string {
  return createHash('sha256').update(`${flags}/${source}`).digest('hex').slice(0, 12);
}

/** recheck refuses `d` and `y`; neither changes how a match backtracks. */
export function checkFlags(flags: string): string {
  return flags.replace(/[^imsu]/g, '');
}

function loadRecheck(): Check {
  const pkg = join(PREFIX, 'node_modules', 'recheck', 'package.json');
  if (!existsSync(pkg)) throw new Error(`recheck가 없습니다. 먼저 받으세요:\n  ${INSTALL}`);
  const version = (JSON.parse(readFileSync(pkg, 'utf8')) as { version: string }).version;
  if (version !== RECHECK) throw new Error(`recheck ${version}이 있습니다(${RECHECK}이어야 함). 다시 받으세요:\n  ${INSTALL}`);
  return (createRequire(pkg)('recheck') as { check: Check }).check;
}

/** Exit 0 when every rule is safe or reviewed, 1 otherwise, 2 when the check itself failed (as redos-scan). */
export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, ['--json']);
  if (bad !== undefined) {
    console.error(unknownArgText(bad, 'npm run regex-check -- [--json]'));
    return 2;
  }
  try {
    return await run(argv);
  } catch (err) {
    console.error(`점검하지 못했습니다: ${(err as Error).message}`);
    return 2;
  }
}

async function run(argv: string[]): Promise<number> {
  const json = argv.includes('--json');
  const check = loadRecheck();
  const rules = ruleRegexes();
  const t0 = performance.now();
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const [index, { name, re }] of rules.entries()) {
    const flags = checkFlags(re.flags);
    const hash = regexHash(re.flags, re.source); // all flags: dropping `y` changes why PAIR_FIELD is fine
    seen.add(hash);
    const r = await check(re.source, flags, { timeout: TIMEOUT_MS });
    if (r.status === 'safe') continue;
    const detail = r.status === 'vulnerable' ? (r.complexity?.summary ?? 'vulnerable') : (r.error?.kind ?? 'unknown');
    findings.push({ index, name, hash, status: r.status, detail, attack: r.attack?.pattern, reviewed: REVIEWED[hash] });
  }
  const secs = ((performance.now() - t0) / 1000).toFixed(0);
  const fresh = findings.filter((f) => f.reviewed === undefined);
  const stale = Object.keys(REVIEWED).filter((h) => !seen.has(h));
  if (json) console.log(JSON.stringify({ rules: rules.length, seconds: Number(secs), findings, stale }, null, 2));
  else {
    console.log(`규칙 ${rules.length}개, ${secs}초. 안전 ${rules.length - findings.length}개, 검토한 것 ${findings.length - fresh.length}개.`);
    for (const f of fresh) {
      const what = f.status === 'vulnerable' ? `느려질 수 있음(${f.detail})` : `판정 못 함(${f.detail})`;
      console.log(`- ${f.name} #${f.index} [${f.hash}]: ${what}${f.attack ? `, 입력 ${f.attack}` : ''}`);
    }
    if (fresh.length) console.log('Detector 안에서 확인한 뒤(redos-scan, 또는 위 입력을 늘려 가며 Detector.detect 시간) REVIEWED에 해시와 이유를 넣으세요.');
    if (stale.length) console.log(`REVIEWED에 더는 없는 규칙의 해시: ${stale.join(', ')} (빼도 됩니다)`);
  }
  return fresh.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
