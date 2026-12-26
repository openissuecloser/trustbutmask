// Config file loading and checks, shared by the server and the scripts (install,
// dashboard) so they agree on what is valid and on the port. No side effects on import.

import { lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, jsonErrorText } from './error-text.ts';
import { checkEntries, type Pattern } from './patterns.ts';
import { Detector } from './detect.ts';
import { checkSlowEntries } from './slow-regex.ts';
import { checkBroadAllow } from './broad-allow.ts';
import { isSkippable, SKIPPABLE } from './protect.ts';
import { t } from '../hooks/i18n.mjs';

export interface Config {
  port?: number;
  upstream?: string;
  dictionary?: Pattern[];
  allow?: Pattern[];
  domains?: string[];
  ipRanges?: unknown; // no longer used: every specific IP is masked
  allowBinary?: boolean;
  binaryCleanFail?: 'send' | 'block'; // allowBinary: a file whose metadata could not be cleaned is sent as it is, or blocked
  // allowBinary: the text inside images/PDFs (src/inspect.ts, default strip), and what an image showing values gets (redact:
  // src/redact.ts). Off or not is read at startup; the dashboard switches strip, block and redact while running (proxy.ts modeOf).
  inspectBinary?: 'off' | 'strip' | 'block' | 'redact';
  inspectPdf?: 'strip' | 'block'; // a PDF showing values (pdfMode: as inspectBinary when left out, a PDF cannot be covered); switched while running too
  inspectFail?: 'send' | 'block'; // a file inspection could not read (default block)
  learn?: string[]; // files to learn values from ahead of time (src/learn.ts)
  learnCredentials?: boolean; // also the well-known credential files in the home folder (learn.ts CREDENTIAL_FILES)
  learnProjects?: boolean; // also .env, .env.*, .envrc, .dev.vars, tfvars and Rails keys (not samples) of each project Claude Code lists (learn.ts)
  include?: string[]; // shared files whose dictionary, domains and allow are added (readTeamFiles)
  shadowMode?: boolean; // shadow mode (docs/model-shadow.md): the detection model watches what went out; the dashboard turns it on and off (src/shadow-slot.ts)
  skipKinds?: string[]; // kinds not protected (src/protect.ts SKIPPABLE): not masked, no file left out or request refused for them
  requireRequestToken?: boolean; // false: requests without the request token are let through, only counted (src/request-token.ts). File and restart only
}

export const CONFIG_KEYS: ReadonlySet<string> = new Set(['port', 'upstream', 'dictionary', 'allow', 'domains', 'allowBinary', 'binaryCleanFail', 'inspectBinary', 'inspectPdf', 'inspectFail', 'learn', 'learnCredentials', 'learnProjects', 'include', 'shadowMode', 'skipKinds', 'requireRequestToken', 'ipRanges']);

export const defaultConfigPath = (): string => join(homedir(), '.config', 'trustbutmask', 'config.json');
/** Where the vault lives without TRUSTBUTMASK_VAULT_FILE (hooks/label-guard.mjs keeps its own copy: a hook cannot import .ts). */
export const defaultVaultPath = (): string => join(homedir(), '.local', 'state', 'trustbutmask', 'vault.bin');
/** The inspector's Python venv (npm run inspector-setup), unless TRUSTBUTMASK_INSPECTOR_PYTHON names another python. */
export const defaultInspectorVenv = (): string => join(homedir(), '.local', 'state', 'trustbutmask', 'inspector');

/**
 * What a PDF showing values gets: the file's inspectPdf, else as images get it, but left out where an
 * image would be covered (a PDF can hold text and form values apart from what it shows: painting hides nothing).
 */
export const pdfMode = (c: Pick<Config, 'inspectBinary' | 'inspectPdf'>): 'strip' | 'block' => c.inspectPdf ?? (c.inspectBinary === 'block' ? 'block' : 'strip');

const validPort = (p: unknown) => Number.isInteger(p) && (p as number) >= 1 && (p as number) <= 65535;

/**
 * Wrong types fail at startup: "allowBinary": "false" is truthy and would send images
 * uninspected, and a typo ("dictonary") would start without the dictionary and leak its terms.
 */
