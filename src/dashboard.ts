// Local dashboard at /_trustbutmask/: hit stats (src/report.ts), the refused and failed requests,
// the clean-up actions (reset the stats and the request records together, forget one kind or every value),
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

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { LABEL_RE } from './detect.ts';
import type { Pattern } from './patterns.ts';
import { diagnosticsText, type DiagnosticsInput } from './diagnostics.ts';
import { ConfigConflict, type Settings } from './settings.ts';
import type { LearnReport } from './learn.ts';
import type { NoKeyStore } from './keystore.ts';
import { ConfigError, errorText } from './error-text.ts';
import { language, t, writeLanguage } from '../hooks/i18n.mjs';
import { BlockedError, MEDIA_TYPES } from './mask.ts';
import { buildReport, entryCounts, partOf, SHORT_KINDS } from './report.ts';
import { kindOf, SHADOW_MASK_KIND, type ShadowHooks, type ShadowVerdict } from './shadow-watch.ts';
import type { ShadowSwitchState } from './shadow-slot.ts';
import { SPAN_KINDS, type SpanKind } from './shadow.ts';
import type { Unresolved } from './restore.ts';
import { SESSION_ID, sessionOf, validExposed, type SessionHits, type StatsData } from './stats.ts';
import { mergeSources, type HitSource, type SourceHits } from './sources.ts';
import type { HeldHitRecord } from './held-store.ts';
import type { HeldOutcome, SentFiles } from './sent-files.ts';
import type { FileHit } from './mask.ts';
import type { Category, UncleanReason } from './binmeta.ts';
import { SwitchConflict, type SwitchStatus } from './switch.ts';
import type { Vault } from './vault.ts';
import type { SessionInfo } from './sessions.ts';
import { cliCommand, cliReady } from './cli-hint.ts';

const ONE_LABEL = new RegExp(`^(?:${LABEL_RE.source})$`);

export const DASHBOARD_PATH = '/_trustbutmask';
export const TOKEN_HEADER = 'x-trustbutmask-token';
/** Next to the vault. The hook in hooks/label-guard.mjs reads the same file. */
export const dashboardTokenPath = (vaultPath: string): string => join(dirname(vaultPath), 'dashboard.token');
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Reads the token, making it on first use. Kept across restarts so a bookmarked address keeps working. */
export const loadDashboardToken = (path: string): string => loadTokenFile(path);

/** A 64-hex token file next to the vault (0600), made on first use: the dashboard's and the request token (src/request-token.ts). */
export function loadTokenFile(path: string): string {
  const read = (): string | undefined => {
    try {
      const t = readFileSync(path, 'utf8').trim();
      if (!TOKEN_RE.test(t)) return '';
      if ((statSync(path).mode & 0o077) !== 0) chmodSync(path, 0o600);
      return t;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      return undefined;
    }
  };
  const had = read();
  if (had) return had;
  const t = randomBytes(32).toString('hex');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Whole file or none, and one token for all: install and a server it just started may make it at
  // once (the request token, which settings.json holds), so a temp file is linked in and the loser
  // takes the winner's. A malformed file is replaced, and read back: two replacing it at once keep
  // the last one's. A filesystem without hard links (exFAT, SMB) gets the rename, as before.
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, `${t}\n`, { mode: 0o600, flag: 'wx' });
    if (had === undefined) {
      try {
        linkSync(tmp, path);
        return t;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
          const won = read();
          if (won) return won;
        }
      }
    }
    renameSync(tmp, path);
    return read() || t;
  } finally {
    rmSync(tmp, { force: true });
  }
}

export const dashboardUrl = (port: number, token: string): string => `http://127.0.0.1:${port}${DASHBOARD_PATH}/#token=${token}`;

export interface ActivityEvent {
  id: number;
  time: string;
  path: string;
  /** cancelled: the client hung up before the upstream answered (Esc in Claude Code). */
  outcome: 'ok' | 'blocked' | 'upstream_error' | 'restore_error' | 'cancelled';
  status: number;
  /** Fixed wording only: error messages can quote request content. */
  reason?: string;
  /** An egress-check block's diagnosis (mask.ts egressDiag): kinds, protocol path, length range and position, no value. */
  diag?: string;
  /** The images/PDFs a refused request was refused for, kept for viewing (src/sent-files.ts): one may be dropped since. */
  files?: { id: number; type: string; bytes: number; held: HeldOutcome }[];
  /** The Claude Code session that sent it (stats.ts sessionOf): its id only, the page reads its folder and title (src/sessions.ts). */
  session?: string;
}

/**
 * Diagnostic totals since the last clear, for "진단 요약 복사" only (src/diagnostics.ts): counts and
 * fixed names, never a value.
 * - late: strings sent before, first seen in a request, that hold a value learned since (mask.ts
 *   postHoc): they went out unmasked.
 * - unresolved: labels replies left as labels (restore.ts Unresolved), by why.
 * - cleanup: metadata cleanup of the images/PDFs sent (src/binmeta.ts): the categories removed, and
 *   the files left unclean by why.
 */
export interface ActivityTotals {
  late: number;
  unresolved: Partial<Unresolved>;
  cleanup: { removed: Category[]; unclean: Partial<Record<UncleanReason, number>> };
}
const noTotals = (): ActivityTotals => ({ late: 0, unresolved: {}, cleanup: { removed: [], unclean: {} } });

/** Failures kept for the page's 차단·오류 list. */
const KEPT = 100;
/**
 * Listed on the page's 차단·오류 (app.js failuresOf says so too): refused, failed upstream or in
 * restoring, or cancelled while waiting for inspection (it has something to do). A request
 * cancelled otherwise is the user's own Esc.
 */
const isFailure = (e: Pick<ActivityEvent, 'outcome' | 'reason'>): boolean =>
  (e.outcome !== 'ok' && e.outcome !== 'cancelled') || (e.outcome === 'cancelled' && e.reason === 'client disconnected during inspection');
/**
 * A failure's key in Activity.reasons: its outcome, status and fixed reason, tab-separated (the page
 * groups by the words it shows for them). Past REASONS_MAX keys a new one counts under the outcome
 * alone, so a stream of new reasons cannot grow the file.
 */
