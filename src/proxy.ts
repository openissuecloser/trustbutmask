// Web-standard handler (Request → Response) so it can be tested without sockets.

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { entryPlace, readTeamFiles, resolvePort, teamDetector, withTeam, type Config, type TeamFile } from './config.ts';
import { t } from '../hooks/i18n.mjs';
import { budget, cuts, withinDeadline } from './deadline.ts';
import { Activity, createDashboard, dashboardAnswersUnread, DASHBOARD_PATH, fileSecrets, pendingChange, weakenedSettings, type PendingFile } from './dashboard.ts';
import type { SessionInfo } from './sessions.ts';
import type { SwitchStatus } from './switch.ts';
import { decodedForms } from './decode.ts';
import { ConfigError, errorText } from './error-text.ts';
import { Detector, DetectTimeout, IP_KINDS, type Kind } from './detect.ts';
import { ipDotted } from './ip.ts';
import { bracketBase } from './kr-address.ts';
import type { Pattern } from './patterns.ts';
import { forgetKind, forgetLabels } from './forget.ts';
import { describeLearning, scanForLearning, type LearnReport } from './learn.ts';
import { phraseKey, phraseText } from './mnemonic.ts';
import { machineValues, type MachineNames } from './machine.ts';
import { sessionOf, type FileOutcome, type StatsData } from './stats.ts';
import { numberingOf, type Numbering } from './store.ts';
import { binaries, BlockedError, inspectKey, maskRequest, twinOf, type MaskContext, type MaskStats } from './mask.ts';
import type { SourceHits } from './sources.ts';
import { kindOf, SHADOW_MASK_KIND, shadowTexts, type ShadowHooks } from './shadow-watch.ts';
import { notTyped, typedPrompts } from './prompts.ts';
import type { ShadowSlot } from './shadow-slot.ts';
import { checkedSettings, ConfigConflict, DEFAULT_UPSTREAM, onScreen, describeChange, mergeSettings, sameSettings, settingsOf, settingsWarnings, type ConfigFile, type Settings } from './settings.ts';
import { clientOf, newUnresolved, restoreMessage, restoreStream, type RestoreContext } from './restore.ts';
import { SentFiles, type HeldRecords } from './sent-files.ts';
import { unknownShapes } from './shape.ts';
import { CleanCache } from './binmeta.ts';
import type { Inspection, Inspector, SetupProblem } from './inspect.ts';
import { placeValues, RedactCache, redactKey, type Rect, type Redaction } from './redact.ts';
import type { NoKeyStore } from './keystore.ts';
import { BOUNDED_KINDS, Ledger, Vault, type Entry, type NewEntry, type Slot } from './vault.ts';
import { cliCommand, cliReady } from './cli-hint.ts';
import { REQUEST_TOKEN_HEADER } from './request-token.ts';

export interface ProxyOptions {
  upstream: string;
  dictionary?: Pattern[];
  allow?: Pattern[];
  domains?: string[]; // domains (and their subdomains) to mask
  allowBinary?: boolean;
  binaryCleanFail?: 'send' | 'block'; // allowBinary: a file whose metadata could not be cleaned (src/binmeta.ts)
  // allowBinary: the text inside each file, read by the inspector (src/inspect.ts) before masking.
  // Off or not is fixed at startup; the dashboard switches the modes while running (modeOf).
  inspectBinary?: 'off' | 'strip' | 'block' | 'redact'; // off when left out here (tests); server.ts passes the config's, strip by default
  inspectPdf?: 'strip' | 'block'; // a PDF showing values (config.ts pdfMode when left out)
  inspectFail?: 'send' | 'block'; // default block
  // "redact": paints boxes black on an image (src/redact.ts redactImage, sandboxed redact.py).
  // Without it no image can be covered, and each with values is left out as under "strip".
  redact?: (type: string, data: string, rects: readonly Rect[]) => Promise<Redaction>;
  // ready and stop: whether a file can be read (the 설정 tab offers sending files only then:
  // inspectorState), and the process ended again after a check made while files are off.
  inspector?: Pick<Inspector, 'inspect'> & Partial<Pick<Inspector, 'setupProblem' | 'start' | 'ready' | 'stop'>>;
  inspectWaitMs?: number; // how long a request waits for its files in all (default INSPECT_WAIT_MS)
  // Shadow mode (src/shadow-watch.ts): handed the strings a request masked for the first time, as
  // its upstream call starts. Watches only: never changes or holds up a request.
  // forgetAll with 모두 잊기; prune with the allow list after it may have changed (start, every save).
  // The rest is the dashboard's candidates list (src/dashboard.ts shadowView) and its buttons.
  // active, state and set (src/shadow-slot.ts ShadowSlot): turned on and off by a settings save
  // ("shadowMode"); the candidates list shows only while it is on. Without them it is on.
  shadow?: ShadowHooks & Partial<Pick<ShadowSlot, 'active' | 'state' | 'set'>>;
  shadowMode?: boolean; // config "shadowMode" at the start (live settings); shadow.set applies a change
  // The recording step of the defined-secrets check (docs/context-block.md): handed what the user
  // typed in each turn of the main conversation (src/prompts.ts), as sent, on a later turn of the
  // event loop. Watches only: never changes or holds up a request. A request Claude Code sends again
  // (after a 529, say) comes again: no header tells it apart.
  prompts?: { watch(texts: string[], info: { session?: string }): void };
  skipKinds?: string[]; // config "skipKinds" at the start (live settings): kinds not protected (src/protect.ts)
  dumpDir?: string; // debug: write outgoing (masked) bodies here. Never headers.
  // Where the dashboard's request records (failures, counts, totals) are saved (dashboard.ts activityPath). Without one they live in memory.
  activityFile?: string;
  // Persistent vault. renumber: keeps which numbering the labels are in across restarts (store.ts Numbering).
  store?: { load(): Slot[]; save(slots: Slot[]): void; renumber?(kind?: string): Numbering };
  // Labels and sizes only. data + reset (HitStats) also feed the dashboard.
  stats?: {
    add(hits: Record<string, number>, binary?: { type: string; bytes: number }[], exposed?: string[], files?: FileOutcome[], session?: string, sources?: SourceHits): void;
    data?: StatsData;
    reset?(all?: boolean, numbering?: string): void;
    setHits?(hits: Record<string, number>, keepExposed?: (label: string) => boolean, numbering?: string): void;
    clearExposed?(): void;
  };
  dashboardToken?: string; // without one the dashboard API refuses everything
  /** The request token (src/request-token.ts): which requests carry it is counted. None: a file that could not be made, or not checked (tests). */
  requestToken?: string;
  /** Config "requireRequestToken" (server.ts: on unless false): inspected requests without the token are refused, all of them when there is no token. */
  requireRequestToken?: boolean;
  learn?: string[]; // config "learn": files scanned at startup (and on each dashboard save) for values to know ahead
  learnCredentials?: boolean; // config "learnCredentials": the well-known credential files too (src/learn.ts)
  learnProjects?: boolean; // config "learnProjects": the secret files (.env and others) of Claude Code's projects too
  configFile?: ConfigFile; // lets the dashboard edit and apply the config while running
  team?: TeamFile[]; // config "include": shared entries added to the user's own; re-read on each dashboard save
  port?: number; // shown on the dashboard's 관리 tab
  /** TRUSTBUTMASK_PORT set it (server.ts): the config's port is not used, now or at the next start (a service keeps the env it was installed with). */
  portFromEnv?: boolean;
  /** The commands that remove this install, shown to copy on the dashboard's 관리 tab (src/purge.ts uninstallCommands): asked at each refresh, as the trustbutmask command may come or go. */
  uninstallCommands?: () => { uninstall: string; purge: string };
  machine?: MachineNames; // this computer's name, login name and git name, known ahead (src/machine.ts); server.ts passes them, tests leave them out
  /** The code on disk now (src/code-version.ts), read at creation and again on each look: differing means a restart is due. */
  codeVersion?: () => string;
  /** Where the records of the images/PDFs kept from going are written (src/held-store.ts HeldStore): none, memory only (tests, a memory-only vault). */
  heldStore?: HeldRecords;
  /** The vault runs memory-only for want of a key store (server.ts, src/keystore.ts NoKeyStore): what is missing. Not set for TRUSTBUTMASK_VAULT=memory. */
  noKeyStore?: NoKeyStore;
  /** Masking on/off for Claude Code (src/switch.ts): server.ts passes it, the dashboard shows and flips it. */
  onOff?: { status(): SwitchStatus; set(on: boolean): SwitchStatus };
  /** A Claude Code session's folder and title by its id (src/sessions.ts), for the dashboard's per-session counts. */
  sessionInfo?: (id: string) => SessionInfo | undefined;
  fetch?: typeof fetch;
  log?: (line: string) => void;
}

// A request waits this long for its files in all, then the unfinished ones fail as "pending"
// (inspectFail decides). The per-file timeout (inspect.ts) runs from when the process starts on a
// file, so without this a request with many files waited for the sum of them.
const INSPECT_WAIT_MS = 60_000;
// While the inspector is not set up, a look at its notice (session start, dashboard) tries starting
// it again at most this often (inspectorNotice).
const RETRY_NOTICE_MS = 120_000;
// While the inspector is not set up and the dashboard is open, its 설정 tab checks again at most this
// often whether it is now (inspectorState), so its switch comes on soon after the setup.
const RETRY_SETUP_MS = 30_000;
/** Strings remembered as counted in the activity's late total per send record, like the Ledger's size. */
const LATE_SEEN_MAX = 50_000;
/** Unknown request shapes remembered per run (src/shape.ts): far more than a Claude Code update brings. */
const SHAPES_MAX = 100;
/** Zeros grouped as the BRN rules and mask.ts learnKnownNumbers group digits: no number (forgetZeroNumbers). */
const ZERO_RUN = /^0+(?:[-. \u00a0+]0+)*$/;
/**
 * The kinds whose rules took all zeros once. A kind whose rule comes to refuse zeros goes here
 * too, so the zeros remembered before go at the next start.
 */
const ZERO_KINDS: ReadonlySet<Kind> = new Set<Kind>(['BRN', 'AWS_ACCOUNT', 'BANK_ACCOUNT', 'HEALTH_INS']);

/** Whether a mode reads the text inside files: any but off. */
const inspecting = (m: ProxyOptions['inspectBinary']): m is 'strip' | 'block' | 'redact' => m === 'strip' || m === 'block' || m === 'redact';

/** Resolves when every file is read, the time is up or the client hangs up, whichever comes first. */
function waitFor(all: Promise<unknown>, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
    if (signal.aborted) done();
    void all.then(done);
  });
}

const INSPECTED = new Set(['/v1/messages', '/v1/messages/count_tokens']);
// hooks/session-status.mjs asks this at session start. Answered here, never forwarded, and empty:
// it tells no more than that something answers on this port, which a page can find out anyway.
// x-trustbutmask: 1 tells the hook it is this proxy, not a dev server that answers every path with 200.
export const HEALTH_PATH = `${DASHBOARD_PATH}/health`;
/**
 * The install rerun the token refusals name (hooks/text-ko.mjs installAt): the trustbutmask command, or
 * the script in this repo. The dashboard's table says the same (test/i18n.test.ts).
 */
export const INSTALL_RUNS = { cli: { cmd: 'trustbutmask install', inRepo: false }, repo: { cmd: 'node scripts/install.mjs', inRepo: true } } as const;
// The request token is for this proxy alone: never sent on, whatever the path.
// expect: the http server has answered 100 Continue itself, and fetch refuses to send the header (curl
// adds it to a body over 1KB: such a request got 502).
const DROP_REQ = new Set(['host', 'connection', 'keep-alive', 'content-length', 'transfer-encoding', 'accept-encoding', 'proxy-connection', 'upgrade', 'expect', REQUEST_TOKEN_HEADER]);
const DROP_RES = new Set(['connection', 'keep-alive', 'content-length', 'transfer-encoding', 'content-encoding']);
/**
 * A request a browser made (an address typed into its bar is the one kind that gets past the browser
 * check): it carries Sec-Fetch headers, which Claude Code and API clients do not send. Its cookies
 * for 127.0.0.1 are those of every local server on any port, none of them the API's, and a cookie
 * the upstream set would be kept for 127.0.0.1 and sent to all of them: neither is passed on.
 * A client that sets a Cookie header itself (a gateway that wants one) keeps it.
 */
const fromBrowser = (h: Headers): boolean => h.has('sec-fetch-site') || h.has('sec-fetch-mode') || h.has('sec-fetch-dest');

/**
 * A path or a header a stranger chose, for a log line, the activity list or an answer: cut short.
 * One request line carries up to 16KB of it, and a web page can send as many as it likes.
 */
