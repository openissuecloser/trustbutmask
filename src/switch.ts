// Masking on and off without uninstalling: the switch takes the proxy's ANTHROPIC_BASE_URL out of
// Claude Code's settings.json and puts it back. The proxy itself never passes a request through
// unmasked: off, Claude Code simply does not send to it.
//
// Why there and not a pass-through mode in the proxy: an open session holds its whole conversation
// with the values restored, so a proxy that stopped masking would send all of it at the next turn.
// Claude Code (2.1.x, measured) applies a changed or added env key of settings.json to an open
// session at once, but keeps a removed one: off reaches new sessions only, on reaches open ones
// too. Both err on the masking side. Not a documented guarantee, so turning off still asks for the
// open sessions to be restarted. A session resumed while off sends its earlier turns unmasked: the
// session-status hook says so before the first prompt.
//
// The records are install.mjs's (one set per CLAUDE_CONFIG_DIR profile): installed-base-url holds
// the URL it wrote, installed-settings-<tag> which settings file a non-default profile is.
// installed-off<tag> marks a profile switched off, so a rerun of install keeps it off, uninstall
// names it apart, and the hook can tell "off" from "broken" for that profile.
// The switch acts on every installed profile at once: one service, one state.

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { linkTarget } from './settings.ts';
import { proxyBypass, recordTag } from '../hooks/session-status.mjs';
import { isOurHook } from '../scripts/hook-command.mjs';
import { shellArg } from '../scripts/term.mjs';
import { holdsToken, readRequestToken, requestTokenPath, withoutTokenLine, withTokenLine } from './request-token.ts';

export const recordDir = (home: string): string => join(home, '.local', 'state', 'trustbutmask');
/**
 * Makes the state folder (with any missing parent) the user's alone, like store.ts does for the vault:
 * it holds the install records, the vault, its tokens and the inspector. Every writer into it creates
 * it through this, so whichever runs first (install, update, connect, inspector-setup) sets the mode.
 */
export function makeStateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

/**
 * Narrows a state folder an older version made with the umask's mode (often 0755: any local account
 * could list it and read the install records). False when it could not (not the owner, say).
 */
export function narrowStateDir(dir: string): boolean {
  let mode: number;
  try {
    mode = statSync(dir).mode;
  } catch {
    return true; // not there: made 0700 when first written
  }
  if ((mode & 0o077) === 0) return true;
  try {
    chmodSync(dir, 0o700);
    return true;
  } catch {
    return false;
  }
}

/** An update that pulled but has not finished its installs (scripts/update.ts, src/update.ts `pending`). */
export const updatePendingPath = (home: string): string => join(recordDir(home), 'update-pending');

/**
 * The env vars scripts/install.mjs passes on to the service and the hooks: a command run without them
 * acts on the default vault, config and profile (src/purge.ts), and `trustbutmask update` runs install
 * again with them (src/update.ts).
 */
export const INSTALL_ENV_KEYS = ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT_FILE', 'TRUSTBUTMASK_VAULT', 'CLAUDE_CONFIG_DIR'] as const;

/** One profile's settings file and install records. */
export interface Profile {
  settings: string;
  /** The URL install wrote. */
  marker: string;
  /** Present while switched off. */
  off: string;
  /** Which settings file the records belong to (non-default profiles only). */
  profile?: string;
  harden: string;
  /** The permissions.deny rules every install writes (scripts/install.mjs guardRules). */
  guard: string;
  /** How install last ran for this profile (env, flags), so `trustbutmask update` can run it the same way (src/update.ts). */
  run: string;
}

const paths = (dir: string, tag: string, settings: string): Profile => ({
  settings,
  marker: join(dir, `installed-base-url${tag}`),
  off: join(dir, `installed-off${tag}`),
  profile: tag ? join(dir, `installed-settings${tag}`) : undefined,
  harden: join(dir, `installed-harden${tag}.json`),
  guard: join(dir, `installed-guard${tag}.json`),
  run: join(dir, `installed-run${tag}.json`),
});

