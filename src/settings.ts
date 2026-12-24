// Editing the config from the dashboard: the file on disk, the keys the page may change, and the
// checks a save must pass before anything is written or applied.
//
// Not a security boundary of its own: anything holding the dashboard token can save, as it could
// forget values. The page asks before every change that masks less (src/dashboard/app.js). The
// upstream is the exception: it gets the Claude credentials, so no save changes it (the file and a
// restart do), and the dashboard keeps an alert up while it is not the default.

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { checkConfig, pdfMode, type Config } from './config.ts';
import { ConfigError, jsonErrorText } from './error-text.ts';
import { Detector } from './detect.ts';
import { contextLookaround, type Pattern } from './patterns.ts';
import { sortSkip, type Skippable } from './protect.ts';
import { t } from '../hooks/i18n.mjs';

export const DEFAULT_UPSTREAM = 'https://api.anthropic.com';

/**
 * What the page edits, and the upstream requests go to. upstream and port are shown only: the
 * upstream gets the Claude credentials, so a page or a program holding the dashboard token must not
 * redirect it (proxy.ts saveConfig keeps it); a port change disconnects Claude Code (settings.json).
 */
export interface Settings {
  dictionary: Pattern[];
  allow: Pattern[];
  domains: string[];
  allowBinary: boolean;
  binaryCleanFail: 'send' | 'block';
  learnCredentials: boolean;
  learnProjects: boolean;
  shadowMode: boolean;
  skipKinds: Skippable[]; // the kinds not protected (src/protect.ts), in their listed order
  // As the file has it. The page switches between strip, block and redact, which the proxy applies
  // while running (proxy.ts modeOf); off takes a restart, as the file is read at startup.
  inspectBinary: 'off' | 'strip' | 'block' | 'redact';
  inspectPdf: 'strip' | 'block'; // what a PDF showing values gets (config.ts pdfMode), applied while running
  upstream: string;
}

/** binDefault: allowBinary when the file leaves it out, true while the text in files is inspected (proxy.ts). */
export const settingsOf = (c: Config, binDefault = false): Settings => ({
  dictionary: c.dictionary ?? [],
  allow: c.allow ?? [],
  domains: c.domains ?? [],
  allowBinary: c.allowBinary ?? binDefault,
  binaryCleanFail: c.binaryCleanFail ?? 'send',
  learnCredentials: c.learnCredentials ?? false,
  learnProjects: c.learnProjects ?? false,
  shadowMode: c.shadowMode ?? false,
  skipKinds: sortSkip(c.skipKinds ?? []),
  inspectBinary: c.inspectBinary ?? 'strip',
  inspectPdf: pdfMode(c),
  upstream: c.upstream ?? DEFAULT_UPSTREAM,
});

export class ConfigConflict extends Error {}

export interface ConfigFile {
  readonly path: string;
  /** version: a hash of the file as read ('none' when missing), so a save cannot undo a hand edit it never saw. */
  read(): { config: Config; version: string };
  write(config: Config): string;
}

const hash = (raw: string | null) => (raw === null ? 'none' : createHash('sha256').update(raw).digest('hex').slice(0, 16));

