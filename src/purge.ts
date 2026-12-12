// What `node scripts/install.mjs uninstall --purge` deletes once the service and the settings are gone:
// everything the proxy kept on this machine. The key in the OS key store is src/keystore.ts deleteKey.
//
// The default state folder (~/.local/state/trustbutmask) is the proxy's own and goes whole: vault,
// stats, records, the inspector venv and the shadow model. A vault moved elsewhere
// (TRUSTBUTMASK_VAULT_FILE) may sit in a folder of the user's (~/vault.bin): there only names no one
// else would use go (OWN_NAMES, notices/exposed-*), never the folder. The common names the proxy also
// writes there (stats.json and the like, no values in them) may be the user's: listed as left, not
// deleted. The config file goes, its folder only when the default one is left empty (a shared include
// file the user put there stays). A symlink goes with what it points to: removing the link alone
// would leave the vault or the config where it really is.

import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { INSTALL_ENV_KEYS } from './switch.ts';

/** Next to a moved vault: the names only the proxy uses (src/keystore.ts, shadow-store.ts, held-store.ts, dashboard.ts). */
export const OWN_NAMES = ['vault.key', 'vault.dpapi', 'shadow.bin', 'held-files.json', 'dashboard.token', 'request.token'];
/** Also written there (dashboard.ts activity, stats, store.ts numbering), but under names a user's own file may have. */
export const COMMON_NAMES = ['activity.json', 'stats.json', 'numbering.json'];
/** hooks/notice.mjs: notices/exposed-<session id>, and its temporary file. */
const NOTICE = /^exposed-[A-Za-z0-9_-]+(?:\.\d+\.tmp)?$/;

export interface PurgeTarget {
  path: string;
  /** A folder removed with all it holds. */
  dir: boolean;
  /** A folder removed only when nothing is left in it. */
  ifEmpty?: boolean;
}

export interface PurgePaths {
  /** The default state folder (src/switch.ts recordDir). */
  stateDir: string;
  vaultPath: string;
  configPath: string;
  /** The default config path: only its folder is removed when emptied. */
  defaultConfigPath: string;
  /** The service log file, if the service kind writes one. */
  log?: string;
}

/** The temporary files a save leaves behind when it fails between write and rename: `<name>.tmp`, `<name>.<pid>.tmp`. */
const isTmpOf = (name: string, of: string) => name.startsWith(`${of}.`) && name.endsWith('.tmp');

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** Only what exists now. `left`: files the proxy wrote that are kept, as they may be the user's (above). */
export function purgeTargets(p: PurgePaths): { targets: PurgeTarget[]; left: string[] } {
  const targets: PurgeTarget[] = [];
  const push = (t: PurgeTarget) => {
    if (!targets.some((o) => o.path === t.path)) targets.push(t);
  };
  const add = (path: string, dir = false) => {
    let link = false;
    try {
      link = lstatSync(path).isSymbolicLink();
    } catch {
      return; // not there
    }
    if (!link) return push({ path, dir });
    try {
      const real = realpathSync(path);
      push({ path: real, dir: statSync(real).isDirectory() });
    } catch {
      /* dangling: the link alone */
    }
    push({ path, dir: false });
  };
  const state = resolve(p.stateDir);
  const vault = resolve(p.vaultPath);
  add(state, true);
  const left: string[] = [];
  // Inside the state folder it is gone with it.
  if (!vault.startsWith(`${state}/`)) {
    const dir = dirname(vault);
    const present = names(dir);
    add(vault);
    for (const n of OWN_NAMES) add(join(dir, n));
    for (const n of present) if ([basename(vault), ...OWN_NAMES].some((of) => isTmpOf(n, of))) add(join(dir, n));
    const notices = join(dir, 'notices');
    for (const n of names(notices)) if (NOTICE.test(n)) add(join(notices, n));
    if (existsSync(notices)) push({ path: notices, dir: false, ifEmpty: true });
    for (const n of present) if (COMMON_NAMES.some((of) => n === of || isTmpOf(n, of))) left.push(join(dir, n));
  }
  add(resolve(p.configPath));
  if (p.log) add(p.log);
  return { targets, left };
}

// ENV_KEYS: what install.mjs passes on to the service; a command run without them would act on the default vault, config and profile.
const ENV_KEYS = INSTALL_ENV_KEYS;

/** A word for sh: as it is when safe, else single-quoted; a path under home starts ~/ (the login name stays off the page), the rest quoted after it. */
function shellWord(s: string, home: string): string {
  const q = (t: string) => (/^[\w@%+=:,./-]+$/.test(t) ? t : `'${t.replaceAll("'", `'\\''`)}'`);
  return home && s.startsWith(`${home}/`) ? `~/${q(s.slice(home.length + 1))}` : q(s);
}

/**
 * The commands for the dashboard's 관리 tab, as this proxy runs: its repo's install.mjs, with the env
 * the service was given (server.ts passes its own). Copied, they remove what this proxy uses.
 * `cli`: the trustbutmask command runs this repo (src/cli-hint.ts), so that instead of the path.
 */
export function uninstallCommands(o: { repo: string; env: NodeJS.ProcessEnv; home: string; cli?: boolean }): { uninstall: string; purge: string } {
  const pre = ENV_KEYS.filter((k) => o.env[k]).map((k) => `${k}=${shellWord(o.env[k]!, o.home)} `).join('');
  const base = `${pre}${o.cli ? 'trustbutmask' : `node ${shellWord(join(o.repo, 'scripts', 'install.mjs'), o.home)}`} uninstall`;
  return { uninstall: base, purge: `${base} --purge` };
}

/** Removes them; returns the ones it could not, with why (an errno code, never file contents). */
export function purgeFiles(targets: PurgeTarget[], p: Pick<PurgePaths, 'configPath' | 'defaultConfigPath'>): { path: string; why: string }[] {
  const failed: { path: string; why: string }[] = [];
  for (const t of targets) {
    try {
      if (t.ifEmpty) {
        if (!names(t.path).length) rmdirSync(t.path);
        continue;
      }
      rmSync(t.path, { recursive: t.dir, force: true });
    } catch (err) {
      failed.push({ path: t.path, why: (err as NodeJS.ErrnoException).code ?? (err as Error).name });
    }
  }
  if (resolve(p.configPath) === resolve(p.defaultConfigPath)) {
    try {
      rmdirSync(dirname(resolve(p.defaultConfigPath))); // fails unless empty: what the user put there stays
    } catch {
      /* not empty or not there */
    }
  }
  return failed;
}