const FLAGS = new Set(['--no-service', '--no-settings', '--dev', '--harden']);

/** An installed-run record (scripts/install.mjs recordRun): its env (INSTALL_ENV_KEYS only) and install flags. */
export function readRun(path: string): { env: Record<string, string>; args: string[] } | undefined {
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

/**
 * The install command that redoes one profile as it was installed (`install` runs install.mjs): the
 * env and flags of its installed-run record. A rerun without them adds a service the profile was
 * installed without (--no-service), guards this repo folder again (--dev), or moves the service to
 * the default vault and port. Without a record (installed by a version before it): `fallback` env
 * (the profile's CLAUDE_CONFIG_DIR at least), and `recorded` false for the caller to say the flags
 * and env are the user's to repeat. A record naming another folder than its file name's tag (copied
 * or renamed by hand) counts as none, as in src/update.ts installRuns. `omit`: env keys the caller
 * asks the user to give anew (the port, when that is what has to change).
 */
export function rerunCommand(p: Profile, install: string, home: string, o: { fallback?: Record<string, string>; omit?: string[] } = {}): { cmd: string; recorded: boolean } {
  const read = readRun(p.run);
  const run = read && profileFor(read.env.CLAUDE_CONFIG_DIR, home).run === p.run ? read : undefined;
  const env = run?.env ?? { ...o.fallback, ...(p.profile ? { CLAUDE_CONFIG_DIR: dirname(p.settings) } : {}) };
  const words = Object.entries(env).filter(([k]) => !o.omit?.includes(k));
  const cmd = [...words.map(([k, v]) => `${k}=${shellArg(v)}`), install, ...(run?.args ?? [])].join(' ');
  return { cmd, recorded: run !== undefined };
}

/** The record tag of a CLAUDE_CONFIG_DIR ('' for the default folder): hooks/session-status.mjs recordTag. */
export { recordTag };

export function profileFor(configDir: string | undefined, home: string): Profile {
  return paths(recordDir(home), recordTag(configDir, home), join(configDir || join(home, '.claude'), 'settings.json'));
}

/**
 * Renames the records an older install left under the tag it gave a CLAUDE_CONFIG_DIR that did not
 * exist yet: the hash of the path as given, not of its real path, so once install had made the folder
 * (under a symlink such as macOS /tmp) uninstall, the switch and update looked for other names.
 * Only that first install wrote the old names (a rerun found the folder), so where both exist the
 * right name holds the newer record and the old one goes. The guard and --harden records are merged
 * instead: a rerun did not count as its own what the first install had put in, so only the old record
 * names it. Returns whether anything changed.
 */
export function adoptOldRecords(configDir: string | undefined, home: string): boolean {
  const tag = recordTag(configDir, home);
  if (!configDir || !tag) return false;
  const old = `-${createHash('sha256').update(resolve(configDir)).digest('hex').slice(0, 12)}`;
  if (old === tag) return false;
  const dir = recordDir(home);
  const from = paths(dir, old, '');
  const to = paths(dir, tag, '');
  let changed = false;
  for (const k of ['marker', 'off', 'profile', 'harden', 'guard', 'run'] as const) {
    const src = from[k]!;
    const dst = to[k]!;
    if (!existsSync(src)) continue;
    // A URL record the settings file still holds stays, whichever name it is under: the switch puts back
    // what one names (after a port change the two differ), and uninstall takes out only a recorded URL.
    if (!existsSync(dst) || (k === 'marker' && holdsUrl(configDir, src) && !holdsUrl(configDir, dst))) renameSync(src, dst);
    else {
      if (k === 'harden' || k === 'guard') writeFileSync(dst, `${JSON.stringify(mergeRecords(readJson(src), readJson(dst)))}\n`);
      rmSync(src, { force: true });
    }
    changed = true;
  }
  return changed;
}

const readJson = (p: string): unknown => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
};
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether the folder's settings.json has the URL this record holds as its ANTHROPIC_BASE_URL. */
function holdsUrl(configDir: string, marker: string): boolean {
  const s = readJson(join(configDir, 'settings.json'));
  const url = isRecord(s) && isRecord(s.env) ? s.env.ANTHROPIC_BASE_URL : undefined;
  try {
    return typeof url === 'string' && readFileSync(marker, 'utf8').trim() === url;
  } catch {
    return false;
  }
}