export function checkConfig(c: unknown, path: string): Config {
  const bad = (msg: string) => new ConfigError(path ? `${path}: ${msg}` : msg);
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad(t('config.notObject'));
  const o = c as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !CONFIG_KEYS.has(k));
  if (unknown.length) throw bad(t('config.unknownKeys', unknown.map((k) => JSON.stringify(k)), [...CONFIG_KEYS]));
  const is = (k: string, type: string) => o[k] === undefined || typeof o[k] === type;
  if (o.port !== undefined && !validPort(o.port)) throw bad(t('config.port'));
  if (!is('upstream', 'string')) throw bad(t('config.upstream'));
  if (!is('allowBinary', 'boolean')) throw bad(t('config.boolean', 'allowBinary'));
  if (o.binaryCleanFail !== undefined && o.binaryCleanFail !== 'send' && o.binaryCleanFail !== 'block') throw bad(t('config.sendOrBlock', 'binaryCleanFail'));
  if (o.inspectBinary !== undefined && !['off', 'strip', 'block', 'redact'].includes(o.inspectBinary as string)) throw bad(t('config.inspectBinary'));
  if (o.inspectPdf !== undefined && o.inspectPdf !== 'strip' && o.inspectPdf !== 'block') throw bad(t('config.inspectPdf'));
  if (o.inspectFail !== undefined && o.inspectFail !== 'send' && o.inspectFail !== 'block') throw bad(t('config.sendOrBlock', 'inspectFail'));
  if (!is('learnCredentials', 'boolean')) throw bad(t('config.boolean', 'learnCredentials'));
  if (!is('learnProjects', 'boolean')) throw bad(t('config.boolean', 'learnProjects'));
  if (!is('shadowMode', 'boolean')) throw bad(t('config.boolean', 'shadowMode'));
  if (o.skipKinds !== undefined) {
    if (!Array.isArray(o.skipKinds)) throw bad(t('config.notArray', 'skipKinds'));
    // Not a kind it cannot leave out (LITERAL, the user's own lists, this computer's names): a typo
    // or a guess would otherwise protect what the user meant to open, or open what they cannot see.
    const wrong = (o.skipKinds as unknown[]).find((k) => !isSkippable(k));
    if (wrong !== undefined) throw bad(t('config.skipKinds', JSON.stringify(wrong), SKIPPABLE));
  }
  if (!is('requireRequestToken', 'boolean')) throw bad(t('config.boolean', 'requireRequestToken'));
  for (const k of ['dictionary', 'allow', 'domains']) if (o[k] !== undefined && !Array.isArray(o[k])) throw bad(t('config.notArray', k));
  if (o.domains !== undefined && !(o.domains as unknown[]).every((d) => typeof d === 'string')) throw bad(t('config.domainsItems'));
  // Absolute or ~/ only: the service runs with no useful working directory.
  for (const k of ['learn', 'include']) {
    if (o[k] === undefined) continue;
    if (!Array.isArray(o[k])) throw bad(t('config.notArray', k));
    const badPath = (o[k] as unknown[]).find((p) => typeof p !== 'string' || !/^(?:\/|~\/)./.test(p));
    if (badPath !== undefined) throw bad(t('config.notPath', k, JSON.stringify(badPath)));
  }

  try {
    // A regex that grows much faster than its input would hold the proxy on one long string (slow-regex.ts).
    checkSlowEntries(checkEntries(o.dictionary, 'dictionary'), 'dictionary');
    checkSlowEntries(checkEntries(o.allow, 'allow'), 'allow');
    // After the slow check: an allow regex exempting many kinds at once (broad-allow.ts).
    checkBroadAllow(o.allow as Pattern[] | undefined);
  } catch (err) {
    throw bad((err as Error).message);
  }
  return o as Config;
}

/** Missing file = defaults. Unreadable, malformed or invalid = throws with the path. */
export function readConfig(path: string = defaultConfigPath()): Config {
  if (missing(path)) return {};
  return checkConfig(readJson(path, path), path);
}

/**
 * Whether nothing is at the path: no file and no link. A link whose target is gone (a dotfiles or
 * synced folder not there yet) and a folder that cannot be entered are not "missing": existsSync is
 * false for those too, and the proxy then started on the defaults, without the user's terms and
 * domains and without a word. Those throw, as an unreadable file does.
 */
function missing(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw new ConfigError(`${path}: ${(err as Error).message}`);
  }
}

