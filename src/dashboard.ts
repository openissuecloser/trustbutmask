// Local dashboard at /_trustbutmask/: hit stats (src/report.ts), the recent requests, the
// clean-up actions (reset the stats and the recent requests together, forget one kind or every value),
// and the settings: edit the config and apply it while running (src/settings.ts), and preview
// how a text would be masked. Served by the proxy itself, so it only exists on 127.0.0.1 behind
// the server's Host check.
//
// Who may read it: Sec-Fetch-Site and Origin stop other websites, but any local program can forge
// them. So the API also wants the token in DASHBOARD_TOKEN_FILE (mode 0600), which stops other OS
// users on this machine; `npm run dashboard` prints the page address with it. A program running as
// the user (or a prompt-injected model) can read that file too, as it could run the key store:
// the label-guard hook refuses tool inputs carrying the token, which is a speed bump, not a wall.
// Values go by length and a part (report.ts `partOf`), whole only when asked (?values=1): the
// default keeps them off a shared screen. Anyone with the token can change the settings to let
// later values out anyway, so holding the whole value back from them would keep little.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { LABEL_RE } from './detect.ts';
import type { Pattern } from './patterns.ts';
import { diagnosticsText, type DiagnosticsInput } from './diagnostics.ts';
import { ConfigConflict, type Settings } from './settings.ts';
import type { LearnReport } from './learn.ts';
import type { NoKeyStore } from './keystore.ts';
import { ConfigError, errorText } from './error-text.ts';
import { BlockedError, MEDIA_TYPES } from './mask.ts';
import { buildReport, entryCounts, partOf, SHORT_KINDS, type EntryCount } from './report.ts';
import { kindOf, type ShadowHooks, type ShadowVerdict } from './shadow-watch.ts';
import { SPAN_KINDS, type SpanKind } from './shadow.ts';
import type { CacheUse, Unresolved } from './restore.ts';
import { SESSION_ID, sessionOf, type StatsData } from './stats.ts';
import type { HeldOutcome, SentFiles } from './sent-files.ts';
import type { FileHit } from './mask.ts';
import type { Category, UncleanReason } from './binmeta.ts';
import { SwitchConflict, type SwitchStatus } from './switch.ts';
import type { Vault } from './vault.ts';
import type { SessionInfo } from './sessions.ts';

const ONE_LABEL = new RegExp(`^(?:${LABEL_RE.source})$`);

export const DASHBOARD_PATH = '/_trustbutmask';
export const TOKEN_HEADER = 'x-trustbutmask-token';
/** Next to the vault. The hook in hooks/label-guard.mjs reads the same file. */
export const dashboardTokenPath = (vaultPath: string): string => join(dirname(vaultPath), 'dashboard.token');
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Reads the token, making it on first use. Kept across restarts so a bookmarked address keeps working. */
export function loadDashboardToken(path: string): string {
  try {
    const t = readFileSync(path, 'utf8').trim();
    if (TOKEN_RE.test(t)) {
      if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
      return t;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const t = randomBytes(32).toString('hex');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${t}\n`, { mode: 0o600 });
  chmodSync(path, 0o600); // an existing malformed file keeps its old mode otherwise
  return t;
}

export const dashboardUrl = (port: number, token: string): string => `http://127.0.0.1:${port}${DASHBOARD_PATH}/#token=${token}`;

export interface ActivityEvent {
  id: number;
  time: string;
  path: string;
  /** cancelled: the client hung up before the upstream answered (Esc in Claude Code). */
  outcome: 'ok' | 'blocked' | 'upstream_error' | 'restore_error' | 'cancelled';
  status: number;
  /** Kinds found new in this request, with counts. Kinds only, never values. */
  found?: Record<string, number>;
  /** The distinct values this request went out masked with, new and already known, counted per kind (LITERAL left out). Kinds only, never values. */
  masked?: Record<string, number>;
  maskMs?: number;
  binary?: number;
  /** Images/PDFs left out of the request (inspection, "inspectBinary": "strip"): a note went in their place. */
  withheld?: number;
  /** Metadata cleanup of those files (src/binmeta.ts): categories removed across them, how many were left unclean and why. */
  cleaned?: { removed: Category[]; unclean: number; reasons?: UncleanReason[] };
  /** The images/PDFs of `binary` kept for viewing (src/sent-files.ts): one may be dropped since. */
  // unclean: sent as it came, metadata and all. held: not sent, kept from going by inspection (left out, or the request refused).
  files?: { id: number; type: string; bytes: number; unclean?: boolean; held?: HeldOutcome }[];
  /** Fixed wording only: error messages can quote request content. */
  reason?: string;
  /** An egress-check block's diagnosis (mask.ts egressDiag): kinds, protocol path, length range and position, no value. */
  diag?: string;
  /** Strings sent before that, first seen in this request, hold a value learned since (mask.ts postHoc): they went out unmasked. Counts only. */
  late?: number;
  /** Labels the response left as labels (restore.ts Unresolved), nonzero counts only. Filled in when the response ends. */
  unresolved?: Partial<Unresolved>;
  /** The reply's input tokens: not cached, read from the prompt cache, written to it (restore.ts CacheUse). Filled in when the response ends. */
  cache?: CacheUse;
  /** The Claude Code session that sent it (stats.ts sessionOf): its id only, the page reads its folder and title (src/sessions.ts). */
  session?: string;
}

/** Requests kept per list filter on the page (app.js recentFilter): all, notable, failures. */
const RECENT = 100;
/** Failed in a way the page's alert counts (app.js isBad): a cancelled request is not one. */
const isBad = (e: ActivityEvent): boolean => e.outcome !== 'ok' && e.outcome !== 'cancelled';
/**
 * Shown under the page's 주요 filter (app.js notable, change both together): a failure, a value
 * seen first, a file line, a line about the reply other than labels left on purpose (shown quiet),
 * or something to do (only a request cancelled while waiting for inspection has one besides failures).
 * The same rule decides what is kept and what fills the 100, so the filter is never short of rows it would show.
 */
const isNotable = (e: ActivityEvent): boolean =>
  // found: {} on every request of this run (only a file loaded back drops it)
  isBad(e) || Object.keys(e.found ?? {}).length > 0 || !!e.binary || !!e.withheld || !!e.late ||
  Object.keys(e.unresolved ?? {}).some((k) => k !== 'withheld') ||
  (e.outcome === 'cancelled' && e.reason === 'client disconnected during inspection');

/**
 * The newest RECENT of each filter, newest first: otherwise a long run of ordinary requests pushes
 * the failures the alert counts out of the list before the page can show them.
 */
function trimRecent(recent: ActivityEvent[]): ActivityEvent[] {
  let all = 0;
  let notable = 0;
  let bad = 0;
  return recent.filter((e) => {
    const keep = all++ < RECENT || (isNotable(e) && notable < RECENT) || (isBad(e) && bad < RECENT);
    if (isNotable(e)) notable++;
    if (isBad(e)) bad++;
    return keep;
  });
}
/** Far above any real count, far below where ids stop being exact: a tampered file cannot run them out. */
const MAX_ID = 2 ** 40;
const OUTCOME_SET = new Set<string>(['ok', 'blocked', 'upstream_error', 'restore_error', 'cancelled']);
/** Next to the vault, like stats.json: kinds and counts, no values or labels. */
export const activityPath = (vaultPath: string): string => join(dirname(vaultPath), 'activity.json');

const count = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown[]): string[] => v.filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 40));
const counts = (v: unknown): Record<string, number> | undefined => {
  if (!isObj(v)) return undefined;
  const out = Object.fromEntries(Object.entries(v).filter(([, c]) => count(c) > 0).map(([k, c]) => [k.slice(0, 40), c as number]));
  return Object.keys(out).length ? out : undefined;
};

