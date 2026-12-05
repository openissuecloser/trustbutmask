// `npm run secret-scan -- [--all | <ref>... | --install-hook]`: gitleaks
// (https://github.com/gitleaks/gitleaks) over the commits that are not on a remote yet, before they
// are pushed. A push to main is a release (CLAUDE.md), so a key or password in a commit must be
// caught before it leaves, not after.
//
//   (no option)  commits reachable from HEAD and not on any remote
//   <ref>...     the same for these refs (`main v0.6.0`: what a release pushes, from any worktree)
//   --all        the whole history (a check of everything, as after a rule update of gitleaks)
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
// gitleaks reads the text lines a commit adds (a merge: against its first parent), not commit and tag
// messages, so a line already pushed is not checked again until a commit changes it. A merge that
// brings in pushed lines (a pull without rebase) shows them again under its own commit, so a fake
// value skipped by its fingerprint in .gitleaksignore is found again there; gitleaks:allow on the
// line does not have this problem. .gitleaksignore is read from this checkout, but outside --all only
// fingerprints of commits already on a remote count: one for a commit being pushed does not hide its
// finding.
// User git settings that change what git log shows (prefixes, textconv, encoding, colors, date and
// pretty formats) are fixed for both git log runs; the big file threshold too, unless `git -c` sets
// it on the push (that makes files binary, which the next point catches). Every git run of the scan,
// gitleaks' too, works on the git folder with an empty work tree in place of the checkout (over
// core.worktree too), so a checkout's .gitattributes counts for none (it is not even read: -diff
// there hides nothing).
//
// Not checked:
// - binary files (a NUL in the first 8000 bytes, as git decides; images, PDFs, UTF-16 text). A text
//   file git shows as binary only through attributes (.git/info/attributes, core.attributesFile) or
//   settings is scanned whole through `gitleaks stdin`.
// - paths gitleaks' default config always skips (.svg, lockfiles such as package-lock.json,
//   node_modules/ and others: `allowlist.paths` of its config).
// - the end of the oldest commit when git is killed while reading it (the count check below compares
//   whole commits).
// - commits fetched from a remote count as on it, even when its url now points to another server;
//   after changing the url, run --all once.
//
// Values are never printed (--redact): a finding names the rule, the file and line, the commit and
// the fingerprint. When a finding is a real secret, take it out of the commit (amend or rebase)
// before pushing; a key that left the machine at all is rotated. When it is a test value, a public
// test vector or a detection rule, put a `gitleaks:allow` comment on that line and amend the commit;
// a commit already pushed gets its fingerprint in .gitleaksignore instead.
//
// gitleaks is not a dependency of the proxy and is not installed by this script (brew install
// gitleaks, or a release binary); git 2.41 or later is needed. The script is plain .mjs so the hook
// runs with any Node. Exit 0 when nothing is found, 1 on a finding, 2 when the check itself failed
// (no gitleaks, too old a gitleaks or git, a bad range, a pushed object that is no commit, a git
// error inside gitleaks, a script older than the hook): the hook then refuses the push.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** Raise with every fix that closes a way past the check, so an older script refuses to run the hook. */
export const HOOK_VERSION = 3;
/** Marks a pre-push hook this script wrote, which --install-hook may replace. */
const HOOK_MARK = '# secret-scan pre-push hook';
/** Every exit 0 prints a line starting with this; the hook refuses an exit 0 without one. */
export const VERDICT = '✓ 비밀값 검사:';
/** `gitleaks git` (and --log-opts with it) came in 8.19.0. */
const MIN = [8, 19, 0];
/** --default-prefix came in git 2.41. */
const MIN_GIT = [2, 41, 0];
const ZERO = /^0+$/;
const USAGE = 'npm run secret-scan -- [--all | <ref>... | --install-hook]';
/**
 * git log options both counts use, so no user setting changes what is read. Without --diff-merges
 * `git log -p` shows no diff for a merge, and lines a merge adds go unread; without --root,
 * log.showRoot=false hides a root commit's lines from both counts alike; color.ui=always would color
 * the numstat lines past counting; a textconv would show converted text; diff.dstPrefix could put a
 * path under one gitleaks skips (b/node_modules/) while the counts still match;
 * i18n.logOutputEncoding=UTF-16 would turn the `@` of each commit line into two bytes;
 * diff.relative=true would keep only paths under the current folder; log.showSignature=true writes a
 * failed signature check to stderr, which gitleaks reports as an error and so refuses a clean push.
 */