export const reasonKey = (e: Pick<ActivityEvent, 'outcome' | 'status' | 'reason'>): string => `${e.outcome}\t${e.status}\t${(e.reason ?? '').slice(0, 200)}`;
const REASONS_MAX = 200;
/** Far above any real count, far below where ids stop being exact: a tampered file cannot run them out. */
const MAX_ID = 2 ** 40;
const OUTCOME_SET = new Set<string>(['ok', 'blocked', 'upstream_error', 'restore_error', 'cancelled']);
/** Next to the vault, like stats.json: kinds and counts, no values or labels. */
export const activityPath = (vaultPath: string): string => join(dirname(vaultPath), 'activity.json');

const count = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown[]): string[] => v.filter((s): s is string => typeof s === 'string').map((s) => s.slice(0, 40));
const counts = (v: unknown): Record<string, number> => {
  if (!isObj(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([, c]) => count(c) > 0).map(([k, c]) => [k.slice(0, 40), c as number]));
};
const addCounts = (to: Record<string, number>, from: Record<string, number | undefined>): void => {
  for (const [k, c] of Object.entries(from)) if (c) to[k] = (to[k] ?? 0) + c;
};

/**
 * One saved failure, or undefined when it is not one: only the known fields of the right type
 * come back (a file from before the list kept only failures holds other requests too). Its files
 * point at nothing: their bytes stayed in memory (src/sent-files.ts), and the ids there start over
 * each run, so a saved id would open another request's file. Id 0 is never handed out.
 */
function loadedEvent(v: unknown): ActivityEvent | undefined {
  if (!isObj(v) || !Number.isSafeInteger(v.id) || (v.id as number) < 1 || (v.id as number) > MAX_ID || typeof v.path !== 'string') return undefined;
  if (typeof v.time !== 'string' || Number.isNaN(Date.parse(v.time))) return undefined;
  if (typeof v.outcome !== 'string' || !OUTCOME_SET.has(v.outcome) || !Number.isSafeInteger(v.status)) return undefined;
  const e: ActivityEvent = { id: v.id as number, time: v.time.slice(0, 40), path: v.path.slice(0, 120), outcome: v.outcome as ActivityEvent['outcome'], status: v.status as number };
  if (typeof v.reason === 'string') e.reason = v.reason.slice(0, 500);
  if (!isFailure(e)) return undefined;
  if (typeof v.diag === 'string') e.diag = v.diag.slice(0, 2000);
  if (e.outcome === 'blocked' && Array.isArray(v.files)) {
    const files = v.files.flatMap((f) =>
      isObj(f) && typeof f.type === 'string' && typeof f.held === 'string' ? [{ id: 0, type: f.type.slice(0, 100), bytes: count(f.bytes), held: f.held.slice(0, 40) as HeldOutcome }] : [],
    );
    if (files.length) e.files = files;
  }
  const session = typeof v.session === 'string' ? sessionOf(v.session) : undefined;
  if (session) e.session = session;
  return e;
}

function loadedTotals(v: unknown): ActivityTotals {
  const t = noTotals();
  if (!isObj(v)) return t;
  t.late = count(v.late);
  t.unresolved = counts(v.unresolved) as Partial<Unresolved>;
  if (isObj(v.cleanup)) {
    if (Array.isArray(v.cleanup.removed)) t.cleanup.removed = strings(v.cleanup.removed) as Category[];
    t.cleanup.unclean = counts(v.cleanup.unclean) as ActivityTotals['cleanup']['unclean'];
  }
  return t;
}

