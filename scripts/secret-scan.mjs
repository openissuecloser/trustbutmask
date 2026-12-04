// `npm run secret-scan -- [--all]`: gitleaks (https://github.com/gitleaks/gitleaks) over the commits
// that are not on a remote yet, before they are pushed. A push to main is a release (CLAUDE.md), so
// a key or password in a commit must be caught before it leaves, not after.
//
//   (no option)  commits reachable from HEAD and not on any remote
//   --all        the whole history (a check of everything, as after a rule update of gitleaks)
//   --pre-push <remote>  what .githooks/pre-push runs: the refs git is about to push, read from stdin
//
// The pre-push hook runs it on every `git push` once the hooks are turned on in this clone:
//   git config core.hooksPath .githooks
//
// gitleaks reads only the lines a commit adds, so a line already pushed is not checked again until a
// commit changes it. Values are never printed (--redact): a finding names the rule, the file and line,
// the commit and the fingerprint. When a finding is a real secret, take it out of the commit (amend or
// rebase) before pushing; a key that left the machine at all is rotated. When it is a test value, a
// public test vector or a detection rule, put a `gitleaks:allow` comment on that line and amend the
// commit; a commit already pushed gets its fingerprint in .gitleaksignore instead.
//
// gitleaks is not a dependency of the proxy and is not installed by this script (brew install
// gitleaks, or a release binary). Exit 0 when nothing is found, 1 on a finding, 2 when the check
// itself failed (no gitleaks, too old, a bad range): the hook then refuses the push.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** `gitleaks git` (and --log-opts with it) came in 8.19.0. */
const MIN = [8, 19, 0];
const ZERO = /^0+$/;
const USAGE = 'npm run secret-scan -- [--all]';

function header() {
  const out = [];
  for (const line of readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    out.push(line.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n').trimEnd();
}

function run(cmd, args, input) {
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
}

function git(args) {
  const r = run('git', args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

/** [major, minor, patch] of `gitleaks version`, or undefined when gitleaks is missing. */
function gitleaksVersion() {
  const r = run('gitleaks', ['version']);
  if (r.error || r.status !== 0) return undefined;
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(r.stdout);
  return m ? m.slice(1).map(Number) : [0, 0, 0];
}

const older = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * git log arguments for the refs of a pre-push: `<local sha> <remote ref> <remote sha>` lines on
 * stdin. Every local tip is scanned back to what the remote has (its remote-tracking refs, the same
 * thing or older, so a stale fetch scans more, never less). A push to a URL that is no configured
 * remote has nothing to stop at and scans all history. A deleted ref pushes nothing.
 */
export function prePushRange(stdin, remote, remotes) {
  const tips = [];
  for (const line of stdin.split('\n')) {
    const [, localSha] = line.trim().split(/\s+/);
    if (localSha && !ZERO.test(localSha)) tips.push(localSha);
  }
  if (!tips.length) return [];
  return remotes.includes(remote) ? [...tips, '--not', `--remotes=${remote}`] : tips;
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(header() + '\n');
    return 0;
  }
  let range;
  if (argv[0] === '--pre-push' && argv.length === 2) {
    range = prePushRange(readFileSync(0, 'utf8'), argv[1], git(['remote']).split('\n'));
  } else if (argv.length === 1 && argv[0] === '--all') {
    range = undefined;
  } else if (argv.length === 0) {
    range = ['HEAD', '--not', '--remotes'];
  } else {
    const bad = argv.find((a) => a !== '--all') ?? argv[0];
    console.error(`✗ 모르는 ${bad.startsWith('-') ? '옵션' : '인자'}입니다: ${bad}\n  사용법: ${USAGE}\n  --help를 붙이면 자세히 나옵니다.`);
    return 2;
  }

  const version = gitleaksVersion();
  if (!version) {
    console.error('✗ gitleaks가 없어 비밀값 검사를 하지 못했습니다. brew install gitleaks로 설치한 뒤 다시 하세요.');
    return 2;
  }
  if (older(version, MIN) < 0) {
    console.error(`✗ gitleaks ${version.join('.')}은 너무 오래됐습니다(${MIN.join('.')} 이상 필요).`);
    return 2;
  }

  let commits;
  try {
    commits = Number(git(['rev-list', '--count', ...(range ?? ['--all'])]));
  } catch (e) {
    console.error(`✗ 검사할 커밋 범위를 구하지 못했습니다: ${e.message}`);
    return 2;
  }
  if (!commits) {
    console.log('✓ 비밀값 검사: 새로 내보낼 커밋이 없습니다.');
    return 0;
  }

  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  const report = join(dir, 'report.json');
  try {
    // --log-opts is split on spaces by gitleaks; the parts (shas, --not, --remotes=name) have none.
    const args = ['git', '--no-banner', '--redact', '--log-level', 'warn', '--exit-code', '1', '--report-format', 'json', '--report-path', report];
    if (range) args.push('--log-opts', range.join(' '));
    const r = run('gitleaks', [...args, ROOT]);
    if (r.status !== 0 && r.status !== 1) {
      console.error(`✗ gitleaks가 실패했습니다(종료 코드 ${r.status ?? r.signal}).\n${(r.stderr || '').trim()}`);
      return 2;
    }
    const findings = JSON.parse(readFileSync(report, 'utf8') || '[]');
    if (!findings.length) {
      console.log(`✓ 비밀값 검사: 커밋 ${commits}개에서 찾은 것이 없습니다.`);
      return 0;
    }
    console.error(`✗ 비밀값 검사: 커밋 ${commits}개에서 ${findings.length}건을 찾았습니다.`);
    for (const f of findings) {
      console.error(`  ${f.RuleID}  ${f.File}:${f.StartLine}  커밋 ${String(f.Commit).slice(0, 7)}\n    지문 ${f.Fingerprint}`);
    }
    console.error(
      [
        '',
        '  실제 비밀이면 그 커밋에서 빼고(amend·rebase) 다시 푸시하세요. 이미 이 컴퓨터 밖으로 나간 키는 새로 발급하세요.',
        '  테스트의 가짜 값·공개 테스트 벡터·탐지 규칙이면 그 줄에 gitleaks:allow 주석을 달고 커밋을 고치세요.',
        '  이미 푸시한 커밋이면 지문을 .gitleaksignore에 더하세요.',
      ].join('\n'),
    );
    return 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