const LOG_OPTS = ['--root', '--no-color', '--no-textconv', '--default-prefix', '--no-relative', '--no-show-signature', '--encoding=UTF-8', '--diff-merges=first-parent'];
/** For gitleaks alone (numstat has its own --format): it cannot parse format.pretty=oneline or log.date=relative. */
const GITLEAKS_LOG_OPTS = ['--pretty=medium', '--date=default'];
/**
 * Settings given to every git run (gitleaks' too, through the environment): a text file above
 * core.bigFileThreshold shows as binary, unread.
 */
const GIT_CONFIG = [
  ['core.bigFileThreshold', '1024g'],
  ['i18n.logOutputEncoding', 'UTF-8'],
];
/**
 * gitleaks' default rules and allowlist, passed with --config so that neither GITLEAKS_CONFIG nor a
 * .gitleaks.toml left in the checkout can swap in rules that find nothing.
 */
const CONFIG = '[extend]\nuseDefault = true\n';
/** git calls a file binary when its first this many bytes hold a NUL (xdiff-interface.c). */
const FIRST_FEW_BYTES = 8000;

function header() {
  const out = [];
  for (const line of readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    out.push(line.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n').trimEnd();
}

/**
 * The git folder and an empty work tree, once known: every git run of the scan, and gitleaks' own
 * (`git -C <git folder>`), then sees the same repository with no checkout behind it, so a checkout's
 * .gitattributes counts for none of them (two counts reading different attributes would disagree on
 * which files are text, and one could skip a file the other counts). The work tree is given even
 * over core.worktree: a work tree holding the git folder would make it a subfolder, and
 * diff.relative would then show only paths under `.git/`, which is none.
 */
let scanDir;
let scanTree;

/** The environment of every git and gitleaks run. */
function childEnv() {
  // A replace ref would show git log another commit than the one pushed.
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' };
  for (const k of Object.keys(env)) if (k.startsWith('GITLEAKS_')) delete env[k];
  if (scanDir) {
    for (const k of ['GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[k];
    env.GIT_DIR = scanDir;
    env.GIT_WORK_TREE = scanTree;
  }
  // Added after any the caller set. git -c (GIT_CONFIG_PARAMETERS) still wins over these, which
  // makes a file binary at most: then it is read whole through `gitleaks stdin`.
  let n = Number(env.GIT_CONFIG_COUNT) || 0;
  for (const [key, value] of GIT_CONFIG) {
    env[`GIT_CONFIG_KEY_${n}`] = key;
    env[`GIT_CONFIG_VALUE_${n}`] = value;
    n++;
  }
  env.GIT_CONFIG_COUNT = String(n);
  return env;
}

function run(cmd, args, { input, cwd = scanTree ?? ROOT, encoding = 'utf8', maxBuffer = 64 * 1024 * 1024 } = {}) {
  return spawnSync(cmd, args, { cwd, encoding, input, env: childEnv(), maxBuffer });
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
 * git log arguments for `tips` back to what `remote` already has, by its remote-tracking refs.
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

/**
 * Of `git log --format=@%H --numstat` output: how many commits add a text line, and which commits
 * show a binary file (`-\t-\t`). gitleaks counts exactly the first as scanned (a commit that only
 * deletes, renames, adds binary files or nothing is not counted, while one in a path its allowlist
 * skips, like a lockfile, is, though that file goes unread), so the two must match.
 */
export function readNumstat(numstat) {
  let count = 0;
  let counted = true;
  let sha = '';
  const binary = new Set();
  for (const line of numstat.split('\n')) {
    if (line.startsWith('@')) {
      sha = line.slice(1);
      counted = false;
    } else if (line.startsWith('-\t-\t')) binary.add(sha);
    else if (!counted && /^[1-9]\d*\t/.test(line)) {
      count++;
      counted = true;
    }
  }
  return { count, binary: [...binary] };
}

/** The paths `git log -z --numstat --no-renames` shows as binary (`-\t-\t<path>\0`). */
export function binaryPaths(numstatZ) {
  return numstatZ
    .split('\0')
    .map((e) => e.replace(/^\n+/, ''))
    .filter((e) => e.startsWith('-\t-\t'))
    .map((e) => e.slice(4));
}

/** The first tip that is not a commit (after peeling tags), or undefined. */
function nonCommit(tips) {
  for (const t of tips) {
    const r = run('git', ['cat-file', '-t', `${t}^{}`]);
    if (r.status !== 0 || r.stdout.trim() !== 'commit') return t;
  }
  return undefined;
}

/** gitleaks log lines without their colors (`\e[31mERR`, which hides the word boundary before ERR). */
const plain = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');

/**
 * True when a gitleaks run did not read every commit that adds text (`expected`). gitleaks ignores
 * the exit status of its `git log`: a failing one (a missing blob in a partial clone, a bad option)
 * leaves an ERR line, and one killed partway leaves nothing but a smaller count, with exit 0 and an
 * empty report either way.
 */
export function scanFailed(status, stderr, expected) {
  const text = plain(stderr);
  const scanned = /(\d+) commits scanned/.exec(text);
  return (status !== 0 && status !== 1) || /\bERR\b/.test(text) || !scanned || Number(scanned[1]) !== expected;
}

/**
 * The lines of .gitleaksignore that count: comments, blanks and fingerprints of commits already on a
 * remote (`<commit>:<file>:<rule>:<line>`). A fingerprint of a commit not pushed yet would hide the
 * finding it names in the very push that brings it out.
 */
export function pushedIgnores(text, pushed) {
  return text
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      return !t || t.startsWith('#') || pushed.has(t.split(':')[0]);
    })
    .join('\n');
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

/**
 * Files of the commits in `shas` that git shows as binary but whose start holds no NUL: text made
 * binary by an attribute. Returns [{ sha, path, content }] or throws.
 */
function textShownAsBinary(shas) {
  const out = [];
  for (const sha of shas) {
    // git log as gitleaks runs it, not diff-tree: diff-tree leaves out core.attributesFile, and would
    // call text a file gitleaks' git log shows as binary.
    const r = run('git', ['log', '-1', '-z', '--format=', '--numstat', '--no-renames', '--diff-filter=d', ...LOG_OPTS, sha]);
    if (r.status !== 0) throw new Error(`git log ${sha}: ${(r.stderr || '').trim()}`);
    for (const path of binaryPaths(r.stdout)) {
      // The start first (a buffer that full stops git: ENOBUFS with what came), the rest only for text.
      const read = (maxBuffer) => {
        const blob = run('git', ['cat-file', 'blob', `${sha}:${path}`], { encoding: 'buffer', maxBuffer });
        const cut = maxBuffer === FIRST_FEW_BYTES && blob.error?.code === 'ENOBUFS';
        if (!cut && (blob.status !== 0 || blob.error)) throw new Error(`git cat-file ${sha.slice(0, 7)}:${path}: ${blob.error?.code ?? String(blob.stderr).trim()}`);
        return blob.stdout;
      };
      if (!read(FIRST_FEW_BYTES).subarray(0, FIRST_FEW_BYTES).includes(0)) out.push({ sha, path, content: read(Infinity) });
    }
  }
  return out;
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

  const leaks = version('gitleaks');
  if (!leaks) {
    console.error('✗ gitleaks가 없어 비밀값 검사를 하지 못했습니다. brew install gitleaks로 설치한 뒤 다시 하세요.');
    return 2;
  }
  if (older(leaks, MIN) < 0) {
    console.error(`✗ gitleaks ${leaks.join('.')}은 너무 오래됐습니다(${MIN.join('.')} 이상 필요).`);
    return 2;
  }

  // A tag on a tree or blob has no commits to count, and would leave unscanned.
  const odd = opts.tips && nonCommit(opts.tips);
  if (odd) {
    console.error(`✗ ${odd}는 커밋이 아니라 검사할 수 없습니다. 커밋이 아닌 대상은 푸시하지 않습니다.`);
    return 2;
  }

  let range;
  let commits;
  let stat = { count: 0, binary: [] };
  let attrText;
  let common;
  let pushed;
  try {
    common = realpathSync(git(['rev-parse', '--path-format=absolute', '--git-common-dir']));
    // Refs as this checkout sees them (HEAD of a worktree), before the switch to the git folder.
    const shas = (opts.tips ?? []).map((t) => git(['rev-parse', '--verify', '--end-of-options', `${t}^{commit}`]));
    range = opts.all ? ['--all'] : [...shas, ...opts.range.slice(shas.length)];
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
    // gitleaks also reads .gitleaksignore in its source folder, the git folder here.
    const stray = join(common, '.gitleaksignore');
    if (existsSync(stray)) throw new Error(`${stray}가 있어 검사 결과를 믿을 수 없습니다. 그 파일을 지운 뒤 다시 하세요`);
    const tree = mkdtempSync(join(tmpdir(), 'secret-scan-tree-'));
    process.on('exit', () => rmSync(tree, { recursive: true, force: true }));
    scanTree = realpathSync(tree);
    scanDir = common;
    commits = range.length ? Number(git(['rev-list', '--count', ...range])) : 0;
    if (commits) stat = readNumstat(git(['log', '--format=@%H', '--numstat', ...LOG_OPTS, ...range]));
    attrText = textShownAsBinary(stat.binary);
    pushed = new Set(git(['rev-list', '--remotes']).split('\n').filter(Boolean));
  } catch (e) {
    console.error(`✗ 검사할 커밋 범위를 구하지 못했습니다: ${e.message}`);
    return 2;
  }
  if (!commits) {
    console.log('✓ 비밀값 검사: 새로 내보낼 커밋이 없습니다.');
    return 0;
  }
  if (!stat.count && !attrText.length) {
    console.log(`✓ 비밀값 검사: 커밋 ${commits}개 모두 텍스트 줄을 더하지 않아 검사할 것이 없습니다(삭제·이름 바꾸기·바이너리만).`);
    return 0;
  }
  // gitleaks reads .gitleaksignore of its source folder and of its working directory as well as the
  // one given: the source is the git folder (checked above) and the working directory an empty one,
  // so only the filtered copy counts. Its `git -C <git folder>` runs outside the empty work tree, so
  // no path prefix applies either.

  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  const work = join(dir, 'work');
  mkdirSync(work);
  const config = join(dir, 'gitleaks.toml');
  const ignore = join(dir, 'gitleaksignore');
  writeFileSync(config, CONFIG);
  const ignoreFile = join(ROOT, '.gitleaksignore');
  // --all is a look at everything, no gate: every fingerprint counts there (local branches included).
  const ignoreText = existsSync(ignoreFile) ? readFileSync(ignoreFile, 'utf8') : '';
  writeFileSync(ignore, opts.all ? ignoreText : pushedIgnores(ignoreText, pushed));
  const base = ['--no-banner', '--redact', '--log-level', 'info', '--exit-code', '1', '--report-format', 'json', '--config', config, '--gitleaks-ignore-path', ignore];
  try {
    const findings = [];
    if (stat.count) {
      const report = join(dir, 'report.json');
      // --log-opts is split on spaces by gitleaks; the parts (shas, refs, --not, --remotes=name) have none.
      const opts = [...LOG_OPTS, ...GITLEAKS_LOG_OPTS, ...range].join(' ');
      const r = run('gitleaks', ['git', ...base, '--report-path', report, '--log-opts', opts, common], { cwd: work });
      if (scanFailed(r.status, r.stderr || '', stat.count)) {
        console.error(`✗ gitleaks가 텍스트 줄을 더한 커밋 ${stat.count}개를 다 읽지 못했습니다(종료 코드 ${r.status ?? r.signal}).\n${plain(r.stderr || '').trim()}`);
        return 2;
      }
      findings.push(...JSON.parse(readFileSync(report, 'utf8') || '[]'));
    }
    for (const [i, f] of attrText.entries()) {
      const report = join(dir, `stdin-${i}.json`);
      const r = run('gitleaks', ['stdin', ...base, '--report-path', report], { cwd: work, input: f.content });
      if (r.status !== 0 && r.status !== 1) {
        console.error(`✗ gitleaks가 ${f.sha.slice(0, 7)}:${f.path}를 읽지 못했습니다(종료 코드 ${r.status ?? r.signal}).\n${plain(r.stderr || '').trim()}`);
        return 2;
      }
      for (const x of JSON.parse(readFileSync(report, 'utf8') || '[]')) findings.push({ ...x, File: f.path, Commit: f.sha, Fingerprint: '(바이너리로 표시된 글자 파일, 파일 전체를 검사함)' });
    }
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