/**
 * Counters, the last failures and the diagnostic totals since the last clear. With a path they are
 * saved there and survive a restart like the stats (a broken file starts them over, never stops the
 * proxy); the files they link to do not (src/sent-files.ts keeps those in memory only).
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
  /** The last KEPT failures (isFailure), newest first. */
  failures: ActivityEvent[] = [];
  /** Every failure since the last clear by reasonKey: the list keeps the last KEPT only. */
  reasons: Record<string, number> = Object.create(null);
  totals: ActivityTotals = noTotals();
  /**
   * The weakened settings the user closed the warning on (proxy.ts weakState: an HMAC, no entry),
   * or carried on by a save from the page. Kept across a clear: the warning is not about requests.
   */
  weakAck?: string;
  #seq = 0;
  /** Events counted since the last clear: a response finishing after one must not touch the new counts. */
  #live = new WeakSet<ActivityEvent>();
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
      // newest first with unique ids, as record() leaves them (the page tells rows apart by id);
      // `recent`: a file from before the list kept only failures
      const saved = Array.isArray(d.failures) ? d.failures : Array.isArray(d.recent) ? d.recent : [];
      this.failures = saved.flatMap((e) => loadedEvent(e) ?? []).filter((e) => !seen.has(e.id) && seen.add(e.id)).slice(0, KEPT);
      this.totals = loadedTotals(d.totals);
      // A file from before reasons were counted: what the kept list holds, the most it can tell.
      if (isObj(d.reasons)) {
        for (const [k, c] of Object.entries(d.reasons).slice(0, REASONS_MAX)) if (count(c) > 0 && k.split('\t').length === 3) this.reasons[k.slice(0, 300)] = c as number;
      } else {
        for (const e of this.failures) this.#countReason(e, 1);
      }
      this.#seq = Math.max(count(d.seq) <= MAX_ID ? count(d.seq) : 0, ...this.failures.map((e) => e.id));
    } catch (err) {
      warn(`[warn] ${t('activity.readFailed', (err as Error).message)}`);
    }
  }

  /**
   * Saves once the code running now is done: what the caller sets on the event right after
   * record() (its files) goes in the same write, and back-to-back changes make one. Call it after
   * changing an event outside this class.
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
      const data = { since: this.since, requests: this.requests, blocked: this.blocked, upstreamErrors: this.upstreamErrors, restoreErrors: this.restoreErrors, seq: this.#seq, failures: this.failures, reasons: this.reasons, totals: this.totals, weakAck: this.weakAck };
      mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 });
      const tmp = `${this.#path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      renameSync(tmp, this.#path);
      this.#failing = false;
    } catch (err) {
      if (!this.#failing) this.#warn(`[warn] ${t('activity.saveFailed', (err as Error).message)}`);
      this.#failing = true;
    }
  }

  /** Counts a request; a failure goes on the list too. The event comes back for restoreFailed and noteReply. */
  record(e: Omit<ActivityEvent, 'id' | 'time'>): ActivityEvent {
    // Paths come from any local client: keep a bad one from flooding the page.
    const ev: ActivityEvent = { id: ++this.#seq, time: new Date().toISOString(), ...e, path: e.path.slice(0, 120) };
    this.requests++;
    if (e.outcome === 'blocked') this.blocked++;
    if (e.outcome === 'upstream_error') this.upstreamErrors++;
    if (e.outcome === 'restore_error') this.restoreErrors++;
    this.#live.add(ev);
    if (isFailure(ev)) {
      this.#countReason(ev, 1);
      this.failures.unshift(ev);
      this.failures.length = Math.min(this.failures.length, KEPT);
    }
    this.changed();
    return ev;
  }

  /** A request recorded as forwarded whose response then failed to restore: listed in its place by id. */
  restoreFailed(ev: ActivityEvent, status: number, reason: string): void {
    const live = this.#live.has(ev);
    if (live && ev.outcome === 'upstream_error') this.upstreamErrors--;
    if (live && isFailure(ev)) this.#countReason(ev, -1);
    ev.outcome = 'restore_error';
    ev.status = status;
    ev.reason = reason;
    if (live) {
      this.restoreErrors++;
      this.#countReason(ev, 1);
      if (!this.failures.includes(ev)) {
        const at = this.failures.findIndex((e) => e.id < ev.id);
        this.failures.splice(at < 0 ? this.failures.length : at, 0, ev);
        this.failures.length = Math.min(this.failures.length, KEPT);
      }
    }
    this.changed();
  }

  #countReason(e: ActivityEvent, by: 1 | -1): void {
    let k = reasonKey(e);
    if (!(k in this.reasons) && Object.keys(this.reasons).length >= REASONS_MAX) k = reasonKey({ outcome: e.outcome, status: 0 });
    const c = (this.reasons[k] ?? 0) + by;
    if (c > 0) this.reasons[k] = c;
    else delete this.reasons[k];
  }

  /** A sent request's diagnostic counts (late strings, cleanup of its files), added to the totals. */
  noteSent(late: number, files: { removed: Category[]; unclean?: UncleanReason }[]): void {
    const t = this.totals;
    t.late += late;
    for (const f of files) {
      for (const c of f.removed) if (!t.cleanup.removed.includes(c)) t.cleanup.removed.push(c);
      if (f.unclean) t.cleanup.unclean[f.unclean] = (t.cleanup.unclean[f.unclean] ?? 0) + 1;
    }
    if (late || files.some((f) => f.removed.length || f.unclean)) this.changed();
  }

  /** The labels a request's reply left as labels, added to the totals unless the counts started over meanwhile. */
  noteReply(ev: ActivityEvent, unresolved: Partial<Unresolved>): void {
    if (!this.#live.has(ev) || !Object.values(unresolved).some(Boolean)) return;
    addCounts(this.totals.unresolved as Record<string, number>, unresolved);
    this.changed();
  }

  /** The dashboard's "기록 초기화": counts, failures and totals start over (since: the stats' new start, so both read from one time). */
  clear(since = new Date().toISOString()): void {
    this.requests = this.blocked = this.upstreamErrors = this.restoreErrors = 0;
    this.failures = [];
    this.reasons = Object.create(null);
    this.totals = noTotals();
    this.#live = new WeakSet();
    this.since = since;
    this.changed();
  }
}

export interface DashboardDeps {
  vault: Vault;
  activity: Activity;
  /** Images/PDFs inspection kept from going, shown on request (GET /api/file?id=N). */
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
  current?: () => { dictionary?: Pattern[]; domains?: string[]; upstream?: string; skipKinds?: readonly string[] };
  /** Counts saves of the running settings (no content), so the page can tell they changed. */
  settingsRev?: () => number;
  /**
   * What the 설정 tab can offer, in the snapshot so a setup done while the page is open shows: files
   * only once the inspector can read them (proxy.ts inspectorState), shadow mode only once its model
   * is set up (src/shadow-slot.ts ShadowSwitchState).
   */
  features?: () => { inspector: 'off' | 'checking' | 'ready' | 'failed' | 'unavailable' | 'models-missing'; shadow: ShadowSwitchState | null };
  /** Files would be inspected but the inspector is not set up: why, and what happens to files meanwhile (proxy.ts). */
  inspectorNotice?: () => { problem: 'unavailable' | 'models-missing'; files: 'strip' | 'block' | 'send' } | undefined;
  /** Request shapes this run saw that the proxy was not written for (src/shape.ts): names and value forms, never values. */
  unknownShapes?: () => string[];
  /** Inspected requests by request token state and client ("missing cowork", "ok other", "missing refused"…), this run, and whether it is required; none when not checked (proxy.ts authSeen). */
  requestAuth?: () => { required: boolean; counts: Record<string, number> } | undefined;
  /** The code running (src/code-version.ts, read at start), shown on the 관리 tab; none when unknown. */
  version?: string;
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
  inspectMode?: 'off' | 'strip' | 'block' | 'redact';
  /** Whether the dashboard can switch strip and redact while running (proxy.ts switchable): the page names the choice to pick before the settings tab loads. */
  inspectSwitchable?: boolean;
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
  /** Scan the secret files of Claude Code's projects, the credential files and the config's paths now (whichever are on); throws if it failed. */
  learnNow?: () => LearnReport;
  /** How a text would be masked now, without the vault learning it. */
  preview?: (text: string) => { masked: string; found: Record<string, number> };
  /** Masking on/off for Claude Code (src/switch.ts). Absent: the page has no switch. Throws when a settings file cannot be written. */
  onOff?: { status(): SwitchStatus; set(on: boolean): SwitchStatus };
  /**
   * Shadow mode's candidates (docs/model-shadow.md "대시보드"), when it is on: their list, the
   * judgments, and 마스킹하기 (proxy.ts maskShadow: throws when the vault file cannot be saved).
   */
  shadow?: { watch: ShadowHooks; mask(id: string): { masked: boolean; reason?: 'gone' | 'allowed' | 'full' | 'skipped' }; problem?(): string | undefined };
}