const CLIP = 120;
export const clip = (s: string): string => (s.length > CLIP ? `${s.slice(0, CLIP)}…` : s);
// Log lines a minute for one kind of refusal that needs no token: the rest are counted and told in one line.
// The service log is a plain file nothing rotates (src/service.ts).
const REFUSAL_LINES = 20;
const REFUSAL_WINDOW_MS = 60_000;

function errorResponse(status: number, message: string): Response {
  return Response.json(
    { type: 'error', error: { type: status === 400 ? 'invalid_request_error' : 'api_error', message: `[TrustButMask] ${message}` } },
    { status },
  );
}

/**
 * The system error code under a failed fetch (ENOTFOUND, ECONNREFUSED, UND_ERR_CONNECT_TIMEOUT,
 * SELF_SIGNED_CERT_IN_CHAIN…), from the cause chain or the first of an AggregateError's errors.
 * Only an upper-case name, never a message: those carry the host and address.
 */
export function connectCode(err: unknown): string | undefined {
  let e = err as { code?: unknown; errors?: { code?: unknown }[]; cause?: unknown } | undefined;
  for (let depth = 0; depth < 4 && e && typeof e === 'object'; depth++) {
    const code = e.code ?? (Array.isArray(e.errors) ? e.errors[0]?.code : undefined);
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,47}$/.test(code)) return code;
    e = e.cause as typeof e;
  }
  return undefined;
}

/** An entry of the user's lists by its place (placeOf): n is 1-based, in the shared file when there is one. */
type EntryAt = { list: 'dictionary' | 'allow'; n: number; file?: string };

/** What Claude Code shows when the upstream could not be reached. */
function unreachableResponse(err: unknown, code: string | undefined): Response {
  return errorResponse(502, t('reply.unreachable', (err as Error).message, code));
}

function forwardHeaders(src: Headers, drop: Set<string>): Headers {
  const h = new Headers();
  src.forEach((v, k) => {
    if (!drop.has(k.toLowerCase())) h.set(k, v);
  });
  return h;
}

/**
 * What restoring may see: this request's labels and the masked domains, as they were when it was
 * masked. Forgetting a kind renumbers its labels from 1; a response still streaming must not map
 * an old label to the new value that now holds its number.
 */
function restoreView(vault: Vault, labels: Set<string>): RestoreContext['vault'] {
  const scope = new Map<string, Entry>();
  for (const l of labels) {
    const e = vault.get(l);
    if (e) scope.set(l, e);
  }
  const domains = vault.entries().filter((e) => e.kind === 'DOMAIN');
  return { get: (l) => scope.get(l), entries: () => domains };
}


/** Log line time, Y-m-d H:i:s in local time: the macOS service log file has no time of its own. */
export function stamp(d: Date): string {
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/**
 * A log entry as written to the file: the time, then the text. Lines after the first (a notice's
 * follow-up steps, one command each) are indented under the text, so a reader sees they belong to it.
 */
export function logEntry(text: string, d: Date): string {
  const head = stamp(d);
  return `${head} ${text.split('\n').join(`\n${' '.repeat(head.length + 3)}`)}`;
}

/** Writes a log entry to stderr (the service log): the proxy's default log, and server.ts's for its own lines. */
export const logLine = (text: string): void => console.error(logEntry(text, new Date()));

/** The log line of a masked request: counts, kinds and sizes, never values. */
function maskLog(id: number, path: string, s: MaskStats, vaultSize: number, ms: string): string {
  const found = Object.entries(s.found).map(([k, n]) => `${k}+${n}`).join(',') || '-'; // no spaces: one key=value field
  const meta = (b: (typeof s.binary)[number]) => (b.unclean ? `(meta:unclean-${b.unclean})` : b.removed.length ? `(meta:${b.removed.join('+')})` : '');
  const text = (b: (typeof s.binary)[number]) => {
    const v = b.inspected;
    if (!v) return '';
    const found = Object.entries(v.found).map(([k, n]) => `${k}+${n}`);
    if (v.failed) found.push(`failed-${v.failed}`);
    const held = v.withheld ? `(withheld${v.uncovered ? `,uncovered-${v.uncovered}` : ''}${b.sentBefore ? ',sent-before' : ''})` : '';
    return `(text:${found.join('+') || '-'})${held}${v.covered ? `(covered:${v.covered.boxes})` : ''}`;
  };
  const bin = s.binary.length ? ` binary=${s.binary.map((b) => `${b.type}:${Math.max(1, Math.round(b.bytes / 1024))}KB${meta(b)}${text(b)}`).join(',')}` : '';
  return `[${id}] ${path} new=${found} leaves=${s.newLeaves}/${s.reusedLeaves}r posthoc=${s.postHoc}${s.exposed.length ? ` exposed=${s.exposed.length}` : ''}${bin} vault=${vaultSize} mask=${ms}ms`;
}

/** The outcomes of files kept from going (sent-files.ts HeldOutcome). */
const HELD_OUTCOMES: ReadonlySet<string> = new Set(['shown', 'unread', 'blocked']);

/**
 * What became of each file of a masked request, for the stats. One sent or left out without a
 * verdict that is read again next time (recheck) is left out until judged, as in the byte counts.
 */
function fileOutcomes(s: MaskStats): FileOutcome[] {
  return s.binary.flatMap((b): FileOutcome[] => {
    if (b.recheck) return [];
    const v = b.inspected;
    const found = Object.keys(v?.found ?? {});
    if (v?.withheld) return [found.length ? { key: b.key, type: b.type, outcome: 'shown', found } : { key: b.key, type: b.type, outcome: 'unread', ...(v.failed && { failed: v.failed }) }];
    if (v?.covered) return [{ key: b.key, type: b.type, outcome: 'covered', found }];
    if (v && !v.failed && !found.length) return [{ key: b.key, type: b.type, outcome: 'sent' }];
    // Why it went unchecked, as a reason under the outcome (stats files "unchecked.off"): inspection
    // was off, or it failed and "inspectFail" is "send". The page tells the two apart.
    const why = v ? v.failed : 'off';
    return [{ key: b.key, type: b.type, outcome: 'unchecked', ...(why && { failed: why }) }];
  });
}

/**
 * TRUSTBUTMASK_DUMP_DIR files of one request, named <base><suffix>: the masked request as sent, and
 * the upstream reply as received, before restoring (labels only, no values: as safe as the request
 * dump). A debugging aid only: a failed write never fails the request or the reply.
 */
function dumps(dir: string | undefined, base: string, log: (line: string) => void) {
  return {
    request(body: string): void {
      if (!dir) return;
      try {
        // Owner-only: the masked conversation still holds whatever detection missed.
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(dir, `${base}.json`), body, { mode: 0o600 });
      } catch (err) {
        log(`[warn] ${t('proxy.dumpFailed', (err as Error).message)}`); // the request still goes out masked
      }
    },
    reply(suffix: string, chunk: string | Uint8Array, append = false): void {
      if (!dir) return;
      try {
        (append ? appendFileSync : writeFileSync)(join(dir, base + suffix), chunk, { mode: 0o600 });
      } catch {
        // debugging aid only
      }
    },
  };
}