/**
 * One saved request, or undefined when it is not one: only the known fields of the right type
 * come back. Its files point at nothing: their bytes stayed in memory (src/sent-files.ts), and the
 * ids there start over each run, so a saved id would open another request's file. Id 0 is never
 * handed out.
 */
function loadedEvent(v: unknown): ActivityEvent | undefined {
  if (!isObj(v) || !Number.isSafeInteger(v.id) || (v.id as number) < 1 || (v.id as number) > MAX_ID || typeof v.path !== 'string') return undefined;
  if (typeof v.time !== 'string' || Number.isNaN(Date.parse(v.time))) return undefined;
  if (typeof v.outcome !== 'string' || !OUTCOME_SET.has(v.outcome) || !Number.isSafeInteger(v.status)) return undefined;
  const e: ActivityEvent = { id: v.id as number, time: v.time.slice(0, 40), path: v.path.slice(0, 120), outcome: v.outcome as ActivityEvent['outcome'], status: v.status as number };
  const found = counts(v.found);
  if (found) e.found = found;
  const masked = counts(v.masked);
  if (masked) e.masked = masked;
  if (typeof v.maskMs === 'number' && v.maskMs >= 0) e.maskMs = v.maskMs;
  if (count(v.binary)) e.binary = count(v.binary);
  if (count(v.withheld)) e.withheld = count(v.withheld);
  if (count(v.late)) e.late = count(v.late);
  if (isObj(v.cleaned) && Array.isArray(v.cleaned.removed)) {
    e.cleaned = { removed: strings(v.cleaned.removed) as Category[], unclean: count(v.cleaned.unclean) };
    if (Array.isArray(v.cleaned.reasons)) e.cleaned.reasons = strings(v.cleaned.reasons) as UncleanReason[];
  }
  if (Array.isArray(v.files)) {
    const files = v.files.flatMap((f) =>
      isObj(f) && typeof f.type === 'string'
        ? [{ id: 0, type: f.type.slice(0, 100), bytes: count(f.bytes), ...(f.unclean === true && { unclean: true }), ...(typeof f.held === 'string' && { held: f.held.slice(0, 40) as HeldOutcome }) }]
        : [],
    );
    if (files.length) e.files = files;
  }
  if (typeof v.reason === 'string') e.reason = v.reason.slice(0, 500);
  if (typeof v.diag === 'string') e.diag = v.diag.slice(0, 2000);
  const unresolved = counts(v.unresolved);
  if (unresolved) e.unresolved = unresolved as Partial<Unresolved>;
  if (isObj(v.cache)) e.cache = { input: count(v.cache.input), read: count(v.cache.read), write: count(v.cache.write) };
  const session = typeof v.session === 'string' ? sessionOf(v.session) : undefined;
  if (session) e.session = session;
  return e;
}

/**
 * Counters and the last requests since the last clear. With a path they are saved there and
 * survive a restart like the stats (a broken file starts them over, never stops the proxy); the
 * files they link to do not (src/sent-files.ts keeps those in memory only).
 */
export class Activity {
  /** When this run started. */
  readonly started = new Date().toISOString();
  /** When the counts and the list start: the first run with this file, or the last clear. */
  since = this.started;
  requests = 0;
  blocked = 0;
  upstreamErrors = 0;
  restoreErrors = 0;
  recent: ActivityEvent[] = [];
  /**
   * The weakened settings the user closed the warning on (proxy.ts weakState: an HMAC, no entry),
   * or carried on by a save from the page. Kept across a clear: the warning is not about requests.
   */
  weakAck?: string;
  #seq = 0;
  /** Events counted since the last clear: a response finishing after one must not touch the new counts. */
  #live = new WeakSet<ActivityEvent>();
  /** Called when the oldest requests leave the list (proxy.ts drops the files only they linked to). */
  trimmed?: () => void;
  readonly #path?: string;
  readonly #warn: (msg: string) => void;
  #pending = false;
  #failing = false;

  constructor(path?: string, warn: (msg: string) => void = (m) => console.error(m)) {
    this.#path = path;
    this.#warn = warn;
    if (!path) return;
    try {
      const d: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
      if (!isObj(d)) return;
      if (typeof d.since === 'string' && !Number.isNaN(Date.parse(d.since))) this.since = d.since;
      this.requests = count(d.requests);
      this.blocked = count(d.blocked);
      this.upstreamErrors = count(d.upstreamErrors);
      this.restoreErrors = count(d.restoreErrors);
      if (typeof d.weakAck === 'string' && /^[0-9a-f]{64}$/.test(d.weakAck)) this.weakAck = d.weakAck;
      const seen = new Set<number>();
      // newest first with unique ids, as record() leaves them (the page tells rows apart by id)
      this.recent = (Array.isArray(d.recent) ? d.recent : []).flatMap((e) => loadedEvent(e) ?? []).filter((e) => !seen.has(e.id) && seen.add(e.id));
      this.recent = trimRecent(this.recent);
      this.#seq = Math.max(count(d.seq) <= MAX_ID ? count(d.seq) : 0, ...this.recent.map((e) => e.id));
    } catch (err) {
      warn(`[warn] 최근 요청 기록을 읽지 못해 처음부터 셉니다: ${(err as Error).message}`);
    }
  }

