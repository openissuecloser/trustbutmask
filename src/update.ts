// `trustbutmask update` (scripts/update.ts): the new commits of the branch the clone tracks, then
// install.mjs again, for every profile, as it was last run there. Users clone main and update by
// pulling it (docs/operations.md "업데이트"); this does that and removes the step people get wrong:
// rerunning install without the env vars it was given moves the service to the default config,
// port and vault.
//
// The order is what keeps a failure safe:
// - Nothing is touched in a clone that is not plainly a user's copy: detached, without an upstream,
//   with changes to tracked files, or with commits of its own (only a fast-forward is taken).
// - Before pulling it says what comes (versions, commit count, the **할 일** of each newer CHANGELOG
//   section) and asks, unless --yes.
// - After pulling, the new check-node.mjs runs first. A version that needs a newer Node is undone
//   (git reset --keep): nothing of the new code has run yet, and left in place the service would fail
//   to start at the next login (requests fail rather than go out unmasked, but they fail).
// - Then install, which restarts the service with the new code. A failure there is not undone: the
//   new server may already have written the vault, which an older version may not read
//   (docs/operations.md), so it says what to do instead. A mark set before the pull with the commit
//   it pulls and this clone's path (update-pending in the state folder), cleared once everything
//   went through, makes a rerun ask and run the installs again rather than say it is up to date:
//   while the mark is HEAD or under it (pulled further by hand), with nothing newer to pull or no
//   network to check. Newer commits (a fix for what failed) are pulled the usual way, whose installs
//   cover it. A mark not under HEAD (stopped before the pull, undone) is dropped.
//
// How each profile was installed comes from its installed-run<tag>.json (scripts/install.mjs
// recordRun). A profile installed by a version before that record has only what the service
// definition holds (its env), so its flags fall back to the default and the user is told.
// The service is one for the machine and holds the env of the profile installed last: the other
// profiles run with --no-service first and that one last, so its env stays.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readConfig, resolvePort } from './config.ts';
import { adoptOldRecords, INSTALL_ENV_KEYS, installedProfiles, recordDir, recordTag } from './switch.ts';

/** One run of install.mjs: the env vars it gets (only these of INSTALL_ENV_KEYS) and its arguments. */
export interface InstallRun {
  env: Record<string, string>;
  args: string[];
  /** The settings folder, for the user (CLAUDE_CONFIG_DIR, or the default ~/.claude). */
  label: string;
  /** No installed-run record: env from the service definition, flags guessed. */
  legacy: boolean;
}

/** Negative, 0 or positive as a is older, the same or newer (x.y.z; other text compares as 0.0.0). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : [0, 0, 0]);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** A CHANGELOG section newer than the running version: its version ("Unreleased" too) and its **할 일** block, if any. */
export interface Section {
  version: string;
  todo?: string;
}

/**
 * The sections of `changelog` newer than `from`, newest first as the file has them: [Unreleased]
 * (when it has anything) and every version above `from`. The **할 일** block runs from that line to
 * the next heading.
 */
export function newerSections(changelog: string, from: string): Section[] {
  const out: Section[] = [];
  const parts = changelog.split(/^## /m).slice(1);
  for (const part of parts) {
    const m = part.match(/^\[([^\]]+)\]/);
    if (!m) continue;
    const version = m[1];
    const body = part.slice(part.indexOf('\n') + 1);
    if (version === 'Unreleased' ? !body.trim() : compareVersions(version, from) <= 0) continue;
    const start = body.search(/^\*\*할 일:?\*\*/m);
    let todo: string | undefined;
    if (start >= 0) {
      const rest = body.slice(start);
      const end = rest.search(/^#{2,3} /m);
      todo = (end >= 0 ? rest.slice(0, end) : rest).trim();
    }
    out.push({ version, todo });
  }
  return out;
}

const FLAGS = new Set(['--no-service', '--no-settings', '--dev', '--harden']);

function readRun(path: string): { env: Record<string, string>; args: string[] } | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  if (raw === null || typeof raw !== 'object') return undefined;
  const r = raw as { env?: unknown; args?: unknown };
  const env: Record<string, string> = {};
  if (r.env && typeof r.env === 'object') {
    for (const k of INSTALL_ENV_KEYS) {
      const v = (r.env as Record<string, unknown>)[k];
      if (typeof v === 'string' && v) env[k] = v;
    }
  }
  // Only the flags install takes for this: a record cannot make update run uninstall or --purge.
  let args = Array.isArray(r.args) ? r.args.filter((a): a is string => typeof a === 'string' && FLAGS.has(a)) : [];
  // install refuses the two together (--harden edits settings only): the run would fail every time.
  if (args.includes('--no-settings')) args = args.filter((a) => a !== '--harden');
  return { env, args: [...new Set(args)] };
}

