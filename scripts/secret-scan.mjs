// `npm run secret-scan -- [--all | <ref>... | --install-hook]`: betterleaks
// (https://github.com/betterleaks/betterleaks) over the commits that are not on a remote yet, before
// they are pushed. A push to main is a release (CLAUDE.md), so a key or password in a commit must be
// caught before it leaves, not after.
//
//   (no option)  commits reachable from HEAD and not on any remote
//   <ref>...     the same for these refs (`main v0.6.0`: what a release pushes, from any worktree)
//   --all        the whole history (a check of everything, as after a rule update of betterleaks)
//   --install-hook  run this on every `git push`, from every worktree (once per clone)
//   --pre-push <remote> --hook-version <n>  what the hook runs: the refs to push, read from stdin
//
// --install-hook writes .git/hooks/pre-push (git's own hooks folder: every worktree uses it, and it
// moves with the clone) and refuses when core.hooksPath is set (git would not run it) or another
// pre-push hook is there (Git LFS, say). The hook finds the main checkout on each push (the first
// entry of `git worktree list`) and runs this script there; it refuses the push when the script or
// node is missing, when the script is older than the hook (HOOK_VERSION below, raised with every
// fix that closes a way past the check; a newer script brings an installed hook up to its version on
// the next push), or when it exits 0 without its verdict line: a main checkout on an old commit
// cannot run a script that lets more through. A core.hooksPath set after the install (globally, say)
// turns the hook off without a word: a run without --pre-push says so. `git push --no-verify` and a
// core.hooksPath given on the command line skip any hook; this guards against mistakes, not against
// the person pushing. A bare repository with worktrees and a submodule have no main checkout holding
// this script and are refused.
//
// git lists the commits to check (`git rev-list`); betterleaks reads them from the git folder itself
// (go-git, no git program), so no git setting, .gitattributes or textconv changes what it reads. It
// reads the text lines each commit adds (a merge: against its first parent) and its message, not tag
// messages, so a line already pushed is not checked again until a commit changes it. A merge that
// brings in pushed lines (a pull without rebase) shows them again under its own commit; a fake value
// marked with gitleaks:allow on its line passes there, one that is not stops the push.
// .betterleaksignore lists SHA-256s of values that are no secret, and the script applies it itself:
// with --all to every finding, on a push only to findings in commits already on a remote. A hash
// hides its value everywhere, so one added in the very push that brings a value out hides nothing
// new, while old fake values do not stop a push that scans all history (to a bare URL, or to a
// remote not fetched yet).
//
// Not checked:
// - binary files (a NUL in the first 8000 bytes; images, PDFs, UTF-16 text). An archive (zip, tar,
//   gzip and the like) is opened and read, though: a fake value in one cannot be marked with
//   gitleaks:allow, and a damaged or unknown archive warns, which fails the check.
// - paths betterleaks' default config always skips (.svg, lockfiles such as package-lock.json,
//   node_modules/ and others: `prefilter` of its config).
// - commits fetched from a remote count as on it, even when its url now points to another server;
//   after changing the url, run --all once.
// A scan betterleaks does not finish (a missing object in a partial clone, a commit it cannot read)
// and one it finishes with a warning (a file or commit too big, which it skips) fail the check.
//
// Values are never printed (--redact): a finding names the rule, the file and line and the commit.
// The fingerprint, the value's SHA-256, is added only for a commit already on a remote, --all too: a
// weak password can be guessed back from it, so it is not shown for one not pushed yet (the scan
// often runs inside a Claude Code session), whose push it would not let through anyway. When a
// finding is a real secret, take it out of the commit (amend or rebase) before pushing; a key that
// left the machine at all is rotated. When it is a test value, a public test vector or a detection
// rule, put a `gitleaks:allow` comment on that line (betterleaks reads it, as it does
// betterleaks:allow, in a commit message too) and amend the commit.
// A fake value in a commit already pushed gets its fingerprint in .betterleaksignore. A clone with no
// remote-tracking refs shows no fingerprint: work out the SHA-256 of a value already out by hand.
//
// betterleaks is not a dependency of the proxy and is not installed by this script (brew install
// betterleaks, or a release binary); it never contacts a credential provider here (--validate and
// --analyze are off, and its BETTERLEAKS_* settings are dropped). The script is plain .mjs so the
// hook runs with any Node. Exit 0 when nothing is found, 1 on a finding, 2 when the check itself
// failed (no betterleaks, too old a betterleaks or git, a bad range, a pushed object that is no
// commit, a scan betterleaks did not finish, a script older than the hook): the hook then refuses the
// push.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Raise with every fix that closes a way past the check, so an older script refuses to run the hook. */
export const HOOK_VERSION = 4;
/** Marks a pre-push hook this script wrote, which --install-hook may replace. */
const HOOK_MARK = '# secret-scan pre-push hook';
/** Every exit 0 prints a line starting with this; the hook refuses an exit 0 without one. */
export const VERDICT = '✓ 비밀값 검사:';
/** The version this was tried with: `git --commit-list-file`, `scan.state` in the report. */
const MIN = [2, 0, 3];
/** --path-format came in git 2.31. */
const MIN_GIT = [2, 31, 0];
/** The exit status betterleaks gives for a finding, apart from its own errors (1). */
const FOUND = 10;
/** Its largest blob limit: anything bigger is skipped with a warning, which fails the check. */
const MAX_BLOB_MIB = '4096';
const ZERO = /^0+$/;
const USAGE = 'npm run secret-scan -- [--all | <ref>... | --install-hook]';