/** Two guard or --harden records of one folder as one: lists joined, objects merged (the newer wins), "created" flags if either. */
function mergeRecords(older: unknown, newer: unknown): unknown {
  if (!isRecord(older)) return newer;
  if (!isRecord(newer)) return older;
  const out: Record<string, unknown> = { ...older, ...newer };
  for (const [k, a] of Object.entries(older)) {
    const b = newer[k];
    if (Array.isArray(a) && Array.isArray(b)) out[k] = [...b, ...a.filter((x) => !b.includes(x))];
    else if (isRecord(a) && isRecord(b)) out[k] = { ...a, ...b };
    else if (typeof a === 'boolean' && typeof b === 'boolean') out[k] = a || b;
  }
  return out;
}

/** Every profile install set up (its URL recorded). */
export function installedProfiles(home: string): Profile[] {
  const dir = recordDir(home);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: Profile[] = [];
  if (names.includes('installed-base-url')) out.push(profileFor(undefined, home));
  for (const n of names) {
    if (!n.startsWith('installed-settings-')) continue;
    const tag = n.slice('installed-settings'.length);
    let settings: string;
    try {
      settings = readFileSync(join(dir, n), 'utf8').trim();
    } catch {
      continue;
    }
    if (settings && names.includes(`installed-base-url${tag}`)) out.push(paths(dir, tag, settings));
  }
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A settings file holding the request token, left as it was (nothing to change), made the user's alone: one from before (install kept the mode then) or widened by hand. */
export function guardTokenFile(path: string, s: unknown): void {
  if (!holdsToken(s)) return;
  const target = linkTarget(path);
  const mode = statSync(target).mode & 0o777;
  if (mode & 0o077) chmodSync(target, (mode & 0o700) | 0o600);
}

/**
 * Writes settings.json whole: a temporary file renamed over it, since Claude Code reads it at any
 * time and a write cut short would leave it broken. Into a symlink's target (dotfiles), keeping the
 * file's own mode, except that one holding the request token is made the user's alone: anyone who
 * can read it could send requests as Claude Code (on macOS every local account is in the home
 * folder's group; Linux homes are often world-readable).
 */
export function writeSettingsFile(path: string, s: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const target = linkTarget(path);
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  try {
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644;
    chmodSync(tmp, holdsToken(s) ? (mode & 0o700) | 0o600 : mode); // the umask would cut a mode given at creation
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * on: settings has the URL install wrote. off: it has none (switched off, or taken out by hand) and
 * still holds install's label-guard hook. Left alone, and said so: other (another URL there),
 * nohooks (no URL and no hook: a pre-install copy or a dotfiles sync put back; on would send through
 * the proxy with tool inputs unguarded, so install has to run again), gone (the settings file was
 * deleted without an uninstall; on must not create it), unreadable (not a settings object).
 */
export type ProfileState = 'on' | 'off' | 'other' | 'nohooks' | 'gone' | 'unreadable';

export interface SwitchStatus {
  /** none: nothing installed (or every profile left alone). mixed: some on, some off. */
  state: 'on' | 'off' | 'mixed' | 'none';
  /** When it was switched off (the earliest record), for "off since". */
  since?: string;
  profiles: { settings: string; state: ProfileState }[];
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether install's PreToolUse hook is in these settings (the restore policy needs it). Judged as
 * install judges it: the user's own hook that only shares the file name (my-label-guard.mjs) stays
 * through an install and is in settings.json.bak, and a copy of that put back has no hook of ours.
 */
function hasGuard(s: Record<string, unknown>): boolean {
  const pre = isObject(s.hooks) ? s.hooks.PreToolUse : undefined;
  return Array.isArray(pre) && pre.some((e) => isObject(e) && Array.isArray(e.hooks) && e.hooks.some((h: unknown) => isObject(h) && isOurHook(h.command, ['label-guard.mjs'])));
}

interface Look {
  state: ProfileState;
  url?: string;
  raw?: string;
  s?: Record<string, unknown>;
}

function look(p: Profile): Look {
  const url = readText(p.marker);
  if (!existsSync(p.settings)) return { state: 'gone' };
  let raw: string;
  let s: Record<string, unknown>;
  try {
    raw = readFileSync(p.settings, 'utf8');
    const v: unknown = JSON.parse(raw);
    if (!isObject(v) || (v.env != null && !isObject(v.env))) return { state: 'unreadable' };
    s = v;
  } catch {
    return { state: 'unreadable' };
  }
  const base = isObject(s.env) ? s.env.ANTHROPIC_BASE_URL : undefined;
  const state: ProfileState = base === undefined ? (hasGuard(s) ? 'off' : 'nohooks') : url !== undefined && base === url ? 'on' : 'other';
  return { state, url, raw, s };
}

function summary(profiles: Profile[]): SwitchStatus {
  const list = profiles.map((p) => ({ settings: p.settings, state: look(p).state }));
  // An off record next to settings that are on (the URL put back by hand, a crash between the record
  // and the settings write) goes: kept, it would turn a later real red line into "off on purpose".
  // Racing an off in another process can only drop a fresh record, which errs the same safe way
  // (red line, install puts the URL back).
  list.forEach((p, i) => p.state === 'on' && rmSync(profiles[i].off, { force: true }));
  // Switched off and since changed by hand (hooks gone, another URL): still not going through the
  // proxy by the user's choice, so still off on the page, though on leaves it alone (its state says why).
  const isOff = list.map((p, i) => p.state === 'off' || (p.state !== 'on' && p.state !== 'gone' && existsSync(profiles[i].off)));
  const on = list.filter((p) => p.state === 'on').length;
  const off = isOff.filter(Boolean).length;
  const state = on && off ? 'mixed' : on ? 'on' : off ? 'off' : 'none';
  const since = off ? profiles.filter((_, i) => isOff[i]).map((p) => readText(p.off)?.split('\n')[0]).filter((t) => t !== undefined).sort()[0] : undefined;
  return { state, since, profiles: list };
}

export function switchStatus(home: string): SwitchStatus {
  return summary(installedProfiles(home));
}

/** A connected profile whose requests a proxy variable sends to that proxy instead (unmasked, in plain HTTP). */
export interface ProxyRisk {
  settings: string;
  /** The variable (hooks/session-status.mjs proxyBypass). */
  via: string;
  /** NO_PROXY or no_proxy when settings env has one: that is the list to edit (it replaces the shell's). */
  inSettings?: string;
  host: string;
}

/**
 * Connected profiles a proxy variable would take off the proxy, judged with `env` (the shell running
 * this) under each profile's settings env, as Claude Code merges them. Only for a command run from the
 * user's shell: the service's environment says nothing of the one Claude Code starts from.
 */
export function proxyRisks(home: string, env: Record<string, string | undefined> = process.env): ProxyRisk[] {
  const out: ProxyRisk[] = [];
  for (const p of installedProfiles(home)) {
    const r = look(p);
    if (r.state !== 'on' || !r.s || r.url === undefined) continue;
    let url: URL;
    try {
      url = new URL(r.url);
    } catch {
      continue;
    }
    const strings = Object.fromEntries(Object.entries(isObject(r.s.env) ? r.s.env : {}).filter(([, v]) => typeof v === 'string'));
    const via: string | undefined = proxyBypass({ ...env, ...strings }, url);
    if (via) out.push({ settings: p.settings, via, inSettings: ['NO_PROXY', 'no_proxy'].find((k) => strings[k] !== undefined), host: url.hostname });
  }
  return out;
}

/** A settings file kept changing under the switch (something writing it in a loop): try again later. */
export class SwitchConflict extends Error {
  constructor(path: string) {
    super(`${path} kept changing while it was being switched`);
    this.name = 'SwitchConflict';
  }
}

/** Writes the settings unless the file changed since `raw` was read (Claude Code saving a permission meanwhile): false then, to read again. */
function writeIfSame(path: string, raw: string, s: Record<string, unknown>): boolean {
  if (readText(path) !== raw.trim()) return false;
  writeSettingsFile(path, s);
  return true;
}

/** The request token install made for this profile: next to the vault its run record names (src/request-token.ts). */
function profileToken(p: Profile, home: string): string | undefined {
  const vault = readRun(p.run)?.env.TRUSTBUTMASK_VAULT_FILE ?? join(recordDir(home), 'vault.bin');
  return readRequestToken(requestTokenPath(vault));
}

/** The off record's second line: the request token line was there when it was switched off. */
const OFF_TOKEN = 'token';

/**
 * One profile switched; false when its settings changed under it (read again). The request token
 * line goes out and comes back with the address: off, Claude Code would send it to Anthropic. It
 * comes back only where it went out (the off record says so): install leaves it out where the shell
 * holds ANTHROPIC_CUSTOM_HEADERS, which a settings value would replace. Without a token file
 * connecting puts back the address alone.
 */
function switchOne(p: Profile, on: boolean, now: Date, home: string): boolean {
  const r = look(p);
  if (!r.s || r.raw === undefined || r.url === undefined) return true;
  const s = r.s;
  const env = isObject(s.env) ? s.env : {};
  if (on) {
    if (r.state === 'off') {
      const token = readText(p.off)?.split('\n')[1] === OFF_TOKEN ? profileToken(p, home) : undefined;
      const headers = token === undefined ? undefined : withTokenLine(env.ANTHROPIC_CUSTOM_HEADERS, token);
      s.env = { ...env, ANTHROPIC_BASE_URL: r.url, ...(headers !== undefined && { ANTHROPIC_CUSTOM_HEADERS: headers }) };
      if (!writeIfSame(p.settings, r.raw, s)) return false;
    }
    // Also when it was on already (put back by hand): the record would say off.
    if (r.state === 'off' || r.state === 'on') rmSync(p.off, { force: true });
    return true;
  }
  if (r.state !== 'on' && r.state !== 'off') return true;
  // The record first: settings off without it would read as broken (the hook's red line) and an
  // install rerun would put the URL back. A settings write that does not happen takes it out again.
  // Rewritten when on: one left from before (put back by hand) is stale, and says nothing of the token.
  const had = existsSync(p.off);
  const headers = withoutTokenLine(env.ANTHROPIC_CUSTOM_HEADERS);
  if (!had || r.state === 'on') {
    makeStateDir(dirname(p.off));
    writeFileSync(p.off, `${now.toISOString()}\n${r.state === 'on' && headers !== env.ANTHROPIC_CUSTOM_HEADERS ? `${OFF_TOKEN}\n` : ''}`);
  }
  if (r.state === 'off') return true;
  delete env.ANTHROPIC_BASE_URL;
  if (headers === undefined) delete env.ANTHROPIC_CUSTOM_HEADERS;
  else env.ANTHROPIC_CUSTOM_HEADERS = headers;
  if (Object.keys(env).length) s.env = env;
  else delete s.env;
  let wrote = false;
  try {
    wrote = writeIfSame(p.settings, r.raw, s);
  } finally {
    if (!wrote) rmSync(p.off, { force: true });
  }
  return wrote;
}

/**
 * Turns every installed profile on or off. Profiles in another state are left as they are (their
 * state says so). Throws on the first write that fails; the profiles before it are already switched.
 */
export function setSwitch(home: string, on: boolean, now = new Date()): SwitchStatus {
  const profiles = installedProfiles(home);
  for (const p of profiles) {
    let tries = 0;
    while (!switchOne(p, on, now, home)) {
      if (++tries >= 5) throw new SwitchConflict(p.settings);
    }
  }
  return summary(profiles);
}