export const API = new Set(['/api', '/api/reset', '/api/forget', '/api/forget-all', '/api/unmask', '/api/learn', '/api/clear-exposed', '/api/ack-weakened', '/api/config', '/api/preview', '/api/file', '/api/diagnostics', '/api/switch', '/api/shadow', '/api/shadow-mask', '/api/language']);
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
  '/text-ko.js': { file: 'text-ko.js', type: 'text/javascript; charset=utf-8' },
  '/text-en.js': { file: 'text-en.js', type: 'text/javascript; charset=utf-8' },
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/favicon.svg': { file: 'favicon.svg', type: 'image/svg+xml' },
  '/alert-bad.svg': { file: 'alert-bad.svg', type: 'image/svg+xml' },
  '/alert-warn.svg': { file: 'alert-warn.svg', type: 'image/svg+xml' },
  '/alert-info.svg': { file: 'alert-info.svg', type: 'image/svg+xml' },
  '/chevron.svg': { file: 'chevron.svg', type: 'image/svg+xml' },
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

/**
 * index.html in a language: index.html is written in Korean (lang="ko", text-ko.js), so the other
 * language swaps both. Throws when either is missing: a page that silently kept Korean is caught at start.
 */
export function pageIn(html: string, lang: 'ko' | 'en'): string {
  const marks = ['<html lang="ko">', '<script src="text-ko.js" defer></script>'];
  for (const m of marks) if (html.split(m).length !== 2) throw new Error(`index.html: expected one ${m}`);
  return html.replace(marks[0], `<html lang="${lang}">`).replace(marks[1], `<script src="text-${lang}.js" defer></script>`);
}

