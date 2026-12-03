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
// does not count it as still pointing at the proxy, and the hook can tell "off" from "broken".
// The switch acts on every installed profile at once: one service, one state.

import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { linkTarget } from './settings.ts';

export const recordDir = (home: string): string => join(home, '.local', 'state', 'trustbutmask');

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
}

const realDir = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

const paths = (dir: string, tag: string, settings: string): Profile => ({
  settings,
  marker: join(dir, `installed-base-url${tag}`),
  off: join(dir, `installed-off${tag}`),
  profile: tag ? join(dir, `installed-settings${tag}`) : undefined,
  harden: join(dir, `installed-harden${tag}.json`),
});

/**
 * The profile of a CLAUDE_CONFIG_DIR (undefined: the default folder). The default folder keeps the
 * plain record names, also when CLAUDE_CONFIG_DIR names it (a trailing slash, a symlink): otherwise
 * the records an earlier install left would not be found. Others get a hash of the folder's real
 * path (not settings.json's: that file may be a dotfiles symlink).
 */
export function profileFor(configDir: string | undefined, home: string): Profile {
  const defaultDir = join(home, '.claude');
  const tag = !configDir || realDir(configDir) === realDir(defaultDir) ? '' : `-${createHash('sha256').update(realDir(configDir)).digest('hex').slice(0, 12)}`;
  return paths(recordDir(home), tag, join(configDir || defaultDir, 'settings.json'));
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

/** Whether a switched-off record exists for any profile (the session-status hook has its own copy). */
export function anyOff(home: string): boolean {
  try {
    return readdirSync(recordDir(home)).some((n) => n === 'installed-off' || n.startsWith('installed-off-'));
  } catch {
    return false;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** settings.json as an object ({} when there is none). Throws when it is not one, or its env is not. */
export function readSettingsFile(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const s: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isObject(s)) throw new Error('not a JSON object');
  if (s.env != null && !isObject(s.env)) throw new Error('env is not an object');
  return s;
}

/**
 * Writes settings.json whole: a temporary file renamed over it, since Claude Code reads it at any
 * time and a write cut short would leave it broken. Into a symlink's target (dotfiles), keeping the
 * file's own mode.
 */
export function writeSettingsFile(path: string, s: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const target = linkTarget(path);
  const tmp = `${target}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(s, null, 2)}\n`, { mode: 0o600 });
  try {
    if (existsSync(target)) chmodSync(tmp, statSync(target).mode & 0o777); // the umask would cut a mode given at creation
    else chmodSync(tmp, 0o644);
    renameSync(tmp, target);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * on: settings has the URL install wrote. off: it has none (switched off, or taken out by hand).
 * other: another URL there, which the switch leaves alone. unreadable: not a settings object.
 */
export type ProfileState = 'on' | 'off' | 'other' | 'unreadable';

export interface SwitchStatus {
  /** none: nothing installed (or every profile other/unreadable). mixed: some on, some off. */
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

function stateOf(p: Profile): ProfileState {
  const url = readText(p.marker);
  let s: Record<string, unknown>;
  try {
    s = readSettingsFile(p.settings);
  } catch {
    return 'unreadable';
  }
  const base = isObject(s.env) ? s.env.ANTHROPIC_BASE_URL : undefined;
  if (base === undefined) return 'off';
  return url !== undefined && base === url ? 'on' : 'other';
}

function summary(profiles: Profile[]): SwitchStatus {
  const list = profiles.map((p) => ({ settings: p.settings, state: stateOf(p) }));
  const on = list.filter((p) => p.state === 'on').length;
  const off = list.filter((p) => p.state === 'off').length;
  const state = on && off ? 'mixed' : on ? 'on' : off ? 'off' : 'none';
  const since = state === 'on' ? undefined : profiles.map((p) => readText(p.off)).filter((t) => t !== undefined).sort()[0];
  return { state, since, profiles: list };
}

export function switchStatus(home: string): SwitchStatus {
  return summary(installedProfiles(home));
}

/**
 * Turns every installed profile on or off. A profile with another URL, or a settings file that is
 * not an object, is left as it is (its state says so). Throws on the first write that fails; the
 * profiles before it are already switched.
 */
export function setSwitch(home: string, on: boolean, now = new Date()): SwitchStatus {
  const profiles = installedProfiles(home);
  for (const p of profiles) {
    const url = readText(p.marker);
    if (url === undefined) continue;
    let s: Record<string, unknown>;
    try {
      s = readSettingsFile(p.settings);
    } catch {
      continue;
    }
    const env = isObject(s.env) ? s.env : undefined;
    const base = env?.ANTHROPIC_BASE_URL;
    if (on) {
      if (base === undefined) {
        s.env = { ...env, ANTHROPIC_BASE_URL: url };
        writeSettingsFile(p.settings, s);
      }
      // Also when it was on already (put back by hand): the record would say off.
      if (base === undefined || base === url) rmSync(p.off, { force: true });
    } else if (base === url || base === undefined) {
      if (env && base === url) {
        delete env.ANTHROPIC_BASE_URL;
        if (!Object.keys(env).length) delete s.env;
        writeSettingsFile(p.settings, s);
      }
      // After the settings: a record without them would claim an off that never happened.
      if (!existsSync(p.off)) {
        mkdirSync(dirname(p.off), { recursive: true });
        writeFileSync(p.off, `${now.toISOString()}\n`);
      }
    }
  }
  return summary(profiles);
}