/** The `error.type` of an API error body when it reads as an enum, else undefined: never the message. */
export function apiErrorType(body: string): string | undefined {
  try {
    const t: unknown = JSON.parse(body)?.error?.type;
    return typeof t === 'string' && /^[a-z][a-z_]{0,39}$/.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

export function createProxy(opts: ProxyOptions) {
  const vault = new Vault(opts.store?.load());
  // Replaced whenever what was sent before may now be wrong: values forgotten (their entries hold
  // old labels) or learned (old entries hold them unmasked), and settings saved. A response still
  // streaming records into the old one, which is dropped. The files that went stay (Ledger.fresh).
  let ledger = new Ledger();
  // Replaced together when the dashboard saves the config; a request takes them, with the ledger,
  // after its body is read (its last await), so it sees all old or all new.
  // live: the user's own settings (what the page edits); team: the shared files' entries. What
  // masks is both together (withTeam).
  // Images/PDFs go out by default only while their text is inspected (a file showing values is left
  // out or the request refused); with inspection off they stay blocked unless allowBinary says so.
  const binDefault = inspecting(opts.inspectBinary);
  // "strip", "block" and "redact" read files the same way (the inspector, and the painter server.ts
  // gives for each), so a save switches between them while running, and the PDFs' mode with them.
  // Off takes a restart: the inspector, the painter and allowBinary's default are set up at startup.
  // redactable: an image can be covered (the painter given).
  const switchable = inspecting(opts.inspectBinary);
  const redactable = switchable && opts.redact !== undefined;
  const liveMode = (m: Settings['inspectBinary']): m is 'strip' | 'block' | 'redact' => (m === 'redact' ? redactable : switchable && (m === 'strip' || m === 'block'));
  /** How files are inspected under these settings: the saved choice when it applies while running, else as started. */
  const modeOf = (s: Settings): ProxyOptions['inspectBinary'] => (liveMode(s.inspectBinary) ? s.inspectBinary : opts.inspectBinary);
  /**
   * The file's settings, with its PDFs' mode as it runs while the images' waits for a restart (an
   * off): one the file leaves to follow images (config.ts pdfMode) would read as a change a save
   * applies, though it follows a mode not running. Started with the check off, no PDF mode runs at
   * all: the file's, even one written, waits for the restart as its inspectBinary does.
   */
  const fileSettings = (c: Config): Settings => {
    const s = settingsOf(c, binDefault);
    return switchable && (liveMode(s.inspectBinary) || c.inspectPdf !== undefined) ? s : { ...s, inspectPdf: live.inspectPdf };
  };
  /** The file's settings as a save would run them: a mode taken only at a restart stays the running one (the file keeps its own). */
  const asRunning = (s: Settings): Settings => (liveMode(s.inspectBinary) ? s : { ...s, inspectBinary: live.inspectBinary });
  let live: Settings = settingsOf(opts, binDefault);
  let team: TeamFile[] = opts.team ?? [];
  let liveRev = 0; // saves this run: the page shows a closed note again once what it is about may have changed
  let detector = teamDetector(live, team);
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? logLine;
  let seq = 0;
  // The request number of a masked request's response, for server.ts's lines about it (a stream cut off).
  const ids = new WeakMap<Response, number>();
  // A save of the vault failed and has not succeeded since: requests are refused until it does
  // (each one tries again), so a restart cannot reload an older file whose numbers now mean other values.
  let unsaved = false;
  const runId = new Date().toISOString().replace(/[:.]/g, '-'); // dump names stay unique across restarts
  const activity = new Activity(opts.activityFile, log);
  // Images/PDFs inspection kept from going, for the dashboard to show: their records kept across
  // restarts (opts.heldStore), their bytes in memory. Emptied with the stats.
  const sentFiles = new SentFiles(undefined, { ...(opts.heldStore && { store: opts.heldStore }), labelOf: (v) => vault.labelOf(v), warn: log });
  // A file left out or refused is counted once: the stats remember this run's (stats.ts), the records
  // the ones held before a restart that are still in the conversation.
  const heldOnce = (files: FileOutcome[]) => files.map((f) => (HELD_OUTCOMES.has(f.outcome) && sentFiles.recorded(f, f.outcome) ? { ...f, counted: true as const } : f));
  const cleanCache = new CleanCache();
  // Covered pictures ("redact") across requests: every image comes again on every turn.
  const redactCache = new RedactCache();
  /**
   * "redact": an image read that shows values is painted before masking, its boxes placed with the
   * detector and vault as they are now. Masking places them again with its own (values its request's
   * text adds included) and takes the picture only for the same boxes (mask.ts coverOf): one placed
   * otherwise is left out this time. Never throws (a rejection would hold the wait to its end):
   * nothing painted is nothing covered.
   */
  function cover(type: string, data: string, r: Inspection, out: Map<string, Redaction>): Promise<void> | undefined {
    const paint = opts.redact;
    if (modeOf(live) !== 'redact' || !paint || !type.startsWith('image/') || !('text' in r) || !r.spans) return undefined;
    let rects: Rect[] | undefined;
    try {
      rects = withinDeadline(budget(r.text.length), () => placeValues(r, detector, vault));
    } catch (err) {
      if (!(err instanceof DetectTimeout)) log(`[redact] ${errorText(err)}`);
      return undefined;
    }
    if (!rects?.length) return undefined;
    const boxes = rects;
    const key = redactKey(type, data, boxes);
    return redactCache.get(key, () => paint(type, data, boxes)).then((d) => void out.set(key, d));
  }
  const st = opts.stats;
  const dashStats = st?.data !== undefined && st.reset ? (st as { data: StatsData; reset(): void; clearExposed?(): void }) : undefined;
  /**
   * Forget every value of one kind while running, as `forget` did with the proxy stopped: the file
   * first (if that fails nothing changes), then memory, a fresh ledger, and the kind's counts.
   */
  function forget(kind: string): { removed: number } {
    const before = vault.slots().length;
    const r = apply(forgetKind(vault.slots(), kind, st?.data?.hits), kind, false, kind);
    if (vault.slots().length !== before) numbering = randomUUID(); // nothing renumbered when nothing changed
    return r;
  }
  /**
   * Which numbering the labels are in. A kind forgotten whole (or every value) numbers its labels
   * from 1 again, so a label a page read before that may now be another value: unmasking one
   * value by label needs the numbering the page saw. New at start too: a restart may follow one.
   */
  let numbering = randomUUID();
  /**
   * A new numbering for a kind (or for all), kept beside the vault, and the secret labels' one to give
   * the stats; undefined if it did not change or could not be written (the stats keep theirs, and a
   * stats save that goes through drops the stale labels anyway).
   */
  function renumber(kind?: string): string | undefined {
    if (!opts.store?.renumber) return undefined;
    if (kind && kind !== 'SECRET') return undefined; // the stats lists hold secret labels only
    try {
      return numberingOf(opts.store.renumber(kind), 'SECRET') ?? undefined; // never null: renumber writes a readable one
    } catch (err) {
      log(`[warn] ${t('server.renumber', (err as Error).message)}`);
      return undefined;
    }
  }
  /**
   * what: for the log, the kind forgotten whole, or why values were (allowed, unlisted, zero, unmask:
   * hooks/text-ko.mjs FORGET_WHAT), never text.
   * exposedToo: take the forgotten labels off the exposed secrets even when numbers are kept (forgetAllowed).
   * renumbers: the kind forgotten whole, whose labels count from 1 again.
   */
  function apply(r: ReturnType<typeof forgetKind>, what: string, exposedToo = false, renumbers?: string): { removed: number } {
    // Nothing forgotten, unless a kind's forgotten places alone were dropped: save those too.
    const changed = r.labels.size > 0 || r.kept.length !== vault.slots().length;
    if (changed) {
      const values = [...r.labels].flatMap((l) => vault.get(l)?.value ?? []);
      opts.store?.save(r.kept);
      vault.reset(r.kept);
      ledger = ledger.fresh();
      sentFiles.forget(values, { ack: exposedToo });
    }
    const dropExposed = exposedToo ? r.drop : r.dropExposed;
    // Unchanged vault, but the stats may still hold the kind's labels (a vault save that failed, or
    // the kind already gone): its next value is numbered 1, which a stale cleared label would hide.
    const stale = r.droppedHits > 0 || Object.keys(st?.data?.exposed ?? {}).some(dropExposed) || (st?.data?.exposedAck ?? []).some(dropExposed);
    if (changed || stale) {
      const numbering = renumbers ? renumber(renumbers) : undefined;
      try {
        st?.setHits?.(r.hits, (l) => !dropExposed(l), numbering);
      } catch (err) {
        log(`[warn] ${t('proxy.forgetStats', (err as Error).message)}`);
      }
    }
    if (!changed) return { removed: 0 };
    log(`[forget] ${t('proxy.forgot', what, r.labels.size, r.droppedHits)}`);
    return { removed: r.labels.size };
  }
  /** Whether detection finds v whole; when cut (src/deadline.ts), as if it did: what leans on it keeps v masked. */
  function foundWhole(det: Detector, v: string): boolean {
    try {
      return det.detect(v).some((h) => h.value === v);
    } catch (err) {
      if (!(err instanceof DetectTimeout)) throw err;
      return true;
    }
  }
  /**
   * An allow regex the time limit cut (Detector.allows): skipped from then on, so what it would let
   * go is masked. Logged once per Detector, by place only. Returns how many were told.
   */
  function noteSlowAllow(det: Detector): number {
    const slow = det.takeSlowAllow();
    for (const i of slow) log(`[warn] ${t('proxy.slowAllowSkipped', placeOf('allow', i))}`);
    return slow.length;
  }
  /**
   * An own or shared entry by its place in the merged list, as the settings page counts (the text
   * tables name it: hooks/text-ko.mjs entry). n: 1-based, in the shared file or the user's own list.
   * Of the settings the Detector was made of: the running ones unless given (a save's, before it is applied).
   * fileAt: where each of `own`'s dictionary entries is in the file the user sees, when `own` left some out.
   */
  function placeOf(list: 'dictionary' | 'allow', index: number, own: Settings = live, shared: readonly TeamFile[] = team, fileAt?: number[]): EntryAt {
    const at = entryPlace(own, shared, list, index);
    if (at.file) return { list, n: at.index + 1, file: at.file };
    const n = list === 'dictionary' && fileAt ? fileAt[at.index] : at.index;
    return { list, n: n + 1 };
  }
  /**
   * Detection 마스킹하지 않기 leans on, before anything is written: cut by the time limit
   * (src/deadline.ts), it is refused rather than worked out from half the values. `of`: the
   * settings the Detector was made of, to name an entry by; none for a Detector of one entry.
   */
  function vouched<T>(f: () => T, of?: { own: Settings; team: readonly TeamFile[]; fileAt?: number[] }): T {
    try {
      return f();
    } catch (err) {
      if (!(err instanceof DetectTimeout)) throw err;
      const p = err.place;
      // The slow entry, else the built-in rule, else neither (the text as a whole took too long).
      const at = p && 'list' in p && of ? placeOf(p.list, p.index, of.own, of.team, of.fileAt) : undefined;
      throw new ConfigError(t('settings.slow', at, p && 'rule' in p ? p.rule : undefined));
    }
  }
  /**
   * Whether d finds v as a whole value of this kind (not only a part of it), as a value of its own:
   * a host under a listed domain is a form of it (detect.ts subhost), and unmasking one host does
   * not take the domain out (it goes into allow, and the domain in it stays masked).
   */
  const findsWhole = (d: Detector, kind: string, v: string) => vouched(() => d.detect(v).some((h) => h.kind === kind && h.value === v && !h.form));
  /** Whether d finds v whole as this kind; undefined when cut (src/deadline.ts). */
  function wholeOrCut(d: Detector, kind: string, v: string): boolean | undefined {
    try {
      return d.detect(v).some((h) => h.kind === kind && h.value === v);
    } catch (err) {
      if (!(err instanceof DetectTimeout)) throw err;
      return undefined;
    }
  }
  /** A cut of detection (src/deadline.ts) as the request's refusal: what it stopped, by place or rule only. */
  function timeoutBlock(err: DetectTimeout): BlockedError {
    const p = err.place;
    if (p && 'list' in p) {
      const at = placeOf(p.list, p.index);
      const dashboard = cliCommand('dashboard', '--open');
      return p.list === 'dictionary'
        ? new BlockedError(`detection took too long (dictionary entry)`, t('block.slowDictionary', at, dashboard))
        : new BlockedError(`detection took too long (allow entry)`, t('block.slowAllow', at, dashboard));
    }
    if (p) {
      return new BlockedError(
        `detection took too long (built-in rule ${p.rule})`,
        t('block.slowRule', p.rule),
      );
    }
    return new BlockedError('detection took too long', t('block.slowText'));
  }
  /**
   * A value the allow list exempts is never masked when detected; one remembered before it was
   * allowed would still be masked by memory. Forget those (one by one, numbers kept) whenever the
   * allow list may have changed: at start and on every save. Returns how many. This computer's
   * names go by group: allowing one form of a name forgets its other forms too (machine.ts).
   */
  function forgetAllowed(det: Detector): { forgotten: number; failed?: true } {
    // Shadow mode's candidates the user now says not to mask: no use judging them.
    try {
      // And those of a kind left unprotected (config "skipKinds"): 마스킹하기 could do nothing with them.
      opts.shadow?.prune?.((v, kind) => det.allows(v) || (kind !== undefined && !det.protects(kind, v)));
    } catch (err) {
      log(`[warn] ${t('proxy.shadowPrune', errorText(err))}`);
    }
    const held = new Set(opts.machine ? machineValues(opts.machine, (v) => det.allows(v)).held : []);
    const machineHeld = (e: Entry) => (BOUNDED_KINDS.has(e.kind) || e.kind === 'NAME') && held.has(e.value);
    // A remembered address's integer form (mask.ts learnKnownNumbers) goes with the address.
    // Its written forms too (an integer URL-encoded, learnWrittenForms), as decodedForms below.
    const dottedAllowed = (e: Entry) =>
      IP_KINDS.has(e.kind) &&
      decodedForms(e.value).some((v) => {
        const d = ipDotted(v);
        return d !== null && det.allows(d);
      });
    // A password's decoded twin (mask.ts twinOf) goes with its allowed written form: allow matches
    // exactly, and the twin's decodedForms do not hold the written one (the other way round they do).
    const allowedTwins = new Set<string>();
    for (const e of vault.entries()) {
      const t = twinOf(e.value, e.kind);
      if (t !== undefined && det.allows(e.value)) allowedTwins.add(t);
    }
    // An address's glued-bracket form (kr-address.ts buildingForm) goes with the allowed address,
    // which no longer brings it. Not an address that ends in a bracket itself (152(역삼동)): detected
    // as a value of its own, forgetting it would only bring it back.
    // Its written forms too (learnWrittenForms), as decodedForms below.
    const bracketAllowed = (e: Entry) =>
      e.kind === 'ADDRESS' &&
      decodedForms(e.value).some((v) => {
        const base = bracketBase(v);
        return base !== undefined && det.allows(base) && !foundWhole(det, v);
      });
    // Label-shaped text is escaped whatever the allow list says (detect.ts): forgotten, it would be learned again.
    const allowed = (e: Entry) =>
      e.kind !== 'LITERAL' &&
      ((e.kind === 'SECRET' && allowedTwins.has(e.value)) || decodedForms(e.value).some((v) => det.allows(v)) || dottedAllowed(e) || bracketAllowed(e));
    // A seed phrase whose words one space apart are allowed is forgotten in every remembered layout
    // (mask.ts learnKnownPhrases learns them by their words, and no longer does then). A layout
    // allowed as written goes alone, like any value.
    const phrases = new Set<string>();
    for (const e of vault.entries()) {
      if (e.kind !== 'SECRET') continue;
      const key = phraseKey(e.value);
      if (key && det.allows(phraseText(e.value)!)) phrases.add(key);
    }
    const phraseHeld = (e: Entry) => phrases.size > 0 && e.kind === 'SECRET' && phrases.has(phraseKey(e.value) ?? '');
    const labels = vault.entries().filter((e) => allowed(e) || machineHeld(e) || phraseHeld(e)).map((e) => vault.labelOf(e.value)!);
    if (!labels.length) return { forgotten: 0 };
    try {
      // The user said these are not secret: no key to replace, so off the exposed list too.
      return { forgotten: apply(forgetLabels(vault.slots(), labels, st?.data?.hits), 'allowed', true).removed };
    } catch (err) {
      // Still masked, which is the safe side: the next save or start tries again.
      log(`[warn] ${t('proxy.forgetAllowedFailed', errorText(err))}`);
      return { forgotten: 0, failed: true };
    }
  }
  /**
   * A term or domain taken out of the settings stops being detected, but what it masked before is
   * still masked by memory, which is not what taking it out means. Forget the values only a removed
   * entry finds whole (one by one, numbers kept); one the new settings still find stays.
   * Detection cut by the time limit (src/deadline.ts) keeps the value (unsure: still masked): the
   * entry taken out may be the slow regex a refusal told the user to take out. One job for all.
   */
  function unlistedLabels(from: Settings, to: Settings, det: Detector): { labels: string[]; unsure: boolean } {
    const samePattern = (x: Pattern, y: Pattern) =>
      (typeof x === 'string' ? x : x.pattern) === (typeof y === 'string' ? y : y.pattern) && (typeof x === 'object' && x.regex === true) === (typeof y === 'object' && y.regex === true);
    const dictionary = from.dictionary.filter((x) => !to.dictionary.some((y) => samePattern(x, y)));
    const domains = from.domains.filter((x) => !to.domains.some((y) => x.toLowerCase() === y.toLowerCase()));
    if (!dictionary.length && !domains.length) return { labels: [], unsure: false };
    const removed = new Detector({ dictionary, domains });
    const values = vault.entries().filter((e) => e.kind === 'DICT' || e.kind === 'DOMAIN');
    const before = cuts();
    const labels = withinDeadline(budget(values.reduce((n, e) => n + e.value.length, 0)), () =>
      values.filter((e) => decodedForms(e.value).some((v) => wholeOrCut(removed, e.kind, v) === true && wholeOrCut(det, e.kind, v) === false)).map((e) => vault.labelOf(e.value)!),
    );
    return { labels, unsure: cuts() > before };
  }
  /** Forgets what unlistedLabels found; a failed vault write leaves them masked, which is the safe side. */
  function forgetUnlisted(labels: string[]): { forgotten: number; failed?: true } {
    if (!labels.length) return { forgotten: 0 };
    try {
      return { forgotten: apply(forgetLabels(vault.slots(), labels, st?.data?.hits), 'unlisted').removed };
    } catch (err) {
      log(`[warn] ${t('proxy.forgetUnlistedFailed', errorText(err))}`);
      return { forgotten: 0, failed: true };
    }
  }
  /**
   * 마스킹하기 on a shadow-mode candidate: the value remembered as the kind the model read it as (NAME,
   * ADDRESS, ORG, SECRET or INTERNAL_ID: SHADOW_MASK_KIND) (the vault file first, then
   * memory, then a fresh ledger, nothing awaited between, as learn does), so it is masked wherever it
   * shows, the turns already sent included (the prompt cache breaks once). Refused when the user
   * says not to mask it or there is no room in the match regex; throws when the file cannot be saved.
   * A secret is listed as exposed (stats.exposed, the key-rotation warning and the session notice):
   * it went out unmasked by definition, and the fresh ledger leaves the late check nothing to find.
   */
  function maskShadow(id: string): { masked: boolean; reason?: 'gone' | 'allowed' | 'full' | 'skipped' } {
    const sh = opts.shadow;
    const c = sh?.byId?.(id);
    if (!sh || !c) return { masked: false, reason: 'gone' };
    if (detector.allows(c.value)) return { masked: false, reason: 'allowed' };
    // A kind the user left unprotected: remembered, it would not be masked all the same.
    if (!detector.protects(SHADOW_MASK_KIND[kindOf(c)], c.value)) return { masked: false, reason: 'skipped' };
    if (!vault.has(c.value)) {
      if (!vault.roomFor([c.value])) return { masked: false, reason: 'full' };
      const kind = SHADOW_MASK_KIND[kindOf(c)];
      const entry: NewEntry = { value: c.value, kind, basis: 'candidate' };
      opts.store?.save([...vault.slots(), entry]);
      vault.add(entry.value, entry.kind, entry);
      ledger = ledger.fresh();
      log(`[shadow] ${t('proxy.shadowMasked', kind)}`);
    } else {
      // Remembered as a kind left unprotected (config "skipKinds"): this kind is kept beside it
      // (Entry.from), so it is masked from the next request on. The file first, as above.
      if (!vault.kept(c.value, detector.keep) && mergeKinds([{ value: c.value, kind: SHADOW_MASK_KIND[kindOf(c)], basis: 'candidate' }])) ledger = ledger.fresh();
    }
    // Also when the value got into the vault some other way meanwhile (파일에서 가져오기, a rule with
    // context later): the model saw it go out all the same. Remembered as another kind, it is not listed.
    const label = SHADOW_MASK_KIND[kindOf(c)] === 'SECRET' ? vault.labelOf(c.value) : undefined;
    if (label && vault.get(label)?.kind === 'SECRET') {
      try {
        st?.add({}, [], [label]);
      } catch (e) {
        log(`[warn] ${t('proxy.statsSave', (e as Error).message)}`);
      }
    }
    sh.masked?.(c.value);
    return { masked: true };
  }
  /** Forget every value: the file first, then memory, a fresh ledger, and the stats start over. */
  function forgetAll(): { removed: number } {
    const removed = vault.size;
    // Forgotten places alone count too: an older version cannot read them.
    if (vault.slots().length > 0) {
      opts.store?.save([]);
      vault.reset([]);
      // All anew, files too: the stats start over with it.
      ledger = new Ledger();
      numbering = randomUUID();
    }
    // Even with nothing remembered: stats left from a save that failed would hide the next secret 1.
    const gen = renumber();
    try {
      if (st?.reset) st.reset(true, gen);
      else st?.setHits?.({}, () => false, gen);
    } catch (err) {
      log(`[warn] ${t('proxy.forgetStats', (err as Error).message)}`);
    }
    // Shadow mode's candidates go too: values that went out are as much "everything remembered".
    try {
      opts.shadow?.forgetAll?.();
    } catch (err) {
      log(`[warn] ${t('proxy.shadowForget', errorText(err))}`);
    }
    log(`[forget] ${t('proxy.forgotAll', removed)}`);
    return { removed };
  }
  let learned: LearnReport | undefined;
  /**
   * Learn values ahead of time from the configured files: the vault file first (if that fails
   * nothing is added), then memory. Never removes anything. A failure here is logged, not fatal:
   * masking works as before without it.
   */
  let learnPatterns = opts.learn;
  function learn(patterns: string[] | undefined, det: Detector): LearnReport | undefined {
    const credentials = live.learnCredentials;
    const projects = live.learnProjects;
    if (!patterns?.length && !projects && !credentials) return undefined; // the last scan (the button's too) stays on the dashboard
    try {
      // Known: remembered and still protected. One remembered only as a kind left unprotected (config
      // "skipKinds") comes back as an entry, and its kind joins the known one's below.
      const scanned = scanForLearning(patterns ?? [], det, (v) => vault.kept(v, det.keep), { projects, credentials });
      const { report } = scanned;
      if (mergeKinds(scanned.entries.filter((e) => vault.has(e.value)))) ledger = ledger.fresh();
      const entries = scanned.entries.filter((e) => !vault.has(e.value));
      if (!vault.roomFor(entries.map((e) => e.value))) {
        log(`[warn] ${t('proxy.learnNoRoom', entries.length)}`);
        return undefined;
      }
      if (entries.length) {
        opts.store?.save([...vault.slots(), ...entries]);
        for (const e of entries) vault.add(e.value, e.kind, e);
        // A conversation already under way would resend its earlier turns as recorded, the new
        // values unmasked: a fresh ledger masks them again (the prompt cache breaks once).
        ledger = ledger.fresh();
      }
      learned = report;
      log(`[learn] ${describeLearning(report)}`);
      return report;
    } catch (err) {
      log(`[warn] ${t('proxy.learnFailed', errorText(err))}`);
      return undefined;
    }
  }
  /**
   * The dashboard's button: what start and every save read (the config's paths and the sources
   * turned on), now. Nothing turned on is refused rather than reported as an empty scan.
   */
  function learnNow(): LearnReport {
    if (!learnPatterns?.length && !live.learnCredentials && !live.learnProjects) throw new Error('nothing to read');
    const report = learn(learnPatterns, detector);
    if (!report) throw new Error('see the proxy log');
    learnTwins(detector);
    return report;
  }
  /**
   * This computer's name, login name and git name, known ahead like learn(): the vault file first, then
   * memory. Again on each save (the names as read at startup), so a name taken out of "allow", or
   * forgotten on the dashboard, is masked again. Returns whether saving the vault file failed.
   */
  /**
   * Kinds joined to known values (Vault.add merges `from`): the file first, once for all, then
   * memory. Only those that add a kind. Whether any did (the caller makes a fresh ledger). Each with
   * its basis, as add asks one: a known value keeps its own.
   */
  function mergeKinds(merges: readonly NewEntry[]): boolean {
    const todo = merges.filter((m) => vault.addsKinds(m.value, m.kind, m.from).length > 0);
    if (!todo.length) return false;
    opts.store?.save(vault.slotsWithKinds(todo));
    for (const m of todo) vault.add(m.value, m.kind, m);
    return true;
  }
  function learnMachine(det: Detector): { failed?: true } {
    if (!opts.machine) return {};
    try {
      const all: NewEntry[] = machineValues(opts.machine, (v) => det.allows(v)).values.map((e) => ({ ...e, basis: 'machine' }));
      // Known only as a kind left unprotected (config "skipKinds"): this computer's kind joins it.
      if (mergeKinds(all.filter((e) => vault.has(e.value) && !vault.kept(e.value, det.keep)))) ledger = ledger.fresh();
      const entries = all.filter((e) => !vault.has(e.value));
      if (!entries.length) return {};
      // Remembered even with no room in the match regex (vault.ts MAX_REGEX), unlike learn(): left
      // out, a request holding the name is refused; not remembered, it would go out unmasked.
      const room = vault.roomFor(entries.map((e) => e.value));
      opts.store?.save([...vault.slots(), ...entries]);
      for (const e of entries) vault.add(e.value, e.kind, e);
      ledger = ledger.fresh();
      log(`[learn] ${t('proxy.learnedMachine', entries.length)}`);
      if (!room) log(`[warn] ${t('proxy.machineNoRoom')}`);
      return {};
    } catch (err) {
      log(`[warn] ${t('proxy.machineFailed', errorText(err))}`);
      return { failed: true };
    }
  }
  /**
   * The decoded twin (mask.ts twinOf) of every remembered password with escapes in it that lacks
   * one: those remembered before twins were, or learned from files. Like learnMachine: the vault
   * file first, then memory, at start, on every save and after the learn button; after
   * forgetAllowed, so an allowed value brings no twin. With no room in the match regex nothing is
   * added (like learn): the written values stay masked as before.
   */
  function learnTwins(det: Detector): { failed?: true } {
    try {
      const twins = new Map<string, { kind: Kind; from?: Kind[] }>();
      // Twins known but left unprotected (config "skipKinds") while their value is not: the value's
      // kinds join the twin's (a password that is also a dictionary term, the password switch off).
      const merges: NewEntry[] = [];
      for (const e of vault.entries()) {
        if (det.keep && !det.keep(e)) continue; // left unprotected: the written value goes as it is too
        const t = twinOf(e.value, e.kind);
        if (t === undefined || twins.has(t) || det.allows(t)) continue;
        const from = det.derivedFrom(e.kind, e.from, e.value);
        if (!vault.has(t)) twins.set(t, { kind: e.kind, from });
        else if (!vault.kept(t, det.keep)) merges.push({ value: t, kind: e.kind, basis: 'variant', from });
      }
      if (mergeKinds(merges)) ledger = ledger.fresh();
      if (!twins.size) return {};
      // Another spelling of a remembered value (variant), whatever found that one.
      const entries = [...twins].map(([value, { kind, from }]): NewEntry => ({ value, kind, basis: 'variant', ...(from && { from }) }));
      if (!vault.roomFor(entries.map((e) => e.value))) {
        log(`[warn] ${t('proxy.twinsNoRoom', entries.length)}`);
        return {};
      }
      opts.store?.save([...vault.slots(), ...entries]);
      for (const e of entries) vault.add(e.value, e.kind, e);
      ledger = ledger.fresh();
      log(`[learn] ${t('proxy.learnedTwins', entries.length)}`);
      return {};
    } catch (err) {
      log(`[warn] ${t('proxy.twinsFailed', errorText(err))}`);
      return { failed: true };
    }
  }
  /**
   * forgetAllowed, then learnTwins, as one job (src/deadline.ts): an allow regex slow on many values,
   * each under its own limit, would otherwise hold up a start or save for all of them. A test cut
   * exempts nothing: its value stays masked (not forgotten, its twin learned). unsure: any was cut.
   */
  function settleAllowed(det: Detector): { forgotten: number; failed?: true; twins: { failed?: true }; unsure: boolean } {
    const chars = vault.entries().reduce((n, e) => n + e.value.length, 0);
    let before = 0;
    const r = withinDeadline(budget(chars), () => {
      // Answered in chunks first: allows() makes a guarded call for each value it has no answer for.
      // A chunk cut there decides nothing (allows() judges its values one by one): not counted. Cut by
      // the job's time, the calls after it are refused, and counted.
      det.prime(vault.entries().flatMap((e) => [...decodedForms(e.value), twinOf(e.value, e.kind) ?? e.value]));
      // The same for the user's lists, asked of every value of a kind left unprotected (Detector.keep).
      det.primeListed(vault.entries());
      before = cuts();
      return { ...forgetAllowed(det), twins: learnTwins(det) };
    });
    const told = noteSlowAllow(det);
    const unsure = cuts() > before;
    if (unsure && !told) log(`[warn] ${t('proxy.allowUnsure')}`);
    return { ...r, unsure };
  }
  /**
   * Migration, kept until 1.0 (then see whether it can go: users update by git pull and may skip
   * versions). Before the rules of ZERO_KINDS refused all zeros (korea.ts brnChecksum, accountDigits,
   * the health insurance rule; detect.ts the AWS account rules), zeros by their
   * keywords were remembered: an all-zero 3-2-5 as BRN, zeros by an account word, bank name or key
   * as BANK_ACCOUNT, 12 zeros in an ARN (LocalStack's account) as AWS_ACCOUNT. Their zero forms
   * spread from them (mask.ts learnKnownNumbers, which no longer takes zeros as a key; vault.ts
   * learnRuns), masked inside every UUID or PDF xref zero run, and their written forms too (mask.ts
   * learnWrittenForms: URL-encoded, full-width, an en dash between). Never a number: forget them at
   * start (one by one, numbers kept). None of these kinds is a secret, so none is on the exposed list.
   */
  function forgetZeroNumbers(): void {
    const labels = vault
      .entries()
      .filter((e) => ZERO_KINDS.has(e.kind) && decodedForms(e.value).some((v) => ZERO_RUN.test(v)))
      .map((e) => vault.labelOf(e.value)!);
    if (!labels.length) return;
    try {
      apply(forgetLabels(vault.slots(), labels, st?.data?.hits), 'zero');
    } catch (err) {
      // Still masked, which is the safe side: the next start tries again.
      log(`[warn] ${t('proxy.zeroFailed', errorText(err))}`);
    }
  }
  learnMachine(detector);
  learn(opts.learn, detector);
  settleAllowed(detector);
  forgetZeroNumbers();
  /**
   * Files would be inspected, but the inspector is not set up (or lacks its models): what happens to
   * them meanwhile, for the session-status line and the dashboard. Nothing when files are refused
   * anyway (allowBinary off) or not inspected. Known after the start ping or a file, not before.
   * A look starts it again in the background, at most every RETRY_NOTICE_MS (the dashboard
   * refreshes every few seconds; a missing package or model is looked for again), so a setup done
   * since clears the notice at a later session or dashboard refresh, without a restart.
   */
  function inspectorNotice(): { problem: SetupProblem; files: 'strip' | 'block' | 'send' | 'imageBlock' | 'pdfBlock' } | undefined {
    const mode = modeOf(live);
    const problem = opts.inspector?.setupProblem;
    if (!problem || !live.allowBinary || !inspecting(mode)) return undefined;
    if (Date.now() - lastRetry >= RETRY_NOTICE_MS) {
      lastRetry = Date.now();
      void opts.inspector?.start?.();
    }
    // Covering needs the text read: unread images go as under "strip". Images and PDFs each by their own mode.
    const image = mode === 'block' ? 'block' : 'strip';
    const pdf = live.inspectPdf;
    return { problem, files: opts.inspectFail === 'send' ? 'send' : image === pdf ? image : image === 'block' ? 'imageBlock' : 'pdfBlock' };
  }
  let lastRetry = 0;
  /**
   * Whether files can be read, for the 설정 tab, which offers sending them only when they can
   * ("off": inspection turned off in the config file, fixed at startup). Not known yet ("checking"):
   * a start is tried in the background, one at a time and again at most every RETRY_SETUP_MS
   * whatever it answered (a setup done since shows without a restart; a process that keeps dying
   * is not started on every look), and the process is ended after it when files are off, so the
   * models do not stay in memory for nothing (Inspector.stop leaves one a file is queued on).
   * "failed": the last start neither loaded the models nor named a setup problem (it crashed or
   * ran out of time). The snapshot asks every few seconds while the dashboard is open; nothing is
   * started before it is.
   */
  function inspectorState(): 'off' | 'checking' | 'ready' | 'failed' | SetupProblem {
    const mode = opts.inspectBinary;
    const insp = opts.inspector;
    if (!inspecting(mode) || !insp) return 'off';
    if (insp.ready) return 'ready';
    if (!checking && insp.start && Date.now() - lastCheck >= RETRY_SETUP_MS) {
      checking = true;
      lastCheck = Date.now();
      void insp.start()
        .then((r) => void (lastFailed = r !== true && !insp.setupProblem), () => void (lastFailed = true))
        .finally(() => {
          checking = false;
          if (!live.allowBinary) insp.stop?.();
        });
    }
    return insp.setupProblem ?? (lastFailed && !checking ? 'failed' : 'checking');
  }
  let checking = false;
  let lastCheck = -Infinity;
  let lastFailed = false;
  /** What the 설정 tab can offer: files (inspectorState) and shadow mode (src/shadow-slot.ts ShadowSlot.state; null without a switch). */
  function features() {
    return { inspector: inspectorState(), shadow: opts.shadow?.state?.() ?? null };
  }
  /**
   * The exposed secrets still listed, in text (stats.ts) and in images/PDFs sent whole (dashboard.ts
   * fileSecrets, as the overview counts them): their number and the newest first-seen time, for the hooks.
   */
  function exposedNotice(): { count: number; latest: number } | undefined {
    const exposed = opts.stats?.data?.exposed;
    const times = Object.values(exposed ?? {}).map((t) => Date.parse(t)).filter(Number.isFinite);
    const files = fileSecrets(sentFiles, vault, exposed);
    const filesAt = sentFiles.exposedSince(files.map((h) => h.id));
    const count = times.length + files.length;
    return count ? { count, latest: Math.max(...times, filesAt ?? -Infinity) } : undefined;
  }
  /** Per send record, the keys of the strings already counted in the activity's late total (memory only, cleared when full). */
  const lateSeen = new WeakMap<Ledger, Set<string>>();
  /**
   * The code on disk is no longer the code running (updated or edited without a restart): fixes,
   * security ones too, do not apply until it restarts. For the session-status line, the dashboard and
   * the diagnostics summary. Unknown versions ("?") say nothing.
   */
  const runningCode = opts.codeVersion?.();
  function restartNeeded(): { running: string; disk: string } | undefined {
    if (!runningCode || runningCode === '?') return undefined;
    const disk = opts.codeVersion!();
    if (disk === '?') return undefined;
    // Compare only the parts read both times: a ref git is rewriting reads as no commit for a moment.
    const [rv, rc] = runningCode.split('+');
    const [dv, dc] = disk.split('+');
    return rv !== dv || (rc && dc && rc !== dc) ? { running: runningCode, disk } : undefined;
  }
  /**
   * Whether an inspected request carried the request token (src/request-token.ts). Required (the
   * default), one without it is refused before its body is read (refuseUnauthed); the rest are
   * counted by client here (Cowork sends it only once the app's connection settings carry it), for
   * the diagnostics summary. Keys: `<ok|missing|wrong> <cowork|other>`, and `<missing|wrong|unavailable>
   * refused` for the refused ones (no body read: no client known).
   */
  const authSeen = new Map<string, number>();
  const expectedToken = opts.requestToken ? Buffer.from(opts.requestToken) : undefined;
  const count = (key: string): number => {
    const n = authSeen.get(key) ?? 0;
    authSeen.set(key, n + 1);
    return n;
  };
  function authState(req: Request): 'ok' | 'missing' | 'wrong' | 'unavailable' {
    if (!expectedToken) return 'unavailable';
    const got = req.headers.get(REQUEST_TOKEN_HEADER);
    if (got === null) return 'missing';
    const given = Buffer.from(got.trim());
    return given.length === expectedToken.length && timingSafeEqual(given, expectedToken) ? 'ok' : 'wrong';
  }
  // Where install is: the trustbutmask command once the user has it, else the script in this repo.
  const installHint = () => (cliReady() ? INSTALL_RUNS.cli : INSTALL_RUNS.repo);
  /** The refusal of an inspected request without the token, when it is required: undefined when it may go on. */
  function refuseUnauthed(req: Request, url: URL): Response | undefined {
    if (!opts.requireRequestToken) return undefined;
    const state = authState(req);
    if (state === 'ok') return undefined;
    // Sent to whoever asked (maybe another OS user on this machine): no token, no path, no address.
    // Missing: a profile installed before the token, the desktop app without the header, another client.
    // Wrong: settings.json holding an older token (the file made again since), which install puts right.
    const message =
      state === 'missing'
        ? t('block.tokenMissing', REQUEST_TOKEN_HEADER, installHint(), cliCommand('connect'))
        : state === 'wrong'
          ? t('block.tokenWrong', REQUEST_TOKEN_HEADER, installHint())
          : t('block.tokenUnavailable');
    if (count(`${state} refused`) === 0) log(`[block] ${url.pathname}: ${t('proxy.tokenRefused', state, message)}`);
    const session = sessionOf(req.headers.get('x-claude-code-session-id'));
    activity.record({ path: url.pathname, outcome: 'blocked', status: 400, reason: `request token ${state}`, ...(session && { session }) });
    return errorResponse(400, message);
  }
  /** Counts the requests let through by client; logs the first without the token per client when it is not required. Never fails a request. */
  function noteAuth(req: Request, body: unknown) {
    if (!expectedToken) return;
    const state = authState(req);
    const key = `${state} ${clientOf(body) ?? 'other'}`;
    if (count(key) === 0 && state !== 'ok') {
      // No header value, no address: which state and which client only.
      log(`[warn] ${t('proxy.tokenLetThrough', state, key.endsWith(' cowork'))}`);
    }
  }

  /**
   * Request shapes this proxy was not written for (src/shape.ts): logged the first time each is seen
   * in this run and listed in the diagnostics summary. Masking is not changed by it. Never fails a request.
   */
  const shapesSeen = new Set<string>();
  function noteShapes(body: unknown) {
    try {
      const fresh: string[] = [];
      for (const s of unknownShapes(body)) {
        // A tool name that is a value to mask (a codename in the dictionary, a remembered value) is not logged.
        if (shapesSeen.has(s)) continue;
        if (s.startsWith('tool:') && (detector.detect(s.slice(5)).length > 0 || vault.findAll(s.slice(5)).length > 0)) continue;
        if (shapesSeen.size >= SHAPES_MAX) break;
        shapesSeen.add(s);
        fresh.push(s);
      }
      if (!fresh.length) return;
      log(`[notice] ${t('proxy.newShapes', fresh)}`);
    } catch {
      // diagnostics only
    }
  }
  /** The file as it is now, what runs, and whether a hand edit is waiting to be applied. */
  function configView() {
    const f = opts.configFile!;
    const { config, version } = f.read();
    const file = fileSettings(config);
    // The shared files as they are now; an unreadable one is shown, and a save is refused until it is fixed.
    let fileTeam: TeamFile[] | undefined;
    let teamError: string | undefined;
    try {
      fileTeam = readTeamFiles(config.include);
    } catch (err) {
      teamError = (err as Error).message;
    }
    const teamApplied = fileTeam !== undefined && JSON.stringify(fileTeam) === JSON.stringify(team);
    return {
      version, settings: file, running: live, applied: sameSettings(asRunning(file), live) && teamApplied,
      team: fileTeam ?? team, teamError, teamApplied,
      warnings: settingsWarnings(file),
      // As it runs: the page words "allowBinary" by it, and offers the modes only while files are
      // inspected (applied while running; off is fixed at startup). redactable: covering can be chosen.
      inspecting: inspecting(modeOf(live)) ? modeOf(live) : false,
      redactable,
      unreadBlocks: (opts.inspectFail ?? 'block') === 'block', // a file not read is refused under block (fixed at startup)
      learnPaths: learnPatterns?.length ?? 0, // running, as learnNow sees it: the button has something to read with both sources off
    };
  }
  /**
   * For the overview (every refresh, values left out): a hand edit not applied yet. A file that
   * cannot be read is the 설정 tab's to say (it refuses saves until fixed), not a pending edit.
   */
  function pendingFile(): PendingFile | null {
    if (!opts.configFile) return null;
    let config;
    try {
      config = opts.configFile.read().config;
    } catch {
      return null;
    }
    let fileTeam: TeamFile[] | undefined;
    try {
      fileTeam = readTeamFiles(config.include);
    } catch {
      fileTeam = undefined;
    }
    // A mode the running proxy takes only at a restart (off) is not an edit 파일 내용 적용 applies.
    const p = pendingChange(live, team, asRunning(fileSettings(config)), fileTeam);
    // The port the next start takes (resolvePort): with TRUSTBUTMASK_PORT set it stays the env's.
    // Applied by the install script only (it rewrites ANTHROPIC_BASE_URL and restarts the service):
    // a restart alone leaves Claude Code sending to the old port.
    const next = opts.portFromEnv ? opts.port : resolvePort(undefined, config);
    if (opts.port === undefined || next === opts.port) return p;
    return { ...(p ?? { changed: [], weaker: false }), port: next };
  }
  /**
   * Check, write, then apply: if the file cannot be written nothing changes. A fresh ledger makes
   * the next request mask the whole conversation again under the new settings, as a restart did
   * (a term added now is also masked in earlier turns; the prompt cache breaks once).
   */
  /** The Detector of own and shared entries; a refusal (the lists merged too large) in the page's words. */
  function merged(own: Settings, files: TeamFile[]): Detector {
    try {
      return teamDetector(own, files);
    } catch (err) {
      throw err instanceof ConfigError ? onScreen(err) : err;
    }
  }
  /**
   * Images and PDFs, or shadow mode, turned on by the page while what they need is not set up: the
   * 설정 tab offers neither then, and a page or program holding the token does not get round it.
   * Compared with the file, not with what runs: a hand edit turning one on rides along with any
   * save (the file says so already, as a restart would read it). Turning off is never refused.
   */
  function refuseUnusable(file: Settings, next: Settings) {
    if (next.allowBinary && !file.allowBinary) {
      const state = inspectorState();
      if (state === 'off') throw new ConfigError(t('settings.inspectOff'));
      if (state === 'checking') throw new ConfigError(t('settings.inspectChecking'));
      if (state === 'failed') throw new ConfigError(t('settings.inspectFailed'));
      if (state !== 'ready') throw new ConfigError(t('settings.inspectMissing', state === 'models-missing', cliCommand('inspector-setup')));
    }
    // Only strip, block and redact apply while running (liveMode); off is the file's, read at startup.
    if (next.inspectBinary !== file.inspectBinary && !liveMode(next.inspectBinary)) throw new ConfigError(t('settings.inspectRestart', !switchable ? 'start' : next.inspectBinary === 'off' ? 'off' : 'redact'));
    if (next.shadowMode && !file.shadowMode && opts.shadow?.state && !opts.shadow.state().installed) {
      throw new ConfigError(t('settings.shadowMissing', cliCommand('shadow-setup')));
    }
  }
  function saveConfig(version: string, body: unknown) {
    const f = opts.configFile!;
    const checked = checkedSettings(body);
    // The upstream stays what runs: it gets the Claude credentials, and anything holding the token
    // can save. The file keeps its own (a hand edit waits for a restart).
    const next: Settings = { ...checked.settings, upstream: live.upstream };
    const { config, version: now } = f.read();
    if (now !== version) throw new ConfigConflict('the config file changed since the page read it');
    // Left out of the body (a page loaded before the page could choose it): the file's, not strip.
    if (!Object.hasOwn(body as object, 'inspectBinary')) next.inspectBinary = fileSettings(config).inspectBinary;
    if (!Object.hasOwn(body as object, 'inspectPdf')) next.inspectPdf = fileSettings(config).inspectPdf;
    refuseUnusable(fileSettings(config), next);
    // Written as sent (refuseUnusable let only the file's own through if it cannot run now), run as it can.
    const fileMode = next.inspectBinary;
    if (!liveMode(next.inspectBinary)) next.inspectBinary = live.inspectBinary;
    // Re-read too: a save applies edits of the shared files. Missing or invalid: nothing is saved.
    const nextTeam = readTeamFiles(config.include);
    // The one checkSettings built when nothing is added (no second compile of the same regexes).
    const det = nextTeam.length ? merged(next, nextTeam) : checked.detector;
    // Worked out before the write: anything that throws here leaves the file as it was.
    const unlistedPlan = unlistedLabels(withTeam(live, team), withTeam(next, nextTeam), det);
    const out = mergeSettings(config, { ...next, upstream: config.upstream ?? DEFAULT_UPSTREAM, inspectBinary: fileMode }, binDefault);
    // Images waiting for a restart (fileSettings): the PDFs' mode the file left to follow them stays left out,
    // and one the save changed is written even when it is what the waiting mode gives (it is not what runs).
    // Started with the check off: no PDF mode runs or can be chosen, so the file's stays as written.
    if (!switchable) {
      if (config.inspectPdf === undefined) delete out.inspectPdf;
      else out.inspectPdf = config.inspectPdf;
    } else if (!liveMode(fileMode) && config.inspectPdf === undefined) {
      if (next.inspectPdf === live.inspectPdf) delete out.inspectPdf;
      else out.inspectPdf = next.inspectPdf;
    }
    const written = f.write(out);
    // The shared files' counts before and after, when their entries changed.
    const teamChange = JSON.stringify(team) === JSON.stringify(nextTeam) ? undefined : [team.length, nextTeam.length];
    log(`[config] ${t('proxy.saved', describeChange(live, next), teamChange)}`);
    // Turned off: what was let through before stops being kept for viewing too, the values read from it
    // with it (the records stay, as the stats do), and the inspector's models leave memory (not
    // while a file is queued: Inspector.stop).
    if (!next.allowBinary) (sentFiles.dropData(), cleanCache.clear(), redactCache.clear(), live.allowBinary && opts.inspector?.stop?.());
    // Turned on: started now, as at startup with it on, so the models load before the first file and
    // a missing setup shows (inspectorNotice) before one is attached.
    else if (!live.allowBinary && binDefault) void opts.inspector?.start?.();
    const unlisted = forgetUnlisted(unlistedPlan.labels);
    // A save from the page is the user's own change (hand edits of the file ride along only after
    // the page asked about the weaker ones): a warning not showing before (nothing weakened, or
    // closed) stays away. Not when the shared files' allow entries changed on the re-read (the page
    // asks about the user's own file only), nor when the save brings an inspectFail set in the file
    // into effect: turning files on asks about sending them (unread with inspection off, which is
    // said), not about unreadable files going too.
    const weakBefore = weakState();
    const quiet = (!weakBefore.items.length || activity.weakAck === weakBefore.digest) && JSON.stringify(team.map((t) => t.allow)) === JSON.stringify(nextTeam.map((t) => t.allow));
    live = next;
    team = nextTeam;
    liveRev++;
    const brought = weakState().items.some((w) => w.key === 'inspectFail') && !weakBefore.items.some((b) => b.key === 'inspectFail');
    if (quiet && !brought) {
      activity.weakAck = weakState().digest;
      activity.changed();
    }
    detector = det;
    // Before forgetAllowed below, which prunes the candidates of a ShadowWatch made now too.
    try {
      opts.shadow?.set?.(next.shadowMode);
    } catch (err) {
      log(`[warn] ${t('proxy.shadowSet', next.shadowMode, errorText(err))}`);
    }
    // Before the fresh ledger: the next request masks the whole conversation again, newly learned
    // values included. "learn" is edited in the file only; a save picks up a hand edit of it.
    learnPatterns = config.learn;
    const machine = learnMachine(det);
    learn(config.learn, det);
    const { forgotten, failed, twins, unsure } = settleAllowed(det);
    ledger = ledger.fresh();
    const warnings = settingsWarnings(next);
    if (twins.failed) warnings.push(t('settings.twinsFailed'));
    if (failed) warnings.push(t('settings.allowedFailed'));
    if (machine.failed) warnings.push(t('settings.machineFailed'));
    if (unsure) warnings.push(t('settings.allowedUnsure'));
    if (unlistedPlan.unsure) warnings.push(t('settings.unlistedUnsure'));
    if (unlisted.failed) warnings.push(t('settings.unlistedFailed'));
    return { version: written, warnings, forgotten, unlisted: unlisted.forgotten };
  }
  /**
   * The dashboard's 마스킹하지 않기 on one label: the page sends the label, never the value, so kinds
   * it shows only in part (a secret, a card number) can be unmasked too. A literal term or domain
   * of the user's own list that finds the value whole is taken out: allow is exact, and the entry
   * also finds the value's other casings, each under its own label. Anything still found after
   * that (a regex term, a shared file's entry), or a value of any other kind, goes into allow as
   * detection sees it (decoded). Then saved like a settings save of the file at `version`, which
   * forgets what no longer gets masked. undefined: no value behind the label (forgotten meanwhile).
   */
  function unmask(label: string, version: string) {
    const e = vault.get(label);
    if (!e) return undefined;
    if (e.kind === 'LITERAL') throw new ConfigError(t('settings.literalAllow'));
    const { config, version: now } = opts.configFile!.read();
    const file = fileSettings(config);
    // As remembered and as detection sees it (an escaped form is remembered beside its plain one).
    const forms = decodedForms(e.value);
    const isRegex = (x: Pattern) => typeof x === 'object' && x.regex === true;
    const finds = (d: Detector) => forms.some((v) => findsWhole(d, e.kind, v));
    const nextTeam = readTeamFiles(config.include);
    // The file as read (edited by hand since it was applied) may hold an entry too large to run: the
    // Detectors below are made of parts of it, so a refusal is named against the file as a whole.
    const named = (err: unknown) => {
      if (!(err instanceof ConfigError)) return err;
      try {
        merged(file, nextTeam);
      } catch (whole) {
        return whole;
      }
      return err;
    };
    let dictionary: Pattern[], domains: string[], after: Detector;
    let next: Settings;
    try {
      dictionary = e.kind === 'DICT' ? file.dictionary.filter((x) => isRegex(x) || !finds(new Detector({ dictionary: [x] }))) : file.dictionary;
      domains = e.kind === 'DOMAIN' ? file.domains.filter((x) => !finds(new Detector({ domains: [x] }))) : file.domains;
      next = { ...file, dictionary, domains };
      after = merged(next, nextTeam);
    } catch (err) {
      throw named(err);
    }
    const removed = [
      ...file.dictionary.filter((x) => !dictionary.includes(x)).map((entry) => ({ key: 'dictionary' as const, entry })),
      ...file.domains.filter((x) => !domains.includes(x)).map((entry) => ({ key: 'domains' as const, entry })),
    ];
    // Two values overlapping, remembered whole (vault.ts learnRuns): allow does not stop that, the
    // parts are found and joined again. The parts as they will be after this save: remembered ones
    // it does not forget, and what detection finds anew. Only values inside this one can take part.
    const going = new Set(unlistedLabels(withTeam(live, team), withTeam(next, nextTeam), after).labels);
    const parts = new Map<string, Entry['kind']>();
    for (const x of vault.entries()) if (x.value !== e.value && e.value.includes(x.value) && !going.has(vault.labelOf(x.value)!)) parts.set(x.value, x.kind);
    // The file's places: dictionary above left out the terms that find the value, the list on screen did not.
    const of = { own: next, team: nextTeam, fileAt: dictionary.map((x) => file.dictionary.indexOf(x)) };
    for (const h of vouched(() => after.detect(e.value), of)) if (h.value !== e.value) parts.set(h.value, h.kind);
    if (new Vault([...parts].map(([value, kind]) => ({ value, kind }))).overlaps(e.value).some((o) => o.value === e.value)) {
      throw new ConfigError(t('settings.overlap'));
    }
    // Still found whole, as any kind: a term that is also a listed domain would mask it again.
    const found = vouched(() => forms.some((v) => after.detect(v).some((h) => h.value === v)), of);
    // A term or domain value no entry finds any more (an overlap whose parts were let go, an entry
    // taken out by hand): only memory masks it, so forgetting is enough; an allow entry would be dead.
    // Not with a regex term about: one with lookarounds finds the value in context only.
    const regexTerms = [...next.dictionary, ...nextTeam.flatMap((t) => t.dictionary)].some(isRegex);
    if ((e.kind === 'DOMAIN' || (e.kind === 'DICT' && !regexTerms)) && !removed.length && !found) {
      const { removed: dropped } = apply(forgetLabels(vault.slots(), [label], st?.data?.hits), 'unmask');
      return { version: now, warnings: [], forgotten: 0, unlisted: 0, allowed: false, added: 0, removed, dropped };
    }
    const allowed = !removed.length || found;
    let added = 0;
    if (allowed) {
      const listed = new Set(file.allow.filter((x) => !isRegex(x)).map((x) => (typeof x === 'string' ? x : x.pattern)));
      // Not a form with a raw ESC in it (one split by color codes) when another form has none: a
      // control character in the config is dead weight, and the form allowed beside it keeps it
      // from being learned again (learnEncoded checks the decoded value too).
      const esc = (v: string) => v.includes('\x1b');
      const kept = forms.some((v) => !esc(v)) ? forms.filter((v) => !esc(v)) : forms;
      const fresh = kept.filter((v) => !listed.has(v));
      added = fresh.length;
      next = { ...next, allow: [...file.allow, ...fresh] };
    }
    return { ...saveConfig(version, next), allowed, added, removed, dropped: 0 };
  }
  /** Counts and switches of the settings in effect, own and shared (diagnostics summary, weakState). */
  function settingsCounts() {
    const all = withTeam(live, team);
    return {
      dictionary: all.dictionary?.length ?? 0,
      domains: all.domains?.length ?? 0,
      allow: all.allow?.length ?? 0,
      include: team.length,
      allowBinary: live.allowBinary,
      binaryCleanFail: live.binaryCleanFail,
      inspectBinary: modeOf(live) ?? 'off',
      inspectPdf: live.inspectPdf,
      inspectFail: opts.inspectFail ?? 'block',
      learnCredentials: live.learnCredentials,
      learnProjects: live.learnProjects,
      skipKinds: live.skipKinds,
      customUpstream: live.upstream !== DEFAULT_UPSTREAM,
    };
  }
  /**
   * The settings masking less than a fresh install (dashboard.ts weakenedSettings) and a digest that
   * changes with any of their entries: keyed with the dashboard token, so the digest kept in
   * activity.json (Activity.weakAck) and shown to the page tells nothing of the entries.
   */
  function weakState() {
    const items = weakenedSettings(settingsCounts());
    const all = JSON.stringify({ items: items.map((w) => w.key), own: live.allow, team: team.map((t) => t.allow), skip: live.skipKinds });
    return { items, digest: createHmac('sha256', opts.dashboardToken ?? '').update(all).digest('hex') };
  }
  /** What a text would look like sent now, on copies: the vault learns nothing. */
  function preview(text: string) {
    let r: ReturnType<typeof maskRequest>;
    try {
      r = withinDeadline(budget(text.length), () => maskRequest({ messages: [{ role: 'user', content: text }] }, { vault: new Vault(vault.slots()), ledger: new Ledger(), detector, allowBinary: true }));
    } catch (err) {
      throw err instanceof DetectTimeout ? timeoutBlock(err) : err;
    } finally {
      noteSlowAllow(detector);
    }
    return { masked: (r.body as { messages: { content: string }[] }).messages[0].content, found: r.stats.found };
  }
  // The Detector whose detection was cut while hiding a dashboard text (the detect dependency below).
  let hideCut: Detector | undefined;
  const dashboard = createDashboard({
    vault, activity, sentFiles, cleanCache, token: opts.dashboardToken, stats: dashStats, forget, forgetAll, numbering: () => numbering, preview, learned: () => learned, learnNow,
    // A getter: read on each request, so the candidates list and its buttons go with shadow mode
    // turned off from the 설정 tab, and come back when it is turned on.
    get shadow() {
      const sh = opts.shadow;
      return sh?.candidates && sh.active?.() !== false ? { watch: sh, mask: maskShadow, problem: () => sh.problem?.() } : undefined;
    },
    features,
    current: () => withTeam(live, team),
    diagnosticSettings: settingsCounts,
    settingsRev: () => liveRev,
    inspectorNotice,
    version: runningCode && runningCode !== '?' ? runningCode : undefined,
    restartNeeded,
    noKeyStore: opts.noKeyStore,
    weakened: weakState,
    pendingFile,
    connection: () => ({ port: opts.port, portFromEnv: opts.portFromEnv === true, configPath: opts.configFile?.path, uninstall: opts.uninstallCommands?.() }),
    unknownShapes: () => [...shapesSeen],
    requestAuth: () => (expectedToken || opts.requireRequestToken ? { required: Boolean(opts.requireRequestToken), counts: Object.fromEntries(authSeen) } : undefined),
    inspectMode: opts.inspectBinary ?? 'off',
    sessionInfo: opts.sessionInfo,
    // Cut (src/deadline.ts): the whole text is hidden, as nothing in it can be vouched for. After one
    // cut, every text is, until the settings change (a new Detector): a page lists many folders and
    // titles, and each would stall the refresh for its own limit.
    detect: (text: string) => {
      if (hideCut === detector) return [text];
      try {
        return detector.detect(text).map((h) => h.value);
      } catch (err) {
        if (!(err instanceof DetectTimeout)) throw err;
        hideCut = detector;
        return [text];
      }
    },
    config: opts.configFile ? { view: configView, save: saveConfig, unmask } : undefined,
    // Logged like a settings change: cutting Claude Code off the proxy from a page holding the token is worth a trace.
    onOff: opts.onOff && {
      status: () => opts.onOff!.status(),
      set(on: boolean) {
        const r = opts.onOff!.set(on);
        log(`[switch] ${t('proxy.switched', on, r.state)}`);
        return r;
      },
    },
  });

  const isDashboard = (url: URL) => url.pathname !== HEALTH_PATH && (url.pathname === DASHBOARD_PATH || url.pathname.startsWith(`${DASHBOARD_PATH}/`));

  /**
   * A log line for a refusal anyone can cause without the token (a web page, any local process): at
   * most REFUSAL_LINES a minute for each kind, then the number left out, written with the first refusal
   * of that kind after the minute (no timer: a burst that stops leaves its count unwritten).
   */
  const refusals = new Map<string, { since: number; lines: number; left: number }>();
  function logRefusal(kind: 'browser' | 'endpoint', line: string): void {
    const now = Date.now();
    let w = refusals.get(kind);
    if (!w || now - w.since >= REFUSAL_WINDOW_MS) {
      if (w?.left) log(`[block] ${t('proxy.refusalsLeftOut', w.left)}`);
      refusals.set(kind, (w = { since: now, lines: 0, left: 0 }));
    }
    if (w.lines < REFUSAL_LINES) {
      w.lines++;
      log(line);
    } else w.left++;
  }

  /**
   * The answer to a request when it does not depend on the body, else undefined (GET and HEAD
   * included: forwarded by handle). server.ts asks before reading the body, so a web page posting
   * 64MB bodies is refused without holding them; handle asks first too, so the two never disagree.
   */
  function answerUnread(req: Request): Promise<Response> | Response | undefined {
    const url = new URL(req.url);
    const path = clip(url.pathname);
    // Before the browser check: the dashboard is meant for a browser and does its own origin check.
    // The health path is not the dashboard's: it goes through the browser check below.
    if (isDashboard(url)) return dashboardAnswersUnread(req, url) ? dashboard(req, url) : undefined;
    // Browsers ask for this on their own when any non-dashboard proxy address is opened (the dashboard links its own): not worth a block entry.
    // Never forwarded either: typed into the address bar it carries no browser marks, so the check below would let it through.
    if (url.pathname === '/favicon.ico') return new Response(null, { status: 404 });
    // Any web page can send requests to 127.0.0.1 (the Host check only stops DNS rebinding).
    // One such request could teach the vault a string the user's later requests carry (anything a
    // rule catches), masked in them from then on, or flood it. Claude Code sends neither header.
    // Not a login: another OS user on this machine sends no browser marks either (docs/security-review.md).
    const site = req.headers.get('sec-fetch-site');
    if (req.headers.has('origin') || (site && site !== 'none')) {
      logRefusal('browser', `[block] ${req.method} ${path}: ${t('proxy.browser', clip(req.headers.get('origin') ?? site ?? ''))}`);
      // No path: any website can send these, and must not get to write into the dashboard.
      activity.record({ path: '', outcome: 'blocked', status: 403, reason: 'browser request' });
      return errorResponse(403, t('block.browser'));
    }
    if (url.pathname === HEALTH_PATH) {
      const h: Record<string, string> = { 'cache-control': 'no-store', 'x-trustbutmask': '1' };
      // For the session-status hook: files go out unread, or not at all, until the user sets it up.
      const notice = inspectorNotice();
      if (notice) h['x-trustbutmask-inspect'] = `${notice.problem} ${notice.files}`;
      // Updated but not restarted: the hook asks for a restart (the versions are for the log line, ASCII only).
      const stale = restartNeeded();
      if (stale) h['x-trustbutmask-restart'] = `${stale.running} ${stale.disk}`;
      // No key store: values are forgotten and labels renumbered at each restart, and nothing is counted.
      if (opts.noKeyStore) h['x-trustbutmask-keystore'] = opts.noKeyStore;
      // Secrets that went out before they were remembered, not yet cleared on the dashboard: how many and
      // when the newest was first seen (epoch ms), so the hooks tell each session once. No labels, no values.
      const exposed = exposedNotice();
      if (exposed) h['x-trustbutmask-exposed'] = `${exposed.count} ${exposed.latest}`;
      // Kinds left unprotected (config "skipKinds"), so the session line does not say all is protected.
      if (live.skipKinds.length) h['x-trustbutmask-skip'] = live.skipKinds.join(',');
      return new Response(null, { status: req.method === 'GET' || req.method === 'HEAD' ? 200 : 405, headers: h });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return undefined;
    if (req.method !== 'POST' || !INSPECTED.has(url.pathname)) {
      logRefusal('endpoint', `[block] ${req.method} ${path}: ${t('proxy.notAccepted')}`);
      // With its session, like the inspected requests: a row without one splits that session's run on the page.
      const session = sessionOf(req.headers.get('x-claude-code-session-id'));
      activity.record({ path, outcome: 'blocked', status: 404, reason: `endpoint not allowed: ${req.method}`, ...(session && { session }) });
      return errorResponse(404, t('block.notAccepted', req.method, path));
    }
    return refuseUnauthed(req, url);
  }

  async function handle(req: Request): Promise<Response> {
    const early = answerUnread(req);
    if (early) return early;
    const url = new URL(req.url);
    if (isDashboard(url)) return dashboard(req, url);
    const headers = forwardHeaders(req.headers, DROP_REQ);
    headers.set('accept-encoding', 'identity');
    const browser = fromBrowser(req.headers);
    if (browser) headers.delete('cookie');

    if (req.method === 'GET' || req.method === 'HEAD') {
      let res: Response;
      try {
        res = await doFetch(live.upstream.replace(/\/$/, '') + url.pathname + url.search, { method: req.method, headers, signal: req.signal });
      } catch (err) {
        if (req.signal.aborted) return errorResponse(499, t('reply.clientGone'));
        const code = connectCode(err);
        log(`[warn] ${t('proxy.forwardFailed', req.method, code)}`);
        return unreachableResponse(err, code);
      }
      const back = forwardHeaders(res.headers, DROP_RES);
      if (browser) back.delete('set-cookie');
      return new Response(res.body, { status: res.status, headers: back });
    }
    // Here only a POST to an inspected path (answerUnread refused the rest).

    const started = performance.now();
    // Which Claude Code session sent it (stats.ts sessionOf keeps only its UUID): the dashboard's
    // per-session counts, shadow candidates and files left out.
    const session = req.headers.get('x-claude-code-session-id') ?? undefined;
    // The listed failures name it too (its id only, kept as stats.ts keeps it).
    const sid = sessionOf(session);
    const record = (e: Parameters<typeof activity.record>[0]) => activity.record(sid ? { ...e, session: sid } : e);
    let body: unknown;
    let size = 0;
    try {
      const raw = await req.text();
      size = raw.length;
      body = JSON.parse(raw);
    } catch {
      record({ path: url.pathname, outcome: 'blocked', status: 400, reason: 'request body is not valid JSON' });
      return errorResponse(400, t('block.notJson'));
    }
    noteShapes(body);
    noteAuth(req, body);

    // Settings, detector and ledger taken together, after the last await before masking: a save or
    // a forget swaps them in one synchronous step, so this request sees all old or all new.
    // The text inside images/PDFs, read before the snapshot below: the one await of inspection.
    // A file the inspector already read comes from its cache, so a resent conversation waits no more.
    // Set whenever inspection is on: allowBinary turned on by a save during the wait finds its
    // files missing from results, and a missing file counts as failed, never as clean.
    let inspect: MaskContext['inspect'];
    if (inspecting(opts.inspectBinary)) {
      const results = new Map<string, Inspection>();
      const covered = new Map<string, Redaction>();
      inspect = { mode: opts.inspectBinary, fail: opts.inspectFail ?? 'block', results, covered, ...(opts.inspector && { missing: 'pending' as const }) };
      if (opts.inspector && live.allowBinary) {
        const pending = new Map<string, Promise<void>>();
        let found: ReturnType<typeof binaries>;
        try {
          found = binaries(body);
        } catch (err) {
          // Recursive like masking (deep nesting overflows the stack here first): blocked the same way.
          const msg = t('block.maskError', errorText(err));
          log(`[block] ${url.pathname}: ${msg}`);
          record({ path: url.pathname, outcome: 'blocked', status: 400, reason: 'internal error while masking' });
          return errorResponse(400, msg);
        }
        for (const b of found) {
          // By media type and the client's base64, as mask.ts looks them up (inspectKey).
          const k = inspectKey(b.type, b.data);
          if (pending.has(k)) continue;
          // A PDF that metadata cleanup leaves as it is goes with its document information and XMP:
          // read with them. The cleanup's verdict is cached, and masking takes the same one.
          const meta = b.type === 'application/pdf' && cleanCache.get(Ledger.key(b.data, 'bin'), b.data).unclean !== undefined;
          pending.set(k, opts.inspector.inspect(b.type, b.data, { meta }).then((r) => {
            results.set(k, r);
            return cover(b.type, b.data, r, covered);
          }));
        }
        // Inspection goes on past a hang-up or the time limit: the promises stay in the inspector's
        // cache, so Claude Code's next attempt joins them instead of starting over.
        await waitFor(Promise.all(pending.values()), opts.inspectWaitMs ?? INSPECT_WAIT_MS, req.signal);
        if (req.signal.aborted) {
          record({ path: url.pathname, outcome: 'cancelled', status: 499, reason: 'client disconnected during inspection' });
          return errorResponse(499, t('reply.clientGone'));
        }
        for (const k of pending.keys()) if (!results.has(k)) results.set(k, { error: 'pending' });
      }
    }

    const { upstream, allowBinary, binaryCleanFail } = live;
    // The modes these settings have (a save may switch them during the wait above): a picture
    // painted under another, or one not painted, is not taken (mask.ts coverOf).
    if (inspect) Object.assign(inspect, { mode: modeOf(live) as typeof inspect.mode, pdf: live.inspectPdf });
    const det = detector;
    const led = ledger;
    const target = upstream.replace(/\/$/, '') + url.pathname + url.search;
    let masked;
    const sizeBefore = vault.size;
    const fromBefore = vault.fromChanges;
    let saveError: Error | undefined;
    try {
      // One time limit for the whole request (src/deadline.ts): a request of many strings cannot stall many times over.
      masked = withinDeadline(budget(size), () => maskRequest(body, { vault, ledger: led, detector: det, allowBinary, binaryCleanFail, cleanCache, inspect }));
    } catch (caught) {
      const err = caught instanceof DetectTimeout ? timeoutBlock(caught) : caught;
      const msg = err instanceof BlockedError ? err.userMessage || err.message : t('block.maskError', errorText(err));
      // diag (egress check only) goes to the log alone, not back to Claude Code: kinds and positions, no values.
      const diag = err instanceof BlockedError && err.diag ? ` [diag: ${err.diag}]` : '';
      log(`[block] ${url.pathname}: ${msg}${diag}`);
      if (err instanceof BlockedError && err.files?.length) {
        try {
          opts.stats?.add({}, [], [], heldOnce(err.files), session);
        } catch (e) {
          log(`[warn] ${t('proxy.statsSave', (e as Error).message)}`);
        }
      }
      const ev = record({
        path: url.pathname,
        outcome: 'blocked',
        status: 400,
        reason: err instanceof BlockedError ? err.message : 'internal error while masking',
        ...(err instanceof BlockedError && err.diag && { diag: err.diag }),
      });
      // The files it was refused for, kept for the dashboard like files left out.
      if (err instanceof BlockedError && err.files?.length) {
        const files = err.files.flatMap((f) => {
          const fid = sentFiles.add(f, { outcome: 'blocked', found: f.counts, ...(f.failed && { failed: f.failed }), hits: f.hits ?? [], ...(f.src && { src: f.src }) }, false, session);
          return fid === undefined ? [] : [{ id: fid, type: f.type, bytes: Buffer.byteLength(f.data, 'base64'), held: 'blocked' as const }];
        });
        if (files.length) {
          ev.files = files;
          activity.changed();
        }
      }
      return errorResponse(400, msg);
    } finally {
      noteSlowAllow(det);
      if (opts.store && (vault.size > sizeBefore || vault.fromChanges !== fromBefore || unsaved)) {
        try {
          opts.store.save(vault.slots());
          unsaved = false;
        } catch (err) {
          unsaved = true;
          saveError = err as Error;
          log(`[block] ${url.pathname}: ${t('proxy.vaultSaveFailed', saveError.message)}`); // the full message (with paths) stays in the local log
        }
      }
    }
    // Shadow mode reads the strings masked for the first time, on a later turn of the event loop
    // (the upstream call starts first, and the reply is not held up), never failing the request.
    // Every request that masked them, count_tokens and a send that fails included: the ledger has
    // taken them, so the request that sends them again has them as old (src/shadow-watch.ts).
    if (opts.shadow?.watch && opts.shadow.active?.() !== false && masked.fresh.size) {
      const shadow = opts.shadow;
      const { body: sentBody, fresh } = masked;
      setImmediate(() => {
        try {
          // Remembered meanwhile (마스킹하기 while this waited) counts as allowed: masked now, no candidate.
          shadow.watch?.(shadowTexts(sentBody, fresh), (v, kind) => det.allows(v) || vault.kept(v, det.keep) || (kind !== undefined && !det.protects(kind, v)), session);
        } catch (err) {
          log(`[shadow] ${t('proxy.shadowFeed', errorText(err))}`);
        }
      });
    }
    // Labels of values the file does not hold would mean other values after a restart (an older
    // file reloads and hands their numbers out again), and some labels outlive the request as
    // labels (thinking blocks, withheld tool input). Fail closed until the file is written.
    if (saveError) {
      record({ path: url.pathname, outcome: 'blocked', status: 400, reason: 'value memory could not be saved' });
      // Only the error code goes back: the message holds paths (the user name) that may not be masked yet.
      const code = (saveError as NodeJS.ErrnoException).code;
      return errorResponse(400, t('block.vaultSave', code));
    }
    // What the user typed, for the defined-secrets check: like shadow mode, read on a later turn of
    // the event loop and never failing the request. Turns of the main conversation only (told by the
    // anthropic-beta header and the body as it came), and not those blocked above. Which texts Claude
    // Code wrote is read in the body as it came too (a dictionary term may mask a word of its lines).
    if (opts.prompts && url.pathname === '/v1/messages' && notTyped(body, req.headers.get('anthropic-beta')) === undefined) {
      const watcher = opts.prompts;
      const sentBody = masked.body;
      setImmediate(() => {
        try {
          const texts = typedPrompts(sentBody, body);
          if (texts.length) watcher.watch(texts, { ...(sid && { session: sid }) });
        } catch (err) {
          log(`[prompts] ${t('proxy.promptsFeed', errorText(err))}`);
        }
      });
    }

    const outgoing = JSON.stringify(masked.body);
    const id = ++seq;
    const numbered = (r: Response) => (ids.set(r, id), r);
    const dump = dumps(opts.dumpDir, `${runId}-${String(id).padStart(5, '0')}${url.pathname.replace(/\//g, '_')}`, log);
    dump.request(outgoing);
    const s = masked.stats;
    const ms = (performance.now() - started).toFixed(0);
    try {
      opts.stats?.add(s.hits, s.binary.filter((b) => !b.recheck && !b.inspected?.withheld).map(({ type, bytes }) => ({ type, bytes })), s.exposed, heldOnce(fileOutcomes(s)), session, s.hitSources);
    } catch (err) {
      log(`[warn] ${t('proxy.statsSave', (err as Error).message)}`);
    }
    log(maskLog(id, url.pathname, s, vault.size, ms));
    // Strings sent before that hold a value learned since: counted the first time only (a conversation
    // resends them every turn). What detection missed at first, for the dashboard; kinds are not kept.
    // Per send record: after a value is forgotten (forget, unmask, or a save that drops a list entry
    // or adds an allow entry) the new Ledger sends such strings unmasked again until the value is
    // found again, a new first time. After learn or an added dictionary/domain entry the old strings
    // are masked anew instead, and are not late.
    // Not count_tokens: it would take the count from the message row.
    let late = 0;
    if (url.pathname === '/v1/messages') {
      let seen = lateSeen.get(led);
      if (!seen) lateSeen.set(led, (seen = new Set()));
      for (const k of s.lateKeys) {
        if (seen.has(k)) continue;
        if (seen.size >= LATE_SEEN_MAX) seen.clear();
        seen.add(k);
        late++;
      }
    }
    /**
     * Records the request with its diagnostic counts, then keeps the files inspection left out for
     * the dashboard (also when the upstream never answered), marking those that went as sent.
     */
    const recordSent = (e: Omit<Parameters<typeof activity.record>[0], 'path'>) => {
      const ev = record({ path: url.pathname, ...e });
      // Files left out (inspection, "strip") were not sent, and a file read again next time (recheck)
      // is counted once it is judged, as in the stats: their cleanup is not counted now.
      activity.noteSent(late, s.binary.filter((b) => !b.recheck && !b.inspected?.withheld));
      // A file that went covered: kept as covered for the dashboard, with the picture that went (not marked as sent).
      for (const f of s.covered) sentFiles.covered(f, session);
      // A file left out was not sent: kept marked as held, with what its text showed.
      for (const b of s.binary) {
        const v = b.inspected;
        const held = v?.withheld ? (Object.keys(v.found).length ? ('shown' as const) : ('unread' as const)) : undefined;
        if (held) sentFiles.add(b, { outcome: held, found: { ...v!.found }, ...(v!.failed && { failed: v!.failed }), hits: v!.hits ?? [], ...(b.recheck && { pending: true as const }), ...(b.src && { src: b.src }) }, b.sentBefore, session);
        else sentFiles.add(b);
      }
      return ev;
    };
    // Taken now, before the upstream wait: a kind forgotten meanwhile renumbers its labels, and the
    // reply must still restore the values this request was masked with. Token counts are never
    // restored, so they skip the copy.
    const ctx: RestoreContext | undefined =
      url.pathname === '/v1/messages' ? { vault: restoreView(vault, masked.labels), ledger: led, labels: masked.labels, tally: newUnresolved(), client: clientOf(body) } : undefined;
    let res: Response;
    try {
      // The client's signal (server.ts aborts it when Claude Code hangs up): a non-streaming
      // request or one cancelled before the reply started stops upstream too, not billed to the end.
      res = await doFetch(target, { method: 'POST', headers, body: outgoing, signal: req.signal });
    } catch (err) {
      if (req.signal.aborted) {
        recordSent({ outcome: 'cancelled', status: 499, reason: 'client disconnected' });
        return numbered(errorResponse(499, t('reply.clientGone')));
      }
      const code = connectCode(err);
      log(`[${id}] ${t('proxy.upstreamFailed', code)}`);
      recordSent({ outcome: 'upstream_error', status: 502, reason: `upstream unreachable${code ? ` (${code})` : ''}` });
      return numbered(unreachableResponse(err, code));
    }
    const recorded = recordSent({ outcome: res.ok ? 'ok' : 'upstream_error', status: res.status });
    if (!res.ok) {
      // The status and the API's error type only (an enum like overloaded_error): its message can
      // quote the request. Read from a copy, off the response's way; a body that is not one says so.
      const status = res.status;
      void res.clone().text().then(
        (text) => log(`[${id}] ${t('proxy.apiError', status, apiErrorType(text))}`),
        () => log(`[${id}] ${t('proxy.apiError', status, undefined)}`),
      );
    }
    const resHeaders = forwardHeaders(res.headers, DROP_RES);
    if (browser) resHeaders.delete('set-cookie');
    if (!ctx || !res.ok || !res.body) {
      return numbered(new Response(res.body, { status: res.status, headers: resHeaders }));
    }

    /** When the response ends: the labels it left as labels (counts only) in the diagnostic totals and in the log. Never fails the response. */
    const finished = () => {
      try {
        const counts = Object.fromEntries(Object.entries(ctx.tally ?? {}).filter(([, c]) => c > 0));
        if (!Object.keys(counts).length) return;
        activity.noteReply(recorded, counts);
        // Kept by the restore policy alone is restoring working as meant: in the totals, not in the log.
        if (Object.keys(counts).every((k) => k === 'withheld')) return;
        log(`[${id}] ${t('proxy.unrestored', Object.entries(counts).map(([k, c]) => `${k}=${c}`).join(' '))}`);
      } catch {
        // diagnostics only
      }
    };
    const type = res.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream')) {
      // Headers are already sent by then: the client got 200 and then an SSE error, so the
      // dashboard keeps that status and says what went wrong in the reason.
      const failed = () => activity.restoreFailed(recorded, res.status, 'response restore failed');
      const received = opts.dumpDir
        ? res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform: (c, ctl) => (dump.reply('.reply.sse', c, true), ctl.enqueue(c)) }))
        : res.body;
      return numbered(new Response(received.pipeThrough(restoreStream(ctx, failed, finished)), { status: res.status, headers: resHeaders }));
    }
    if (type.includes('application/json')) {
      try {
        const raw = await res.text();
        dump.reply('.reply.json', raw);
        const msg = restoreMessage(JSON.parse(raw), ctx);
        finished();
        return numbered(Response.json(msg, { status: res.status, headers: resHeaders }));
      } catch (err) {
        if (req.signal.aborted) return numbered(errorResponse(499, t('reply.clientGone'))); // cut off reading the reply, not a restore failure
        activity.restoreFailed(recorded, 502, 'response restore failed');
        return numbered(errorResponse(502, t('reply.restoreFailed', (err as Error).message)));
      }
    }
    activity.restoreFailed(recorded, 502, 'unexpected upstream content-type');
    return numbered(errorResponse(502, t('reply.contentType', type)));
  }

  return { handle, answerUnread, vault, activity, requestId: (r: Response): number | undefined => ids.get(r) };
}