export function createDashboard(deps: DashboardDeps): (req: Request, url: URL) => Promise<Response> {
  const dir = join(import.meta.dirname, 'dashboard');
  const files = new Map(Object.entries(ASSETS).map(([p, a]) => [p, { body: readFileSync(join(dir, a.file)), type: a.type }]));
  // The page in the language now (docs/i18n.md "표면마다 언어를 아는 길"): its <html lang> and its text
  // table. Known without the token, so a token error or a server not answering shows in that language too.
  const page = Object.fromEntries((['ko', 'en'] as const).map((lang) => [lang, pageIn(String(files.get('/')!.body), lang)]));
  const token = deps.token ? Buffer.from(deps.token) : undefined;

  const reply = (status: number, body: ConstructorParameters<typeof Response>[0], type = 'text/plain; charset=utf-8') =>
    new Response(body, { status, headers: { ...SECURITY_HEADERS, 'content-type': type } });
  const json = (body: unknown) => reply(200, JSON.stringify(body), 'application/json');
  // A refusal of the settings in its own words (the page shows it); anything else by name: a save
  // and 마스킹하지 않기 build regexes from the remembered values, which V8 quotes when one cannot run.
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
      if (!tokenOk(req)) return reply(403, `missing or wrong token: open the address \`${cliCommand('dashboard')}\` prints`);
      if (sub === '/api') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        const top = Math.min(TOP_MAX, Math.max(1, Number(url.searchParams.get('top')) || 50));
        const q = url.searchParams;
        return json(snapshot(deps, q.get('values') === '1', top, q.get('scope') ?? '', q.get('detail') ?? ''));
      }
      if (sub === '/api/diagnostics') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        return reply(200, diagnostics(deps));
      }
      if (sub === '/api/file') {
        if (req.method !== 'GET') return reply(405, 'method not allowed');
        // cover=1: the covered picture that went in its place (a PNG, sent-files.ts covered).
        const f = deps.sentFiles?.get(Number(url.searchParams.get('id')), url.searchParams.get('cover') === '1');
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
          return r.masked ? json(r) : reply(409, r.reason === 'allowed' ? 'the value is on the allow list' : r.reason === 'skipped' ? 'the kind is not protected' : 'no room left for remembered values');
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
          const r = deps.forgetAll();
          // The files left out go too, with the values read from them (memory only): kept until a
          // reset or a restart otherwise, they would still show what everything was forgotten for.
          // The cleaned copies with them, as at a reset: those of files left out show the values too.
          deps.sentFiles?.clear();
          deps.cleanCache?.clear();
          return json(r);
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
      if (sub === '/api/language') {
        // {"language": "ko"|"en"}: the state folder's language file (hooks/i18n.mjs), for every surface at
        // once; the page loads itself again to be made in it.
        if (req.method !== 'POST') return reply(405, 'method not allowed');
        const b = await jsonBody(req);
        if (!b || (b.language !== 'ko' && b.language !== 'en')) return reply(400, 'body must be JSON {"language": "ko" | "en"}');
        try {
          writeLanguage(b.language);
        } catch (err) {
          return reply(500, `not changed: ${errorText(err)}`);
        }
        return json({ language: b.language });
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
        // The list only: the values stay remembered (and masked), the counts stay as they are. The
        // secrets seen in images/PDFs sent go with it (sent-files.ts ackSent), memory-only too: their
        // records are kept in memory then, and the warning lists them all the same.
        if (!deps.stats?.clearExposed && !deps.sentFiles) return reply(409, 'stats are not recorded with a memory-only vault');
        try {
          deps.stats?.clearExposed?.();
        } catch (err) {
          return reply(500, `list not cleared: ${(err as Error).message}`);
        }
        deps.sentFiles?.ackSent();
        return json({ cleared: true });
      }
      if (sub === '/api/reset') {
        // The stats first: a failed save leaves both as they were. Then the request records from the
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
    const body = sub === '/' ? page[language()] : asset.body;
    return reply(200, req.method === 'HEAD' ? null : body, asset.type);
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

/**
 * Folder keys for this run: the page groups sessions by them and asks for a folder's counts by one
 * (snapshot scope). Keyed by the real folder, so two folders that hide alike (their names masked
 * the same way) stay apart; an HMAC with a key of this run, so the key says nothing of the path.
 */
const FOLDER_KEY = randomBytes(32);
const folderKey = (path: string): string => createHmac('sha256', FOLDER_KEY).update(path).digest('hex').slice(0, 16);

type Names = { cwd?: string; title?: string; folder?: string; root?: string; worktree?: string };

/**
 * A session's folder and title, hidden like sessionsView says; nothing when Claude Code's file is
 * not found. folder: the key of its repository (root: the main checkout, worktree: the linked
 * worktree's name, when the session ran in one), else of its folder.
 */
function sessionNames(deps: DashboardDeps, id: string, withValues: boolean): Names {
  const info = deps.sessionInfo?.(id);
  const hide = (s: string) => (withValues ? s : deps.vault.hide(s, deps.detect?.(s) ?? []));
  const home = info?.root ?? info?.cwd;
  return {
    ...(info?.cwd && { cwd: hide(tilde(info.cwd)) }),
    ...(info?.title && { title: hide(info.title) }),
    ...(home && { folder: folderKey(home) }),
    ...(info?.root && { root: hide(tilde(info.root)) }),
    ...(info?.worktree && { worktree: hide(info.worktree) }),
  };
}

/**
 * The folder and title of each session the page names outside the sessions list (which leaves out
 * those with nothing masked, held or found): the failures', the held files' and the candidates'.
 * Hidden the same way.
 */
function sessionNamesView(deps: DashboardDeps, ids: Iterable<string>, withValues: boolean): Record<string, Names> {
  const out: Record<string, Names> = Object.create(null);
  for (const id of ids) if (!(id in out)) out[id] = sessionNames(deps, id, withValues);
  return out;
}

/** Every session id the failures, held files and shadow candidates name. */
function namedSessions(deps: DashboardDeps): Set<string> {
  const ids = new Set<string>();
  for (const e of deps.activity.failures) if (e.session) ids.add(e.session);
  for (const f of deps.sentFiles?.held() ?? []) for (const id of f.held.sessions ?? []) ids.add(id);
  for (const c of deps.shadow?.watch?.candidates?.() ?? []) for (const id of c.sessions ?? []) ids.add(id);
  return ids;
}

/**
 * What the 통계 tab narrows to (snapshot scope): one session (s:<id>), the sessions of one folder
 * (f:<folder key>), the sessions whose folder is not known (nofolder: their transcript is gone), or
 * the hits no session counts (loose: requests without a session id, sessions dropped past
 * SESSIONS_MAX, and hits from before sessions were counted); '' for all.
 */
type Scope = { by: 'session'; id: string } | { by: 'folder'; key: string } | { by: 'nofolder' } | { by: 'loose' };
function scopeOf(v: string): Scope | undefined {
  if (v === 'loose') return { by: 'loose' };
  if (v === 'nofolder') return { by: 'nofolder' };
  const [by, rest] = [v.slice(0, 2), v.slice(2).toLowerCase()];
  if (by === 's:' && SESSION_ID.test(rest)) return { by: 'session', id: rest };
  if (by === 'f:' && /^[0-9a-f]{16}$/.test(rest)) return { by: 'folder', key: rest };
  return undefined;
}

/** The sessions a scope takes in (none for loose), by id. */
function scopeSessions(deps: DashboardDeps, scope: Scope): [string, SessionHits][] {
  const all = deps.stats?.data.sessions;
  if (!all) return [];
  if (scope.by === 'session') return Object.hasOwn(all, scope.id) ? [[scope.id, all[scope.id]]] : [];
  if (scope.by === 'folder') return Object.entries(all).filter(([id]) => sessionNames(deps, id, true).folder === scope.key);
  if (scope.by === 'nofolder') return Object.entries(all).filter(([id]) => !sessionNames(deps, id, true).folder);
  return [];
}

/** label → in how many of the sessions it was counted: the page lists a kind's values by it. */
function sessionCounts(sessions: Iterable<[string, SessionHits]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [, s] of sessions) for (const l of Object.keys(s.hits)) out.set(l, (out.get(l) ?? 0) + 1);
  return out;
}

/** The hits no listed session holds: a request without a session id, or a session dropped past SESSIONS_MAX. */
function looseHits(data: StatsData): Record<string, number> {
  const out: Record<string, number> = Object.create(null);
  const inSessions = new Map<string, number>();
  for (const s of Object.values(data.sessions ?? {})) for (const [l, n] of Object.entries(s.hits)) inSessions.set(l, (inSessions.get(l) ?? 0) + n);
  for (const [l, n] of Object.entries(data.hits)) {
    const left = n - (inSessions.get(l) ?? 0);
    if (left > 0) out[l] = left;
  }
  return out;
}

const withSessions = <R extends { label: string }>(rows: R[], counts: Map<string, number>) => rows.map((r) => ({ ...r, sessions: counts.get(r.label) ?? 0 }));

/** The sessions' hits by source, added up. */
function sumSources(list: Iterable<SourceHits | undefined>): SourceHits {
  const out: SourceHits = Object.create(null);
  for (const s of list) if (s) mergeSources(out, s);
  return out;
}

/** The hits by source no listed session holds, as looseHits. */
function looseSources(data: StatsData): SourceHits {
  const inSessions = sumSources(Object.values(data.sessions ?? {}).map((s) => s.src));
  const out: SourceHits = Object.create(null);
  for (const [l, by] of Object.entries(data.hitSources ?? {})) {
    for (const [src, n] of Object.entries(by) as [HitSource, number][]) {
      const left = n - (inSessions[l]?.[src] ?? 0);
      if (left > 0) (out[l] ??= Object.create(null))[src] = left;
    }
  }
  return out;
}

/**
 * Each value with its hits in this scope by source (sources.ts), for the page's source chips. What
 * its count holds beyond them was counted before sources were: the page shows it as 출처 모름.
 */
const withSources = <R extends { label: string }>(rows: R[], src: SourceHits) =>
  rows.map((r) => (Object.hasOwn(src, r.label) ? { ...r, src: { ...src[r.label] } } : r));

/**
 * One scope's counts laid out like the report's, each value with how many of the scope's sessions
 * it came up in (none for loose). since: the scope's first hit (the stats' start for loose).
 */
function scopeReport(deps: DashboardDeps, raw: string, withValues: boolean, top: number) {
  const data = deps.stats?.data;
  const scope = scopeOf(raw);
  if (!data || !scope) return null;
  const sessions = scopeSessions(deps, scope);
  let hits: Record<string, number>;
  let since: string;
  let src: SourceHits;
  if (scope.by === 'loose') {
    hits = looseHits(data);
    src = looseSources(data);
    since = data.since;
  } else {
    if (!sessions.length) return null;
    hits = Object.create(null) as Record<string, number>;
    for (const [, s] of sessions) for (const [l, n] of Object.entries(s.hits)) hits[l] = (hits[l] ?? 0) + n;
    src = sumSources(sessions.map(([, s]) => s.src));
    since = sessions.map(([, s]) => s.first).sort()[0];
  }
  const r = buildReport({ since, hits }, deps.vault, { top, withValues });
  return { scope: raw, since: r.since, total: r.total, distinct: r.distinct, byKind: r.byKind, valuesByKind: r.valuesByKind, top: withSources(withSessions(r.top, sessionCounts(sessions)), src) };
}

/**
 * Where one value came up (snapshot detail): its hits in each listed session, and the hits no
 * session holds (loose), each by source too (src, looseSrc: what a count holds beyond them is of
 * unknown source). The page shows them, narrowed to its scope, when the value is opened.
 */
function labelDetail(deps: DashboardDeps, label: string) {
  const data = deps.stats?.data;
  if (!data || !Object.hasOwn(data.hits, label)) return null;
  const sessions: Record<string, number> = Object.create(null);
  const src: Record<string, Partial<Record<HitSource, number>>> = Object.create(null);
  let inSessions = 0;
  for (const [id, s] of Object.entries(data.sessions ?? {})) {
    const n = s.hits[label];
    if (n) {
      sessions[id] = n;
      inSessions += n;
      if (s.src && Object.hasOwn(s.src, label)) src[id] = { ...s.src[label] };
    }
  }
  const looseSrc: Partial<Record<HitSource, number>> = {};
  const all = data.hitSources && Object.hasOwn(data.hitSources, label) ? data.hitSources[label] : {};
  for (const [k, n] of Object.entries(all) as [HitSource, number][]) {
    const left = n - Object.values(src).reduce((sum, by) => sum + (by[k] ?? 0), 0);
    if (left > 0) looseSrc[k] = left;
  }
  return { label, sessions, loose: Math.max(0, data.hits[label] - inSessions), src, looseSrc };
}

function snapshot(deps: DashboardDeps, withValues: boolean, top: number, scope = '', detail = '') {
  const a = deps.activity;
  const cur = deps.current?.();
  const report = deps.stats ? unnamedUnused(buildReport(deps.stats.data, deps.vault, { dictionary: cur?.dictionary, domains: cur?.domains, top, withValues })) : null;
  return {
    now: new Date().toISOString(),
    proxy: {
      started: a.started,
      activitySince: a.since,
      requests: a.requests,
      blocked: a.blocked,
      upstreamErrors: a.upstreamErrors,
      restoreErrors: a.restoreErrors,
      reasons: a.reasons,
      vaultSize: deps.vault.size,
      // Forgotten places included: an older version cannot read them, so forget-all clears them too.
      vaultSlots: deps.vault.slots().length,
      vaultKinds: vaultKinds(deps.vault),
      vaultRoom: deps.vault.room,
      numbering: deps.numbering?.(),
      persistent: deps.stats !== undefined,
      failures: a.failures,
      keptFiles: deps.sentFiles?.ids() ?? [],
      keptCovers: deps.sentFiles?.coverIds() ?? [],
      heldFiles: heldView(deps.sentFiles, deps.vault, withValues),
      fileSecrets: fileSecrets(deps.sentFiles, deps.vault, validExposed(deps.stats?.data.exposed), withValues),
    },
    // The page warns while this is not the default: a change made behind the user's back shows.
    upstream: cur?.upstream,
    weakened: weakView(deps),
    // Kinds left unprotected (config "skipKinds", names only): the header says so beside 보호 중.
    skipKinds: cur?.skipKinds ?? [],
    pendingFile: deps.pendingFile?.() ?? null,
    connection: connectionView(deps),
    // Whether the page names `trustbutmask …` in what to run, or the npm script (src/cli-hint.ts).
    cli: cliReady(),
    inspector: deps.inspectorNotice?.() ?? null,
    version: deps.version ?? null,
    restart: deps.restartNeeded?.() ?? null,
    keyStore: deps.noKeyStore ?? null,
    onOff: onOffView(deps),
    inspectMode: deps.inspectMode ?? 'off',
    inspectSwitchable: deps.inspectSwitchable === true,
    // With inspection off, whether files still go (allowBinary on): the 통계 tab's 이미지·PDF 보내지 않기 is spent once they don't.
    sendsUnchecked: deps.weakened ? deps.weakened().items.some((i) => i.key === 'inspectBinary') : null,
    settingsEditable: deps.config !== undefined,
    settingsRev: deps.settingsRev?.() ?? 0,
    features: deps.features?.() ?? null,
    learned: learnedView(deps.learned?.(), withValues),
    shadow: shadowView(deps.shadow?.watch, withValues, deps.shadow?.problem?.()),
    report: report && { ...report, top: withSources(withSessions(report.top, sessionCounts(Object.entries(deps.stats?.data.sessions ?? {}))), deps.stats?.data.hitSources ?? {}) },
    sessions: deps.stats ? sessionsView(deps, withValues) : null,
    sessionNames: sessionNamesView(deps, namedSessions(deps), withValues),
    scopeReport: scopeReport(deps, scope, withValues, top),
    labelDetail: labelDetail(deps, detail),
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
      ...(c.sources && { sources: c.sources }), // where in the requests it came up: the page's source filter
      score: c.score,
      seen: c.seen,
      at: new Date(c.at).toISOString(),
      last: new Date(c.last).toISOString(),
      ...(c.verdict && { verdict: c.verdict }),
      ...(c.sessions && { sessions: c.sessions }), // ids only: the page's session filter
      ...(c.sessionSources && { sessionSources: c.sessionSources }), // the source filter of a scoped page
      length: [...c.value].length,
      hint: partOf(c.value, SHADOW_MASK_KIND[kindOf(c)]),
      ...(withValues && { value: c.value, before: c.before, after: c.after }),
    })),
    tally: Object.fromEntries(SPAN_KINDS.map((k) => [k, w.tally?.(k) ?? {}])),
    problem: problem ?? null,
    stats: w.stats ? { ...w.stats, failed: { ...w.stats.failed }, byContext: { ...w.stats.byContext } } : null,
  };
}