export function configFile(path: string): ConfigFile {
  return {
    path,
    read() {
      let raw: string | null = null;
      try {
        raw = readFileSync(path, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      if (raw === null) return { config: {}, version: hash(null) };
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        throw new ConfigError(`${path}: ${jsonErrorText(err, raw)}`);
      }
      return { config: checkConfig(parsed, path), version: hash(raw) };
    },
    // Whole file at once (a crash leaves the old or the new one), owner-only: dictionary terms are
    // confidential. Into the link's target: a config linked from a dotfiles repo stays linked.
    write(config) {
      const raw = `${JSON.stringify(config, null, 2)}\n`;
      const target = linkTarget(path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      // Unguessable and created exclusively: a file or link planted under a predictable name
      // must not receive the dictionary.
      const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
      try {
        writeFileSync(tmp, raw, { mode: 0o600, flag: 'wx' });
        chmodSync(tmp, 0o600);
        renameSync(tmp, target);
      } catch (err) {
        try {
          rmSync(tmp, { force: true }); // it holds the dictionary
        } catch {
          // keep the original error
        }
        throw err;
      }
      return hash(raw);
    },
  };
}

/** Where a write must land: the path itself, or what its symlinks point to, even if that file is not there yet. */
export function linkTarget(path: string): string {
  let p = path;
  for (let hops = 0; hops < 40; hops++) {
    let isLink: boolean;
    try {
      isLink = lstatSync(p).isSymbolicLink();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return p; // not there: a new file here (the link chain, if any, ends at this name)
    }
    if (!isLink) return realpathSync(p);
    p = resolve(dirname(p), readlinkSync(p));
  }
  throw new ConfigError(`${path}: ${t('settings.linkLoop')}`);
}

/**
 * The page's body, checked the way the startup check would and then some: a one-letter term is
 * silently skipped by the detector, so here it is an error the user can see.
 */
export function checkSettings(body: unknown): Settings {
  return checkedSettings(body).settings;
}

/**
 * checkSettings, with the Detector it checked them with: put to use as it is when there are no
 * shared files, its regexes already compiled (a save builds no second one to compile them again).
 */
export function checkedSettings(body: unknown): { settings: Settings; detector: Detector } {
  try {
    return checkSettingsOf(body);
  } catch (err) {
    // Only a refusal is reworded: anything else stays itself (the page shows it by name only).
    throw err instanceof ConfigError ? onScreen(err) : err;
  }
}

/**
 * A refusal as the page shows it: the startup checks name config keys ("dictionary 정규식 …"), the
 * page names the lists, and a regex error ends in the engine's own words, without a period.
 */
export function onScreen(err: Error): Error {
  const named = err.message.replace(/^(include .+?: )?"?(dictionary|allow|domains)"?(?![A-Za-z])/, (_, file: string | undefined, k: string) => `${file ?? ''}${t('settings.listName', k)}`);
  return new ConfigError(`${named.replace(/[.\s]+$/, '')}.`);
}

function checkSettingsOf(body: unknown): { settings: Settings; detector: Detector } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ConfigError(t('settings.notObject'));
  const o = body as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !['dictionary', 'allow', 'domains', 'allowBinary', 'binaryCleanFail', 'learnCredentials', 'learnProjects', 'shadowMode', 'skipKinds', 'inspectBinary', 'inspectPdf', 'upstream'].includes(k));
  if (extra.length) throw new ConfigError(t('settings.notEditable', extra));
  const s = settingsOf(checkConfig(o, ''));
  for (const e of s.dictionary) {
    if (typeof e === 'string' && e.length < 2) throw new ConfigError(t('settings.termTooShort', JSON.stringify(e)));
  }
  for (const [key, list] of [['dictionary', s.dictionary], ['allow', s.allow]] as const) {
    for (const e of list) if ((typeof e === 'string' ? e : e.pattern).trim() === '') throw new ConfigError(t('settings.emptyEntry', key));
  }
  // Invalid regexes and domains, and ones too large to run, throw here, before anything is written.
  return { settings: s, detector: new Detector(s) };
}

/** Warnings worth showing next to a saved config, in the page's language (the server logs the same at startup). */
export function settingsWarnings(s: Settings): string[] {
  return s.allow
    .filter((e) => typeof e === 'object' && e.regex === true && contextLookaround(e.pattern))
    .map((e) => t('settings.lookaround', JSON.stringify((e as { pattern: string }).pattern)));
}

/**
 * The file with the page's settings in: other keys (port, a legacy ipRanges) stay as they were,
 * and defaults are left out so the file stays as short as a hand-written one.
 */
