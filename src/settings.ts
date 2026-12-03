// Editing the config from the dashboard: the file on disk, the keys the page may change, and the
// checks a save must pass before anything is written or applied.
//
// Not a security boundary of its own: anything holding the dashboard token can save, as it could
// forget values. The page asks before every change that masks less (src/dashboard/app.js), and
// the dashboard keeps an alert up while the upstream is not the default, so a change made behind
// the user's back stays visible.

import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { checkConfig, type Config } from './config.ts';
import { ConfigError, jsonErrorText } from './error-text.ts';
import { Detector } from './detect.ts';
import { contextLookaround, type Pattern } from './patterns.ts';

export const DEFAULT_UPSTREAM = 'https://api.anthropic.com';

/** What the page edits. port is shown only: changing it disconnects Claude Code (settings.json). */
export interface Settings {
  dictionary: Pattern[];
  allow: Pattern[];
  domains: string[];
  allowBinary: boolean;
  binaryCleanFail: 'send' | 'block';
  learnCredentials: boolean;
  learnProjects: boolean;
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
  throw new ConfigError(`${path}: 심볼릭 링크가 너무 많이 이어집니다.`);
}

/**
 * The page's body, checked the way the startup check would and then some: a one-letter term is
 * silently skipped by the detector, so here it is an error the user can see.
 */
export function checkSettings(body: unknown, ownPort?: number, runningUpstream?: string): Settings {
  return checkedSettings(body, ownPort, runningUpstream).settings;
}

/**
 * checkSettings, with the Detector it checked them with: put to use as it is when there are no
 * shared files, its regexes already compiled (a save builds no second one to compile them again).
 */
export function checkedSettings(body: unknown, ownPort?: number, runningUpstream?: string): { settings: Settings; detector: Detector } {
  try {
    return checkSettingsOf(body, ownPort, runningUpstream);
  } catch (err) {
    // Only a refusal is reworded: anything else stays itself (the page shows it by name only).
    throw err instanceof ConfigError ? onScreen(err) : err;
  }
}

/** The lists by the names the settings page shows them under. */
const SCREEN_NAMES: Record<string, string> = { dictionary: '가릴 단어', allow: '가리지 않을 값', domains: '가릴 도메인' };

/**
 * A refusal as the page shows it: the startup checks name config keys ("dictionary 정규식 …"), the
 * page names the lists, and a regex error ends in the engine's own words, without a period.
 */
export function onScreen(err: Error): Error {
  const named = err.message.replace(/^(include .+?: )?"?(dictionary|allow|domains)"?(?![A-Za-z])/, (_, file: string | undefined, k: string) => `${file ?? ''}${SCREEN_NAMES[k]}`);
  return new ConfigError(`${named.replace(/[.\s]+$/, '')}.`);
}

function checkSettingsOf(body: unknown, ownPort?: number, runningUpstream?: string): { settings: Settings; detector: Detector } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ConfigError('설정은 객체여야 합니다.');
  const o = body as Record<string, unknown>;
  const extra = Object.keys(o).filter((k) => !['dictionary', 'allow', 'domains', 'allowBinary', 'binaryCleanFail', 'learnCredentials', 'learnProjects', 'upstream'].includes(k));
  if (extra.length) throw new ConfigError(`대시보드에서 고칠 수 없는 항목입니다: ${extra.join(', ')}.`);
  const s = settingsOf(checkConfig(o, ''));
  for (const e of s.dictionary) {
    if (typeof e === 'string' && e.length < 2) throw new ConfigError(`가릴 단어는 2글자 이상이어야 합니다: ${JSON.stringify(e)}.`);
  }
  for (const [key, list] of [['dictionary', s.dictionary], ['allow', s.allow]] as const) {
    for (const e of list) if ((typeof e === 'string' ? e : e.pattern).trim() === '') throw new ConfigError(`${key === 'dictionary' ? '가릴 단어' : '가리지 않을 값'}에 빈 항목이 있습니다.`);
  }
  // Only a new upstream is held to these rules: the page sends every key on each save, and an
  // upstream startup accepted (a plain-http gateway on the LAN) must not block adding a term.
  if (s.upstream !== runningUpstream) checkUpstream(s.upstream, ownPort);
  // Invalid regexes and domains, and ones too large to run, throw here, before anything is written.
  return { settings: s, detector: new Detector(s) };
}

/**
 * The upstream gets the Claude credentials: plain http only to this machine (a local gateway),
 * never this proxy itself (every request would loop until it times out), and nothing fetch
 * refuses or the path join breaks: credentials in the URL (also echoed in error replies), a
 * query or a fragment.
 */
function checkUpstream(upstream: string, ownPort?: number): void {
  let url: URL;
  try {
    url = new URL(upstream);
  } catch {
    throw new ConfigError(`API 주소가 URL 모양이 아닙니다: ${JSON.stringify(upstream)}.`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new ConfigError('API 주소는 https://로 시작해야 합니다(http://는 이 컴퓨터(localhost)일 때만).');
  if (url.username || url.password) throw new ConfigError('API 주소에 사용자 이름이나 비밀번호를 넣을 수 없습니다.');
  if (url.search || url.hash || /[?#]/.test(upstream)) throw new ConfigError('API 주소에 ?나 #를 넣을 수 없습니다.');
  if (local && ownPort !== undefined && Number(url.port || (url.protocol === 'https:' ? 443 : 80)) === ownPort) throw new ConfigError('API 주소를 이 프록시 자신으로 할 수 없습니다.');
}

/** Warnings worth showing next to a saved config, in the page's language (the server logs the same at startup). */
export function settingsWarnings(s: Settings): string[] {
  return s.allow
    .filter((e) => typeof e === 'object' && e.regex === true && contextLookaround(e.pattern))
    .map((e) => `가리지 않을 값의 정규식 ${JSON.stringify((e as { pattern: string }).pattern)}: 값 자체만 검사하므로 값 바깥 앞뒤를 보는 부분은 쓰이지 않습니다.`);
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
  return out;
}

/** For the log: counts and switches only, never entries (the log is a file other tools read). */
export function describeChange(a: Settings, b: Settings): string {
  const parts: string[] = [];
  for (const k of ['dictionary', 'domains', 'allow'] as const) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) parts.push(`${k} ${a[k].length}→${b[k].length}`);
  }
  if (a.allowBinary !== b.allowBinary) parts.push(`allowBinary ${b.allowBinary ? '켬' : '끔'}`);
  if (a.binaryCleanFail !== b.binaryCleanFail) parts.push(`binaryCleanFail ${b.binaryCleanFail}`);
  if (a.learnCredentials !== b.learnCredentials) parts.push(`learnCredentials ${b.learnCredentials ? '켬' : '끔'}`);
  if (a.learnProjects !== b.learnProjects) parts.push(`learnProjects ${b.learnProjects ? '켬' : '끔'}`);
  if (a.upstream !== b.upstream) parts.push(b.upstream === DEFAULT_UPSTREAM ? 'upstream 기본값으로' : 'upstream 바뀜');
  return parts.join(', ') || '바뀐 것 없음';
}

export const sameSettings = (a: Settings, b: Settings): boolean => JSON.stringify(a) === JSON.stringify(b);