/** What install.mjs needs to know of the service: whether there is one and the env it was given. */
export interface ServiceInfo {
  installed: boolean;
  env(name: string): string | undefined;
}

/**
 * The port a profile installed without a service was given, when it is not the one install would
 * take now (the config's, else the default): from the URL install wrote. The rest of that env
 * (TRUSTBUTMASK_CONFIG, the vault file) is not written anywhere and cannot be had back.
 */
function recordedPort(marker: string): string | undefined {
  try {
    const port = new URL(readFileSync(marker, 'utf8').trim()).port;
    return port && Number(port) !== resolvePort(undefined, readConfig()) ? port : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The install runs that redo every installed profile, in order: each from its installed-run record,
 * a profile without one (installed by an older version) from the service's env (no service: the
 * port of the URL it wrote). The service's profile runs last and alone without --no-service;
 * `restart` is set when none of them will reinstall the service (its profile was installed with
 * --no-service later, or is gone), so the caller restarts it for the new code to load. Without a
 * service every run gets --no-service. A profile whose settings file is gone (deleted without
 * uninstalling) is left out and named in `skipped`: install would make a new one, which the user
 * no longer had (src/switch.ts does not either).
 */
export function installRuns(home: string, service: ServiceInfo): { runs: InstallRun[]; restart: boolean; skipped: string[] } {
  const dir = recordDir(home);
  const list = () => {
    try {
      return readdirSync(dir);
    } catch {
      return []; // nothing installed
    }
  };
  // Records an older install left under another name for its folder (src/switch.ts adoptOldRecords):
  // renamed first, so each folder is planned once and by the tag the service's is found by. Already
  // while planning, before the question: it only gives this folder's own records their right names.
  // A failure is left to the install run, which reports it.
  const dirs = new Set<string>();
  for (const p of installedProfiles(home)) if (p.profile) dirs.add(dirname(p.settings));
  for (const n of list()) {
    const c = /^installed-run-[0-9a-f]{12}\.json$/.test(n) ? readRun(join(dir, n))?.env.CLAUDE_CONFIG_DIR : undefined;
    if (c) dirs.add(c);
  }
  for (const c of dirs) {
    try {
      adoptOldRecords(c, home);
    } catch {
      /* the install run reports it */
    }
  }
  const names = list();
  const byTag = new Map<string, InstallRun>();
  const label = (configDir: string | undefined) => configDir || join(home, '.claude');
  for (const n of names) {
    const m = n.match(/^installed-run(-[0-9a-f]{12})?\.json$/);
    if (!m) continue;
    const run = readRun(join(dir, n));
    if (!run) continue;
    const configDir = run.env.CLAUDE_CONFIG_DIR;
    // A record copied or renamed by hand must not run install for another folder than its name says.
    if (recordTag(configDir, home) !== (m[1] ?? '')) continue;
    byTag.set(m[1] ?? '', { ...run, label: label(configDir), legacy: false });
  }
  for (const p of installedProfiles(home)) {
    const tag = p.marker.slice(join(dir, 'installed-base-url').length);
    if (byTag.has(tag)) continue;
    const configDir = tag ? dirname(p.settings) : undefined;
    const env: Record<string, string> = {};
    if (service.installed) {
      for (const k of INSTALL_ENV_KEYS) {
        const v = k === 'CLAUDE_CONFIG_DIR' ? configDir : service.env(k);
        if (v) env[k] = v;
      }
    } else {
      if (configDir) env.CLAUDE_CONFIG_DIR = configDir;
      const port = recordedPort(p.marker);
      if (port) env.TRUSTBUTMASK_PORT = port;
    }
    // Without a service now, it was installed without one (or none could be set up): keep it so.
    const args = [...(service.installed ? [] : ['--no-service']), ...(existsSync(p.harden) ? ['--harden'] : [])];
    byTag.set(tag, { env, args, label: label(configDir), legacy: true });
  }
  const skipped: string[] = [];
  const runs = [...byTag.entries()].filter(([, r]) => {
    const settings = join(r.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'settings.json');
    if (r.args.includes('--no-settings') || existsSync(settings)) return true;
    skipped.push(r.label);
    return false;
  });
  const noService = (r: InstallRun) => (r.args.includes('--no-service') ? r : { ...r, args: [...r.args, '--no-service'] });
  // No service now (removed on purpose, or none could be set up): an update never adds one.
  if (!service.installed) return { runs: runs.map(([, r]) => noService(r)), restart: false, skipped };
  const serviceTag = recordTag(service.env('CLAUDE_CONFIG_DIR'), home);
  const own = runs.filter(([t]) => t === serviceTag).map(([, r]) => r);
  const ordered = [...runs.filter(([t]) => t !== serviceTag).map(([, r]) => noService(r)), ...own];
  // A --no-settings run without --no-service is a service-only install: it reinstalls it too.
  return { runs: ordered, restart: !own.some((r) => !r.args.includes('--no-service')), skipped };
}

/** Runs git in the repo: stdout, or throws with git's own message. */
export type Git = (args: string[]) => string;

export interface UpdateDeps {
  git: Git;
  out(line?: string): void;
  err(line: string): void;
  /** Asks yes or no; false when nobody can answer (not a terminal). */
  confirm(question: string): Promise<boolean>;
  interactive: boolean;
  yes: boolean;
  /** Runs the new scripts/check-node.mjs in a fresh process: true when this node can run the new version. */
  checkNode(): boolean;
  /** Runs the new scripts/install.mjs in a fresh process: its exit status. */
  install(run: InstallRun): number;
  restartService(): Promise<boolean>;
  runs(): { runs: InstallRun[]; restart: boolean; skipped?: string[] };
  /**
   * Marks an update whose new commits are in but whose installs have not all gone through (set
   * before the pull with the commit it pulls, cleared once done or undone): a rerun then has nothing
   * to pull, but must still run them, or the service stays on the old code. `get` gives the commit
   * of this clone's mark (another clone's is not this one's to finish).
   */
  pending: { get(): string | undefined; set(commit: string): void; clear(): void };
  /** How to run update again, for messages. */
  self: string;
}

const firstLine = (e: unknown) => String((e as { stderr?: unknown }).stderr || (e as Error).message || e).trim().split('\n')[0];

/** The update itself. Returns the exit code: 0 done or nothing to do, 1 stopped or failed. */
export async function runUpdate(d: UpdateDeps): Promise<number> {
  const stop = (...lines: string[]) => {
    for (const l of lines) d.err(l);
    return 1;
  };
  try {
    if (d.git(['rev-parse', '--is-inside-work-tree']).trim() !== 'true') throw new Error('not a work tree');
  } catch {
    return stop('✗ git으로 받은 폴더가 아니라 업데이트할 수 없습니다. 새 버전을 받아 설치 스크립트를 다시 실행하세요.');
  }
  let branch: string;
  try {
    branch = d.git(['symbolic-ref', '-q', '--short', 'HEAD']).trim();
  } catch {
    return stop('✗ 브랜치가 아닌 커밋을 꺼내 둔 상태(detached HEAD)라 업데이트하지 않았습니다.', '  main으로 돌아간 뒤 다시 실행하세요: git checkout main');
  }
  const changed = d.git(['status', '--porcelain', '--untracked-files=no']).trim();
  if (changed) {
    return stop('✗ 이 폴더의 파일을 고친 것이 있어 업데이트하지 않았습니다. 고친 내용을 덮어쓰지 않으려고 멈췄습니다.', ...changed.split('\n').slice(0, 10).map((l) => `  ${l}`), '  고친 것이 필요 없으면 git checkout -- . 으로 되돌린 뒤 다시 실행하세요.');
  }
  let upstream: string;
  try {
    upstream = d.git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
  } catch {
    return stop(`✗ ${branch} 브랜치가 따라가는 원격 브랜치가 없어 어디서 받을지 모릅니다.`, `  git branch --set-upstream-to=origin/main ${branch}`);
  }
  const old = d.git(['rev-parse', 'HEAD']).trim();
  const version = (rev: string) => {
    try {
      return String(JSON.parse(d.git(['show', `${rev}:package.json`])).version ?? '');
    } catch {
      return '';
    }
  };
  const from = version(old);
  /** Asks before changing anything: false when declined or nobody can answer (said why). */
  const proceed = async () => {
    if (d.yes) return true;
    if (!d.interactive) {
      stop('✗ 진행할지 물어볼 수 없습니다. 묻지 않고 진행하려면 --yes를 붙이세요.', `  ${d.self} --yes`);
      return false;
    }
    if (await d.confirm('진행할까요? [y/N] ')) return true;
    d.out('아무것도 바꾸지 않았습니다.');
    return false;
  };
  /** Every install of the plan, then the restart nobody else does: what an update ends with. */
  const finish = async (plan: ReturnType<UpdateDeps['runs']>, done: string) => {
    for (const run of plan.runs) {
      d.out();
      d.out(`── ${run.label}`);
      const status = d.install(run);
      if (status !== 0) {
        // pending stays set: a rerun runs the installs again instead of saying it is up to date.
        return stop(
          `✗ 설치 스크립트가 실패했습니다(${run.label}). 새 버전은 받아 두었습니다.`,
          '  위 오류를 고친 뒤 다시 실행하면 설치 스크립트를 다시 실행합니다. 이전 버전으로 되돌리지 마세요: 새 버전이 쓴 값 기억 파일을 읽지 못해 요청이 모두 차단될 수 있습니다.',
          `  ${d.self}`,
        );
      }
    }
    if (plan.restart && !(await d.restartService())) {
      return stop('✗ 새 코드로 프록시를 다시 시작하지 못했습니다. 직접 다시 시작하세요(docs/operations.md "프록시 다시 시작·멈추기").', `  ${d.self}`);
    }
    d.pending.clear();
    d.out();
    d.out(done);
    return 0;
  };
  const showPlan = (plan: ReturnType<UpdateDeps['runs']>, when: string) => {
    if (!plan.runs.length && plan.restart) d.out(`다시 설치할 프로필이 없어 ${when === '받은 뒤' ? '받은 뒤 ' : ''}상시 실행만 다시 시작합니다.`);
    else if (plan.runs.length) {
      d.out(`${when} 설치 스크립트를 다시 실행합니다: ${plan.runs.map((r) => r.label).join(', ')}`);
      if (plan.runs.some((r) => r.legacy)) {
        d.out('  이전 버전으로 설치한 프로필은 설치 옵션 기록이 없어 기본 옵션으로, 환경변수는 서비스에 넣은 값(서비스가 없으면 settings의 주소에 든 포트만)으로 다시 실행합니다. 설치할 때 --no-settings·--dev나 다른 환경변수를 붙였다면 끝난 뒤 그대로 직접 다시 실행하세요.');
      }
    } else d.out(`설치 기록이 없어 ${when === '받은 뒤' ? '받기만 합니다' : '할 것이 없습니다'}. npm start로 쓰고 있다면 다시 띄우세요.`);
    if (plan.skipped?.length) d.out(`  settings 파일이 없어 건너뜁니다(지운 프로필): ${plan.skipped.join(', ')}`);
  };
  // The last update pulled but did not get through its installs (one failed, or it was stopped):
  // they are owed while its commit is HEAD or under it (pulled further by hand). A commit not under
  // HEAD (stopped before the pull, undone by reset) owes nothing.
  const mark = d.pending.get();
  let owed = false;
  if (mark) {
    try {
      d.git(['merge-base', '--is-ancestor', mark, 'HEAD']);
      owed = true;
    } catch {
      d.pending.clear();
    }
  }
  /** Commits here that the upstream (as last fetched) does not have: the user's, not to be run over. */
  const ownCommits = () => {
    try {
      d.git(['merge-base', '--is-ancestor', 'HEAD', '@{u}']);
      return false;
    } catch {
      return true;
    }
  };
  const ownStop = () => stop(`✗ 이 폴더에 ${upstream}에 없는 커밋이 있어 업데이트하지 않았습니다. 그 커밋을 덮어쓰지 않으려고 멈췄습니다.`, `  직접 정리하세요: git log ${upstream}..HEAD`);
  /** Finishes the installs owed for what this clone has now, without pulling. */
  const resume = async (done: string) => {
    d.out(`받아 둔 버전${from ? `(${from})` : ''}의 설치를 마치지 못했습니다.`);
    // Stopped before its check, the version pulled may need a newer Node (not undone now: what was before is not known here).
    if (!d.checkNode()) return stop('✗ 받아 둔 버전은 이 Node로 실행할 수 없습니다. 위 안내대로 Node를 설치하고 설치 스크립트를 다시 실행하세요.');
    const plan = d.runs();
    showPlan(plan, '이어서');
    if (!(await proceed())) return d.interactive ? 0 : 1;
    return finish(plan, done);
  };
  const resumed = `업데이트를 마쳤습니다${from ? `: ${from}` : ''}.`;
  d.out(`새 버전을 확인합니다(${upstream}).`);
  try {
    d.git(['fetch', '--quiet']);
  } catch (e) {
    // What is owed needs no network: finished offline, newer commits wait for the next run.
    if (owed) {
      d.out(`새 버전을 확인하지 못했습니다: ${firstLine(e)}`);
      // Checked against the upstream as last fetched: offline is no reason to run over own commits.
      if (ownCommits()) return ownStop();
      return resume(`${resumed} 새 버전은 확인하지 못했습니다. 네트워크가 되면 ${d.self}를 다시 실행하세요.`);
    }
    return stop(`✗ 새 버전을 받지 못했습니다: ${firstLine(e)}`, '  네트워크를 확인한 뒤 다시 실행하세요.');
  }
  const next = d.git(['rev-parse', '@{u}']).trim();
  if (old === next) {
    if (owed) return resume(resumed);
    d.out(`이미 최신입니다${from ? ` (${from})` : ''}.`);
    return 0;
  }
  // Newer commits (a fix for what failed, say): pulled the usual way, whose installs cover what is owed.
  if (ownCommits()) return ownStop();
  const to = version(next);
  const count = d.git(['rev-list', '--count', 'HEAD..@{u}']).trim();
  d.out();
  d.out(`${from && to && from !== to ? `${from} → ${to}` : `${to || from || '새 커밋'}`} (커밋 ${count}개)`);
  let sections: Section[] = [];
  try {
    sections = newerSections(d.git(['show', '@{u}:CHANGELOG.md']), from || '0.0.0');
  } catch {
    /* no changelog to show */
  }
  const todos = sections.filter((s) => s.todo);
  if (todos.length) {
    d.out();
    d.out('업데이트할 때 할 일(CHANGELOG):');
    for (const s of todos) {
      d.out(`  [${s.version}]`);
      for (const l of s.todo!.split('\n')) d.out(`    ${l}`);
    }
  }
  const plan = d.runs();
  d.out();
  if (owed) d.out('받아 둔 버전의 설치를 마치지 못해, 새 버전을 받은 뒤 함께 설치합니다.');
  showPlan(plan, '받은 뒤');
  if (!(await proceed())) return d.interactive ? 0 : 1;
  // Before the pull: stopped anywhere after it (Ctrl-C included), a rerun finishes the installs.
  // Owed already, the mark stays at what this clone has: under HEAD before the pull and after it,
  // and after an undo by hand too.
  d.pending.set(owed ? old : next);
  try {
    d.git(['merge', '--ff-only', '--quiet', '@{u}']);
  } catch (e) {
    if (!owed) d.pending.clear();
    return stop(`✗ 받지 못했습니다: ${firstLine(e)}`, '  아무것도 바꾸지 않았습니다.');
  }
  if (!d.checkNode()) {
    try {
      d.git(['reset', '--keep', old]);
    } catch (e) {
      return stop(`✗ 새 버전은 이 Node로 실행할 수 없는데, 이전 버전으로 되돌리지 못했습니다: ${firstLine(e)}`, `  직접 되돌리세요: git reset --keep ${old}`);
    }
    const undone = [`✗ 새 버전은 이 Node로 실행할 수 없어 이전 버전${from ? `(${from})` : ''}으로 되돌렸습니다.`, `  위 안내대로 Node를 설치하고 설치 스크립트를 다시 실행한 뒤(trustbutmask 명령이 쓸 Node가 그때 정해집니다) ${d.self}를 다시 실행하세요.`];
    if (!owed) {
      d.pending.clear();
      return stop(...undone);
    }
    // The version this clone had still owes its installs: finished now, or no run online ever would.
    for (const l of undone) d.err(l);
    d.out();
    await resume(`받아 둔 버전${from ? `(${from})` : ''}의 설치를 마쳤습니다. 새 버전은 Node를 올린 뒤 받으세요.`);
    return 1;
  }
  return finish(plan, `업데이트했습니다${from && to && from !== to ? `: ${from} → ${to}` : ''}. 바뀐 점은 CHANGELOG.md에 있습니다.`);
}