/**
 * The files inspection kept from going (src/sent-files.ts), latest first, with the values their text
 * showed as the masked values go (heldHit): those held this run by their values, those from before a
 * restart by what their records kept (pastHit).
 */
function heldView(files: SentFiles | undefined, vault: Vault, withValues: boolean) {
  if (!files) return [];
  return files.held().map(({ held, rec, live, ...f }) => ({
    ...f,
    outcome: held.outcome,
    found: held.found,
    ...(held.failed && { failed: held.failed }),
    ...(held.pending && { pending: true }),
    ...(held.boxes && { boxes: held.boxes }),
    ...(held.covers && { covers: held.covers }), // the requests it went covered in
    ...(held.was && { was: held.was }), // counted as left out or refused before: the 제외한 파일 notes find its record here
    times: held.times,
    last: held.last,
    ...(held.sessions && { sessions: held.sessions }), // ids only: the page's session filter
    ...(held.sources && { sources: held.sources }), // the page's source filter
    ...(held.sessionSources && { sessionSources: held.sessionSources }), // the source filter of a scoped page
    // A live hit by its record's id (the same index): a value forgotten since has a new one there, as its ack does (sent-files.ts forget).
    hits: live ? held.hits.map((h, i) => heldHit(h, vault, withValues, files, rec[i]?.id)) : rec.map((r) => pastHit(r, vault, withValues, files)),
  }));
}

