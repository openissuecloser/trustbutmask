// What `node scripts/install.mjs uninstall --purge` deletes once the service and the settings are gone:
// everything the proxy kept on this machine. The key in the OS key store is src/keystore.ts deleteKey.
//
// The default state folder (~/.local/state/trustbutmask) is the proxy's own and goes whole: vault,
// stats, records, the inspector venv and the shadow model. A vault moved elsewhere
// (TRUSTBUTMASK_VAULT_FILE) may sit in a folder of the user's: there only the files the proxy writes
// next to it go (the names below), never the folder. The config file goes, its folder only when the
// default one is left empty (a shared include file the user put there stays).

import { existsSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

/** What the proxy writes next to the vault (src/keystore.ts, shadow-store.ts, dashboard.ts, stats, store.ts numbering, hooks/notice.mjs). */
export const BESIDE_VAULT = ['vault.key', 'vault.dpapi', 'shadow.bin', 'dashboard.token', 'activity.json', 'stats.json', 'numbering.json', 'notices'];

export interface PurgeTarget {
  path: string;
  /** A folder removed with all it holds. */
  dir: boolean;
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

/** Only what exists now. */
export function purgeTargets(p: PurgePaths): PurgeTarget[] {
  const out: PurgeTarget[] = [];
  const add = (path: string, dir = false) => {
    if (existsSync(path) && !out.some((t) => t.path === path)) out.push({ path, dir });
  };
  const state = resolve(p.stateDir);
  const vault = resolve(p.vaultPath);
  if (existsSync(state)) add(state, true);
  // Inside the state folder it is gone with it.
  if (!vault.startsWith(`${state}/`)) {
    const dir = dirname(vault);
    const names = [basename(vault), ...BESIDE_VAULT];
    add(vault);
    for (const n of BESIDE_VAULT) add(join(dir, n), n === 'notices');
    let present: string[] = [];
    try {
      present = readdirSync(dir);
    } catch {
      /* no folder */
    }
    for (const n of present) if (names.some((of) => isTmpOf(n, of))) add(join(dir, n));
  }
  add(resolve(p.configPath));
  if (p.log) add(p.log);
  return out;
}

/** What install.mjs passes on to the service (its ENV_KEYS): a command run without them would act on the default vault, config and profile. */
const ENV_KEYS = ['TRUSTBUTMASK_CONFIG', 'TRUSTBUTMASK_PORT', 'TRUSTBUTMASK_VAULT_FILE', 'TRUSTBUTMASK_VAULT', 'CLAUDE_CONFIG_DIR'];

/** A word for sh: as it is when safe, else single-quoted; a path under home starts ~/ (the login name stays off the page), the rest quoted after it. */
function shellWord(s: string, home: string): string {
  const q = (t: string) => (/^[\w@%+=:,./-]+$/.test(t) ? t : `'${t.replaceAll("'", `'\\''`)}'`);
  return home && s.startsWith(`${home}/`) ? `~/${q(s.slice(home.length + 1))}` : q(s);
}

/**
 * The commands for the dashboard's 관리 tab, as this proxy runs: its repo's install.mjs, with the env
 * the service was given (server.ts passes its own). Copied, they remove what this proxy uses.
 */
export function uninstallCommands(o: { repo: string; env: NodeJS.ProcessEnv; home: string }): { uninstall: string; purge: string } {
  const pre = ENV_KEYS.filter((k) => o.env[k]).map((k) => `${k}=${shellWord(o.env[k]!, o.home)} `).join('');
  const base = `${pre}node ${shellWord(join(o.repo, 'scripts', 'install.mjs'), o.home)} uninstall`;
  return { uninstall: base, purge: `${base} --purge` };
}

/** Removes them; returns the ones it could not, with why (an errno code, never file contents). */
export function purgeFiles(targets: PurgeTarget[], p: Pick<PurgePaths, 'configPath' | 'defaultConfigPath'>): { path: string; why: string }[] {
  const failed: { path: string; why: string }[] = [];
  for (const t of targets) {
    try {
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