function header() {
  const out = [];
  for (const line of readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    out.push(line.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n').trimEnd();
}

/**
 * The environment of every git and betterleaks run. BETTERLEAKS_* could turn on validation (the
 * values sent to their providers), swap the config or the ignore file, or key the fingerprints.
 */
export function childEnv(base = process.env) {
  // A replace ref would show git rev-list another commit than the one pushed.
  const env = { ...base, GIT_NO_REPLACE_OBJECTS: '1' };
  for (const k of Object.keys(env)) if (/^(?:BETTER|GIT)LEAKS_/.test(k)) delete env[k];
  return env;
}

function run(cmd, args, { input, cwd = ROOT } = {}) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', input, env: childEnv(), maxBuffer: 256 * 1024 * 1024 });
}

function git(args) {
  const r = run('git', args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${(r.stderr || '').trim()}`);
  return r.stdout.trim();
}

/** [major, minor, patch] in a `<tool> version` line, or undefined when the tool is missing. */
function version(cmd) {
  const r = run(cmd, ['version']);
  if (r.error || r.status !== 0) return undefined;
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(r.stdout);
  return m ? m.slice(1).map(Number) : [0, 0, 0];
}

const older = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/**
 * The local tips of a pre-push: `<local ref> <local sha> <remote ref> <remote sha>` lines on stdin.
 * A deleted ref pushes nothing.
 */
export function prePushTips(stdin) {
  const tips = [];
  for (const line of stdin.split('\n')) {
    const [, localSha] = line.trim().split(/\s+/);
    if (localSha && !ZERO.test(localSha)) tips.push(localSha);
  }
  return tips;
}

/**
 * git rev-list arguments for `tips` back to what `remote` already has, by its remote-tracking refs.
 * Those refs follow the fetch URL, so they stand for the push target only when it is the same place:
 * a push to a URL that is no configured remote, or to a remote whose pushurl differs, scans all
 * history behind the tips. A tracking ref fetched from the server the url named before still counts
 * as pushed (the head comment).
 */
export function rangeFor(tips, remote, remotes, samePlace) {
  if (!tips.length) return [];
  return remotes.includes(remote) && samePlace ? [...tips, '--not', `--remotes=${remote}`] : tips;
}

/**
 * True when a push to `remote` surely goes where its tracking refs come from: one url, no other
 * pushurl, no pushInsteadOf anywhere, and no other remote whose name starts with `<remote>/`
 * (`--remotes=origin` would take in its refs too). Anything else scans all history behind the tips.
 */
function pushesWhereItFetches(remote, remotes) {
  const all = (key) => run('git', ['config', '--get-all', key]).stdout.split('\n').filter(Boolean);
  const urls = all(`remote.${remote}.url`);
  const push = all(`remote.${remote}.pushurl`);
  if (urls.length !== 1 || push.some((p) => p !== urls[0])) return false;
  if (run('git', ['config', '--get-regexp', '^url\\..*\\.pushinsteadof$']).stdout.trim()) return false;
  return !remotes.some((r) => r.startsWith(`${remote}/`));
}

/** The first tip that is not a commit (after peeling tags), or undefined. */
function nonCommit(tips) {
  for (const t of tips) {
    const r = run('git', ['cat-file', '-t', `${t}^{}`]);
    if (r.status !== 0 || r.stdout.trim() !== 'commit') return t;
  }
  return undefined;
}

/** betterleaks log lines without their colors (`\e[33mWRN`, which hides the word boundary before WRN). */
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

/**
 * Why a betterleaks run did not check everything, or undefined when it did. Its exit status is 0,
 * FOUND, or 1 for its own errors; a scan it stops (a missing object, a commit id it cannot read) is
 * marked incomplete in the report. Content it skips (a blob or commit past its limits, a bad ignore
 * entry) leaves the scan complete with a warning only, so any warning but the count of findings, and
 * any error, fails the check too.
 */
export function scanProblem(status, stderr, report) {
  if (status !== 0 && status !== FOUND) return `종료 코드 ${status}`;
  if (!report || typeof report !== 'object' || !Array.isArray(report.findings)) return '보고서가 없습니다';
  if (report.scan?.state !== 'complete') return `검사 상태 ${report.scan?.state ?? '없음'}`;
  if ((status === FOUND) !== report.findings.length > 0) return `종료 코드 ${status}와 찾은 수 ${report.findings.length}가 맞지 않습니다`;
  const odd = plain(stderr)
    .split('\n')
    .filter((l) => /\b(?:WRN|ERR|FTL|PNC)\b/.test(l) && !/\bWRN\b.*\bleaks found: \d+\s*$/.test(l));
  if (odd.length) return `경고·오류: ${odd.join(' / ').trim()}`;
  return undefined;
}

/** The SHA-256 fingerprints listed in .betterleaksignore text (64 hex digits a line; `#` comments). */
export function ignoredFingerprints(text) {
  return new Set(
    text
      .split('\n')
      .map((l) => l.trim().toLowerCase())
      .filter((l) => /^[0-9a-f]{64}$/.test(l)),
  );
}

/**
 * The findings that count. A fingerprint hides its value wherever it is, so outside --all one counts
 * only for a finding in a commit already on a remote (`pushed`): an old fake value comes back when a
 * push scans all history (a push to a bare URL, a new remote not fetched yet), while one added in the
 * very push that brings a value out hides nothing new.
 */
export function countedFindings(findings, ignored, pushed) {
  return findings.filter((f) => {
    if (!ignored.has(String(f.match?.fingerprint).toLowerCase())) return true;
    return pushed !== undefined && !pushed.has(String(f.attributes?.['git.sha']));
  });
}

/** The pre-push hook --install-hook writes. It holds no path: the main checkout is found per push. */
export function hookScript() {
  return [
    '#!/bin/sh',
    `${HOOK_MARK}, written by \`npm run secret-scan -- --install-hook\` (scripts/secret-scan.mjs).`,
    '# Runs the script of the main checkout, the first entry of `git worktree list`.',
    `min=${HOOK_VERSION}`,
    'root=$(git worktree list --porcelain | sed -n "1s/^worktree //p")',
    'script="$root/scripts/secret-scan.mjs"',
    'if [ -z "$root" ] || [ ! -f "$script" ]; then',
    '  echo "✗ 비밀값 검사 스크립트가 없어 푸시를 막습니다: $script" >&2',
    '  echo "  main 작업 폴더를 이 스크립트가 있는 커밋으로 돌린 뒤 다시 푸시하세요." >&2',
    '  exit 2',
    'fi',
    'if ! command -v node >/dev/null 2>&1; then',
    '  echo "✗ node를 찾지 못해 비밀값 검사를 하지 못했습니다. 이 프로그램의 PATH에 node를 넣은 뒤 다시 푸시하세요." >&2',
    '  exit 2',
    'fi',
    'out=$(node "$script" --pre-push "$1" --hook-version "$min")',
    'status=$?',
    '[ -n "$out" ] && printf "%s\\n" "$out"',
    '# A script older than this hook rejects --hook-version as an unknown option.',
    'if [ "$status" -eq 2 ]; then echo "  (검사한 스크립트: $script)" >&2; fi',
    '# Exit 0 without the verdict line (an empty or broken file) checked nothing.',
    `if [ "$status" -eq 0 ] && ! printf "%s\\n" "$out" | grep -q "^${VERDICT}"; then`,
    '  echo "✗ 비밀값 검사 스크립트가 결과를 내지 않아 푸시를 막습니다: $script" >&2',
    '  exit 2',
    'fi',
    'exit "$status"',
    '',
  ].join('\n');
}

/**
 * A new file renamed over the hook: the shell running the old hook (a refresh on push) reads it on
 * by byte offset and would go on in the middle of the new text, and a write that fails partway would
 * leave a cut hook that may exit 0.
 */
function writeHook(hook) {
  mkdirSync(dirname(hook), { recursive: true });
  const tmp = `${hook}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, hookScript());
    chmodSync(tmp, 0o755);
    renameSync(tmp, hook);
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * The core.hooksPath git follows instead of `<common>/hooks`, or undefined (unset, or set to that
 * very folder). A relative one is resolved as git does, by `git rev-parse --git-path hooks`.
 */
function otherHooksPath(common) {
  const hooks = git(['rev-parse', '--path-format=absolute', '--git-path', 'hooks']);
  return real(hooks) === real(join(common, 'hooks')) ? undefined : hooks;
}

/**
 * Why git would not run the hook now, or undefined: a core.hooksPath set after the install (globally,
 * say) turns it off without a word, which a hook cannot notice from inside.
 */
function hookOff(common) {
  const hooksPath = otherHooksPath(common);
  if (hooksPath) return `core.hooksPath가 ${hooksPath}을 가리켜 git이 .git/hooks/pre-push를 돌리지 않습니다`;
  const hook = join(common, 'hooks', 'pre-push');
  if (!existsSync(hook) || !readFileSync(hook, 'utf8').includes(HOOK_MARK)) return '훅을 설치하지 않았습니다(npm run secret-scan -- --install-hook)';
  return undefined;
}

function installHook() {
  if (older(version('git') ?? [0, 0, 0], MIN_GIT) < 0) {
    console.error(`✗ git ${MIN_GIT.join('.')} 이상이 필요합니다.`);
    return 2;
  }
  const common = realpathSync(git(['rev-parse', '--path-format=absolute', '--git-common-dir']));
  const first = run('git', ['worktree', 'list', '--porcelain']).stdout.split('\n\n')[0].split('\n');
  if (first.includes('bare')) {
    console.error('✗ bare 저장소에는 훅이 돌릴 main 작업 폴더가 없어 설치하지 않습니다(푸시가 모두 막힙니다).');
    return 2;
  }
  const main = real(first[0].replace(/^worktree /, ''));
  // In a submodule the first entry is its folder under the superproject's .git/modules.
  if (!existsSync(join(main, 'scripts', 'secret-scan.mjs'))) {
    console.error(`✗ 훅이 돌릴 스크립트가 main 작업 폴더에 없어 설치하지 않습니다(푸시가 모두 막힙니다): ${join(main, 'scripts', 'secret-scan.mjs')}`);
    return 2;
  }
  // Earlier versions of this script pointed core.hooksPath at one of these; it takes over the hook.
  const local = run('git', ['config', '--local', '--get', 'core.hooksPath']).stdout.trim();
  const old = join(common, 'secret-scan-hooks');
  // The folder itself may be gone (a removed worktree): resolve its parent.
  const at = local && join(real(dirname(local)), basename(local));
  if (local && (at === old || (basename(at) === '.githooks' && at.startsWith(`${main}/`)))) {
    git(['config', '--local', '--unset', 'core.hooksPath']);
    rmSync(old, { recursive: true, force: true });
  }
  const hooksPath = otherHooksPath(common);
  if (hooksPath) {
    console.error(`✗ core.hooksPath가 ${hooksPath}을 가리켜 git이 .git/hooks의 훅을 돌리지 않습니다. 그 설정을 빼거나, 그 폴더의 pre-push에서 이 스크립트를 부르세요.`);
    return 2;
  }
  const hook = join(common, 'hooks', 'pre-push');
  if (existsSync(hook) && !readFileSync(hook, 'utf8').includes(HOOK_MARK)) {
    console.error(`✗ 다른 pre-push 훅이 이미 있습니다: ${hook}\n  그 훅 끝에서 이 스크립트를 부르도록 합치거나 옮긴 뒤 다시 하세요.`);
    return 2;
  }
  writeHook(hook);
  console.log(`✓ 푸시 전 비밀값 검사를 켰습니다: ${hook}\n  푸시할 때마다 ${main}/scripts/secret-scan.mjs를 돌립니다.`);
  return 0;
}

function parse(argv) {
  if (argv[0] === '--pre-push') {
    if (argv.length !== 4 || argv[2] !== '--hook-version' || !/^\d+$/.test(argv[3])) return { hook: 'old' };
    if (Number(argv[3]) > HOOK_VERSION) return { hook: 'newer' };
    const remote = argv[1];
    const remotes = git(['remote']).split('\n');
    const tips = prePushTips(readFileSync(0, 'utf8'));
    return { tips, hookMin: Number(argv[3]), range: rangeFor(tips, remote, remotes, pushesWhereItFetches(remote, remotes)) };
  }
  if (argv.includes('--all')) return argv.length === 1 ? { all: true } : { bad: argv.find((a) => a !== '--all') };
  const bad = argv.find((a) => a.startsWith('-'));
  if (bad) return { bad };
  const tips = argv.length ? argv : ['HEAD'];
  return { tips, range: [...tips, '--not', '--remotes'] };
}

function main(argv) {
  // Not for the hook: its remote is a name git accepts, and a remote named -h must not skip the scan.
  if (argv[0] !== '--pre-push' && (argv.includes('--help') || argv.includes('-h'))) {
    process.stdout.write(header() + '\n');
    return 0;
  }
  if (argv[0] === '--install-hook') {
    if (argv.length === 1) return installHook();
    console.error(`✗ 모르는 인자입니다: ${argv[1]}\n  사용법: ${USAGE}`);
    return 2;
  }
  const gitVersion = version('git');
  if (!gitVersion || older(gitVersion, MIN_GIT) < 0) {
    console.error(`✗ git ${MIN_GIT.join('.')} 이상이 필요해 비밀값 검사를 하지 못했습니다(지금 ${gitVersion?.join('.') ?? '없음'}).`);
    return 2;
  }
  const opts = parse(argv);
  if (opts.hook === 'old') {
    console.error('✗ 예전 방식의 훅이라 비밀값 검사를 하지 못했습니다. npm run secret-scan -- --install-hook으로 훅을 다시 설치하세요.');
    return 2;
  }
  if (opts.hook === 'newer') {
    console.error(`✗ main 작업 폴더(${ROOT})의 비밀값 검사 스크립트가 훅보다 오래됐습니다. main 작업 폴더를 최신 커밋으로 돌린 뒤 다시 푸시하세요.`);
    return 2;
  }
  if (opts.bad !== undefined) {
    console.error(`✗ 모르는 ${opts.bad.startsWith('-') ? '옵션' : '인자'}입니다: ${opts.bad}\n  사용법: ${USAGE}\n  --help를 붙이면 자세히 나옵니다.`);
    return 2;
  }

  const leaks = version('betterleaks');
  if (!leaks) {
    console.error('✗ betterleaks가 없어 비밀값 검사를 하지 못했습니다. brew install betterleaks로 설치한 뒤 다시 하세요.');
    return 2;
  }
  if (older(leaks, MIN) < 0) {
    console.error(`✗ betterleaks ${leaks.join('.')}은 너무 오래됐습니다(${MIN.join('.')} 이상 필요).`);
    return 2;
  }

  // A tag on a tree or blob has no commits to list, and would leave unscanned.
  const odd = opts.tips && nonCommit(opts.tips);
  if (odd) {
    console.error(`✗ ${odd}는 커밋이 아니라 검사할 수 없습니다. 커밋이 아닌 대상은 푸시하지 않습니다.`);
    return 2;
  }

  let commits;
  let common;
  let pushed;
  let onRemote;
  try {
    common = realpathSync(git(['rev-parse', '--path-format=absolute', '--git-common-dir']));
    const shas = (opts.tips ?? []).map((t) => git(['rev-parse', '--verify', '--end-of-options', `${t}^{commit}`]));
    const range = opts.all ? ['--all'] : [...shas, ...opts.range.slice(shas.length)];
    if (!opts.all && opts.range.length) {
      const off = opts.hookMin === undefined ? hookOff(common) : undefined;
      if (off) console.error(`! 푸시할 때의 비밀값 검사가 꺼져 있습니다: ${off}.`);
    }
    // The hook of an older install passes a smaller version: bring it up to this one, so that a main
    // checkout moved back to a script older than this one is refused from now on.
    const hook = join(common, 'hooks', 'pre-push');
    // A hook it cannot write (a sandbox) is no reason to refuse: this script is the newer one.
    if (opts.hookMin < HOOK_VERSION && existsSync(hook) && readFileSync(hook, 'utf8').includes(HOOK_MARK)) {
      try {
        writeHook(hook);
      } catch (e) {
        console.error(`! 훅을 새 버전으로 고쳐 쓰지 못했습니다(${e.code ?? e.name}). npm run secret-scan -- --install-hook을 다시 하세요.`);
      }
    }
    commits = range.length ? git(['rev-list', ...range]).split('\n').filter(Boolean) : [];
    onRemote = new Set(git(['rev-list', '--remotes']).split('\n').filter(Boolean));
    if (!opts.all) pushed = onRemote;
  } catch (e) {
    console.error(`✗ 검사할 커밋 범위를 구하지 못했습니다: ${e.message}`);
    return 2;
  }
  if (!commits.length) {
    console.log('✓ 비밀값 검사: 새로 내보낼 커밋이 없습니다.');
    return 0;
  }

  // An empty working directory: betterleaks loads no config or ignore file by itself, and nothing
  // of the checkout is in reach either way.
  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  try {
    const work = join(dir, 'work');
    mkdirSync(work);
    const list = join(dir, 'commits');
    writeFileSync(list, commits.join('\n') + '\n');
    const report = join(dir, 'report.json');
    const args = ['git', common, '--commit-list-file', list, '--include=merges,commit-messages', '--validate=false', '--analyze=false', '--git-max-blob-mib', MAX_BLOB_MIB, '--redact', '--silent', '--no-color', '--exit-code', String(FOUND), '--output', report];
    // The ignore file is applied here, not by betterleaks, so it can count by commit (countedFindings).
    const ignoreFile = join(ROOT, '.betterleaksignore');
    const ignored = ignoredFingerprints(existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8') : '');
    const r = run('betterleaks', args, { cwd: work });
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(report, 'utf8'));
    } catch {
      parsed = undefined;
    }
    const problem = r.error ? (r.error.code ?? r.error.name) : scanProblem(r.status, r.stderr || '', parsed);
    if (problem) {
      console.error(`✗ betterleaks가 커밋 ${commits.length}개를 다 읽지 못했습니다(${problem}).\n${plain(r.stderr || '').trim()}`);
      return 2;
    }
    const findings = countedFindings(parsed.findings, ignored, pushed);
    if (!findings.length) {
      console.log(`✓ 비밀값 검사: 커밋 ${commits.length}개에서 찾은 것이 없습니다.`);
      return 0;
    }
    console.error(`✗ 비밀값 검사: 커밋 ${commits.length}개에서 ${findings.length}건을 찾았습니다.`);
    for (const f of findings) {
      const at = f.attributes ?? {};
      const where = at.resource === 'git.commit_message' ? `커밋 메시지 ${f.location?.start_line}줄` : `${f.location?.path}:${f.location?.start_line}`;
      // The fingerprint is the SHA-256 of the value, so a weak password can be guessed back from it:
      // shown only where it goes to .betterleaksignore, for a value already out, --all too (the head comment).
      const showPrint = onRemote.has(String(at['git.sha']));
      console.error(`  ${f.rule_id}  ${where}  커밋 ${String(at['git.sha']).slice(0, 7)}${showPrint ? `\n    지문 ${f.match?.fingerprint}` : ''}`);
    }
    console.error(
      [
        '',
        '  실제 비밀이면 그 커밋에서 빼고(amend·rebase) 다시 푸시하세요. 이미 이 컴퓨터 밖으로 나간 키는 새로 발급하세요.',
        '  테스트의 가짜 값·공개 테스트 벡터·탐지 규칙이면 그 줄에 gitleaks:allow 주석을 달고 커밋을 고치세요(커밋 메시지면 메시지를 고치세요).',
        ...(findings.some((f) => onRemote.has(String(f.attributes?.['git.sha']))) ? ['  이미 푸시한 커밋의 가짜 값이면 지문을 .betterleaksignore에 더하세요.'] : []),
      ].join('\n'),
    );
    return 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Real paths on both sides: argv keeps a symlink in the path (/tmp on macOS) and the module URL does
// not, and a mismatch would skip the scan and exit 0.
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) process.exitCode = main(process.argv.slice(2));
