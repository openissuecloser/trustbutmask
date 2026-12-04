// `npm run secret-scan -- [--all | <ref>... | --install-hook]`: gitleaks
// (https://github.com/gitleaks/gitleaks) over the commits that are not on a remote yet, before they
// are pushed. A push to main is a release (CLAUDE.md), so a key or password in a commit must be
// caught before it leaves, not after.
//
//   (no option)  commits reachable from HEAD and not on any remote
//   <ref>...     the same for these refs (`main v0.6.0`: what a release pushes, from any worktree)
//   --all        the whole history (a check of everything, as after a rule update of gitleaks)
//   --install-hook  run this on every `git push`, from every worktree (once per clone)
//   --pre-push <remote>  what the hook runs: the refs git is about to push, read from stdin
//
// --install-hook writes a pre-push hook into the repository's git directory (.git/secret-scan-hooks,
// untracked) and points core.hooksPath at it. The hook runs this script from the main checkout and
// refuses the push when the script is not there (the main checkout on a commit older than it, or the
// clone moved: install again). A hooks folder in the tree would not do: git skips a hooksPath that
// does not exist without a word, which is what a checkout of an older commit or a removed worktree
// leaves. The main checkout on an older commit runs the script of that commit.
//
// gitleaks reads the text lines a commit adds (a merge: against its first parent), not binary files
// (images, PDFs) or commit and tag messages, so a line already pushed is not checked again until a
// commit changes it. A merge that brings in pushed lines (a pull without rebase) shows them again
// under its own commit, so a fake value skipped by its fingerprint in .gitleaksignore is found again
// there; gitleaks:allow on the line does not have this problem.
//
// Not checked, beyond binary files and messages: paths gitleaks' default config always skips (.svg,
// lockfiles such as package-lock.json, node_modules/ and others: `allowlist.paths` of its config);
// files .gitattributes marks -diff or binary (they show as binary); the end of the oldest commit
// when git is killed while reading it (the count check below compares whole commits). A push stops at the
// remote-tracking refs, so commits once fetched from a remote count as on it even when its url now
// points to another server; after changing the url, run --all once. Values are never
// printed (--redact): a finding names the rule, the file and line, the commit and the fingerprint.
// When a finding is a real secret, take it out of the commit (amend or rebase) before pushing; a key
// that left the machine at all is rotated. When it is a test value, a public test vector or a
// detection rule, put a `gitleaks:allow` comment on that line and amend the commit; a commit already
// pushed gets its fingerprint in .gitleaksignore instead.
//
// gitleaks is not a dependency of the proxy and is not installed by this script (brew install
// gitleaks, or a release binary). The script is plain .mjs so the hook runs with any Node. Exit 0
// when nothing is found, 1 on a finding, 2 when the check itself failed (no gitleaks, too old, a bad
// range, a pushed object that is no commit, a git error inside gitleaks): the hook then refuses the
// push.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** `gitleaks git` (and --log-opts with it) came in 8.19.0. */
const MIN = [8, 19, 0];
const ZERO = /^0+$/;
const USAGE = 'npm run secret-scan -- [--all | <ref>... | --install-hook]';
const HOOKS_DIR = 'secret-scan-hooks';
/**
 * git log options both counts use, so no user setting changes what is read. Without --diff-merges
 * `git log -p` shows no diff for a merge, and lines a merge adds go unread; without --root,
 * log.showRoot=false hides a root commit's lines from both counts alike; color.ui=always would color
 * the numstat lines past counting; a textconv would show converted text; diff.dstPrefix could put a
 * path under one gitleaks skips (b/node_modules/) while the counts still match.
 */
const LOG_OPTS = ['--root', '--no-color', '--no-textconv', '--default-prefix', '--diff-merges=first-parent'];
/** For gitleaks alone (numstat has its own --format): it cannot parse format.pretty=oneline or log.date=relative. */
const GITLEAKS_LOG_OPTS = ['--pretty=medium', '--date=default'];
/**
 * gitleaks' default rules and allowlist, passed with --config so that neither GITLEAKS_CONFIG nor a
 * .gitleaks.toml left in the checkout can swap in rules that find nothing.
 */
const CONFIG = '[extend]\nuseDefault = true\n';