  /**
   * Saves once the code running now is done: what the caller sets on the event right after
   * record() (its files, the response's counts) goes in the same write, and back-to-back changes
   * make one. Call it after changing an event outside this class.
   */
  changed(): void {
    if (!this.#path || this.#pending) return;
    this.#pending = true;
    queueMicrotask(() => {
      this.#pending = false;
      this.save();
    });
  }

  /** Writes the file now (a temporary file, then renamed). A failure is logged once until a save succeeds, never thrown: the list is for the page. */
  save(): void {
    if (!this.#path) return;
    try {
      const data = { since: this.since, requests: this.requests, blocked: this.blocked, upstreamErrors: this.upstreamErrors, restoreErrors: this.restoreErrors, seq: this.#seq, recent: this.recent, weakAck: this.weakAck };
      mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
      const tmp = `${this.#path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      renameSync(tmp, this.#path);
      this.#failing = false;
    } catch (err) {
      if (!this.#failing) this.#warn(`[warn] 최근 요청 기록을 저장하지 못했습니다: ${(err as Error).message}`);
      this.#failing = true;
    }
  }

  /** Ids of the kept files the listed requests link to. */
  fileIds(): Set<number> {
    return new Set(this.recent.flatMap((e) => e.files?.map((f) => f.id) ?? []));
  }

  record(e: Omit<ActivityEvent, 'id' | 'time'>): ActivityEvent {
    // Paths come from any local client: keep a bad one from flooding the page.
    const ev: ActivityEvent = { id: ++this.#seq, time: new Date().toISOString(), ...e, path: e.path.slice(0, 120) };
    this.requests++;
    if (e.outcome === 'blocked') this.blocked++;
    if (e.outcome === 'upstream_error') this.upstreamErrors++;
    if (e.outcome === 'restore_error') this.restoreErrors++;
    this.#live.add(ev);
    this.recent.unshift(ev);
    if (this.recent.length > RECENT) {
      const before = this.recent.length;
      this.recent = trimRecent(this.recent);
      if (this.recent.length < before) this.trimmed?.();
    }
    this.changed();
    return ev;
  }

  /** A request recorded as forwarded whose response then failed to restore. */
  restoreFailed(ev: ActivityEvent, status: number, reason: string): void {
    const live = this.#live.has(ev);
    if (live && ev.outcome === 'upstream_error') this.upstreamErrors--;
    ev.outcome = 'restore_error';
    ev.status = status;
    ev.reason = reason;
    if (live) this.restoreErrors++;
    this.settled(ev);
  }

  /**
   * After an event changed once its response ended (restoreFailed, or the reply's unresolved
   * labels): a long reply can be trimmed as an ordinary request by the requests that came in
   * meanwhile, and now belongs in a filter's list. Put back in its place by id if it does.
   */
  settled(ev: ActivityEvent): void {
    if (this.#live.has(ev) && isNotable(ev) && !this.recent.includes(ev)) {
      const at = this.recent.findIndex((e) => e.id < ev.id);
      this.recent.splice(at < 0 ? this.recent.length : at, 0, ev);
      const before = this.recent.length;
      this.recent = trimRecent(this.recent);
      if (this.recent.length < before) this.trimmed?.();
    }
    this.changed();
  }

  /** The dashboard's "기록 초기화": counts and recent requests start over (since: the stats' new start, so both read from one time). */
  clear(since = new Date().toISOString()): void {
    this.requests = this.blocked = this.upstreamErrors = this.restoreErrors = 0;
    this.recent = [];
    this.#live = new WeakSet();
    this.since = since;
    this.changed();
  }
}

export interface DashboardDeps {
  vault: Vault;
  activity: Activity;
  /** Images/PDFs sent uninspected, shown on request (GET /api/file?id=N). */
  sentFiles?: SentFiles;
  cleanCache?: { clear(): void }; // metadata cleanup results (src/binmeta.ts): emptied with the sent files
  /** Without one the API refuses everything: there is no open mode. */
  token?: string;
  /** Absent with a memory-only vault: labels change every run, so nothing is counted. */
  stats?: { data: StatsData; reset(): void; clearExposed?(): void };
  /** Forgets every remembered value of one kind (proxy.ts). Throws if the vault file cannot be saved. */
  forget?: (kind: string) => { removed: number };
  /** Changes whenever labels are numbered again (a kind or every value forgotten, a restart). */
  numbering?: () => string;
  /** Forgets every remembered value and starts the stats over (proxy.ts). Throws if the vault file cannot be saved. */
  forgetAll?: () => { removed: number };
  /** Counts of the settings in effect (the user's own plus the shared files), for the diagnostics summary. */
  diagnosticSettings?: () => NonNullable<DiagnosticsInput['settings']>;
  /** The settings in effect, for the unhit-entries check. */
  current?: () => { dictionary?: Pattern[]; domains?: string[]; upstream?: string };
  /** Counts saves of the running settings (no content), so the page can tell they changed. */
  settingsRev?: () => number;
  /** Files would be inspected but the inspector is not set up: why, and what happens to files meanwhile (proxy.ts). */
  inspectorNotice?: () => { problem: 'unavailable' | 'models-missing'; files: 'strip' | 'block' | 'send' } | undefined;
  /** Request shapes this run saw that the proxy was not written for (src/shape.ts): names and value forms, never values. */
  unknownShapes?: () => string[];
  /** The code on disk differs from the code running: a restart is due (proxy.ts). */
  restartNeeded?: () => { running: string; disk: string } | undefined;
  /** Memory-only for want of a key store (proxy.ts noKeyStore): what is missing. */
  noKeyStore?: NoKeyStore;
  /** The settings in effect that mask less than a fresh install and their digest (proxy.ts weakState); the page warns until it is acked. */
  weakened?: () => { items: Weakened[]; digest: string };
  /** A hand edit of the config (or a shared file) not applied yet, by setting name only (proxy.ts pendingFile). */
  pendingFile?: () => PendingFile | null;
  /** Where Claude Code reaches the proxy and which config file holds port and upstream, for the 관리 tab (proxy.ts). */
  connection?: () => { port?: number; portFromEnv: boolean; configPath?: string; uninstall?: { uninstall: string; purge: string } };
  /** What the text of images/PDFs is inspected for (inspectBinary, read at start): the page says when files go uninspected. */
  inspectMode?: 'off' | 'strip' | 'block';
  /** A Claude Code session's folder and title by its id (src/sessions.ts). Absent: sessions show by time alone. */
  sessionInfo?: (id: string) => SessionInfo | undefined;
  /** The values the rules find in a text (the detector in effect, nothing remembered), for hiding a session's folder and title. */
  detect?: (text: string) => string[];
  /** Absent: the settings card says it cannot edit. */
  config?: {
    view(): { version: string; settings: Settings; running: Settings; applied: boolean; warnings: string[] };
    /** Throws ConfigConflict when the file changed since `version`, Error when the settings are invalid. */
    save(version: string, settings: unknown): { version: string; warnings: string[] };
    /**
     * Stop masking the value behind a label: its literal term or domain taken out, else the value
     * into allow (added: how many forms were new there), saved over the file at `version` (throws
     * like save); or, a term or domain value nothing finds any more, only forgotten (dropped).
     * undefined: no such value.
     */
    unmask?(label: string, version: string): { version: string; warnings: string[]; allowed: boolean; added: number; dropped: number; removed: { key: 'dictionary' | 'domains'; entry: Pattern }[] } | undefined;
  };
  /** The last scan for values to learn (startup, a settings save, the button), undefined before any. */
  learned?: () => LearnReport | undefined;
  /** Scan the .env files of Claude Code's projects (and the config's paths) now; throws if it failed. */
  learnNow?: () => LearnReport;
  /** How a text would be masked now, without the vault learning it. */
  preview?: (text: string) => { masked: string; found: Record<string, number> };
  /** Masking on/off for Claude Code (src/switch.ts). Absent: the page has no switch. Throws when a settings file cannot be written. */
  onOff?: { status(): SwitchStatus; set(on: boolean): SwitchStatus };
  /**
   * Shadow mode's candidates (docs/model-shadow.md "대시보드"), when it is on: their list, the
   * judgments, and 가리기 (proxy.ts maskShadow: throws when the vault file cannot be saved).
   */
  shadow?: { watch: ShadowHooks; mask(id: string): { masked: boolean; reason?: 'gone' | 'allowed' | 'full' }; problem?(): string | undefined };
}

export const API = new Set(['/api', '/api/reset', '/api/forget', '/api/forget-all', '/api/unmask', '/api/learn', '/api/clear-exposed', '/api/ack-weakened', '/api/config', '/api/preview', '/api/file', '/api/diagnostics', '/api/switch', '/api/shadow', '/api/shadow-mask']);
const VERDICTS: ReadonlySet<string> = new Set<ShadowVerdict>(['name', 'not', 'unsure']);
const PREVIEW_MAX = 20000;

async function jsonBody(req: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const v = JSON.parse(await req.text());
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

const ASSETS: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/favicon.svg': { file: 'favicon.svg', type: 'image/svg+xml' },
  '/alert-bad.svg': { file: 'alert-bad.svg', type: 'image/svg+xml' },
  '/alert-warn.svg': { file: 'alert-warn.svg', type: 'image/svg+xml' },
  '/alert-info.svg': { file: 'alert-info.svg', type: 'image/svg+xml' },
  '/favicon.ico': { file: 'favicon.ico', type: 'image/x-icon' },
  '/apple-touch-icon.png': { file: 'apple-touch-icon.png', type: 'image/png' },
};

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; frame-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const TOP_MAX = 1000;

// The server's Host check makes url.origin ours.
const crossOrigin = (req: Request, url: URL) => {
  const origin = req.headers.get('origin');
  return origin !== null && origin !== url.origin;
};

/**
 * Whether the dashboard answers this request without reading its body: the redirect, and every
 * cross-origin request (refused). proxy.ts answers these before the body is read.
 */
export function dashboardAnswersUnread(req: Request, url: URL): boolean {
  return url.pathname === DASHBOARD_PATH || crossOrigin(req, url);
}

export function createDashboard(deps: DashboardDeps): (req: Request, url: URL) => Promise<Response> {
  const dir = join(import.meta.dirname, 'dashboard');
  const files = new Map(Object.entries(ASSETS).map(([p, a]) => [p, { body: readFileSync(join(dir, a.file)), type: a.type }]));
  const token = deps.token ? Buffer.from(deps.token) : undefined;

  const reply = (status: number, body: BodyInit | null, type = 'text/plain; charset=utf-8') =>
    new Response(body, { status, headers: { ...SECURITY_HEADERS, 'content-type': type } });
  const json = (body: unknown) => reply(200, JSON.stringify(body), 'application/json');
  // A refusal of the settings in its own words (the page shows it); anything else by name: a save
  // and 가리지 않기 build regexes from the remembered values, which V8 quotes when one cannot run.
  const refusal = (err: unknown) => (err instanceof ConfigError ? err.message : errorText(err));
  const tokenOk = (req: Request) => {
    const got = Buffer.from(req.headers.get(TOKEN_HEADER) ?? '');
    return token !== undefined && got.length === token.length && timingSafeEqual(got, token);
  };

  return async (req, url) => {
    const sub = url.pathname.slice(DASHBOARD_PATH.length);
    if (sub === '') return new Response(null, { status: 308, headers: { ...SECURITY_HEADERS, location: `${DASHBOARD_PATH}/` } });

    const site = req.headers.get('sec-fetch-site');
    if (crossOrigin(req, url)) return reply(403, 'cross-origin request');

    if (API.has(sub)) {
      if (site !== 'same-origin') return reply(403, 'open the dashboard page instead');
      if (!tokenOk(req)) return reply(403, 'missing or wrong token: open the address `npm run dashboard` prints');
      if (sub === '/api') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        const top = Math.min(TOP_MAX, Math.max(1, Number(url.searchParams.get('top')) || 50));
        return json(snapshot(deps, url.searchParams.get('values') === '1', top, url.searchParams.get('session') ?? ''));
      }
      if (sub === '/api/diagnostics') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        return reply(200, diagnostics(deps));
      }
      if (sub === '/api/file') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        const f = deps.sentFiles?.get(Number(url.searchParams.get('id')));
        if (!f) return reply(404, 'not kept: dropped for space, cleared, or from before a restart');
        // media_type comes from the client: only the API's types are served as what they say, so a file
        // can never be HTML or SVG running as the dashboard. Anything else is a download.
        const viewable = MEDIA_TYPES.has(f.type);
        return new Response(new Uint8Array(f.data), {
          headers: {
            ...SECURITY_HEADERS,
            'content-type': viewable ? f.type : 'application/octet-stream',
            ...(viewable ? {} : { 'content-disposition': 'attachment' }),
          },
        });
      }
      if (sub === '/api/config') {
        if (!deps.config) return reply(409, 'settings cannot be edited in this setup');
        if (req.method === 'GET') {
          try {
            return json({ ...deps.config.view(), ...unusedView(deps) });
          } catch (err) {
            return reply(500, `cannot read the config: ${refusal(err)}`);
          }
        }
        if (req.method !== 'POST') return reply(405, 'method not allowed');
        const b = await jsonBody(req);
        if (!b || typeof b.version !== 'string') return reply(400, 'body must be JSON {"version": "...", "settings": {...}}');
        try {
          return json(deps.config.save(b.version, b.settings));
        } catch (err) {
          if (err instanceof ConfigConflict) return reply(409, err.message);
          // Not saved: invalid settings (400, in their own words), or the file could not be read or
          // written, or anything else (500).
          return reply(err instanceof ConfigError ? 400 : 500, `not saved: ${refusal(err)}`);
        }
      }
      if (req.method !== 'POST') return reply(405, 'method not allowed');
      if (sub === '/api/shadow' || sub === '/api/shadow-mask') {
        const sh = deps.shadow;
        if (!sh) return reply(409, 'shadow mode is off');
        const b = await jsonBody(req);
        if (!b || typeof b.id !== 'string' || (sub === '/api/shadow' && (typeof b.verdict !== 'string' || !VERDICTS.has(b.verdict)))) {
          return reply(400, sub === '/api/shadow' ? 'body must be JSON {"id": "...", "verdict": "name" | "not" | "unsure"}' : 'body must be JSON {"id": "..."}');
        }
        if (sub === '/api/shadow') {
          const c = sh.watch.byId?.(b.id);
          if (!c || !sh.watch.judge?.(c.value, b.verdict as ShadowVerdict)) return reply(404, 'no such candidate: judged, masked or forgotten meanwhile');
          return json({ judged: true });
        }
        try {
          const r = sh.mask(b.id);
          if (r.reason === 'gone') return reply(404, 'no such candidate: judged, masked or forgotten meanwhile');
          return r.masked ? json(r) : reply(409, r.reason === 'allowed' ? 'the value is on the allow list' : 'no room left for remembered values');
        } catch (err) {
          return reply(500, `not remembered: ${errorText(err)}`);
        }
      }
      if (sub === '/api/preview') {
        const b = await jsonBody(req);
        if (!b || typeof b.text !== 'string') return reply(400, 'body must be JSON {"text": "..."}');
        if (b.text.length > PREVIEW_MAX) return reply(413, `text too long (up to ${PREVIEW_MAX} characters)`);
        if (!deps.preview) return reply(409, 'preview is not available');
        try {
          return json(deps.preview(b.text));
        } catch (err) {
          // A refusal says why in fixed words; anything else by name only: V8 quotes a pattern it cannot
          // run whole (the remembered values), and the text previewed is in other messages.
          return reply(400, `cannot preview: ${err instanceof BlockedError ? err.message : errorText(err)}`);
        }
      }
      if (sub === '/api/forget') {
        // {"kind": "EMAIL"}: every value of a kind.
        const body = await jsonBody(req);
        if (!body || typeof body.kind !== 'string' || !/^[A-Z_]+$/.test(body.kind)) return reply(400, 'body must be JSON {"kind": "..."}');
        if (!deps.forget) return reply(409, 'forgetting is not available');
        try {
          return json(deps.forget(body.kind));
        } catch (err) {
          return reply(500, `nothing forgotten: ${errorText(err)}`);
        }
      }
      if (sub === '/api/unmask') {
        // {"label": "...", "numbering": "...", "version": "..."}: the label only, never the value.
        const b = await jsonBody(req);
        if (!b || typeof b.label !== 'string' || !ONE_LABEL.test(b.label) || typeof b.version !== 'string') return reply(400, 'body must be JSON {"label": "...", "numbering": "...", "version": "..."}');
        if (!deps.config?.unmask) return reply(409, 'settings cannot be edited in this setup');
        // A label read before the kind was numbered again may stand for another value now.
        if (deps.numbering && b.numbering !== deps.numbering()) return reply(409, 'labels were numbered again since the page read them');
        try {
          const r = deps.config.unmask(b.label, b.version);
          return r ? json(r) : reply(404, 'no value behind this label');
        } catch (err) {
          if (err instanceof ConfigConflict) return reply(409, err.message);
          return reply(err instanceof ConfigError ? 400 : 500, `not saved: ${refusal(err)}`);
        }
      }
      if (sub === '/api/forget-all') {
        if (!deps.forgetAll) return reply(409, 'forgetting is not available');
        try {
          return json(deps.forgetAll());
        } catch (err) {
          return reply(500, `nothing forgotten: ${errorText(err)}`);
        }
      }
      if (sub === '/api/learn') {
        if (!deps.learnNow) return reply(409, 'learning is not available');
        try {
          return json(learnedView(deps.learnNow(), false));
        } catch (err) {
          // Not a failure: nothing is turned on. 409, so the page says what to do instead of "failed".
          if ((err as Error).message === 'nothing to read') return reply(409, 'nothing to read');
          // Its own words when learn() already logged why; anything else by name only.
          if ((err as Error).message === 'see the proxy log') return reply(500, 'nothing learned: see the proxy log');
          return reply(500, `nothing learned: ${errorText(err)}`);
        }
      }
      if (sub === '/api/switch') {
        // {"on": true|false}: Claude Code's settings files, not the proxy (src/switch.ts). The reply is the state after.
        if (req.method !== 'POST') return reply(405, 'method not allowed');
        if (!deps.onOff) return reply(409, 'the switch is not available in this setup');
        const b = await jsonBody(req);
        if (!b || typeof b.on !== 'boolean') return reply(400, 'body must be JSON {"on": true|false}');
        try {
          return json(deps.onOff.set(b.on));
        } catch (err) {
          // Not 409: the page reads that as "this setup cannot switch". This one is worth a retry.
          if (err instanceof SwitchConflict) return reply(503, 'a settings file kept changing meanwhile');
          return reply(500, `not switched: ${errorText(err)}`);
        }
      }
      if (sub === '/api/ack-weakened') {
        // {"digest": "..."}: the one the page showed, so a change since is not closed unseen.
        const body = await jsonBody(req);
        if (!body || typeof body.digest !== 'string') return reply(400, 'body must be JSON {"digest": "..."}');
        const now = deps.weakened?.();
        if (!now || body.digest !== now.digest) return reply(409, 'the settings changed since the page read them');
        deps.activity.weakAck = now.digest;
        deps.activity.changed();
        return json({ acked: true });
      }
      if (sub === '/api/clear-exposed') {
        // The list only: the values stay remembered (and masked), the counts stay as they are.
        if (!deps.stats?.clearExposed) return reply(409, 'stats are not recorded with a memory-only vault');
        try {
          deps.stats.clearExposed();
        } catch (err) {
          return reply(500, `list not cleared: ${(err as Error).message}`);
        }
        return json({ cleared: true });
      }
      if (sub === '/api/reset') {
        // The stats first: a failed save leaves both as they were. Then the recent requests from the
        // same time, so the overview never counts its numbers from two starts. Memory-only: no stats.
        try {
          deps.stats?.reset();
        } catch (err) {
          return reply(500, `not reset: ${(err as Error).message}`);
        }
        deps.activity.clear(deps.stats?.data.since);
        deps.sentFiles?.clear();
        deps.cleanCache?.clear();
        return json({ since: deps.activity.since });
      }
      // A path listed in API with no handler above: nothing happens, rather than whatever came last.
      return reply(404, 'not found');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'method not allowed');
    const asset = files.get(sub);
    if (!asset) return reply(404, 'not found');
    if (site !== null && site !== 'none' && site !== 'same-origin') return reply(403, 'cross-site request');
    return reply(200, req.method === 'HEAD' ? null : asset.body, asset.type);
  };
}

/** The switch for the page: its state, and the settings files it leaves alone with why (src/switch.ts ProfileState). */
function onOffView(deps: DashboardDeps) {
  if (!deps.onOff) return null;
  try {
    const st = deps.onOff.status();
    return { state: st.state, since: st.since ?? null, installed: st.profiles.length, skipped: st.profiles.filter((p) => p.state !== 'on' && p.state !== 'off') };
  } catch {
    return null;
  }
}

/**
 * The 관리 tab's connection rows. Sent with every refresh, values shown or not (api/config, which the
 * settings tab reads, carries the terms to mask and is dropped off that tab): the config path with
 * the home folder as ~, as the login name is in it.
 */
function connectionView(deps: DashboardDeps) {
  const c = deps.connection?.();
  if (!c) return null;
  return { port: c.port ?? null, portFromEnv: c.portFromEnv, configPath: c.configPath ? tilde(c.configPath) : null, uninstall: c.uninstall ?? null };
}

/** A path under the home folder with it as ~ (the login name is in it). */
export function tilde(path: string): string {
  const home = homedir();
  return path.startsWith(home + '/') ? '~' + path.slice(home.length) : path;
}

/**
 * The sessions that masked something, had a file held or a candidate found (stats.ts), last first: counts, and the folder and title Claude Code keeps
 * for them (src/sessions.ts). Those may name what is masked (a customer's folder, a title the model
 * wrote from the conversation), so with values hidden the remembered values in them show as their
 * labels (Vault.hide: a read never remembers anything) and what the rules find besides as `•••` (a
 * title given with /rename is typed locally and may never have gone through the proxy). The rules
 * look at the text as it is, before any label: a label would take away the context a rule needs
 * (the key before a password, the domain of an email). The home folder shows as ~.
 */
function sessionsView(deps: DashboardDeps, withValues: boolean) {
  const all = deps.stats?.data.sessions;
  if (!all) return [];
  return Object.entries(all)
    .sort((a, b) => b[1].last.localeCompare(a[1].last))
    .map(([id, s]) => {
      const counts = Object.values(s.hits);
      return {
        id,
        first: s.first,
        last: s.last,
        total: counts.reduce((t, n) => t + n, 0),
        distinct: counts.length,
        ...sessionNames(deps, id, withValues),
      };
    });
}

/** A session's folder and title, hidden like sessionsView says; nothing when Claude Code's file is not found. */
function sessionNames(deps: DashboardDeps, id: string, withValues: boolean): { cwd?: string; title?: string } {
  const info = deps.sessionInfo?.(id);
  const hide = (s: string) => (withValues ? s : deps.vault.hide(s, deps.detect?.(s) ?? []));
  return { ...(info?.cwd && { cwd: hide(tilde(info.cwd)) }), ...(info?.title && { title: hide(info.title) }) };
}

/**
 * The folder and title of each session the recent requests came from (ActivityEvent.session), by id:
 * the sessions list leaves out those with nothing masked, held or found. Hidden the same way.
 */
function recentSessionsView(deps: DashboardDeps, recent: ActivityEvent[], withValues: boolean): Record<string, { cwd?: string; title?: string }> {
  const out: Record<string, { cwd?: string; title?: string }> = Object.create(null);
  for (const e of recent) if (e.session && !(e.session in out)) out[e.session] = sessionNames(deps, e.session, withValues);
  return out;
}

/** One session's counts laid out like the report's (since: its first hit), for the kinds list filtered to it. */
function sessionReport(deps: DashboardDeps, id: string, withValues: boolean, top: number) {
  const all = deps.stats?.data.sessions;
  const key = id.toLowerCase();
  if (!all || !SESSION_ID.test(key) || !Object.hasOwn(all, key)) return null;
  const s = all[key];
  const r = buildReport({ since: s.first, hits: s.hits }, deps.vault, { top, withValues });
  return { id: key, since: r.since, total: r.total, distinct: r.distinct, byKind: r.byKind, top: r.top };
}

function snapshot(deps: DashboardDeps, withValues: boolean, top: number, session = '') {
  const a = deps.activity;
  const cur = deps.current?.();
  return {
    now: new Date().toISOString(),
    proxy: {
      started: a.started,
      activitySince: a.since,
      requests: a.requests,
      blocked: a.blocked,
      upstreamErrors: a.upstreamErrors,
      restoreErrors: a.restoreErrors,
      vaultSize: deps.vault.size,
      // Forgotten places included: an older version cannot read them, so forget-all clears them too.
      vaultSlots: deps.vault.slots().length,
      vaultKinds: vaultKinds(deps.vault),
      vaultRoom: deps.vault.room,
      numbering: deps.numbering?.(),
      persistent: deps.stats !== undefined,
      recent: a.recent,
      recentSessions: recentSessionsView(deps, a.recent, withValues),
      keptFiles: deps.sentFiles?.ids() ?? [],
      heldFiles: heldView(deps.sentFiles, deps.vault, withValues),
    },
    // The page warns while this is not the default: a change made behind the user's back shows.
    upstream: cur?.upstream,
    weakened: weakView(deps),
    pendingFile: deps.pendingFile?.() ?? null,
    connection: connectionView(deps),
    inspector: deps.inspectorNotice?.() ?? null,
    restart: deps.restartNeeded?.() ?? null,
    keyStore: deps.noKeyStore ?? null,
    onOff: onOffView(deps),
    inspectMode: deps.inspectMode ?? 'off',
    settingsEditable: deps.config !== undefined,
    settingsRev: deps.settingsRev?.() ?? 0,
    learned: learnedView(deps.learned?.(), withValues),
    shadow: shadowView(deps.shadow?.watch, withValues, deps.shadow?.problem?.()),
    report: deps.stats ? unnamedUnused(buildReport(deps.stats.data, deps.vault, { dictionary: cur?.dictionary, domains: cur?.domains, top, withValues })) : null,
    sessions: deps.stats ? sessionsView(deps, withValues) : null,
    sessionReport: sessionReport(deps, session, withValues, top),
  };
}

/**
 * Shadow mode's candidates for the page: the ones not judged yet first, each group in the order of
 * their ids (random, stable for the run: what the user is asked to judge is not what stands out).
 * A value by its part (partOf, as a remembered name) and length; the whole value and the sent text
 * around it only withValues: that text may hold other values the rules missed. Counts with no values.
 */
function shadowView(w: ShadowHooks | undefined, withValues: boolean, problem?: string) {
  if (!w?.candidates || !w.idOf) return null;
  const idOf = w.idOf.bind(w);
  const rows = w.candidates().map((c) => ({ c, id: idOf(c.value) }));
  rows.sort((a, b) => Number(!!a.c.verdict) - Number(!!b.c.verdict) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    candidates: rows.map(({ c, id }) => ({
      id,
      kind: kindOf(c),
      context: c.context,
      score: c.score,
      seen: c.seen,
      at: new Date(c.at).toISOString(),
      last: new Date(c.last).toISOString(),
      ...(c.verdict && { verdict: c.verdict }),
      ...(c.sessions && { sessions: c.sessions }), // ids only: the page's session filter
      length: [...c.value].length,
      hint: partOf(c.value, c.kind === 'address' ? 'ADDRESS' : 'NAME'),
      ...(withValues && { value: c.value, before: c.before, after: c.after }),
    })),
    tally: { name: w.tally?.('name') ?? {}, address: w.tally?.('address') ?? {} },
    problem: problem ?? null,
    stats: w.stats ? { ...w.stats, failed: { ...w.stats.failed }, byContext: { ...w.stats.byContext } } : null,
  };
}

/**
 * The files inspection kept from going this run (src/sent-files.ts), latest first, with the values
 * their text showed as the masked values go (heldHit).
 */
function heldView(files: SentFiles | undefined, vault: Vault, withValues: boolean) {
  return (files?.held() ?? []).map(({ held, ...f }) => ({
    ...f,
    outcome: held.outcome,
    found: held.found,
    ...(held.failed && { failed: held.failed }),
    ...(held.pending && { pending: true }),
    times: held.times,
    last: held.last,
    ...(held.sessions && { sessions: held.sessions }), // ids only: the page's session filter
    hits: held.hits.map((h) => heldHit(h, vault, withValues)),
  }));
}

/**
 * One value a held file showed, as the masked values go: by length and part, and whole with values.
 * A remembered one also by label, so the page can offer 가리지 않기. The rest are shown too: with
 * values on, the page can open the file itself, so hiding the text read from it kept nothing from
 * the page and left the user guessing which text it was. unknown: neither remembered nor found by a
 * term or domain of the settings, only seen in the file. When any kind (the remembered one, or one
 * the file's text was found as) has a part of its own (SHORT_KINDS), the value goes by that kind,
 * so the kind said and the part agree.
 */
function heldHit(h: FileHit, vault: Vault, withValues: boolean): { kind: string; label?: string; value?: string; length: number; hint?: string; unknown?: true } {
  const label = vault.labelOf(h.value);
  const found = [h.kind, ...(h.also ?? [])];
  const from = { ...(label && { label }), ...(!label && !found.some((k) => k === 'DICT' || k === 'DOMAIN') && { unknown: true as const }) };
  const remembered = label && vault.get(label)?.kind;
  const short = [...(remembered ? [remembered] : []), ...found].find((k) => SHORT_KINDS.has(k));
  const kind = remembered || short || h.kind;
  const hint = partOf(h.value, short || kind);
  return { kind, ...from, length: [...h.value].length, ...(hint && { hint }), ...(withValues && { value: h.value }) };
}

/** Unhit entries go by key only in the snapshot: their names come with the settings card (unusedView), which shows the entries anyway. */
function unnamedUnused<R extends { unused: { key: string; entry?: string }[] }>(r: R): R {
  return { ...r, unused: r.unused.map(({ key }) => ({ key })) };
}

/**
 * For the marks on the settings card, by the entries of the settings in effect since the stats
 * started: how many times each masked (counts, report.ts entryCounts; none it cannot judge), and
 * the ones nothing came from (unused). Named here whatever ?values says: the card shows the entries
 * themselves anyway, and a count says no more than the top labels do. Neither right after a reset
 * (every entry is unhit then) or without stats. Not in the snapshot, which goes every 5 seconds.
 */
function unusedView(deps: DashboardDeps): { unused: { key: 'dictionary' | 'domains'; entry?: string }[]; counts: EntryCount[]; unusedSince?: string } {
  if (!deps.stats) return { unused: [], counts: [] };
  try {
    const cur = deps.current?.();
    const data = deps.stats.data;
    if (!Object.values(data.hits).some((n) => n > 0)) return { unused: [], counts: [], unusedSince: data.since };
    const counts = entryCounts(data.hits, deps.vault, cur?.dictionary ?? [], cur?.domains ?? []);
    return {
      unused: counts.filter((c) => c.count === 0).map(({ key, entry }) => ({ key, entry })),
      counts: counts.filter((c) => c.count !== undefined),
      unusedSince: data.since,
    };
  } catch {
    return { unused: [], counts: [] }; // only marks: never what keeps the settings card from opening
  }
}

/** The text of "진단 요약 복사" (src/diagnostics.ts): only counts and kinds go in, whatever ?values says. */
function diagnostics(deps: DashboardDeps): string {
  const a = deps.activity;
  const l = deps.learned?.();
  return diagnosticsText({
    persistent: deps.stats !== undefined,
    started: a.started,
    activitySince: a.since,
    requests: a.requests,
    blocked: a.blocked,
    upstreamErrors: a.upstreamErrors,
    restoreErrors: a.restoreErrors,
    recent: a.recent.map((e) => ({ outcome: e.outcome, status: e.status, reason: e.reason, diag: e.diag, unresolved: e.unresolved, cleaned: e.cleaned, late: e.late })),
    kinds: vaultKinds(deps.vault),
    settings: deps.diagnosticSettings?.(),
    inspector: deps.inspectorNotice?.(),
    restart: deps.restartNeeded?.(),
    keyStore: deps.noKeyStore,
    shapes: deps.unknownShapes?.(),
    learned: l ? { patterns: l.patterns, files: l.files, added: Object.values(l.added).reduce((x, y) => x + y, 0), missing: l.missing.length, skippedFiles: l.skippedFiles } : null,
    shadow: shadowCounts(deps.shadow),
  });
}

/** Shadow mode for the diagnostics summary: counts only (judgments summed over contexts, by kind). */
function shadowCounts(sh: DashboardDeps['shadow']): DiagnosticsInput['shadow'] {
  if (!sh) return null;
  const st = sh.watch.stats;
  const judged: Record<SpanKind, Record<string, number>> = { name: {}, address: {} };
  for (const kind of SPAN_KINDS) {
    for (const row of Object.values(sh.watch.tally?.(kind) ?? {})) for (const [k, n] of Object.entries(row ?? {})) judged[kind][k] = (judged[kind][k] ?? 0) + (n ?? 0);
  }
  return {
    read: st?.read ?? 0,
    queued: st?.queued ?? 0,
    dropped: st?.dropped ?? 0,
    failed: Object.values(st?.failed ?? {}).reduce((a, b) => a + b, 0),
    candidates: Object.fromEntries(SPAN_KINDS.map((k) => [k, (sh.watch.candidates?.() ?? []).filter((c) => kindOf(c) === k).length])) as Record<SpanKind, number>,
    ...(sh.problem?.() && { problem: sh.problem() }),
    judged,
  };
}

/** Counts always; the files read and the patterns that matched nothing only with values (paths name projects). */
function learnedView(l: LearnReport | undefined, withValues: boolean) {
  if (!l) return null;
  const { missing, read, ...counts } = l;
  return { ...counts, missingCount: missing.length, ...(withValues ? { missing, read: read.map((f) => ({ ...f, path: tilde(f.path) })) } : {}) };
}

/**
 * The settings in effect that mask less than a fresh install, for a warning on the page: names and
 * a count only. The config file can be edited behind the user's back (by an agent's Write, say) and
 * applied by a restart without a word anywhere else. A file setting stronger than the default
 * (binaryCleanFail block, inspectBinary off with files refused) is not listed, nor one the default
 * already has (binaryCleanFail send).
 */
export function weakenedSettings(s: DiagnosticsInput['settings']): Weakened[] {
  if (!s) return [];
  const out: Weakened[] = [];
  if (s.allow > 0) out.push({ key: 'allow', count: s.allow });
  // Files refused (allowBinary off) go nowhere, checked or not.
  if (s.allowBinary && (s.inspectBinary ?? 'off') === 'off') out.push({ key: 'inspectBinary' });
  else if (s.allowBinary && s.inspectFail === 'send') out.push({ key: 'inspectFail' });
  return out;
}

export type Weakened = { key: 'allow' | 'inspectBinary' | 'inspectFail'; count?: number };

/**
 * A hand edit waiting to be applied, for the overview: which settings differ (names, never entries)
 * and whether applying it masks less than now. The entries go in the question of 파일 내용 적용.
 * upstream: the file's API address when it differs from the running one, applied only by a restart.
 * port: the port the next start takes when it differs from the running one (proxy.ts pendingFile),
 * applied only by the install script, which rewrites ANTHROPIC_BASE_URL too.
 */
export type PendingFile = { changed: PendingKey[]; weaker: boolean; upstream?: string; port?: number };
export type PendingKey = 'dictionary' | 'domains' | 'allow' | 'allowBinary' | 'binaryCleanFail' | 'learnCredentials' | 'learnProjects' | 'team';

type Lists = Pick<Settings, 'dictionary' | 'domains' | 'allow'>;

/**
 * What a hand edit changes, compared the way the proxy treats entries (app.js `changes`/`weaker`
 * word the same with the entries, for the question of 파일 내용 적용): order, duplicates and the case of a domain do
 * not count. `fileTeam` undefined: a shared file cannot be read, which the 설정 tab says (a save
 * cannot apply until it is fixed): not an edit waiting here, and weighed as running. Masking less: an entry left out of the words or domains to mask, one
 * added to those not to mask, files turned on, metadata that cannot be cleaned sent.
 */
export function pendingChange(running: Settings, team: Lists[], file: Settings, fileTeam: Lists[] | undefined): PendingFile | null {
  const key = (k: keyof Lists, e: Pattern) => (k === 'domains' ? (e as string).toLowerCase() : typeof e === 'string' ? `s:${e}` : `${e.regex === true ? 'r' : 's'}:${e.pattern}`);
  const set = (k: keyof Lists, ...ls: Lists[]) => new Set(ls.flatMap((l) => l[k] as Pattern[]).map((e) => key(k, e)));
  const missing = (a: Set<string>, b: Set<string>) => [...a].some((x) => !b.has(x));
  const changed: PendingKey[] = [];
  let weaker = false;
  for (const k of ['dictionary', 'domains', 'allow'] as const) {
    const now = set(k, running), next = set(k, file);
    if (missing(now, next) || missing(next, now)) changed.push(k);
    // Shared entries weigh the same as one's own: the warning counts both.
    const all = set(k, running, ...team), allNext = set(k, file, ...(fileTeam ?? team));
    if (k === 'allow' ? missing(allNext, all) : missing(all, allNext)) weaker = true;
  }
  if (file.allowBinary !== running.allowBinary) changed.push('allowBinary');
  if (file.allowBinary && !running.allowBinary) weaker = true;
  if (file.binaryCleanFail !== running.binaryCleanFail) changed.push('binaryCleanFail');
  if (file.allowBinary && file.binaryCleanFail === 'send' && running.binaryCleanFail === 'block') weaker = true;
  if (file.learnCredentials !== running.learnCredentials) changed.push('learnCredentials');
  if (file.learnProjects !== running.learnProjects) changed.push('learnProjects');
  if (fileTeam !== undefined && JSON.stringify(fileTeam) !== JSON.stringify(team)) changed.push('team');
  // Not something 파일 내용 적용 applies: only a restart takes the upstream from the file (proxy.ts
  // saveConfig). Named on its own, with where requests and the Claude credentials will go then.
  const bare = (u: string) => u.replace(/\/+$/, '');
  const upstream = bare(file.upstream) !== bare(running.upstream) ? file.upstream : undefined;
  return changed.length || upstream ? { changed, weaker, ...(upstream && { upstream }) } : null;
}

/**
 * For the page: what is weakened and its digest while not acked (closed, or carried on by a save
 * from the page: proxy.ts saveConfig), nothing once it is. The digest changes with any entry, so a
 * swapped allow entry shows again though the count stays.
 */
function weakView(deps: DashboardDeps): { items: Weakened[]; digest: string } | null {
  const w = deps.weakened?.();
  return w && w.items.length && w.digest !== deps.activity.weakAck ? w : null;
}

/** Remembered values per kind, counts only (most first). */
function vaultKinds(vault: Vault): { kind: string; count: number }[] {
  const n = new Map<string, number>();
  for (const e of vault.entries()) n.set(e.kind, (n.get(e.kind) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([kind, count]) => ({ kind, count }));
}