type HeldHitView = { kind: string; label?: string; id: string; value?: string; length: number; hint?: string; unknown?: true; past?: true };

/**
 * The secrets that went in an image or PDF sent whole (a file held later for them, sent marked), not
 * yet cleared (acked) and not already listed as gone in text (stats.ts exposed, by label): one per
 * value. The overview's warning and the hooks' count both come from here, so they agree. One listed
 * in text has its time noted for its id (SentFiles.noteExposed), so it is not new to the hooks once
 * the text row goes (a kind forgotten, a value let go) and the file row shows it instead.
 */
export function fileSecrets(files: SentFiles | undefined, vault: Vault, exposed: Record<string, string> | undefined, withValues = false): HeldHitView[] {
  const asText = new Set(Object.keys(exposed ?? {}));
  const found = new Map<string, HeldHitView>();
  for (const f of heldView(files, vault, withValues)) {
    if (!f.sent) continue;
    for (const h of f.hits) {
      if (h.kind !== 'SECRET' || f.acked?.includes(h.id)) continue;
      if (h.label && asText.has(h.label)) files!.noteExposed(h.id, Date.parse(exposed![h.label]));
      else found.set(h.label ?? h.id, h);
    }
  }
  return [...found.values()];
}

/**
 * One value a held file showed, as the masked values go: by length and part, and whole with values.
 * A remembered one also by label, so the page can offer 마스킹하지 않기. The rest are shown too: with
 * values on, the page can open the file itself, so hiding the text read from it kept nothing from
 * the page and left the user guessing which text it was. unknown: neither remembered nor found by a
 * term or domain of the settings, only seen in the file. When any kind (the remembered one, or one
 * the file's text was found as) has a part of its own (SHORT_KINDS), the value goes by that kind,
 * so the kind said and the part agree.
 */
function heldHit(h: FileHit, vault: Vault, withValues: boolean, files: SentFiles, recId?: string): HeldHitView {
  const label = vault.labelOf(h.value);
  // The row's key on the page, remembered or not (two values of one part and length are two rows):
  // an HMAC (sent-files.ts hitId), so the id says nothing of the value, and the one its record
  // keeps, so a value is one row before and after a restart, and before and after it is remembered.
  const id = recId ?? files.hitId(h.value);
  const found = [h.kind, ...(h.also ?? [])];
  const from = { ...(label && { label }), ...(!label && !found.some((k) => k === 'DICT' || k === 'DOMAIN') && { unknown: true as const }) };
  const remembered = label && vault.get(label)?.kind;
  const short = [...(remembered ? [remembered] : []), ...found].find((k) => SHORT_KINDS.has(k));
  const kind = remembered || short || h.kind;
  const hint = partOf(h.value, short || kind);
  return { kind, ...from, id, length: [...h.value].length, ...(hint && { hint }), ...(withValues && { value: h.value }) };
}

/**
 * One value of a file held before a restart, from its record (src/held-store.ts). Its label while the
 * vault still has that label for a value of the same HMAC (a kind forgotten whole numbers its labels
 * anew): then just as heldHit shows it, the value coming from the vault. Otherwise its length only
 * (past: the value is not kept anywhere), by its id.
 */
function pastHit(r: HeldHitRecord, vault: Vault, withValues: boolean, files: SentFiles): HeldHitView {
  const e = r.label ? vault.get(r.label) : undefined;
  if (e && files.hitId(e.value) === r.id) return heldHit({ kind: r.kind, value: e.value, ...(r.also && { also: r.also }) }, vault, withValues, files);
  const found = [r.kind, ...(r.also ?? [])];
  const kind = found.find((k) => SHORT_KINDS.has(k)) || r.kind;
  return { kind, ...(!found.some((k) => k === 'DICT' || k === 'DOMAIN') && { unknown: true as const }), id: r.id, length: r.length, past: true };
}