/** A settings file read and parsed; either failure names it (where), a parse error without its text. */
function readJson(path: string, where: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new ConfigError(`${where}: ${(err as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new ConfigError(`${where}: ${jsonErrorText(err, text)}`);
  }
}

/** A shared file's entries, added to the user's own (config "include"). */
export interface TeamFile {
  path: string;
  dictionary: Pattern[];
  domains: string[];
  allow: Pattern[];
}

const TEAM_KEYS: ReadonlySet<string> = new Set(['dictionary', 'domains', 'allow']);
export const expandHome = (p: string, home = homedir()): string => (p.startsWith('~/') ? join(home, p.slice(2)) : p);

/**
 * The files of config "include" (a team's terms and domains on a shared drive or in a synced repo).
 * Fails when one is missing or invalid: starting without a team's terms would send them. Only the
 * lists are taken: a shared file that could set the upstream would redirect every request.
 */
export function readTeamFiles(paths: readonly string[] = [], home?: string): TeamFile[] {
  return paths.map((p) => {
    const path = expandHome(p, home);
    const raw = readJson(path, `include ${path}`);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const extra = Object.keys(raw).filter((k) => !TEAM_KEYS.has(k));
      if (extra.length) throw new ConfigError(`include ${path}: ${t('config.teamKeys', extra.map((k) => JSON.stringify(k)))}`);
    }
    const c = checkConfig(raw, `include ${path}`);
    return { path, dictionary: c.dictionary ?? [], domains: c.domains ?? [], allow: c.allow ?? [] };
  });
}

type Lists = { dictionary?: Pattern[]; domains?: string[]; allow?: Pattern[] };

/** The user's lists with the shared files' entries after them, each entry once. */
export function withTeam<T extends Lists>(own: T, team: readonly TeamFile[]): T {
  if (!team.length) return own;
  // Own entries as they are, first, so an entry's place in a refusal is its place in the user's
  // own list; each shared entry once, unless the own list has it.
  const merged = <E>(mine: E[] | undefined, pick: (t: TeamFile) => E[]): E[] => {
    const seen = new Set((mine ?? []).map((e) => JSON.stringify(e)));
    return [...(mine ?? []), ...team.flatMap(pick).filter((e) => !seen.has(JSON.stringify(e)) && !!seen.add(JSON.stringify(e)))];
  };
  return { ...own, dictionary: merged(own.dictionary, (t) => t.dictionary), domains: merged(own.domains, (t) => t.domains), allow: merged(own.allow, (t) => t.allow) };
}

/**
 * Where entry `index` of a merged list (withTeam) comes from: the user's own list, or a shared file
 * (its path), with its place there (from 0). The first file that has it, as withTeam keeps it.
 */
export function entryPlace(own: Lists, team: readonly TeamFile[], list: 'dictionary' | 'allow', index: number): { file?: string; index: number } {
  const mine = own[list] ?? [];
  if (index < mine.length) return { index };
  const seen = new Set(mine.map((e) => JSON.stringify(e)));
  let at = mine.length;
  for (const t of team) {
    for (const [i, e] of t[list].entries()) {
      const key = JSON.stringify(e);
      if (seen.has(key)) continue;
      seen.add(key);
      if (at++ === index) return { file: t.path, index: i };
    }
  }
  return { index };
}

/**
 * The Detector of the user's own entries and the shared files'. A refusal of an own entry names its
 * place in the own list (withTeam puts them first, as they are); one of a shared file's entry (an
 * invalid or too large regex) names the file and the place there, found only then, one file at a
 * time: on every read (the settings page reads them each time) that would compile them again.
 */
export function teamDetector(own: Lists, team: readonly TeamFile[]): Detector {
  try {
    return new Detector(withTeam(own, team));
  } catch (err) {
    if (!(err instanceof ConfigError) || !team.length) throw err;
    new Detector(own); // an own entry alone: its place in the own list
    for (const t of team) {
      try {
        new Detector(t);
      } catch (theirs) {
        throw theirs instanceof ConfigError ? new ConfigError(`include ${t.path}: ${theirs.message}`) : theirs;
      }
    }
    throw err;
  }
}

/** TRUSTBUTMASK_PORT (empty = unset), then config, then 9608. Decimal digits only: "0x2253" is rejected. */
export function resolvePort(envPort: string | undefined, cfg: Config): number {
  if (envPort !== undefined && envPort !== '') {
    const n = /^\d+$/.test(envPort) ? Number(envPort) : NaN;
    if (!validPort(n)) throw new Error(t('config.envPort', JSON.stringify(envPort)));
    return n;
  }
  return cfg.port ?? 9608;
}