export function mergeSettings(file: Config, s: Settings, binDefault = false): Config {
  const out: Config = { ...file };
  const set = <K extends keyof Config>(k: K, v: Config[K], isDefault: boolean) => {
    if (isDefault) delete out[k];
    else out[k] = v;
  };
  set('upstream', s.upstream, s.upstream === DEFAULT_UPSTREAM);
  set('dictionary', s.dictionary, s.dictionary.length === 0);
  set('domains', s.domains, s.domains.length === 0);
  set('allow', s.allow, s.allow.length === 0);
  // A "false" the user set stays written: left out, it would turn into sending once inspection is
  // (back) on. Only a file that never had the key, with inspection off, keeps leaving it out.
  set('allowBinary', s.allowBinary, s.allowBinary ? binDefault : !binDefault && file.allowBinary === undefined);
  set('binaryCleanFail', s.binaryCleanFail, (s.binaryCleanFail ?? 'send') === 'send');
  set('learnCredentials', s.learnCredentials, !s.learnCredentials);
  set('learnProjects', s.learnProjects, !s.learnProjects);
  set('shadowMode', s.shadowMode, !s.shadowMode);
  set('skipKinds', s.skipKinds, s.skipKinds.length === 0);
  set('inspectBinary', s.inspectBinary, s.inspectBinary === 'strip');
  // Left out while it is what images give it (pdfMode) and the file never had it: a file without it
  // reads the same. One the user wrote stays, or a later hand edit of inspectBinary would move it.
  set('inspectPdf', s.inspectPdf, s.inspectPdf === pdfMode({ inspectBinary: s.inspectBinary }) && file.inspectPdf === undefined);
  return out;
}

/** A setting a save changed, for the log (hooks/text-ko.mjs words it): a list's counts before and after, a switch's new state, the new binaryCleanFail, inspectBinary or inspectPdf, the new skipKinds, or whether upstream went back to the default. */
export type SettingChange = ['dictionary' | 'domains' | 'allow', number, number] | ['allowBinary' | 'learnCredentials' | 'learnProjects' | 'shadowMode', boolean] | ['binaryCleanFail' | 'inspectBinary' | 'inspectPdf', string] | ['skipKinds', string[]] | ['upstream', boolean];

/** For the log: counts and switches only, never entries (the log is a file other tools read). */
export function describeChange(a: Settings, b: Settings): SettingChange[] {
  const parts: SettingChange[] = [];
  for (const k of ['dictionary', 'domains', 'allow'] as const) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) parts.push([k, a[k].length, b[k].length]);
  }
  if (a.allowBinary !== b.allowBinary) parts.push(['allowBinary', b.allowBinary]);
  if (a.binaryCleanFail !== b.binaryCleanFail) parts.push(['binaryCleanFail', b.binaryCleanFail]);
  if (a.learnCredentials !== b.learnCredentials) parts.push(['learnCredentials', b.learnCredentials]);
  if (a.learnProjects !== b.learnProjects) parts.push(['learnProjects', b.learnProjects]);
  if (a.shadowMode !== b.shadowMode) parts.push(['shadowMode', b.shadowMode]);
  if (a.skipKinds.join() !== b.skipKinds.join()) parts.push(['skipKinds', b.skipKinds]);
  if (a.inspectBinary !== b.inspectBinary) parts.push(['inspectBinary', b.inspectBinary]);
  if (a.inspectPdf !== b.inspectPdf) parts.push(['inspectPdf', b.inspectPdf]);
  if (a.upstream !== b.upstream) parts.push(['upstream', b.upstream === DEFAULT_UPSTREAM]);
  return parts;
}

/** Whether a save would change nothing: the upstream left out, as no save changes it (it takes a restart). */
export const sameSettings = (a: Settings, b: Settings): boolean => JSON.stringify({ ...a, upstream: '' }) === JSON.stringify({ ...b, upstream: '' });