/** Unhit entries go by key only in the snapshot: their names come with the settings card (unusedView), which shows the entries anyway. */
function unnamedUnused<R extends { unused: { key: string; entry?: string }[] }>(r: R): R {
  return { ...r, unused: r.unused.map(({ key }) => ({ key })) };
}

/**
 * For the marks on the settings card, by the entries of the settings in effect since the stats
 * started: the ones nothing came from (unused, report.ts entryCounts; none it cannot judge). How
 * many times the others masked is not sent: the card does not show it, as it tells the user nothing
 * to do. Named here whatever ?values says: the card shows the entries themselves anyway. None right
 * after a reset (every entry is unhit then) or without stats. Not in the snapshot, which goes every
 * 5 seconds.
 */
function unusedView(deps: DashboardDeps): { unused: { key: 'dictionary' | 'domains'; entry?: string }[]; unusedSince?: string } {
  if (!deps.stats) return { unused: [] };
  try {
    const cur = deps.current?.();
    const data = deps.stats.data;
    if (!Object.values(data.hits).some((n) => n > 0)) return { unused: [], unusedSince: data.since };
    const counts = entryCounts(data.hits, deps.vault, cur?.dictionary ?? [], cur?.domains ?? []);
    return { unused: counts.filter((c) => c.count === 0).map(({ key, entry }) => ({ key, entry })), unusedSince: data.since };
  } catch {
    return { unused: [] }; // only marks: never what keeps the settings card from opening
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
    failures: a.failures.map((e) => ({ outcome: e.outcome, status: e.status, reason: e.reason, diag: e.diag })),
    totals: a.totals,
    kinds: vaultKinds(deps.vault),
    settings: deps.diagnosticSettings?.(),
    inspector: deps.inspectorNotice?.(),
    restart: deps.restartNeeded?.(),
    keyStore: deps.noKeyStore,
    shapes: deps.unknownShapes?.(),
    requestAuth: deps.requestAuth?.(),
    learned: l ? { patterns: l.patterns, files: l.files, added: Object.values(l.added).reduce((x, y) => x + y, 0), missing: l.missing.length, skippedFiles: l.skippedFiles } : null,
    shadow: shadowCounts(deps.shadow),
  });
}

/** Shadow mode for the diagnostics summary: counts only (judgments summed over contexts, by kind). */
function shadowCounts(sh: DashboardDeps['shadow']): DiagnosticsInput['shadow'] {
  if (!sh) return null;
  const st = sh.watch.stats;
  const judged = Object.fromEntries(SPAN_KINDS.map((k) => [k, {}])) as Record<SpanKind, Record<string, number>>;
  for (const kind of SPAN_KINDS) {
    for (const row of Object.values(sh.watch.tally?.(kind) ?? {})) for (const [k, n] of Object.entries(row ?? {})) judged[kind][k] = (judged[kind][k] ?? 0) + (n ?? 0);
  }
  return {
    read: st?.read ?? 0,
    ...(st?.readSecond && { readSecond: st.readSecond }),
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
  if (s.skipKinds?.length) out.push({ key: 'skipKinds', count: s.skipKinds.length });
  // Files refused (allowBinary off) go nowhere, checked or not.
  if (s.allowBinary && (s.inspectBinary ?? 'off') === 'off') out.push({ key: 'inspectBinary' });
  else if (s.allowBinary) {
    // Images whose values are covered go, not left out as under the default: values OCR misses go with them.
    if (s.inspectBinary === 'redact') out.push({ key: 'redact' });
    if (s.inspectFail === 'send') out.push({ key: 'inspectFail' });
  }
  return out;
}

export type Weakened = { key: 'allow' | 'skipKinds' | 'inspectBinary' | 'redact' | 'inspectFail'; count?: number };

/**
 * A hand edit waiting to be applied, for the overview: which settings differ (names, never entries)
 * and whether applying it masks less than now. The entries go in the question of 파일 내용 적용.
 * upstream: the file's API address when it differs from the running one, applied only by a restart.
 * port: the port the next start takes when it differs from the running one (proxy.ts pendingFile),
 * applied only by the install script, which rewrites ANTHROPIC_BASE_URL too.
 */
export type PendingFile = { changed: PendingKey[]; weaker: boolean; upstream?: string; port?: number };
export type PendingKey = 'dictionary' | 'domains' | 'allow' | 'allowBinary' | 'binaryCleanFail' | 'inspectBinary' | 'learnCredentials' | 'learnProjects' | 'shadowMode' | 'skipKinds' | 'team';

type Lists = Pick<Settings, 'dictionary' | 'domains' | 'allow'>;

/**
 * What a hand edit changes, compared the way the proxy treats entries (app.js `changes`/`weaker`
 * word the same with the entries, for the question of 파일 내용 적용): order, duplicates and the case of a domain do
 * not count. `fileTeam` undefined: a shared file cannot be read, which the 설정 tab says (a save
 * cannot apply until it is fixed): not an edit waiting here, and weighed as running. Masking less: an entry left out of the words or domains to mask, one
 * added to those not to mask, a kind left unprotected, files turned on, images covered instead of left out,
 * metadata that cannot be cleaned sent. inspectBinary: only a mode the proxy applies while running
 * (proxy.ts pendingFile puts the running one in place of another).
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
  if (file.inspectBinary !== running.inspectBinary) changed.push('inspectBinary');
  if (file.allowBinary && file.inspectBinary === 'redact' && running.inspectBinary !== 'redact') weaker = true;
  if (file.learnCredentials !== running.learnCredentials) changed.push('learnCredentials');
  if (file.learnProjects !== running.learnProjects) changed.push('learnProjects');
  if (file.shadowMode !== running.shadowMode) changed.push('shadowMode');
  if (file.skipKinds.join() !== running.skipKinds.join()) changed.push('skipKinds');
  if (file.skipKinds.some((k) => !running.skipKinds.includes(k))) weaker = true;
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