function header() {
  const out = [];
  for (const line of readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n')) {
    if (!line.startsWith('//')) break;
    out.push(line.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n').trimEnd();
}

function run(cmd, args, input) {
  // A replace ref would show git log another commit than the one pushed.
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1' };
  for (const k of Object.keys(env)) if (k.startsWith('GITLEAKS_')) delete env[k];
  return spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', input, env, maxBuffer: 64 * 1024 * 1024 });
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
 * How many commits of `git log --format=@%H --numstat` output add a text line. gitleaks counts
 * exactly these as scanned (a commit that only deletes, renames, adds binary files or nothing is not
 * counted, while one in a path its allowlist skips, like a lockfile, is, though that file goes unread), so the
 * two must match.
 */
export function textCommits(numstat) {
  let count = 0;
  let counted = true;
  for (const line of numstat.split('\n')) {
    if (line.startsWith('@')) counted = false;
    else if (!counted && /^[1-9]\d*\t/.test(line)) {
      count++;
      counted = true;
    }
  }
  return count;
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

/** The pre-push hook --install-hook writes: this script in `root`, or a refused push when it is gone. */
export function hookScript(root) {
  const script = `${root}/scripts/secret-scan.mjs`.replaceAll("'", `'\\''`);
  return [
    '#!/bin/sh',
    '# Written by `npm run secret-scan -- --install-hook` (scripts/secret-scan.mjs). Install again to update it.',
    `script='${script}'`,
    'if [ ! -f "$script" ]; then',
    '  echo "✗ 비밀값 검사 스크립트가 없어 푸시를 막습니다: $script" >&2',
    '  echo "  main 작업 폴더를 최신 커밋으로 돌리거나, 저장소를 옮겼으면 npm run secret-scan -- --install-hook을 다시 하세요." >&2',
    '  exit 2',
    'fi',
    'exec node "$script" --pre-push "$1"',
    '',
  ].join('\n');
}

function installHook() {
  const common = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim();
  if (!isAbsolute(common) || common.includes('\n') || !existsSync(common)) {
    console.error(`✗ git 폴더를 찾지 못했습니다(git 2.31 이상 필요): ${common}`);
    return 2;
  }
  const dir = join(realpathSync(common), HOOKS_DIR);
  const current = run('git', ['config', '--get', 'core.hooksPath']).stdout.trim();
  if (current && current !== dir && !current.endsWith('/.githooks')) {
    console.error(`✗ core.hooksPath가 이미 다른 곳(${current})을 가리킵니다. 그 훅을 옮기거나 설정을 뺀 뒤 다시 하세요.`);
    return 2;
  }
  // The main checkout, which outlives worktrees; a separate git dir has none to find, so this one.
  const parent = dirname(realpathSync(common));
  const root = existsSync(join(parent, 'scripts', 'secret-scan.mjs')) ? parent : realpathSync(ROOT);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'pre-push'), hookScript(root));
  chmodSync(join(dir, 'pre-push'), 0o755);
  git(['config', 'core.hooksPath', dir]);
  console.log(`✓ 푸시 전 비밀값 검사를 켰습니다: ${join(dir, 'pre-push')} → ${root}/scripts/secret-scan.mjs`);
  return 0;
}

function parse(argv) {
  if (argv[0] === '--pre-push') {
    if (argv.length !== 2) return { bad: argv[2] ?? '--pre-push' };
    const remote = argv[1];
    const remotes = git(['remote']).split('\n');
    const tips = prePushTips(readFileSync(0, 'utf8'));
    return { tips, range: rangeFor(tips, remote, remotes, pushesWhereItFetches(remote, remotes)) };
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
  const opts = parse(argv);
  if (opts.bad !== undefined) {
    console.error(`✗ 모르는 ${opts.bad.startsWith('-') ? '옵션' : '인자'}입니다: ${opts.bad}\n  사용법: ${USAGE}\n  --help를 붙이면 자세히 나옵니다.`);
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

  // A tag on a tree or blob has no commits to count, and would leave unscanned.
  const odd = opts.tips && nonCommit(opts.tips);
  if (odd) {
    console.error(`✗ ${odd}는 커밋이 아니라 검사할 수 없습니다. 커밋이 아닌 대상은 푸시하지 않습니다.`);
    return 2;
  }

  const range = opts.all ? ['--all'] : opts.range;
  let commits;
  let expected;
  try {
    commits = range.length ? Number(git(['rev-list', '--count', ...range])) : 0;
    expected = commits ? textCommits(git(['log', '--format=@%H', '--numstat', ...LOG_OPTS, ...range])) : 0;
  } catch (e) {
    console.error(`✗ 검사할 커밋 범위를 구하지 못했습니다: ${e.message}`);
    return 2;
  }
  if (!commits) {
    console.log('✓ 비밀값 검사: 새로 내보낼 커밋이 없습니다.');
    return 0;
  }
  if (!expected) {
    console.log(`✓ 비밀값 검사: 커밋 ${commits}개 모두 텍스트 줄을 더하지 않아 검사할 것이 없습니다(삭제·이름 바꾸기·바이너리만).`);
    return 0;
  }

  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  const report = join(dir, 'report.json');
  const config = join(dir, 'gitleaks.toml');
  writeFileSync(config, CONFIG);
  try {
    // --log-opts is split on spaces by gitleaks; the parts (shas, refs, --not, --remotes=name) have none.
    const args = ['git', '--no-banner', '--redact', '--log-level', 'info', '--exit-code', '1', '--report-format', 'json', '--report-path', report, '--config', config];
    args.push('--log-opts', [...LOG_OPTS, ...GITLEAKS_LOG_OPTS, ...range].join(' '));
    const r = run('gitleaks', [...args, ROOT]);
    if (scanFailed(r.status, r.stderr || '', expected)) {
      console.error(`✗ gitleaks가 텍스트 줄을 더한 커밋 ${expected}개를 다 읽지 못했습니다(종료 코드 ${r.status ?? r.signal}).\n${plain(r.stderr || '').trim()}`);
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
