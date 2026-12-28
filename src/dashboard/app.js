// TrustButMask dashboard. Polls /_trustbutmask/api while the tab is visible, with the token from the address
// `npm run dashboard` prints. Values are fetched only while "실제 값 보기" is on.
//
// Four tabs, one question each: is anything wrong and how much it masks (개요: alerts, then a card
// per part of the 통계 tab, each its number and bars), what does it mask (통계: kinds with a search, each
// opening onto its labels and the forget button; then the images/PDFs not sent, a row per kind they
// showed or reason they were not read, opening onto the files; the name/address candidates; the
// requests refused or failed), what to mask and how a sentence
// would go (설정: loaded only while its tab shows, the preview beside it), and what to clear (관리).
// Whether it runs and the values toggle stay in the header above them.
'use strict';

const REFRESH_MS = 5000;
const TOP_ALL = 1000; // every label, grouped by kind here
/**
 * The screen's text (src/dashboard/text-ko.js, loaded before this file): a key's text, or what its
 * function makes of the arguments. A key it does not have is a bug: said, not shown as blank.
 */
function t(key, ...args) {
  const v = TEXT[key];
  if (v === undefined) throw new Error(`no text for ${key}`);
  return typeof v === 'function' ? v(...args) : v;
}
/**
 * The 차단·오류 list (dashboard.ts isFailure): the failures, and a request cancelled while it
 * waited for inspection (it says what to do). Another cancel (Esc) is the user's doing: not listed.
 */
const failuresOf = (p) => p.failures ?? [];
// Why the upstream could not be reached, from the system error code the proxy recorded (src/proxy.ts connectCode).
const CONNECT_WHY = [
  [/^(ENOTFOUND|EAI_AGAIN)$/, 'dns'],
  [/^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/, 'timeout'],
  [/^ECONNREFUSED$/, 'refused'],
  [/^(ECONNRESET|EPIPE|UND_ERR_SOCKET)$/, 'reset'],
  [/^(ENETUNREACH|EHOSTUNREACH|ENETDOWN)$/, 'network'],
  [/^(EPERM|EACCES)$/, 'blocked'],
  [/CERT|SSL|TLS|SIGNATURE|ISSUER/, 'cert'],
];
// Under API 오류 already: the cause alone when it is known.
const unreachable = (code) => {
  const cause = (code && CONNECT_WHY.find(([re]) => re.test(code))?.[1]) || undefined;
  return [t('connect.what', cause, code), t('connect.fix', cause)];
};

// The proxy records fixed English reasons (src/proxy.ts, BlockedError in src/mask.ts). Shown here
// in words by prefix as [why, what to do]; anything not listed is shown as it came.
const REASONS = [
  ['browser request', () => [t('reason.browser')]],
  ['endpoint not allowed: ', (rest) => [t('reason.endpoint', rest)]],
  ['request token missing', () => [t('reason.tokenMissing'), t('reason.tokenMissingFix', Boolean(last?.cli))]],
  ['request token wrong', () => [t('reason.tokenWrong'), t('reason.tokenWrongFix', Boolean(last?.cli))]],
  ['request token unavailable', () => [t('reason.tokenUnavailable'), t('reason.tokenUnavailableFix')]],
  ['request body is not valid JSON', () => [t('reason.notJson')]],
  ['request system field is neither', () => [t('reason.badSystem')]],
  ['request contains a base64 image/PDF', () => [t('reason.binaryOff'), t('reason.binaryOffFix', last?.features?.inspector, binSendLabel(), cmd('inspector-setup'))]],
  ['request contains an image/PDF whose metadata could not be cleaned', (rest) => [t('reason.unclean', uncleanWhy(rest)), t('reason.uncleanFix')]],
  ['request contains an image/PDF whose text holds values to mask', (rest) => [t('reason.valuesSeen', kindsIn(rest), whatIn(rest)), t('reason.valuesSeenFix', whatIn(rest))]],
  ['request contains an image/PDF that could not be inspected', (rest) => rest.startsWith(' (it is still being read)')
    ? [t('reason.stillReading'), t('reason.stillReadingFix')]
    : rest.startsWith(' (the inspector is not set up)')
      ? [t('reason.noInspector'), t('reason.noInspectorFix', cmd('inspector-setup'))]
      : [t('reason.inspectFailed', whatIn(rest)), t('reason.inspectFailedFix', whatIn(rest))]],
  ['egress check found an unmasked known value', () => [t('reason.egress'), t('reason.egressFix')]],
  ['too many separate escapes to inspect', () => [t('reason.escapes'), t('reason.bigInput')]],
  ['a value to mask is too long', () => [t('reason.valueLong'), t('reason.valueLongFix')]],
  ['values to mask are too many', () => [t('reason.valuesMany'), t('reason.valuesManyFix')]],
  ['detection took too long', (rest) => rest.startsWith(' (dictionary entry)')
    ? [t('reason.slowDictionary'), t('reason.slowDictionaryFix')]
    : rest.startsWith(' (allow entry)')
      ? [t('reason.slowAllow'), t('reason.slowAllowFix')]
      : rest.startsWith(' (built-in rule')
        ? [t('reason.slowRule'), t('reason.slowRuleFix')]
        : [t('reason.tooLong'), t('reason.bigInput')]],
  ['internal error while masking', () => [t('reason.internal')]],
  ['value memory could not be saved', () => [t('reason.vaultSave'), t('reason.vaultSaveFix')]],
  ['client disconnected during inspection', () => [t('reason.cancelledInspecting'), t('reason.cancelledInspectingFix')]],
  ['client disconnected', () => [t('reason.cancelled')]],
  ['upstream unreachable', (rest) => unreachable(/^ \(([A-Z0-9_]+)\)/.exec(rest)?.[1])],
  ['response restore failed', () => [t('reason.restore'), t('reason.restoreFix')]],
  ['unexpected upstream content-type', () => [t('reason.contentType')]],
];
// Why a file could not be cleaned (src/binmeta.ts UncleanReason), from the block reason's English.
const UNCLEAN_EN = {
  'a format it cannot clean': 'unknown-format', 'a file structure it cannot parse': 'malformed', 'an encrypted PDF': 'encrypted',
  'PDF metadata inside a compressed object stream': 'packed', 'PDF metadata in an encoding it cannot overwrite': 'unsupported',
};
/** The UncleanReason in the block reason's "(an encrypted PDF)", or undefined. */
const uncleanWhy = (rest) => {
  const said = /^ \(([^)]*)\)/.exec(rest)?.[1];
  return said !== undefined && Object.hasOwn(UNCLEAN_EN, said) ? UNCLEAN_EN[said] : undefined;
};
/** The kinds in the block reason's " (EMAIL, SECRET)." (src/mask.ts checkInspections), or undefined. */
const kindsIn = (rest) => {
  const list = /^ \(([A-Z_, ]*)\)/.exec(rest)?.[1];
  return list ? list.split(', ') : undefined;
};
/** The files refused, from the block reason's ") in a PDF" (src/mask.ts WHAT_EN): image, pdf or both; undefined in a record from before it was written. */
const WHAT_IN = { 'an image': 'image', 'a PDF': 'pdf', 'an image and a PDF': 'both' };
const whatIn = (rest) => {
  const said = /\) in (an image and a PDF|an image|a PDF)[.,]/.exec(rest)?.[1];
  return said ? WHAT_IN[said] : undefined;
};
const reasonText = (r) => {
  for (const [prefix, words] of REASONS) if (r.startsWith(prefix)) return words(r.slice(prefix.length));
  return [r];
};
/** Why a request did not go through, and what to do if anything: the recorded reason, else its status (the API's own refusals carry no reason). */
function whyFailed(e) {
  if (e.reason) return reasonText(e.reason);
  return [t('http.why', e.status), t('http.fix', e.status)];
}

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat(document.documentElement.lang); // the page's language (dashboard.ts pageIn)
const n = (v) => fmt.format(v);
const kindName = (k) => t('kind.name', k) ?? k;

let timer = 0;
let generation = 0;
let reveal = false;
const TABS = ['overview', 'values', 'settings', 'manage'];
let activeTab = TABS.includes(sessionStorage.getItem('trustbutmask-tab')) ? sessionStorage.getItem('trustbutmask-tab') : 'overview';
// The Claude Code session the kinds list is narrowed to (its id, as the proxy got it), '' for all.
let learnAll = false; // every file of the last scan, not only the first ones
let learning = false; // a scan the button started is running
let last = null; // last snapshot, so hiding values can redraw at once
/** A command to run (src/cli-hint.ts): `trustbutmask …` when the proxy says that command runs it, else the npm script. */
const cmd = (sub, args = '') => (last?.cli ? `trustbutmask ${sub}${args ? ` ${args}` : ''}` : `npm run ${sub}${args ? ` -- ${args}` : ''}`);
let locked = false; // no token or a wrong one: only the token note shows
let stale = ''; // status text while the proxy cannot be reached; the page then shows the last good poll
let noticeTimer = 0;
// What each part shows now: a part is redrawn only when its own data changes, so focus, a text
// selection or a click in one part survives polling while requests keep arriving in another.
let drawn = {};
let drawnCli; // the command form those parts were drawn with (cmd)

// The token arrives in the fragment, which never reaches the server or a Referer. Keep it for this
// tab only and take it out of the address bar (screen shares, bookmarks, history).
const token = (() => {
  const m = location.hash.match(/token=([0-9a-f]{64})/);
  if (m) {
    sessionStorage.setItem('trustbutmask-token', m[1]);
    history.replaceState(null, '', location.pathname);
  }
  return sessionStorage.getItem('trustbutmask-token');
})();

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  for (const c of children) if (c != null && c !== false) e.append(c);
  return e;
}

/** A path, command, or config key inside running text. */
const code = (text) => el('code', { text });
/** A table text made of parts (text-ko.js): a string as is, a one-item array as code, a node as is. */
const rich = (parts) => [parts].flat(1).map((p) => (Array.isArray(p) ? code(p[0]) : p));
/**
 * index.html's own words, from the table when the page starts: data-t puts a key's text before an
 * element's children (the overview tab's dot stays after its name), data-t-aria-label and
 * data-t-placeholder set that attribute. test/i18n.test.ts checks those keys against the table.
 */
function fillText() {
  for (const node of document.querySelectorAll('[data-t]')) node.prepend(...rich(t(node.dataset.t)));
  for (const attr of ['aria-label', 'placeholder']) {
    for (const node of document.querySelectorAll(`[data-t-${attr}]`)) node.setAttribute(attr, t(node.getAttribute(`data-t-${attr}`)));
  }
}

const pad = (v) => String(v).padStart(2, '0');
/** The full date/time, Y-m-d H:i:s in local time: in tooltips, and where `when` has no shorter form. */
const dateTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–'; // a hand-edited stats file
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/**
 * A date/time on screen, only as long as it needs to be: "오늘 22:31" (today), "어제 22:31",
 * "11-25 22:31" (this year), else the full date. seconds: for times read against the proxy log (a
 * request's line), "오늘 22:31:19".
 */
function when(iso, { seconds = false } = {}) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const now = new Date();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ''}`;
  if (sameDay(d, now)) return t('when.today', time);
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return t('when.yesterday', time);
  if (d.getFullYear() === now.getFullYear()) return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}
/** A time a request happened, to the second as in the log. dated: always with its date ("11-28 22:31:19"), so a list's times line up. */
function clock(iso, dated = false) {
  if (!dated) return when(iso, { seconds: true });
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const date = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}-`;
  return `${date}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
/** Changes at midnight: parts showing "오늘"/"어제" or a time without its date are redrawn then. */
const today = () => new Date().toDateString();
const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);
// Labels are shown without their brackets.
const bare = (label) => label.slice(1, -1);
/** Splits a masked text at its placeholders, kept (odd items): the preview sets them in monospace. */
const PLACEHOLDER_SPLIT = /(\u27e6[A-Z][A-Z_]*_\d+\u27e7)/u;

// --- summary cards + alerts ---

/** Bars a card shows; past one more, the rest go in one muted row. */
const BARS_MAX = 5;

/**
 * A card of the 개요 tab, one per part of the 통계 tab and all of one shape: what it counts, the
 * number and its unit (a text-ko.js card.unit code), what the bars break it into, and a link to that part. rows: [label, count],
 * all bars of one colour: not coloured to tell rows apart (their labels already do), and a file
 * left out or blocked for a value it showed is the proxy working. rest: what the rows are (a
 * text-ko.js card.rest code), for the line that sums those past BARS_MAX. note: a line in place of the bars (nothing to break
 * down, or no number). warn: a line under them. total: the whole a bar is a share of (the card's
 * number, the rows' sum if not given), so the track reads as all of it; not the longest row, which
 * made one kind look like all. A row's count takes the card's unit.
 */
function metricCard({ label, num, unit = '', sub = '', rows = [], total = rows.reduce((t, r) => t + r[1], 0), rest = '', note = '', warn = null, go }) {
  const shown = rows.length > BARS_MAX + 1 ? rows.slice(0, BARS_MAX) : rows;
  const whole = Math.max(1, total);
  const bars = shown.map(([text, count]) => {
    const share = Math.min(1, count / whole);
    const fill = el('span', { class: 'fill' });
    fill.style.width = `${share * 100}%`;
    // Rounded, but never to 0% or 100% when it is not none or all.
    const pct = share * 100 < 1 ? t('card.underOnePct') : `${count < total ? Math.min(99, Math.round(share * 100)) : 100}%`;
    return el('div', { class: 'brow' }, el('span', { text, title: text }),
      el('span', { class: 'track', title: t('card.share', total, unit, pct) }, fill), el('span', { class: 'num', text: t('card.amount', count, unit) }));
  });
  // The rest as one row, its total without a bar: it is not one kind, and a long bar for it would
  // read as one.
  if (shown.length < rows.length) {
    const text = t('card.rest', rest, rows.length - BARS_MAX);
    bars.push(el('div', { class: 'brow rest' }, el('span', { text, title: text }), el('span'), el('span', { class: 'num', text: t('card.amount', rows.slice(BARS_MAX).reduce((s, r) => s + r[1], 0), unit) })));
  }
  // Named with the card: three buttons with one name tell nothing apart in a list of controls.
  const link = el('button', { type: 'button', class: 'link', text: t('go.stats'), 'aria-label': t('go.statsLabel', label) });
  link.addEventListener('click', go);
  // data-key: a redraw (every request changes the part's key) puts the focus back on its link.
  return el('section', { class: 'metric', 'aria-label': label, 'data-key': `card:${label}` },
    el('span', { class: 'm-label', text: label }),
    el('span', { class: 'm-num' }, num, unit ? el('small', { text: t('card.unit', unit, total) }) : null),
    el('div', { class: 'm-rule' }),
    note ? el('p', { class: 'm-note', text: note }) : rows.length ? el('div', { class: 'm-sub', text: sub }) : null,
    note || !rows.length ? null : el('div', { class: 'bars' }, ...bars),
    warn,
    el('div', { class: 'm-foot' }, link));
}

/**
 * Shows the 통계 tab at a part of it, every folder and every source (the card counted them all);
 * the focus goes to its heading, as the card pressed is hidden now.
 */
function toStats(heading) {
  if (scope) setScope(''); // drops the sources picked too
  else if (Object.values(srcPick).some(Boolean)) {
    // as pickSource does: what was open belonged to the source left
    for (const k of Object.keys(srcPick)) if (srcPick[k]) (srcPick[k] = ''), (openRows[k] = '');
    draw();
  }
  showTab('values');
  $(heading).focus({ preventScroll: true });
  if (heading === 'kinds-title') window.scrollTo(0, 0);
  else $(heading).scrollIntoView({ block: 'start' });
}

/** The heading of each 통계 tab part a row can be opened in (toRow). */
const PART_TITLES = { values: 'kinds-title', covered: 'covered-title', files: 'files-title' };

/**
 * Shows one row of the 통계 tab opened, as toStats shows a part: its search cleared (it may hide the
 * row), its kind unfolded, and, when the row is past the few a kind shows, every row of the kind.
 * Focus goes to the row (toStats puts it on the part's heading first, in case the row is not drawn).
 */
function toRow({ part, kind, key }) {
  toStats(PART_TITLES[part]); // first: dropping a scope or a source closes the open rows
  searches[part] = '';
  $(`${part}-search`).value = '';
  openGroups.add(`${part}:${kind}`);
  openRows[part] = key;
  draw();
  const rowOf = () => $(`${part}-section`).querySelector(`li[data-key="${CSS.escape(`${part}:${key}`)}"]`);
  let row = rowOf();
  if (!row) {
    moreGroups.add(`${part}:${kind}`);
    draw();
    row = rowOf();
  }
  if (!row) return;
  row.scrollIntoView({ block: 'center' });
  putFocus(row.querySelector('.lrow'));
  if (part === 'values') refresh(); // where it came up comes with the next poll, as opening it by hand
}

/**
 * Remembered values are masked by one regex with a size limit (vault.ts MAX_REGEX); once it is
 * full, a request bringing a new value is refused until values are forgotten. An alert says so from
 * 80% on, before the first refusal.
 */
const ROOM_WARN = 0.8;
const ROOM_BAD = 0.95;

/**
 * The masked values: how many distinct ones went out masked since the counts started, by kind
 * (report.ts valuesByKind). Not the hits: those grow with how often a word comes up, not with what
 * was kept from going. Nor the remembered values: some never came up in a request (learned ahead).
 */
function kindsCard(report) {
  const go = () => toStats('kinds-title');
  if (!report) return metricCard({ label: t('card.kinds'), num: '–', note: t('card.memoryOnly'), go });
  return metricCard({ label: t('card.kinds'), num: n(report.distinct), unit: 'value', sub: t('card.byKind'), rest: 'kind', total: report.distinct,
    rows: (report.valuesByKind ?? []).map((k) => [kindName(k.kind), k.count]), note: report.distinct ? '' : t('card.kindsNone'), go });
}

/**
 * The images that went covered ("redact"): the values covered (one per value however many images
 * showed it), a bar per kind, and how many images under the bars. Only once an image went covered,
 * like its part of the 통계 tab.
 */
function coveredCard(p) {
  const list = coveredOf(p);
  if (!list.length) return null;
  const byKind = new Map();
  for (const f of list) {
    for (const h of fileHits(f)) {
      if (!byKind.has(h.kind)) byKind.set(h.kind, new Set());
      byKind.get(h.kind).add(hitKey(h));
    }
  }
  const count = [...byKind.values()].reduce((t, s) => t + s.size, 0);
  const rows = [...byKind].map(([kind, s]) => [kindName(kind), s.size]).sort((a, b) => b[1] - a[1]);
  const images = el('p', { class: 'm-note', text: t('card.coveredImages', list.length) });
  return metricCard({ label: t('card.covered'), num: n(count), unit: 'value', sub: t('card.byKind'), rest: 'kind', rows, total: count, warn: images, go: () => toStats('covered-title') });
}

/**
 * The images/PDFs not sent: the values their text showed (left out and refused together, one per
 * value however many files showed it), one bar per kind by the kind's name alone like the 마스킹한 값
 * card. Those not read have no value to count: a line of their own under the bars, not in the
 * number. Whether a file was left out or blocked is in the 통계 tab. Only once a file came, like
 * their part of the 통계 tab.
 */
function filesCard(p, report) {
  const held = heldOf(p);
  if (!report?.files?.length && !held.length) return null;
  const label = t('card.files');
  const go = () => toStats('files-title');
  // Inspection off (inspectBinary, read at start): nothing is left out, and a 0 would read as checked.
  if (last.inspectMode === 'off' && !heldCount(report) && !held.length) {
    if (last.sendsUnchecked === false) return metricCard({ label, num: '–', note: t('card.filesOffBlocked'), go });
    return metricCard({ label, num: '–', warn: el('p', { class: 'm-note warn', text: t('card.filesOffSent') }), go });
  }
  if (!report) return metricCard({ label, num: '–', note: t('card.memoryOnly'), go });
  const byKind = new Map();
  for (const f of held) {
    for (const h of fileHits(f)) {
      if (!byKind.has(h.kind)) byKind.set(h.kind, new Set());
      byKind.get(h.kind).add(hitKey(h));
    }
  }
  const count = [...byKind.values()].reduce((t, s) => t + s.size, 0);
  const rows = [...byKind].map(([kind, s]) => [kindName(kind), s.size]).sort((a, b) => b[1] - a[1]);
  // Files not read, by reason: the ones listed, or as many as the stats counted when more (as the 통계 tab counts them).
  const listed = new Map();
  for (const f of held) if (!fileHits(f).length) listed.set(f.failed ?? 'other', (listed.get(f.failed ?? 'other') ?? 0) + 1);
  for (const f of coveredOf(p)) for (const r of unreadBefore(f)) listed.set(r, (listed.get(r) ?? 0) + 1);
  const counted = new Map();
  for (const r of report.files) if (HELD_OUTCOMES.has(r.outcome)) for (const x of r.reasons ?? []) counted.set(x.reason, (counted.get(x.reason) ?? 0) + x.count);
  const unread = [...new Set([...listed.keys(), ...counted.keys()])].reduce((t, k) => t + Math.max(listed.get(k) ?? 0, counted.get(k) ?? 0), 0);
  // Inspection on, yet some went unread (inspectFail "send"): not in the number, which counts what did not go.
  // Those sent with inspection off (reason "off") are not this, and those counted before the reasons
  // were may be either: worded as the stats tab words them.
  // Counted with a value shown but no record left (a version that kept none, past the oldest 200), as the 통계 tab notes them.
  const valued = ['shown', 'blocked'].reduce((t, o) => {
    const r = report.files.find((x) => x.outcome === o);
    return t + (r?.count ?? 0) - (r?.reasons ?? []).reduce((s, x) => s + x.count, 0);
  }, 0);
  const unlisted = Math.max(0, valued - held.filter((f) => f.hits?.length).length - countedBefore(p));
  const uncheckedRow = report.files.find((r) => r.outcome === 'unchecked');
  const reasons = uncheckedRow?.reasons ?? [];
  const failedSent = reasons.filter((x) => x.reason !== 'off').reduce((t, x) => t + x.count, 0);
  const older = (uncheckedRow?.count ?? 0) - reasons.reduce((t, x) => t + x.count, 0);
  const notes = [
    unread ? el('p', { class: 'm-note', text: t('card.unread', unread), title: t('card.unreadTip') }) : null,
    unlisted ? el('p', { class: 'm-note', text: t('card.unlisted', unlisted), title: t('card.unlistedTip') }) : null,
    failedSent ? el('p', { class: 'm-note warn', text: t('files.failedSent', failedSent), title: t('card.failedSentTip') }) : null,
    older > 0 ? el('p', { class: 'm-note warn', text: t('files.olderSent', older), title: t('card.olderSentTip') }) : null,
  ].filter(Boolean);
  let warn = null;
  if (notes.length) {
    warn = document.createDocumentFragment();
    warn.append(...notes);
  }
  return metricCard({ label, num: n(count), unit: 'value', sub: t('card.byKind'), rest: 'kind', rows, total: count, note: count || unread || unlisted ? '' : t('card.filesNone'), warn, go });
}

/** Something already gone or broken, over a part of the 통계 tab: the warning's one shape (as uncheckedBox). */
const leadBox = (head, ...details) => el('div', { class: 'alert warn' }, el('strong', { text: head }), ...details.map((t) => el('span', { class: 'alert-detail', text: t })));

/** The candidates of the shadow mode (dashboard.ts shadowView), by what the model read them as. Only with it on. */
function shadowCard(sh) {
  if (!sh) return null;
  const by = (kind) => sh.candidates.filter((c) => shadowKey(c.kind) === kind).length;
  const rows = Object.keys(SHADOW_KINDS).map((kind) => [shadowName(kind), by(kind)]).filter(([, c]) => c);
  const label = t('card.shadow');
  const go = () => toStats('shadow-title');
  if (!sh.candidates.length && sh.problem) return metricCard({ label, num: '–', warn: el('p', { class: 'm-note warn' }, ...rich(t('card.shadowFailed', sh.problem, cmd('shadow-setup')))), go });
  const note = sh.candidates.length ? '' : t('card.shadowNone');
  // Not counted since the header's date: they stay through a reset, as the 통계 tab says.
  return metricCard({ label, num: n(sh.candidates.length), unit: 'value', sub: t('card.shadowSub'), rows, total: sh.candidates.length, note, go });
}

/**
 * The requests refused and the errors, by what happened (every folder, as the 통계 tab counts them).
 * The API's errors too, which no alert shows (nothing to act on).
 */
function failsCard(p, report) {
  const all = failGroups(p, () => true, true);
  const total = all.reduce((t, x) => t + x.count, 0);
  // Counted since the last reset, as the header's date; 모두 잊기 restarts that date alone, and memory only has none: then its own.
  const since = p.activitySince && (!report || sinceDay(p.activitySince) !== sinceDay(report.since)) ? sinceDay(p.activitySince) : '';
  return metricCard({ label: t('card.fails'), num: n(total), unit: 'request', sub: t('card.failsSub', since), rows: all.map((x) => [failGroupName(x.g), x.count]), total,
    note: total ? '' : t('card.failsNone'), go: () => toStats('fails-title') });
}

function renderMetrics(p, report) {
  $('metrics').replaceChildren(...[kindsCard(report), coveredCard(p), filesCard(p, report), shadowCard(last.shadow), failsCard(p, report)].filter(Boolean));
}

// --- learning ahead (the button, startup, a settings save) ---

/** What a scan did with each value it found (text-ko.js learn.tile*). */
const LEARN_TILES = ['added', 'known', 'onSight', 'weak'];

/** Folded details that stay open across redraws (the settings card and the scan result are redrawn often). */
const openFolds = new Set();
/** how: it opens a way out of a warning (teal, as the warning's links), not an explanation (grey). */
function fold(id, summary, how, ...children) {
  if (typeof how !== 'boolean') [how, children] = [false, [how, ...children]];
  const d = el('details', { class: how ? 'fold how' : 'fold' }, el('summary', {}, summary), ...children);
  d.open = openFolds.has(id);
  d.addEventListener('toggle', () => (d.open ? openFolds.add(id) : openFolds.delete(id)));
  return d;
}
const LEARN_ROWS = 15; // files shown before "N개 더 보기"

/** Files with something to say first: new, left out, already known, then skipped and empty ones. */
function learnRank(f) {
  if (f.skipped) return f.skipped === 'unreadable' || f.skipped === 'slow' ? 3 : 4;
  if (f.added) return 0;
  if (f.weak) return 1;
  return f.known || f.onSight ? 2 : 5;
}

const addedTotal = (added) => Object.values(added).reduce((a, b) => a + b, 0);

/** One file: a small badge per outcome, or why it was not read. */
function fileOutcome(f) {
  if (f.skipped) return [el('span', { class: `outcome skipped ${f.skipped}`, text: t('learn.skipped', f.skipped) })];
  const badges = LEARN_TILES.filter((k) => f[k]).map((k) => el('span', { class: `outcome ${k}`, text: t('learn.tileCount', k, f[k]) }));
  return badges.length ? badges : [el('span', { class: 'outcome none', text: t('learn.noSecret') })];
}

// The scan's button and result live in the 파일에서 가져오기 section's last row (renderSettings places
// them), under the source switches. Kept outside it: the poll paints the result while the card is closed,
// and the card's body is thrown away on close.
const learnedBox = el('div', { id: 'learned', class: 'learn-card' });
const LEARN_NOW = t('learn.now');
const learnButton = el('button', { type: 'button', id: 'learn-now', class: 'small', text: LEARN_NOW });

/** What the last scan did (nothing before one: the settings say what the button does). File paths only with values. */
function renderLearned(l) {
  const body = learnedBox;
  if (!l) {
    body.replaceChildren();
    return;
  }
  const values = { ...l, added: addedTotal(l.added) };
  const at = t('learn.readAt', when(l.at));
  if (!l.files && !l.skippedFiles) {
    // Zeros would read like a result; say why nothing was read instead.
    body.replaceChildren(el('div', { class: 'learn-summary' }, el('p', { class: 'learn-meta muted', text: at }),
      el('p', { class: 'learn-empty' }, ...rich(t('learn.noneRead', l.projects !== undefined, l.credentials !== undefined, Boolean(l.patterns))))));
    return;
  }
  // One sentence on what matters, values newly remembered; every other outcome is folded below.
  // Skipped files are not among the files read: named as files of their own, after the rest.
  const skipped = l.skippedFiles ?? 0;
  const line = el('p', { class: 'learn-line' }, ...(values.added
    ? rich(t('learn.lineAdded', when(l.at), l.files, el('strong', { class: 'learn-added', text: t('learn.addedText', l.added) }), skipped))
    : [l.files ? t('learn.lineRead', when(l.at), l.files, skipped) : t('learn.lineNone', when(l.at), skipped)]));
  const sources = t('learn.sources', l.projects, l.credentials);
  const explain = el('dl', { class: 'learn-explain' }, ...LEARN_TILES.flatMap((k) => [
    el('dt', { text: t('learn.tileCount', k, values[k]) }), el('dd', {}, ...rich(t('learn.tileWhy', k)))]));
  let files;
  // reveal && !l.read: redrawn without values, e.g. the fetch after turning values on failed.
  if (!reveal || !l.read) files = el('p', { class: 'learn-files-note muted', text: reveal ? t('common.loading') : t('learn.seeFiles') });
  else {
    const sorted = l.read.map((f, i) => [learnRank(f), i, f]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([, , f]) => f);
    const shown = learnAll ? sorted : sorted.slice(0, LEARN_ROWS);
    const list = el('ol', { class: 'learn-files' }, ...shown.map((f) => {
      // The project and the file up front; the whole folder, small below (wraps, never cut).
      const cut = f.path.lastIndexOf('/', f.path.lastIndexOf('/') - 1);
      return el('li', {},
        el('span', { class: 'learn-file' },
          el('code', { class: 'learn-name', text: f.path.slice(cut + 1) }),
          el('code', { class: 'learn-dir', text: f.path.slice(0, cut + 1) })),
        el('span', { class: 'outcomes' }, ...fileOutcome(f)));
    }));
    let more = null;
    if (sorted.length > LEARN_ROWS) {
      more = el('button', { type: 'button', class: 'link learn-more', text: learnAll ? t('common.fold') : t('common.more', sorted.length - LEARN_ROWS) });
      more.addEventListener('click', () => {
        learnAll = !learnAll;
        renderLearned(last.learned);
      });
    }
    files = el('div', {}, list, more);
  }
  body.replaceChildren(el('div', { class: 'learn-summary' }, line,
    fold('learn-detail', t('common.detail'), sources ? el('p', { class: 'learn-meta muted', text: sources }) : null, explain, files)));
}

/** Change with every new refusal or restore error (one can turn an older request into a restore
 * error), and with a cleared list. A restart keeps them: the counts are saved (a memory-only run
 * starts them over, and its start then changes activitySince). */
const blockedKey = (p) => [p.activitySince, p.blocked].join('|');
const restoreKey = (p) => [p.activitySince, p.restoreErrors].join('|');
/** Closed notes, by name: each comes back when what it is about changes (its key). Kept across
 * reloads and tabs: keys hold only counts and times, never values, and come back on their own
 * after a cleared list. */
const DISMISSED_KEY = 'trustbutmask-dismissed';
function savedDismissed() {
  try {
    const saved = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    // Notes this version no longer shows (unhit entries, unchecked files): dropped on every read,
    // so a merge before the next save does not bring them back.
    delete saved.unused;
    delete saved.binary;
    delete saved.bad; // one note for every failure, before refusals and restore errors had their own
    return saved;
  } catch {
    return {};
  }
}
const dismissed = savedDismissed();
// Another tab closed a note: hide it here too.
addEventListener('storage', (e) => {
  if (e.key !== DISMISSED_KEY) return;
  Object.assign(dismissed, savedDismissed());
  draw(true);
});

/** A close (×) button for a note that stays closed until `key` changes. */
function closer(name, key, title) {
  const b = el('button', { type: 'button', class: 'close', 'aria-label': t('alert.close'), text: '×', title });
  b.addEventListener('click', () => {
    // Merged with what other tabs closed since this page loaded, so one does not undo another.
    Object.assign(dismissed, savedDismissed(), { [name]: key });
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
    } catch {
      // Storage off or full: closed for this page only, as before.
    }
    draw(true);
  });
  return b;
}

/** The config file edited by hand and not applied yet: the warning on 개요, by setting name (no entry). The 설정 tab has a quiet line instead. */
function pendingAlert({ shared, weaker, weakText, lines, buttons }) {
  // Masking as much as now or more: worth a look, not a warning.
  return el('div', { class: `alert ${weaker || weakText ? 'warn' : 'info'}` },
    // Only a shared file changed (a teammate's update, say): not a hand edit of one's own file.
    el('strong', { text: t('pending.head', shared) }),
    // A line each: sentences, not fragments to join with ' · '.
    ...lines.map((line) => el('span', { class: 'alert-detail', text: line })),
    weaker && el('span', { class: 'alert-detail', text: t('pending.weaker') }),
    weakText && el('span', { class: 'alert-detail', text: t('pending.weakNow', weakText) }),
    weaker && !shared && el('span', { class: 'alert-detail', text: t('pending.checkFile') }),
    el('span', { class: 'alert-actions' }, ...buttons));
}

/** What masks less than a fresh install (src/dashboard.ts weakenedSettings), in one line; '' for nothing. */
const weakTextOf = (weak) => (weak?.items.length ? t('weak.list', weak.items) : '');

/**
 * OCR 검사를 켜는 방법: a link opening the steps under it (the 통계 tab's box, the overview). Open
 * or not is kept by id in openFolds, as fold() keeps its own: a request coming in redraws the alerts.
 */
function inspectHow(id) {
  const open = openFolds.has(id);
  const how = el('p', { class: 'alert-detail', ...(open ? {} : { hidden: '' }) }, ...rich(t('inspect.how', cmd('inspector-setup'))));
  const show = el('button', { type: 'button', class: 'link how', 'aria-expanded': String(open) }, t('inspect.howButton'), chev());
  show.addEventListener('click', () => {
    how.hidden = !how.hidden;
    show.setAttribute('aria-expanded', String(!how.hidden));
    if (how.hidden) openFolds.delete(id);
    else openFolds.add(id);
  });
  return { show, how };
}

/**
 * The 관리 tab's remembered values by kind, each to forget alone: the whole value memory (vault), not the
 * counted list of the 통계 tab, so a kind remembered but not masked since the counts started is here too.
 */
function renderKept(p) {
  const kinds = (p.vaultKinds ?? []).filter((k) => k.count).sort((a, b) => b.count - a.count);
  const total = kinds.reduce((t, k) => t + k.count, 0);
  // The room left is not here: the 개요 alert says so when it runs short, and one line keeps one kind of number.
  $('forget-help').textContent = total ? t('kept.help', total) : shadowHeld() ? t('kept.noneShadow') : t('kept.none');
  $('kept-kinds').replaceChildren(...kinds.map((k) => {
    const b = el('button', { type: 'button', class: 'danger small', text: t('kept.forget'), 'aria-label': t('kept.forgetLabel', kindName(k.kind)) });
    b.addEventListener('click', () => forget(k.kind, k.count));
    return el('li', { 'data-key': `kept:${k.kind}` },
      el('span', { class: 'kn', text: kindName(k.kind) }), el('span', { class: 'khits', text: t('common.count', k.count) }), b);
  }));
}

/** To the 관리 tab's remembered values (the room alert, the 마스킹한 값 note): forgetting is there. */
function toKept() {
  const go = el('button', { type: 'button', class: 'link', text: t('go.manage'), 'aria-label': t('go.keptLabel') });
  go.addEventListener('click', () => { showTab('manage', true); $('kept-setting').scrollIntoView({ block: 'center' }); });
  return go;
}

/** From an overview warning about the learn paths to the 설정 tab's 파일에서 가져오기, where they are listed. */
function toLearn() {
  const go = el('button', { type: 'button', class: 'link', text: t('go.settings'), 'aria-label': t('go.learnLabel') });
  go.addEventListener('click', () => {
    // The 설정 tab loads its settings anew (dropped on leaving): the section shows once they come (fillSection).
    scrollToSection = 'learn';
    showTab('settings', true);
    if (!$('learn-section').hidden) fillSection.scroll('learn');
  });
  return go;
}
let scrollToSection = null;

/** From an overview warning about the port or the API address to the 관리 tab's rows for them; area (a text-ko.js go.manageLabel code) names it for a screen reader. */
function toManage(area) {
  const go = el('button', { type: 'button', class: 'link', text: t('go.manage'), 'aria-label': t('go.manageLabel', area) });
  go.addEventListener('click', () => showTab('manage', true));
  return go;
}

/** Only what needs a look, in the groups paintAlerts names. Nothing to show, nothing on screen. */
function renderAlerts(p, report) {
  const box = $('alerts');
  box.replaceChildren();
  paintAlerts(box, p, report);
  // Keyed for restoreFocus (every request redraws them): by the title, its numbers left out so a count going up keeps it.
  for (const a of box.children) a.dataset.key = `alert:${a.querySelector('strong')?.textContent.replace(/[\d,]+/g, '#') ?? ''}`;
}

/**
 * Secrets seen in an image/PDF an earlier request sent whole, not cleared since: gone as surely as
 * those of report.exposed, so listed with them. Counted by the server (dashboard.ts fileSecrets), as
 * the terminal hooks count them.
 */
const secretsInFiles = (p) => p.fileSecrets ?? [];

/**
 * The 통계 tab row (toRow) a chip of the 노출된 비밀 warning stands for, or null when none is drawn
 * there, the chip then not pressable. A secret sent as text: its row on 마스킹한 값, a counted value
 * only (one not met again since 기록 초기화 has none). One seen in a file: its row on 제외한 파일, or
 * on 덮어 보낸 이미지 when no file there shows it, where a file sent with it and not cleared is (any file, else).
 */
function exposedRow(report, r) {
  const row = report?.top.find((x) => x.label === r.label);
  return row ? { part: 'values', kind: row.kind, key: r.label } : null;
}
function fileSecretRow(p, h) {
  const key = hitKey(h);
  const has = (f) => fileHits(f).some((x) => x.kind === h.kind && hitKey(x) === key);
  const sent = (f) => f.sent && has(f) && !f.acked?.includes(h.id); // as the warning's link (showsListed): not the files cleared
  const part = heldOf(p).some(sent) ? 'files' : coveredOf(p).some(sent) ? 'covered' : heldOf(p).some(has) ? 'files' : coveredOf(p).some(has) ? 'covered' : null;
  return part && { part, kind: h.kind, key: `${h.kind}:${key}` };
}

/** A chip of the 노출된 비밀 warning: pressed, it opens the value's row on the 통계 tab; with none, a plain chip whose tooltip says why. */
function exposedChip(to, title, ...content) {
  if (!to) return el('code', { title: `${title}\n${t('exposed.noRowTip')}` }, ...content);
  const chip = el('code', {}, ...content);
  const name = [...chip.childNodes].map((n) => n.textContent).join(' '); // the tag spaced from the value
  const b = el('button', { type: 'button', class: 'chip-go', title: `${title}\n${t('exposed.toRowTip')}`, 'aria-label': t('exposed.toRowLabel', name) }, chip);
  b.addEventListener('click', () => toRow(to));
  return b;
}

/**
 * Installed profiles whose settings no longer point here and were not switched off on purpose
 * (another URL, no URL and no hook, a broken file: text-ko.js LOOSE). A settings file gone counts only when no
 * profile is connected (else likely a profile dropped: the 관리 tab lists it). While another profile
 * is switched off these go with that state (the server does not tell them apart). The alert lists
 * them and the header never says 보호 중 for them (일부 프로필 보호 안 됨, or 보호 안 됨 · 연결된 프로필 없음 when none).
 */
const looseProfiles = (sw) => sw && sw.state !== 'off' && sw.state !== 'mixed' ? sw.skipped.filter((q) => q.state !== 'gone' || sw.state === 'none') : [];

function paintAlerts(box, p, report) {
  // Top to bottom: where requests and the Claude credentials go (disconnected, profiles not
  // connected, the API address, the port), what already went out (exposed secrets), the proxy failing
  // or about to (replies not restored, the masking room), settings to fix (the config file's edits
  // and what masks less, learn paths), setup to fix (code not restarted, the inspector, the key
  // store), then what only informs (a request refused kept its value from going: nothing to fix).
  // Not by colour: a yellow one about where requests go is above a red failure. The restart one is
  // setup, not a failure: it shows for any change on disk, docs too, and above would push the settings
  // that mask less down. New warnings go in their group.
  // Disconnected (src/switch.ts): first, and never closed while it lasts. Nothing below counts what
  // went out meanwhile: new sessions do not come through here.
  const sw = last.onOff;
  if (sw && (sw.state === 'off' || sw.state === 'mixed')) {
    const on = el('button', { type: 'button', class: 'small', text: t('alert.connect') });
    on.addEventListener('click', () => flipSwitch(true));
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: t('alert.offHead', sw.state === 'mixed') }),
      el('span', { class: 'alert-detail', text: t('alert.offDetail', sw.since ? when(sw.since) : '', sw.state === 'mixed') }),
      el('span', { class: 'alert-detail', text: t('alert.offUnlogged', sw.skipped.length > 0) }),
      el('span', { class: 'alert-actions' }, on)));
  }
  // Installed, but a profile's settings no longer point here and it was not switched off on purpose:
  // its new sessions skip the proxy. Never closed while it lasts, as the disconnected alert.
  const loose = looseProfiles(sw);
  if (loose.length) {
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: t('alert.looseHead', sw.state === 'none') }),
      el('span', { class: 'alert-detail', text: t('alert.looseDetail') }),
      ...loose.flatMap((q) => [
        el('span', { class: 'alert-detail' }, code(q.settings), ` · ${t('loose.why', q.state) ?? q.state}`),
        t('loose.fix', q.state) && el('span', { class: 'alert-detail' }, ...rich(t('loose.fix', q.state))),
      ]),
      // Not a command: a bare rerun fixes the default profile only, and moves the one service to the
      // env of whoever ran it (operations.md 업데이트 runs the others with --no-service).
      el('span', { class: 'alert-detail' }, ...rich(t('alert.looseFix'))),
      el('span', { class: 'alert-actions' }, toManage('switch'))));
  }
  // No button: the API address is changed in the config file and a restart only (it gets the Claude
  // credentials, and anything holding the dashboard token could press one).
  if (last.upstream && last.upstream !== DEFAULT_UPSTREAM) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.upstreamHead') }),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.upstreamWhere', last.upstream))),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.upstreamFix'))),
      el('span', { class: 'alert-actions' }, toManage('upstream'))));
  }
  // The config file's edits not applied yet (proxy.ts pendingFile): the API address and the port here,
  // with where requests go; the other settings further down.
  const weak = last.weakened;
  const pend = last.pendingFile;
  const weakText = weakTextOf(weak);
  if (pend?.upstream) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.pendUpstreamHead') }),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.pendUpstreamWhere', pend.upstream))),
      el('span', { class: 'alert-detail', text: t('alert.pendUpstreamFix') }),
      el('span', { class: 'alert-actions' }, toManage('upstream'))));
  }
  // The port the next start takes (proxy.ts pendingFile). Installed, ANTHROPIC_BASE_URL still names
  // the running one: a restart alone, a reboot too, fails every request (or sends them, unmasked, to
  // whatever listens on the old port), until the install script is run again.
  if (pend?.port) {
    const installed = Boolean(last.onOff?.installed);
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.portHead', installed) }),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.portWhere', `http://127.0.0.1:${pend.port}`, installed))),
      el('span', { class: 'alert-detail', text: t('alert.portFix') }),
      el('span', { class: 'alert-actions' }, toManage('port'))));
  }
  // Never closed by itself: it goes when the user says the keys were replaced (clearExposed).
  const exposed = report?.exposed ?? [];
  const viaFiles = secretsInFiles(p);
  if (exposed.length || viaFiles.length) {
    const clear = el('button', { type: 'button', class: 'small', text: t('exposed.clear') });
    clear.addEventListener('click', clearExposed);
    // A value forgotten one by one stays listed (its key may still need replacing): said so, values shown or not.
    // One let go as not secret (마스킹 예외) is off the list, its file rows too (sent-files.ts forget ack).
    const shown = (r) => (r.missing ? ` ${t('exposed.missing')}` : reveal && r.value !== undefined ? ` ${r.value}` : r.length !== undefined ? ` ${t('exposed.hidden', hiddenPart(r), r.length)}` : '');
    const why = [
      exposed.length ? t('exposed.whyText', viaFiles.length > 0) : '',
      viaFiles.length ? t('exposed.whyFiles', exposed.length > 0) : '',
    ].filter(Boolean);
    // Where the files of the secrets listed are: 제외한 파일, or 덮어 보낸 이미지 when every one went covered since.
    const listed = new Set(viaFiles.map(hitKey));
    const showsListed = (f) => f.sent && fileHits(f).some((h) => listed.has(hitKey(h)) && !f.acked?.includes(h.id));
    const inHeld = heldOf(p).some(showsListed) || !coveredOf(p).some(showsListed);
    const see = viaFiles.length ? el('button', { type: 'button', class: 'link', text: inHeld ? t('exposed.toFiles') : t('exposed.toCovered'), 'aria-label': t('exposed.toFilesLabel') }) : null;
    see?.addEventListener('click', () => toStats(inHeld ? 'files-title' : 'covered-title'));
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('exposed.head', exposed.length + viaFiles.length) }),
      fold('exposed-why', t('exposed.whyFold'), ...why.map((w) => el('p', { class: 'alert-detail', text: w })),
        reveal ? null : el('p', { class: 'alert-detail', text: t('exposed.seeValues') })),
      el('span', { class: 'chips' },
        ...exposed.map((r) => exposedChip(exposedRow(report, r), t('exposed.noticedAt', dateTime(r.at)), `${bare(r.label)}${shown(r)}`)),
        ...viaFiles.map((h) => exposedChip(fileSecretRow(p, h), t('exposed.fileTip'),
          `${h.label ? bare(h.label) : ''}${shown(h)}`.trim(), el('span', { class: 'chip-tag', text: t('exposed.fileTag') })))),
      el('span', { class: 'alert-actions' }, clear, see)));
  }
  // A reply not restored is a fault of the proxy (red); a request refused kept a value from going
  // and only stopped the work (teal: yellow is kept for what went and for what to fix, as on the 통계 tab). The API's own errors are listed on the 통계 tab alone: nothing
  // here to act on. The why only: what to do is on the request's line there, where the button leads.
  const fails = failuresOf(p);
  const failAlert = (outcome, count, key, cls, head, tail) => {
    if (!count || dismissed[outcome] === key) return;
    const latest = fails.find((e) => e.outcome === outcome);
    const see = el('button', { type: 'button', class: 'link', text: t('go.stats'), 'aria-label': t('go.statsLabel', t('card.fails')) });
    see.addEventListener('click', () => toStats('fails-title'));
    box.append(el('div', { class: `alert ${cls}` }, closer(outcome, key, t('alert.failCloseTip')),
      el('strong', { text: head, title: p.activitySince ? t('alert.since', dateTime(p.activitySince)) : '' }),
      latest && el('span', { class: 'alert-detail', text: t('alert.failLatest', clock(latest.time), whyFailed(latest)[0]) }),
      el('span', { class: 'alert-detail', text: tail }),
      el('span', { class: 'alert-actions' }, see)));
  };
  failAlert('restore_error', p.restoreErrors, restoreKey(p), 'bad', t('alert.restoreHead', p.restoreErrors), t('alert.restoreDetail'));
  // Not closable: past the share, requests bringing a new value start to be refused.
  const share = p.vaultRoom?.max ? p.vaultRoom.used / p.vaultRoom.max : 0;
  if (share >= ROOM_WARN) {
    const pct = Math.min(100, Math.floor(share * 100));
    const see = toKept();
    box.append(el('div', { class: `alert ${share >= ROOM_BAD ? 'bad' : 'warn'}` },
      el('strong', { text: t('alert.roomHead', pct) }),
      el('span', { class: 'alert-detail', text: t('alert.roomDetail') }),
      el('span', { class: 'alert-actions' }, see)));
  }
  // The config file, one warning for both stages. Edited by hand and not applied yet
  // (src/dashboard.ts pendingChange): which settings, by name, and whether applying it masks less;
  // the entries go in the question of 파일 내용 적용 (applyFileEdits). Applied (a restart, say) and masking less than a fresh install
  // (weakenedSettings): closable. The proxy keeps what was closed (and carries it over a save from
  // this page), so it comes back when an entry changes otherwise.
  if (pend?.changed.length) {
    const apply = el('button', { type: 'button', class: 'small', text: t('pending.apply') });
    apply.addEventListener('click', applyFileEdits);
    const go = el('button', { type: 'button', class: 'link', text: t('go.settings') });
    go.addEventListener('click', () => showTab('settings', true));
    box.append(pendingAlert({ shared: pend.changed.every((k) => k === 'team'), weaker: pend.weaker, weakText,
      lines: [t('pending.changed', pend.changed)], buttons: [apply, go] }));
  } else if (weakText) {
    const close = el('button', { type: 'button', class: 'close', 'aria-label': t('alert.close'), text: '×', title: t('weak.closeTip') });
    close.addEventListener('click', () => ackWeakened(weak.digest));
    // Each item the 설정 tab undoes: the values not to mask, and 요청을 보내지 않음 for the image ones (they need allowBinary).
    const go = el('button', { type: 'button', class: 'link', text: t('go.settings') });
    go.addEventListener('click', () => showTab('settings', true));
    const how = weak.items.some((w) => w.key === 'inspectBinary') ? inspectHow('weak-inspect') : null;
    box.append(el('div', { class: 'alert warn' }, close,
      el('strong', { text: t('weak.head') }),
      ...weak.items.map((w) => el('span', { class: 'alert-detail', text: t('weak.line', w) })),
      el('span', { class: 'alert-detail', text: t('weak.fix') }),
      el('span', { class: 'alert-actions' }, go, how?.show),
      how?.how));
  }
  const l = last.learned;
  if (l?.missingCount) {
    const detail = reveal && l.missing
      ? el('span', { class: 'chips' }, ...l.missing.map((m) => el('code', { text: m })))
      : el('span', { class: 'alert-detail', text: t('alert.learnMissingCount', l.missingCount, reveal) });
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, ...rich(t('alert.learnMissing'))), detail, el('span', { class: 'alert-actions' }, toLearn())));
  }
  if (l?.truncated) {
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, ...rich(t('alert.learnWide'))),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.learnWideFix'))), el('span', { class: 'alert-actions' }, toLearn())));
  }
  // Entries no hit came from are marked on the settings card instead (markUnused): most terms of a
  // dictionary never come up, so a warning here would stand all the time.
  // Updated (or the code edited) without a restart: fixes on disk, security ones too, do not apply yet.
  if (last.restart) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.restartHead') }),
      el('span', { class: 'alert-detail', text: t('alert.restartDetail', last.restart.running, last.restart.disk) })));
  }
  // The inspector not set up: every image and PDF is left out (or blocked, or sent unread) without
  // a word anywhere else until one is attached. Goes once it reads a file or a start loads its models
  // (tried again in the background: proxy.ts inspectorState while the dashboard polls, inspectorNotice).
  if (last.inspector) {
    const { problem, files } = last.inspector;
    const models = problem === 'models-missing';
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.inspectorHead', models, files) }),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.inspectorFix', cmd('inspector-setup'), models))),
      models ? null : fold('inspector-off', t('alert.inspectorOff'), true,
        el('p', { class: 'alert-detail' }, ...rich(t('alert.inspectorOffHow'))))));
  }
  // No key store (src/keystore.ts NoKeyStore): memory-only though nobody chose it (TRUSTBUTMASK_VAULT=memory
  // says nothing). Fixed for the run: goes after the store is there and the proxy restarted.
  if (last.keyStore) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: t('alert.keyStoreHead', last.keyStore === 'secret-tool') }),
      el('span', { class: 'alert-detail', text: t('alert.keyStoreDetail') }),
      el('span', { class: 'alert-detail' }, ...rich(t('alert.keyStoreFix', last.keyStore === 'secret-tool')))));
  }
  // Last: nothing went and nothing is to fix.
  failAlert('blocked', p.blocked, blockedKey(p), 'info', t('alert.blockedHead', p.blocked), t('alert.blockedDetail'));
  // Images and PDFs sent unchecked: a setting the user turned on, said on each request's row and
  // counted in their own part (renderFiles), not here.
}

// --- 통계 tab ---
// What went out masked, or was kept from going, narrowed to a scope picked on the left: every
// folder, one folder (its worktrees' sessions with it), one session, the sessions whose folder is
// not known, or the requests no session holds (snapshot scope, dashboard.ts scopeOf). Four parts of
// one shape: a row per kind (or outcome) with its count and a bar of the part's whole, opening onto
// a row per value (or reason), which opens onto where it came up. Counts are of values (of requests
// for the refused ones), never of hits: how often a word comes up says nothing of what was kept.

/** '' (every folder), s:<session id>, f:<folder key>, nofolder or loose, as the snapshot takes it. */
const SCOPE_RE = /^(?:s:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|f:[0-9a-f]{16}|nofolder|loose)$/;
let scope = SCOPE_RE.test(sessionStorage.getItem('trustbutmask-scope') ?? '') ? sessionStorage.getItem('trustbutmask-scope') : '';
const ROWS_FEW = 5; // rows a kind shows before "N개 더 보기"
const RECENT_FEW = 3; // a reason's latest requests
const PLACES_FEW = 4; // sessions an opened row names before "외 세션 N개"
const openFolders = new Set(); // folder keys whose sessions show on the left; kept across redraws
let scopeOpened = ''; // the session scope whose folder draw() last opened
const openGroups = new Set(); // `${part}:${kind}` opened by hand
const closedFails = new Set(); // the refused requests' groups start open (they were one open list): the ones closed
const moreGroups = new Set(); // `${part}:${kind}` showing every row
const openRows = { values: '', covered: '', files: '', shadow: '', fails: '' }; // the one row open in each part
const searches = { values: '', covered: '', files: '', shadow: '' }; // lowercased; can hold a value, so cleared with hideValues
const srcPick = { values: '', covered: '', files: '', shadow: '' }; // the source each part is narrowed to ('' for 전체); back to 전체 with the scope

const labelTip = (label) => t('value.labelTip', bare(label));
/**
 * The opened value's line: its reason (text-ko.js basis.text), or, kept with none (remembered before
 * reasons were, or saved by an older version), a faint basis.none. Never back-filled: the value alone
 * cannot tell the context or where it came from. No line for a name this version does not know (a
 * reason is kept) or a value no longer remembered (its row says so).
 */
function basisLine(r) {
  const text = t('basis.text', r.basis, r.kind, r.variantOf);
  if (text) return { text, none: false };
  return r.basis === undefined && !r.missing ? { text: t('basis.none'), none: true } : null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  folder: ['M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.6 3.9A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z'],
  session: ['m5 7 5 5-5 5', 'M13 18h7'],
};
function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `ico ${name}`);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name]) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}
/** The arrow of a row that opens (app.css .chev, turned while open). */
const chev = () => el('span', { class: 'chev', 'aria-hidden': 'true' });
const warnBadge = (text, title) => el('span', { class: 'badge warn', text, title });
/** A bar of a part's whole (the number beside its title), so a kind's length reads as its share. */
function bar(count, whole) {
  const fill = el('i');
  fill.style.width = `${Math.min(1, count / Math.max(1, whole)) * 100}%`;
  return el('span', { class: 'track' }, count ? fill : null);
}

// --- the scope ---

const byLast = (a, b) => (b.last ?? '').localeCompare(a.last ?? '');
/** A session's name: its title, or the start of its id when Claude Code's file is gone or untitled. */
const sessionText = (s) => s.title ?? t('scope.session', s.id.slice(0, 8));
const sessionLabel = (s) => (s.title ? el('span', { text: s.title }) : el('span', { class: 'mono', text: t('scope.session', s.id.slice(0, 8)) }));
/** The folder a session is listed under: its repository's main checkout (a worktree's too), else where it ran. */
const folderName = (s) => s.root ?? s.cwd ?? '';
/** A path cut at its start when long (the end tells folders apart), whole in its title. */
const pathText = (path, cls = '') => el('span', { class: `path-cut${cls ? ` ${cls}` : ''}`, title: path }, el('bdi', { text: path }));

/**
 * Every session the page can name, by id: the ones the stats count (snapshot sessions) and the
 * ones only a refused request, a held file or a candidate names (sessionNames), the latter with the
 * time of the last of those.
 */
function knownSessions() {
  const out = new Map();
  for (const s of last.sessions ?? []) out.set(s.id, s);
  const touch = (id, iso) => {
    if (!id) return;
    let s = out.get(id);
    if (!s) out.set(id, (s = { id, ...(last.sessionNames?.[id] ?? {}), named: true }));
    if (s.named && iso && iso > (s.last ?? '')) s.last = iso;
  };
  for (const e of failuresOf(last.proxy)) touch(e.session, e.time);
  for (const f of last.proxy.heldFiles ?? []) for (const id of f.sessions ?? []) touch(id, f.last);
  for (const c of last.shadow?.candidates ?? []) for (const id of c.sessions ?? []) touch(id, c.last);
  return out;
}

/** The sessions by folder key, latest work first; those with no folder known apart. */
function folderTree(sessions) {
  const folders = new Map();
  const none = [];
  for (const s of sessions.values()) {
    if (!s.folder) {
      none.push(s);
      continue;
    }
    if (!folders.has(s.folder)) folders.set(s.folder, { key: s.folder, name: folderName(s), sessions: [] });
    folders.get(s.folder).sessions.push(s);
  }
  for (const f of folders.values()) {
    f.sessions.sort(byLast);
    f.last = f.sessions[0].last;
  }
  return { folders: [...folders.values()].sort(byLast), none: none.sort(byLast) };
}

/** The scope still names something the list shows: a session or folder dropped since (or a key from before a restart) does not. */
function scopeShown(sessions, tree) {
  if (!scope) return true;
  if (scope === 'loose') return Boolean(last.report) && sessions.size > 0; // the list (its way out) shows only with sessions
  if (scope === 'nofolder') return tree.none.length > 0;
  if (scope.startsWith('s:')) return sessions.has(scope.slice(2));
  return tree.folders.some((f) => f.key === scope.slice(2));
}

/** The sessions the scope takes in; null for every folder and for loose (which takes the requests of none). */
function scopeIds(sessions) {
  if (!scope || scope === 'loose') return null;
  if (scope.startsWith('s:')) return new Set([scope.slice(2)]);
  const key = scope === 'nofolder' ? undefined : scope.slice(2);
  return new Set([...sessions.values()].filter((s) => s.folder === key).map((s) => s.id));
}
/** Whether something that came in these sessions (none: before sessions were kept, or no session id) is in the scope. */
const inScope = (ids, list = []) => (scope === 'loose' ? !list.length : !ids || list.some((id) => ids.has(id)));
const oneSession = () => scope.startsWith('s:');

function setScope(v) {
  if (v === scope) return;
  scope = v;
  try {
    v ? sessionStorage.setItem('trustbutmask-scope', v) : sessionStorage.removeItem('trustbutmask-scope');
  } catch {
    // storage off: this page only
  }
  // What was open belonged to the scope left, and a source picked may not be in the new one.
  for (const k of Object.keys(openRows)) openRows[k] = '';
  for (const k of Object.keys(srcPick)) srcPick[k] = '';
  if (v.startsWith('s:')) {
    const s = last && knownSessions().get(v.slice(2));
    if (s) openFolders.add(s.folder ?? 'nofolder');
  }
  draw();
  refresh();
}

/** The counts of the scope: the whole report, or the scope's once a poll asked for it (undefined until then). */
function scopedReport() {
  if (!scope) return last.report;
  return last.asked?.scope === scope ? last.scopeReport : undefined;
}

/**
 * The list on the left (a wide screen; above on a narrow one): every folder, each folder with its
 * sessions under a caret, the sessions with no folder known, and the requests of no session.
 * Pressing one narrows the five parts to it. Hidden with no sessions to list: the tab is one column.
 */
function renderScopeList(sessions, tree) {
  const listed = sessions.size > 0;
  $('panel-values').classList.toggle('has-scopes', listed);
  $('scope-side').hidden = !listed;
  const box = $('scope-list');
  if (!listed) return box.replaceChildren();
  const pick = (key, cls, kids, title) => {
    const b = el('button', { type: 'button', class: `sc-row${cls ? ` ${cls}` : ''}`, 'aria-pressed': String(scope === key), ...(title && { title }) }, ...kids);
    b.addEventListener('click', () => setScope(key));
    return b;
  };
  const caret = (key, name) => {
    const open = openFolders.has(key);
    const b = el('button', { type: 'button', class: 'sc-caret', 'aria-expanded': String(open), 'aria-label': t('scope.caret', name, open) }, chev());
    b.addEventListener('click', () => {
      open ? openFolders.delete(key) : openFolders.add(key);
      draw();
    });
    return b;
  };
  const sessionRows = (list) => el('ul', { class: 'sc-sessions' }, ...list.map((s) => {
    const sub = t('scope.sessionSub', s.worktree, s.last ? when(s.last) : '');
    const tip = t('scope.sessionTip', folderName(s), s.title, s.id);
    return el('li', { 'data-key': `scope:s:${s.id}` },
      pick(`s:${s.id}`, 'sess', [el('span', { class: 'sc-name' }, sessionLabel(s)), el('span', { class: 'sc-sub', text: sub })], tip));
  }));
  const group = (key, scopeKey, name, sub, list, cls = '') => {
    const named = scopeKey === 'nofolder' ? el('span', { class: 'sc-name', text: name }) : el('span', { class: 'sc-name' }, pathText(name));
    return el('li', { class: cls, 'data-key': `scope:${scopeKey}` },
      el('div', { class: 'sc-line' }, pick(scopeKey, 'ic', [icon('folder'), named, el('span', { class: 'sc-sub', text: sub })], scopeKey === 'nofolder' ? '' : name), caret(key, name)),
      openFolders.has(key) ? sessionRows(list) : null);
  };
  const items = [el('li', { 'data-key': 'scope:all' },
    el('div', { class: 'sc-line' }, pick('', '', [el('span', { class: 'sc-name', text: t('scope.all') }), el('span', { class: 'sc-sub', text: t('scope.sessions', sessions.size) })])))];
  for (const f of tree.folders) items.push(group(f.key, `f:${f.key}`, f.name, t('scope.sessions', f.sessions.length), f.sessions));
  if (tree.none.length) items.push(group('nofolder', 'nofolder', t('scope.noFolder'), t('scope.noFolderSub', tree.none.length), tree.none, 'unk unk-first'));
  if (last.report) {
    items.push(el('li', { class: `unk${tree.none.length ? '' : ' unk-first'}`, 'data-key': 'scope:loose' },
      el('div', { class: 'sc-line' }, pick('loose', 'ic', [icon('session'), el('span', { class: 'sc-name', text: t('scope.loose') }),
        el('span', { class: 'sc-sub', text: t('scope.looseSub'), title: t('scope.looseTip') })]))));
  }
  box.replaceChildren(...items);
}

/** On a narrow screen the list scrolls away: what is picked stays in a bar under the header. None for every folder. */
function renderScopeBar(sessions, tree) {
  const bar = $('scope-bar');
  bar.hidden = !scope;
  if (!scope) return;
  const text = $('scope-bar-text');
  if (scope === 'loose') text.replaceChildren(el('span', { class: 'sb-name', text: t('scope.loose') }));
  else if (scope === 'nofolder') text.replaceChildren(el('span', { class: 'sb-name', text: t('scope.noFolder') }));
  else if (scope.startsWith('f:')) text.replaceChildren(el('span', { class: 'sb-name' }, pathText(tree.folders.find((f) => f.key === scope.slice(2))?.name ?? '')));
  else {
    const s = sessions.get(scope.slice(2)) ?? { id: scope.slice(2) };
    text.replaceChildren(el('span', { class: 'sb-name' }, sessionLabel(s)), folderName(s) ? el('span', { class: 'sb-sub' }, pathText(folderName(s))) : null);
  }
}

/** The stats' start in the header, after the status (보호 중 and the like): on the two tabs that show counts. */
/** A day as the header says when counting started (text-ko.js since.day). */
const sinceDay = (iso) => t('since.day', iso);

function renderSince(p, report) {
  const since = $('since');
  const at = report?.since;
  since.hidden = !at || (activeTab !== 'overview' && activeTab !== 'values');
  if (since.hidden) return;
  since.textContent = t('since.head', sinceDay(at));
  since.title = t('since.tip', dateTime(at), p.activitySince && p.activitySince !== at ? dateTime(p.activitySince) : '');
}

// --- sources ---
// Where in the requests something came up (src/sources.ts), by the request's structure only: a tool
// result by the tool's name. Each part narrows to one with its chips; a row is under every source
// it came up in, so the chips' counts can add up past the whole.

// In this order; names and tips in text-ko.js source.name, source.tip. unknown: counted or found
// before sources were kept (an earlier version).
const SOURCES = ['user', 'system', 'Read', 'Bash', 'Grep', 'tool', 'out', 'other', 'unknown'];
const sourceName = (id) => t('source.name', id);
const sourceSum = (by) => Object.values(by ?? {}).reduce((t, c) => t + c, 0);
/** The sources of a count by source (snapshot src), unknown for what the count holds beyond them. */
function countSources(count, by) {
  const out = Object.keys(by ?? {}).filter((s) => by[s] > 0);
  if (count > sourceSum(by)) out.push('unknown');
  return out;
}
/** The sources a held file or a candidate came up in (their sources list), unknown with none kept. */
const listSources = (x) => (x.sources?.length ? x.sources : ['unknown']);
/**
 * Those of the scope's sessions (ids: scopeIds; null for every folder and for loose, whose ones came
 * in no session): a session it came up in before they were kept by session is of unknown source.
 */
function scopedSources(x, ids) {
  if (!ids) return listSources(x);
  const out = new Set();
  for (const id of x.sessions ?? []) if (ids.has(id)) for (const s of x.sessionSources?.[id] ?? ['unknown']) out.add(s);
  return SOURCES.filter((s) => out.has(s));
}

function pickSource(part, id) {
  if (srcPick[part] === id) return;
  srcPick[part] = id;
  openRows[part] = '';
  draw();
}

/**
 * A part's source chips: 전체 with the part's whole in the scope, then a chip per source with how
 * many of its rows came up there (counts: id -> number; 0 for a source shown without one). The one
 * picked stays while it has none, so it can be let go. None when the part has no rows; rows all of
 * unknown source still get 전체 and 출처 모름, which says why no other chip shows.
 */
function sourceChips(part, counts, whole, label, unknownTip) {
  const picked = srcPick[part];
  const list = SOURCES.filter((s) => counts.has(s) || picked === s);
  if (!list.length) return null;
  const chip = (id, name, count, tip) => {
    const b = el('button', { type: 'button', class: 'chip', 'data-key': `src:${part}:${id}`, 'aria-pressed': String(picked === id), ...(tip && { title: tip }) },
      name, count ? el('span', { class: 'muted', text: t('common.count', count) }) : null);
    b.addEventListener('click', () => pickSource(part, id));
    return b;
  };
  return el('div', { class: 'srcf', role: 'group', 'aria-label': label },
    chip('', t('source.all'), whole), ...list.map((s) => chip(s, sourceName(s), counts.get(s), s === 'unknown' ? unknownTip : t('source.tip', s))));
}

/**
 * An opened row's 출처 column: each source (with what is beside it), pressing one narrows the part to
 * it. With one session picked the column, as the folders and sessions beside it, shows where it came
 * up outside that session too: a source this row did not come up in within the session is muted
 * (pressed, the filter would take this very row away). unsure: part of the session's share is of
 * unknown source, so a muted one may have been in it too, and the line says it is not known rather
 * than outside.
 */
function sourceColumn(part, items, unsure = false) {
  const li = items.map(({ id, cnt, out }) => {
    if (out) {
      return el('li', { class: 'plain muted', title: t('source.outTip', unsure) },
        el('span', { class: 'grow', text: sourceName(id) }), el('span', { class: 'vh', text: t('source.outHidden', unsure) }),
        cnt ? el('span', { class: 'cnt', text: cnt }) : null);
    }
    const b = el('button', { type: 'button', class: 'pick', title: t('source.pickTip', id) },
      el('span', { class: 'grow', text: sourceName(id) }), cnt ? el('span', { class: 'cnt', text: cnt }) : null);
    b.addEventListener('click', () => {
      pickSource(part, id);
      const chip = $(`${part}-src`).querySelector(`[data-key="src:${part}:${id}"]`);
      if (chip) putFocus(chip, false); // the row it was in may be gone
    });
    return el('li', {}, b);
  });
  return el('div', {}, el('h4', { text: t('source.head') }), el('ul', {}, ...li));
}

// --- shared row parts ---

/** The whole value while values show, else its part and length (report.ts partOf). */
function valueText(r) {
  if (r.missing) return el('span', { class: 'v muted', text: t('exposed.missing') });
  // Seen in a file before a restart and not remembered: its length is all that was kept (dashboard.ts pastHit).
  if (r.past) return el('span', { class: 'v muted', title: t('value.pastTip') }, el('span', { class: 'mono', text: hiddenPart(r) }), t('value.length', r.length));
  if (reveal && r.value !== undefined) return el('span', { class: 'v mono', text: r.value, title: r.value });
  if (r.length !== undefined) {
    return el('span', { class: 'v muted', title: reveal ? t('common.loading') : t('value.hiddenTip', Boolean(r.hint)) },
      el('span', { class: 'mono', text: hiddenPart(r) }), t('value.length', r.length));
  }
  // Not a run of dots: that would read as a value of that many characters.
  return el('span', { class: 'v muted', text: reveal ? t('common.loading') : t('value.hidden') });
}

/**
 * A value's part (report.ts partOf), or a dot for each of its characters when none can be shown,
 * cut in the middle past PART_MAX as a part is. Separators go under dots too: partOf shows none
 * where the shape of an encoding would say something.
 */
function hiddenPart(r) {
  if (r.hint) return r.hint;
  if (r.length <= PART_MAX) return '•'.repeat(r.length);
  const front = Math.floor((PART_MAX - 1) / 2);
  return `${'•'.repeat(front)}…${'•'.repeat(PART_MAX - 1 - front)}`;
}
const PART_MAX = 40; // report.ts PART_MAX

/** A row a search (q) finds: by its label, or by the value shown (whole while values show, else its part). */
function matches(r, q) {
  if (r.label && bare(r.label).toLowerCase().includes(q)) return true;
  return [reveal && r.value, r.hint].some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}
/** A part with no rows (part: values, files or shadow): found by none of a search, or none where (source, scope, unlisted or ''). */
const searchEmpty = (part) => el('p', { class: 'empty', text: t('list.searchEmpty', part, reveal) });
const listEmpty = (part, where) => el('p', { class: 'empty', text: t('list.empty', part, where) });

/**
 * A row that opens: one button for the row (its text, the arrow), and beside it, not inside it,
 * the row's own action (마스킹하지 않기, 마스킹하기), which on a narrow screen goes into the opened row.
 */
function rowItem(part, key, cells, { action = null, wide = false, detail = null } = {}) {
  const open = openRows[part] === key;
  const toggle = el('button', { type: 'button', class: `lrow${action ? ' has-action' : ''}${wide ? ' wide' : ''}`, 'aria-expanded': String(open) },
    ...cells, action ? el('span', { class: 'act-room' }) : null, chev());
  toggle.addEventListener('click', () => {
    openRows[part] = open ? '' : key;
    draw();
    if (part === 'values' && !open) refresh(); // where it came up comes with the next poll
  });
  return el('li', { 'data-key': `${part}:${key}` },
    el('div', { class: 'lwrap' }, toggle, action ? el('span', { class: 'act' }, action) : null),
    open && detail ? detail() : null);
}

/** A kind's fold: its name (and badges), a bar of the part's whole, its count; the rows inside. */
function kindFold(part, kind, { name, badges = [], count, whole, unit = 'value', countText = t('card.amount', count, unit), rows, foot = [], forced = false, startsOpen = false }) {
  const key = `${part}:${kind}`;
  const d = el('details', { class: 'kind', 'data-key': key },
    el('summary', {},
      el('span', { class: 'kname' }, el('span', { class: 'kn', text: name }), ...badges),
      whole === null ? el('span', { class: 'track none' }) : bar(count, whole),
      el('span', { class: 'khits', text: countText })),
    el('div', { class: 'kpanel' }, el('ul', { class: 'labels' }, ...rows), foot.some(Boolean) ? el('div', { class: 'kfoot' }, ...foot) : null));
  const open = startsOpen ? !closedFails.has(key) : openGroups.has(key);
  d.open = forced || open;
  // Opened by a search: not remembered as opened by hand.
  if (!forced) {
    d.addEventListener('toggle', () => {
      if (startsOpen) d.open ? closedFails.delete(key) : closedFails.add(key);
      else d.open ? openGroups.add(key) : openGroups.delete(key);
    });
  }
  return d;
}

/** The rows a kind shows (all of them while searching or once asked), and the button for the rest. */
function fewRows(part, kind, rows, searching) {
  const key = `${part}:${kind}`;
  const all = searching || moreGroups.has(key);
  if (searching || rows.length <= ROWS_FEW) return { shown: rows, more: null };
  const more = el('button', { type: 'button', class: 'link', 'data-key': `more:${key}`, text: all ? t('common.fold') : t('common.more', rows.length - ROWS_FEW) });
  more.addEventListener('click', () => {
    all ? moreGroups.delete(key) : moreGroups.add(key);
    draw();
  });
  return { shown: all ? rows : rows.slice(0, ROWS_FEW), more: el('span', { class: 'morebar' }, more) };
}

/**
 * Where a row came up, in the scope: the folders (with how many of its sessions), the latest
 * sessions, and the requests of no session. Each name narrows the page to it. One session picked:
 * that alone would repeat the scope, so every place it came up shows, the picked session in bold
 * where its time puts it (the rest are then plainly outside it).
 */
function places(ids, loose, sessions, sourceCol = null) {
  const whole = oneSession();
  const inIds = whole ? null : scopeIds(sessions);
  const mine = scope === 'loose' ? [] : ids.filter((id) => !inIds || inIds.has(id)).map((id) => sessions.get(id) ?? { id }).sort(byLast);
  const item = (key, label, count, title) => {
    const b = el('button', { type: 'button', class: 'pick', title }, el('span', { class: 'grow' }, label), count ? el('span', { class: 'cnt', text: count }) : null);
    b.addEventListener('click', () => setScope(key));
    return el('li', {}, b);
  };
  const byFolder = new Map();
  for (const s of mine) {
    const k = s.folder ?? '';
    if (!byFolder.has(k)) byFolder.set(k, { name: folderName(s), count: 0 });
    byFolder.get(k).count++;
  }
  const folders = [...byFolder].sort((a, b) => b[1].count - a[1].count).map(([k, f]) => k
    ? item(`f:${k}`, pathText(f.name), t('scope.sessions', f.count), t('places.folderTip', f.name))
    : item('nofolder', el('span', { text: t('scope.noFolder') }), t('scope.sessions', f.count), t('places.noFolderTip')));
  const looseLine = loose && (!scope || scope === 'loose' || whole) ? el('li', { class: 'plain muted', text: t('places.loose') }) : null;
  const sessionTip = (s) => t('places.sessionTip', [s.title, folderName(s), s.last ? when(s.last) : ''].filter(Boolean));
  // The picked session keeps its place among the latest, in bold and not a button (it is the page
  // already). Only marked, not lit as the scope list lights it: here it is one place among the others.
  const hereTip = (s) => [s.title, folderName(s), s.last ? when(s.last) : ''].filter(Boolean).join(' · ');
  const shown = mine.slice(0, PLACES_FEW).map((s) => whole && `s:${s.id}` === scope
    ? el('li', { class: 'plain here', 'aria-current': 'true', ...(hereTip(s) && { title: hereTip(s) }) }, el('span', { class: 'grow' }, sessionLabel(s)))
    : item(`s:${s.id}`, sessionLabel(s), '', sessionTip(s)));
  if (mine.length > PLACES_FEW) shown.push(el('li', { class: 'plain muted', text: t('places.moreSessions', mine.length - PLACES_FEW) }));
  const srcs = sourceCol?.(mine, Boolean(looseLine)) ?? null;
  if (!folders.length && !looseLine) {
    const gone = el('p', { class: 'muted small', text: t('places.gone') });
    return srcs ? el('div', {}, gone, el('div', { class: 'cols three' }, srcs)) : gone;
  }
  return el('div', {},
    el('div', { class: `cols${srcs ? ' three' : ''}` },
      el('div', {}, el('h4', { text: t('places.folders') }), el('ul', {}, ...folders, looseLine)),
      el('div', {}, el('h4', { text: t('places.sessions') }), el('ul', {}, ...shown, shown.length ? null : el('li', { class: 'plain muted', text: t('places.none') }))),
      srcs));
}

/** The folder and session something came in, for a line under it; nothing when one session is picked. */
function whereLine(list, ids, sessions) {
  if (oneSession()) return null;
  const mine = (list ?? []).filter((id) => !ids || ids.has(id));
  if (!mine.length) return el('div', { class: 'where', text: t('scope.loose') });
  const s = sessions.get(mine.at(-1)) ?? { id: mine.at(-1) };
  const more = mine.length - 1;
  // A long session title is cut, and the count after it with it: the whole line in the tooltip.
  return el('div', { class: 'where', title: t('places.whereTip', folderName(s), sessionText(s), more) },
    ...rich(t('places.where', folderName(s) ? pathText(folderName(s)) : null, sessionLabel(s), more)));
}

// --- 마스킹한 값 ---

/**
 * 마스킹하지 않기, only while values show: it is for a value seen to be wrong. The page sends the
 * label alone (api/unmask); the proxy decides between taking a term or domain out and putting the
 * value into allow. Not before the whole value came (the question names it), nor for one forgotten.
 */
function unmaskButton(r, kind) {
  if (!reveal || kind === 'LITERAL') return null;
  const b = el('button', { type: 'button', class: 'small', text: t('value.unmask'), title: t('value.unmaskTip', kind) });
  if (r.missing || r.value === undefined) b.disabled = true;
  else b.addEventListener('click', () => unmaskOne(r, kind));
  return b;
}

/** An opened value: when it was seen to have gone already, why it was masked, where it came up, and its action on a narrow screen. */
function valueDetail(r, gone, sessions) {
  const box = el('div', { class: 'ldetail' });
  if (gone) {
    box.append(el('p', { class: 'expline' },
      el('span', {}, el('b', { text: t('exposed.noticedAt', when(gone.at)), title: dateTime(gone.at) }), ` · ${t('exposed.why')}`),
      r.kind === 'SECRET' ? el('span', { class: 'todo', text: t('value.replaceKey') }) : null));
  }
  const why = basisLine(r);
  if (why) box.append(el('p', { class: why.none ? 'basisline none' : 'basisline', text: why.text }));
  const d = last.asked?.detail === r.label ? last.labelDetail : undefined;
  // Each source with how many of the sessions listed it came up there in; one only in requests of
  // no session goes without a number.
  const sourceCol = (mine, looseShown) => {
    const bySrc = new Map();
    for (const s of mine) for (const id of countSources(d.sessions[s.id] ?? 0, d.src?.[s.id])) bySrc.set(id, (bySrc.get(id) ?? 0) + 1);
    if (looseShown) for (const id of countSources(d.loose ?? 0, d.looseSrc)) if (!bySrc.has(id)) bySrc.set(id, 0);
    if (!bySrc.size) return null;
    const here = countSources(r.count, r.src); // what the chips count it under in the scope
    return sourceColumn('values', [...bySrc].sort((a, b) => b[1] - a[1] || SOURCES.indexOf(a[0]) - SOURCES.indexOf(b[0])).map(([id, c]) => ({ id, cnt: c ? t('scope.sessions', c) : '', out: !here.includes(id) })), here.includes('unknown'));
  };
  box.append(d === undefined ? el('p', { class: 'muted small', text: t('common.loading') }) : places(Object.keys(d?.sessions ?? {}), (d?.loose ?? 0) > 0, sessions, d && sourceCol));
  const action = unmaskButton(r, r.kind);
  if (action) box.append(el('div', { class: 'dact' }, action));
  return box;
}

/**
 * A row per value, by kind (snapshot report, or scopeReport for a scope): the ones already gone
 * first (report.exposed: a key found after it went out), then those in the most sessions. Only the
 * kinds the scope has; a kind's values all forgotten at once from its foot (every folder, no search:
 * the list then is all there is, and the question says the button goes past it all the same).
 */
function renderValues(p, sessions) {
  const box = $('values');
  const count = $('values-count');
  const notes = $('values-notes');
  notes.replaceChildren();
  count.textContent = '';
  if (!last.report) return box.replaceChildren(el('p', { class: 'empty', text: t('values.memoryOnly') }));
  const chipsBox = $('values-src');
  chipsBox.replaceChildren();
  const rep = scopedReport();
  if (rep === undefined) return box.replaceChildren(el('p', { class: 'empty', text: t('common.loading') }));
  const q = searches.values;
  const src = srcPick.values;
  // A chip per source with how many of the scope's values came up there (the search aside: it narrows what shows, not the chips).
  const bySrc = new Map();
  for (const r of rep?.top ?? []) for (const id of countSources(r.count, r.src)) bySrc.set(id, (bySrc.get(id) ?? 0) + 1);
  const chips = sourceChips('values', bySrc, rep?.top.length ?? 0, t('values.sourceLabel'), t('values.unknownTip'));
  if (chips) chipsBox.append(chips);
  const gone = new Map((last.report.exposed ?? []).map((r) => [r.label, r]));
  const groups = new Map();
  for (const r of rep?.top ?? []) {
    if (q && !matches(r, q)) continue;
    if (src && !countSources(r.count, r.src).includes(src)) continue;
    if (!groups.has(r.kind)) groups.set(r.kind, []);
    groups.get(r.kind).push(r);
  }
  const kinds = [...groups].map(([kind, rows]) => ({
    kind,
    rows: rows.sort((a, b) => Number(gone.has(b.label)) - Number(gone.has(a.label)) || b.sessions - a.sessions || b.count - a.count),
  })).sort((a, b) => b.rows.length - a.rows.length);
  const total = kinds.reduce((t, k) => t + k.rows.length, 0);
  count.textContent = total ? t('common.count', total) : '';
  const keptNote = () => notes.append(el('p', { class: 'muted small' }, ...rich(t('values.keptNote', toKept()))));
  if (!total) {
    // Remembered but none counted (after 기록 초기화, or values brought in ahead): still say where to forget.
    if (p.vaultKinds?.some((k) => k.count)) keptNote();
    return box.replaceChildren(q ? searchEmpty('values') : listEmpty('values', src ? 'source' : scope ? 'scope' : ''));
  }
  box.replaceChildren(...kinds.map(({ kind, rows }) => {
    const { shown, more } = fewRows('values', kind, rows, Boolean(q));
    const goneHere = rows.filter((r) => gone.has(r.label)).length;
    return kindFold('values', kind, {
      name: kindName(kind), count: rows.length, whole: total, forced: Boolean(q),
      badges: goneHere ? [warnBadge(t('values.goneBadge', goneHere), t('values.goneTip', goneHere, kind))] : [],
      rows: shown.map((r) => {
        const g = gone.get(r.label);
        return rowItem('values', r.label, [
          el('span', { class: 'vline' }, valueText(r), g ? warnBadge(t('values.gone'), t('values.goneRowTip', r.kind)) : null),
          el('span', { class: 'lab mono muted', text: bare(r.label), title: labelTip(r.label) }),
        ], { action: unmaskButton(r, kind), detail: () => valueDetail(r, g, sessions) });
      }),
      foot: [more],
    });
  }));
  const note = (text) => notes.append(el('p', { class: 'muted small', text }));
  const unknown = src ? 0 : kinds.reduce((t, k) => t + k.rows.filter((r) => countSources(r.count, r.src).includes('unknown')).length, 0);
  if (unknown) note(t('values.unknownNote', unknown));
  if (rep.top.length < rep.distinct) note(t('values.topNote', rep.distinct, TOP_ALL));
  if (!reveal) note(t('values.unmaskNote'));
  // Forgetting a whole kind acts on every remembered value, not this counted list: on the 관리 tab.
  keptNote();
}

// --- 제외한 파일 ---
// What inspection kept from going, as the masked values are laid out: a row per value its text
// showed, by kind, opening onto the files that showed it; the files not read, a row per reason.
// The files are this run's (src/sent-files.ts keeps them in memory), the counts of those not read
// are kept (stats files) and shown with every folder.

/** The outcomes that keep a file from going. */
const HELD_OUTCOMES = new Set(['shown', 'unread', 'blocked']);
/** How many files inspection kept from going since the stats started: the overview card. */
const heldCount = (report) => (report?.files ?? []).filter((r) => HELD_OUTCOMES.has(r.outcome)).reduce((t, r) => t + r.count, 0);


/**
 * One file kept from going, or one that went covered: when, what, whether it went before or its
 * request was refused, how many boxes were covered in how many requests, where it came, and with
 * values the file (and the covered picture).
 */
function fileLine(f, kept, ids, sessions) {
  let view = null;
  if (reveal && isCovered(f)) view = coveredButtons(f, kept);
  else if (reveal) {
    view = kept.has(f.id) ? fileButtons([f], kept)
      : el('span', { class: 'muted small', text: t('file.notKept'), title: t('file.notKeptTip') });
  }
  return el('li', { class: 'hrow', 'data-key': `file:${f.id}` },
    el('span', { class: 'mono muted htime', text: when(f.last), title: dateTime(f.last) }),
    el('div', {},
      el('div', { class: 'hline' },
        // where it came in the scope's sessions (as the chips count it), and for a covered one its boxes
        // and requests: words, as the type and size; a pill or badge says a state only
        el('span', {
          text: [FILE_TYPES[f.type] ?? t('file.generic'), size(f.bytes), ...scopedSources(f, ids).map(sourceName), ...coveredCounts(f)].join(' · '),
          ...(isCovered(f) && { title: t('file.countsTip') }),
        }),
        // On 덮어 보낸 이미지 a file marked sent had values go uncovered too (whole, or a value's spot learned later), before it was covered or after: its own words.
        f.sent ? warnBadge(t('file.sent'), isCovered(f) ? t('file.sentCoveredTip') : t('file.sentTip')) : null,
        f.outcome === 'blocked' ? el('span', { class: 'pill', text: t('file.blocked'), title: t('file.blockedTip') }) : null),
      whereLine(f.sessions, ids, sessions)),
    el('div', { class: 'hacts' }, view));
}

/** A covered image's boxes and the requests it went covered in (more than one), as words for its line. */
const coveredCounts = (f) => (isCovered(f) ? [f.boxes ? t('file.boxes', f.boxes) : '', (f.covers ?? 0) > 1 ? t('file.times', f.covers) : ''].filter(Boolean) : []);

/** The values a held file showed; found but none kept (not expected): one per kind, the value not shown. */
const fileHits = (f) => (f.hits?.length ? f.hits : Object.keys(f.found ?? {}).map((kind) => ({ kind })));
/** A value's row in the list: by its HMAC id (dashboard.ts heldHit), else what is known of it. */
const hitKey = (h) => h.id ?? h.label ?? `${h.kind}|${h.hint ?? ''}|${h.length}`;

/** The values files showed, by kind, each with the files that showed it (searched for q). */
function valuesByKind(files, q) {
  const kinds = new Map();
  for (const f of files) {
    for (const h of fileHits(f)) {
      if (q && !matches(h, q)) continue;
      const key = hitKey(h);
      if (!kinds.has(h.kind)) kinds.set(h.kind, new Map());
      const rows = kinds.get(h.kind);
      if (!rows.has(key)) rows.set(key, { key, hit: h, files: [] });
      const row = rows.get(key);
      if (row.hit.past && !h.past) row.hit = h;
      if (!row.files.includes(f)) row.files.push(f);
    }
  }
  return kinds;
}

/**
 * A fold per kind of valuesByKind, a row per value, the files that showed it under the row: 제외한
 * 파일 and 덮어 보낸 이미지 alike. A value in a file marked sent (it went whole, or a value's spot learned later went
 * uncovered) is marked gone.
 */
function valueFolds(part, kinds, valueCount, q, kept, ids, sessions) {
  const gone = (row) => row.files.some((f) => f.sent);
  return [...kinds].map(([kind, map]) => ({ kind, rows: [...map.values()].sort((a, b) => Number(gone(b)) - Number(gone(a)) || b.files.length - a.files.length) }))
    .sort((a, b) => b.rows.length - a.rows.length)
    .map(({ kind, rows }) => {
      const { shown, more } = fewRows(part, kind, rows, Boolean(q));
      const goneHere = rows.filter(gone).length;
      return kindFold(part, kind, {
        name: kindName(kind), count: rows.length, whole: valueCount, forced: Boolean(q),
        // 노출됨 for a secret only, as on the 마스킹한 값 list and the 개요 warning: a key to replace. The rest went too, nothing to replace.
        badges: goneHere ? [warnBadge(t('files.goneBadge', kind, goneHere), part === 'covered' ? t('covered.goneTip', goneHere, kind) : t('files.goneTip', goneHere, kind))] : [],
        rows: shown.map((row) => rowItem(part, `${kind}:${row.key}`, [
          el('span', { class: 'vline' }, valueText(row.hit), gone(row) ? warnBadge(t('files.gone', kind), part === 'covered' ? t('covered.goneRowTip', kind) : t('files.goneRowTip', kind)) : null),
          row.hit.label ? el('span', { class: 'lab mono muted', text: bare(row.hit.label), title: labelTip(row.hit.label) })
            : el('span', { class: 'lab muted small', text: t('files.hitFrom', Boolean(row.hit.unknown)), title: t('files.hitFromTip', Boolean(row.hit.unknown)) }),
        ], { detail: () => el('div', { class: 'ldetail' }, el('ol', { class: 'held' }, ...row.files.slice().sort(byLast).map((f) => fileLine(f, kept, ids, sessions)))) })),
        foot: [more],
      });
    });
}

/** The files inspection kept from going (제외한 파일): not those that went covered (renderCovered). */
const heldOf = (p) => (p.heldFiles ?? []).filter((f) => !isCovered(f));
const coveredOf = (p) => (p.heldFiles ?? []).filter(isCovered);
/**
 * Left out with values shown or refused for them, counted so, and covered since: their records are
 * under 덮어 보낸 이미지 (sent-files.ts Held.was). Those not read then are counted by reason (unreadBefore).
 */
const countedBefore = (p) => coveredOf(p).reduce((t, f) => t + (f.was ?? []).filter((w) => w === 'shown' || w === 'blocked').length, 0);
/** The reasons a covered image was not read before, as the stats counted it then (Held.was `unread:timeout`). */
const unreadBefore = (f) => (f.was ?? []).filter((w) => w.includes(':')).map((w) => w.slice(w.indexOf(':') + 1));

function renderFiles(p, sessions) {
  const held = heldOf(p);
  const outcomes = new Map((last.report?.files ?? []).map((r) => [r.outcome, r]));
  const section = $('files-section');
  section.hidden = !outcomes.size && !held.length;
  if (section.hidden) return;
  const ids = scopeIds(sessions);
  const kept = new Set(p.keptFiles ?? []);
  const q = searches.files;
  const scoped = held.filter((f) => inScope(ids, f.sessions));
  // A chip per source with how many values its files showed (0: files there, none read).
  const src = srcPick.files;
  const fileValues = (list) => new Set(list.flatMap((f) => fileHits(f).map(hitKey))).size;
  const bySrc = new Map();
  const srcOf = (f) => scopedSources(f, ids);
  for (const id of new Set(scoped.flatMap(srcOf))) bySrc.set(id, fileValues(scoped.filter((f) => srcOf(f).includes(id))));
  const chipsBox = $('files-src');
  const chips = sourceChips('files', bySrc, fileValues(scoped), t('files.sourceLabel'), t('files.unknownTip'));
  chipsBox.replaceChildren(...(chips ? [chips] : []));
  const mine = src ? scoped.filter((f) => srcOf(f).includes(src)) : scoped;
  // Values by kind, each with the files that showed it; files not read, by reason.
  const kinds = valuesByKind(mine, q);
  const unread = new Map();
  const unreadRow = (reason) => unread.get(reason) ?? unread.set(reason, { reason, files: [], counted: 0 }).get(reason);
  for (const f of mine) if (!fileHits(f).length) unreadRow(f.failed ?? 'other').files.push(f);
  // Not read then, covered since: listed under the reason it was counted by, as it is now (its buttons, its boxes).
  for (const f of coveredOf(p)) {
    if (inScope(ids, f.sessions) && (!src || srcOf(f).includes(src))) for (const r of unreadBefore(f)) unreadRow(r).files.push(f);
  }
  // Every folder: the files not read since the stats started, counted past this run (not by source).
  if (!scope && !src) {
    for (const r of last.report?.files ?? []) {
      if (HELD_OUTCOMES.has(r.outcome)) for (const x of r.reasons ?? []) unreadRow(x.reason).counted += x.count;
    }
  }
  if (q) unread.clear();
  const valueCount = [...kinds.values()].reduce((t, rows) => t + rows.size, 0);
  const unreadRows = [...unread.values()].map((u) => ({ ...u, count: Math.max(u.counted, u.files.length) })).filter((u) => u.count).sort((a, b) => b.count - a.count);
  const unreadCount = unreadRows.reduce((t, u) => t + u.count, 0);
  $('files-count').textContent = t('files.count', valueCount, unreadCount);

  // Sent without a look inside (every folder: not counted by session).
  const lead = $('files-lead');
  lead.replaceChildren();
  const notes = $('files-notes');
  notes.replaceChildren();
  const note = (...text) => notes.append(el('p', { class: 'muted small' }, ...text));
  const unchecked = scope || src ? null : outcomes.get('unchecked');
  // Not kept by session or source: say where they show rather than leave the warning gone.
  const uncheckedAll = scope || src ? (outcomes.get('unchecked')?.count ?? 0) : 0;
  if (uncheckedAll) lead.append(el('p', { class: 'quiet', text: t('files.uncheckedElsewhere', uncheckedAll) }));
  const off = unchecked?.reasons?.find((x) => x.reason === 'off')?.count ?? 0;
  const failedSent = (unchecked?.reasons ?? []).filter((x) => x.reason !== 'off').reduce((t, x) => t + x.count, 0);
  const older = (unchecked?.count ?? 0) - off - failedSent; // counted before the reasons were
  if (off && last.inspectMode === 'off') lead.append(uncheckedBox(off, last.sendsUnchecked === false));
  else if (off) lead.append(el('p', { class: 'quiet', text: t('files.offBefore', off) }));
  if (failedSent) lead.append(leadBox(t('files.failedSent', failedSent), t('files.failedSentWhy')));
  if (older > 0) lead.append(leadBox(t('files.olderSent', older), t('files.olderSentWhy')));
  const earlier = outcomes.get('earlier')?.count ?? 0;
  // Counted with no record left: refused or left out by a version that kept none, or a record past the oldest kept.
  // Those a value showed in: a refused file can be one not read, counted by its reason. None while searching (no values).
  const counted = ['shown', 'blocked'].reduce((t, o) => t + (outcomes.get(o)?.count ?? 0) - (outcomes.get(o)?.reasons ?? []).reduce((r, x) => r + x.count, 0), 0);
  const unlisted = q ? 0 : Math.max(0, counted - held.filter((f) => f.hits?.length).length - countedBefore(p));
  if (!scope && !src) {
    if (earlier) note(t('files.earlierNote', earlier));
    if (unlisted) note(t('files.unlistedNote', unlisted));
  } else {
    // Not kept by session or source either: say so rather than drop them unsaid. The files not read
    // count past the records with every folder (above), here only those kept: the rest go unsaid too.
    let unreadOver = 0;
    if (!q) {
      const keptBy = new Map();
      for (const f of held) if (!fileHits(f).length) keptBy.set(f.failed ?? 'other', (keptBy.get(f.failed ?? 'other') ?? 0) + 1);
      for (const f of coveredOf(p)) for (const r of unreadBefore(f)) keptBy.set(r, (keptBy.get(r) ?? 0) + 1);
      for (const r of last.report?.files ?? []) {
        if (HELD_OUTCOMES.has(r.outcome)) for (const x of r.reasons ?? []) keptBy.set(x.reason, (keptBy.get(x.reason) ?? 0) - x.count);
      }
      unreadOver = [...keptBy.values()].reduce((t, c) => t + Math.max(0, -c), 0);
    }
    if (earlier || unlisted || unreadOver) note(t('files.countedElsewhere'));
  }
  const past = [...kinds.values()].reduce((t, rows) => t + [...rows.values()].filter((r) => r.hit.past).length, 0);
  if (past) note(t('files.pastNote', past));
  if (valueCount && !reveal) note(t('files.seeValues'));

  const box = $('files');
  // Only files counted with no record left (the note above): not "none", which the note would contradict.
  if (!valueCount && !unreadCount) {
    return box.replaceChildren(q ? searchEmpty('files') : listEmpty('files', src ? 'source' : scope ? 'scope' : unlisted ? 'unlisted' : ''));
  }
  const folds = valueFolds('files', kinds, valueCount, q, kept, ids, sessions);
  if (unreadRows.length) {
    folds.push(kindFold('files', 'unread', {
      name: t('files.unread'), count: unreadCount, countText: t('files.fileCount', unreadCount), whole: null,
      rows: unreadRows.map((u) => {
        const name = t('files.failName', u.reason);
        const fill = el('i');
        fill.style.width = `${(u.count / unreadCount) * 100}%`;
        return rowItem('files', `unread:${u.reason}`, [
          el('span', { class: 'vline' }, el('span', { class: 'v', text: name, title: name })),
          el('span', { class: 'track bare' }, fill),
          el('span', { class: 'num', text: t('files.fileCount', u.count) }),
        ], { wide: true, detail: () => el('div', { class: 'ldetail' },
          el('p', { class: 'why' }, el('span', { text: t('files.failMeans', u.reason) }), el('span', { class: 'todo' }, ...rich(t('files.failTodo', u.reason, cmd('inspector-setup'))))),
          u.files.length ? el('ol', { class: 'held' }, ...u.files.slice().sort(byLast).map((f) => fileLine(f, kept, ids, sessions)))
            : el('p', { class: 'muted small', text: t('files.noRecord') })) });
      }),
    }));
  }
  box.replaceChildren(...folds);
}

/**
 * The images that went with the boxes their values sit in covered ("redact"), as 제외한 파일 shows its
 * files: the values covered by kind, under a value the images it was covered in, and with values
 * shown the image as it came and the picture that went (coveredButtons). What OCR or the rules
 * missed is in no list: only the picture shows it. Only once an image went covered.
 */
function renderCovered(p, sessions) {
  const list = coveredOf(p);
  const section = $('covered-section');
  section.hidden = !list.length;
  if (section.hidden) return;
  const ids = scopeIds(sessions);
  const kept = new Set(p.keptFiles ?? []);
  const q = searches.covered;
  const scoped = list.filter((f) => inScope(ids, f.sessions));
  const src = srcPick.covered;
  const fileValues = (files) => new Set(files.flatMap((f) => fileHits(f).map(hitKey))).size;
  const srcOf = (f) => scopedSources(f, ids);
  const bySrc = new Map();
  for (const id of new Set(scoped.flatMap(srcOf))) bySrc.set(id, fileValues(scoped.filter((f) => srcOf(f).includes(id))));
  const chips = sourceChips('covered', bySrc, fileValues(scoped), t('covered.sourceLabel'), t('files.unknownTip'));
  $('covered-src').replaceChildren(...(chips ? [chips] : []));
  const mine = src ? scoped.filter((f) => srcOf(f).includes(src)) : scoped;
  const kinds = valuesByKind(mine, q);
  const valueCount = [...kinds.values()].reduce((t, rows) => t + rows.size, 0);
  $('covered-count').textContent = t('covered.count', valueCount, q ? 0 : mine.length);
  const notes = $('covered-notes');
  notes.replaceChildren();
  const past = [...kinds.values()].reduce((t, rows) => t + [...rows.values()].filter((r) => r.hit.past).length, 0);
  if (past) notes.append(el('p', { class: 'muted small', text: t('files.pastNote', past) }));
  if (valueCount && !reveal) notes.append(el('p', { class: 'muted small', text: t('covered.seeValues') }));
  const box = $('covered');
  if (!valueCount) return box.replaceChildren(q ? searchEmpty('covered') : listEmpty('covered', src ? 'source' : scope ? 'scope' : ''));
  box.replaceChildren(...valueFolds('covered', kinds, valueCount, q, kept, ids, sessions));
}

/** Files sent with inspection off: what it means, how to turn it on, and the switch that stops them all meanwhile. */
/** stopped: files already refused (allowBinary off), so the button has nothing left to do. */
function uncheckedBox(count, stopped) {
  const { show, how } = inspectHow('files-inspect');
  const stop = el('button', { type: 'button', class: 'small', text: t('files.stop'), title: t('files.stopTip') });
  if (stopped) stop.disabled = true;
  else stop.addEventListener('click', stopBinaries);
  return el('div', { class: 'alert warn' },
    el('strong', { text: t('files.uncheckedHead', count) }),
    el('span', { class: 'alert-detail', text: t('files.uncheckedDetail') }),
    stopped ? el('span', { class: 'alert-detail', text: t('files.stoppedNow') }) : null,
    el('span', { class: 'alert-actions' }, show, stop),
    how);
}

/** 이미지·PDF 보내지 않기 from the 통계 tab: the settings loaded for the save and dropped again, as unmaskOne does. */
async function stopBinaries() {
  confHold++;
  try {
    await loadConfig();
    if (!conf) return notify(t('settings.notChanged', confError), true);
    if (conf.settings.allowBinary === false) return notify(t('files.alreadyStopped'));
    await saveSettings(withSetting('allowBinary', false), [['binaryStop']]);
  } finally {
    confHold--;
    if (!confWanted()) dropConfig(true);
  }
}

// --- shadow mode ---
// Names, addresses, organizations, secrets and internal numbers the detection models read in what went out unmasked
// (docs/model-shadow.md "대시보드"). Judged and masked only with values shown: a part says too little
// to judge. Judging and masking are apart: the judgment counts how often the model is right,
// 마스킹하기 remembers the value.

// What the model read a candidate as, and the remembered kind 마스킹하기 moves it to: named as that kind
// is everywhere (text-ko.js kind.name). The verdict "name" is "맞음" for an address and an organization too.
// Secrets and internal numbers come from the second model (when set up).
const SHADOW_KINDS = { name: 'NAME', address: 'ADDRESS', org: 'ORG', secret: 'SECRET', id: 'INTERNAL_ID' };
const shadowKey = (k) => (Object.hasOwn(SHADOW_KINDS, k) ? k : 'name');
const shadowName = (k) => kindName(SHADOW_KINDS[shadowKey(k)]);
/** The verdicts, in the order of their buttons (names in text-ko.js shadow.verdict). */
const VERDICTS = ['name', 'not', 'unsure'];

/** A kind's judgments and values masked: how often the model is right is a figure of its own for each kind. */
function tallyOf(kind, sh) {
  const sum = (key) => Object.values(sh.tally?.[kind] ?? {}).reduce((t, row) => t + (row[key] ?? 0), 0);
  const t = { name: sum('name'), not: sum('not'), unsure: sum('unsure'), masked: sum('masked') };
  return { ...t, judged: t.name + t.not + t.unsure, any: t.name + t.not + t.unsure + t.masked > 0 };
}
/** What to do when the detection model could not start (text-ko.js shadow.fix). */
const shadowFix = (problem) => rich(t('shadow.fix', problem, cmd('shadow-setup')));
// A share in whole percent, never 0% or 100% when it is not none or all (as metricCard's bars): one
// that rounds to 0 is said as under 1%, one that rounds to 100 with others left stops at 99%.
const percentOf = (v, of) => { const p = v < of ? Math.min(99, Math.round((100 * v) / of)) : 100; return p ? `${p}%` : t('card.underOnePct'); };
/** Texts read by the models since shadow mode was turned on (each turn-on makes a new ShadowWatch: shadow-slot.ts), or '' when it does not run. */
const shadowReadText = () => {
  const st = last?.features?.shadow;
  const read = st?.on && !st.problem && last.shadow?.stats;
  return read ? t('shadow.read', read.read, read.readSecond) : '';
};

/**
 * A judgment or 마스킹하기, one at a time (a second click would find the candidate gone). A candidate
 * no longer listed (judged or masked meanwhile, or ids from before a restart) is said in words.
 */
let shadowBusy = false;
async function shadowAct(question, path, body, failed, done, conflict) {
  if (shadowBusy || (question && !confirm(question))) return;
  shadowBusy = true;
  for (const b of document.querySelectorAll('.shadow-actions button')) b.disabled = true;
  try {
    const res = await api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) done();
    else if (res.status === 404) notify(t('shadow.gone'));
    else if (res.status === 409 && conflict) notify(t('act.failed', failed, conflict), true);
    else notify(t('act.failed', failed, failure(res.status, (await res.text()).slice(0, 300))), true);
  } catch {
    notify(t('act.failed', failed, failure(0)), true);
  }
  shadowBusy = false;
  refresh();
}

function maskButton(c) {
  if (!reveal || c.value === undefined) return null;
  const long = shadowName(c.kind);
  const b = el('button', { type: 'button', class: 'small', text: t('shadow.mask'), title: t('shadow.maskTip', long) });
  b.addEventListener('click', () => shadowAct(t('shadow.maskQuestion', long, c.kind, stats()),
    'api/shadow-mask', { id: c.id }, t('shadow.maskFailed'), () => notify(t('shadow.masked')), t('shadow.maskConflict')));
  return b;
}

/** An opened candidate: the sent text around it (with values only: it may hold other values the rules missed), where, and the judgment. */
function candidateDetail(c, sessions) {
  const box = el('div', { class: 'ldetail' });
  if (reveal && c.value !== undefined) {
    box.append(el('h4', { text: t('shadow.sentText') }), el('p', { class: 'ctxline mono' }, `…${c.before ?? ''}`, el('mark', { text: c.value }), `${c.after ?? ''}…`));
  }
  // As a value's column: the scope's sources, and with one session picked the others it came up in, muted.
  const here = scopedSources(c, scopeIds(sessions));
  // every session it came up in: a session whose share was not kept adds 출처 모름, as a value's does
  const all = new Set([...(c.sources ?? []), ...scopedSources(c, new Set(c.sessions ?? []))]);
  if (!all.size) all.add('unknown');
  const shown = oneSession() ? new Set([...here, ...all]) : new Set(here);
  const items = SOURCES.filter((id) => shown.has(id)).map((id) => ({ id, cnt: '', out: !here.includes(id) }));
  box.append(places(c.sessions ?? [], !c.sessions?.length, sessions, () => sourceColumn('shadow', items, here.includes('unknown'))));
  if (reveal && c.value !== undefined) {
    const judge = el('span', { class: 'segmented', role: 'group', 'aria-label': t('shadow.judge') },
      ...VERDICTS.map((v) => {
        const b = el('button', { type: 'button', text: t('shadow.verdict', v), title: t('shadow.verdictTip', shadowName(c.kind), v), 'aria-pressed': String(c.verdict === v) });
        b.addEventListener('click', () => shadowAct(null, 'api/shadow', { id: c.id, verdict: v }, t('shadow.judgeFailed'), () => notify(t('shadow.judged', shadowName(c.kind), v))));
        return b;
      }));
    const mask = maskButton(c);
    box.append(el('div', { class: 'judge shadow-actions' }, judge, mask && el('span', { class: 'nar' }, mask)));
  } else {
    box.append(el('p', { class: 'muted small', text: t('shadow.seeValues') }));
  }
  return box;
}

/**
 * The candidates in the scope, by the kind the model read them as. They keep the order they came in
 * (not judged first, then random: docs/model-shadow.md), so judging from the top judges a random
 * sample. Kept through a reset of the records (they are not counts): said beside the count.
 */
function renderShadow(sessions) {
  const sh = last.shadow;
  const section = $('shadow-section');
  section.hidden = !sh;
  if (!sh) return;
  const ids = scopeIds(sessions);
  const q = searches.shadow;
  const src = srcPick.shadow;
  const scoped = sh.candidates.filter((c) => inScope(ids, c.sessions));
  const bySrc = new Map();
  for (const c of scoped) for (const id of scopedSources(c, ids)) bySrc.set(id, (bySrc.get(id) ?? 0) + 1);
  // Scoped, a session's share counts as unknown when it was found before sources were kept.
  const chips = sourceChips('shadow', bySrc, scoped.length, t('shadow.sourceLabel'), t('shadow.unknownTip'));
  $('shadow-src').replaceChildren(...(chips ? [chips] : []));
  const cands = scoped.filter((c) => (!q || matches(c, q)) && (!src || scopedSources(c, ids).includes(src)));
  const left = cands.filter((c) => !c.verdict).length;
  $('shadow-count').textContent = cands.length ? t('shadow.count', cands.length, left) : '';
  const folds = Object.keys(SHADOW_KINDS).map((kind) => {
    const rows = cands.filter((c) => shadowKey(c.kind) === kind);
    if (!rows.length) return null;
    const { shown, more } = fewRows('shadow', kind, rows, Boolean(q));
    return kindFold('shadow', kind, {
      name: shadowName(kind), count: rows.length, whole: cands.length, forced: Boolean(q),
      rows: shown.map((c) => rowItem('shadow', c.id, [
        el('span', { class: 'vline' }, valueText(c)),
        // never empty: 미판정 as the header counts them
        el('span', { class: 'lab muted small', text: c.verdict ? t('shadow.verdict', c.verdict) : t('shadow.unjudged') }),
      ], { action: maskButton(c), detail: () => candidateDetail(c, sessions) })),
      foot: [more],
    });
  }).filter(Boolean);
  // The judgments are not kept by session or source: with every folder and every source only, said so otherwise.
  const tallies = scope || src ? [] : Object.keys(SHADOW_KINDS).map((k) => [k, tallyOf(k, sh)]).filter(([, t]) => t.any);
  // A card like the candidate list above (.klist), its numbers ending on the line of the list's counts;
  // the label above it as a note, named to the table by aria-labelledby.
  const table = tallies.length ? el('table', { class: 'tally', 'aria-labelledby': 'tally-title' },
    el('thead', {}, el('tr', {}, ...[t('shadow.tallyKind'), ...VERDICTS.map((v) => t('shadow.verdict', v)), t('shadow.tallyMasked')].map((h, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: h })))),
    el('tbody', {}, ...tallies.map(([k, tally]) => el('tr', {},
      el('th', { scope: 'row', text: shadowName(k) }),
      // A share of the judged (모르겠음 counted too); the count first, with its unit.
      // The share in its own span: on a narrow screen it goes under the count (app.css).
      ...[tally.name, tally.not, tally.unsure].map((v) => el('td', { class: 'num' }, ...(v ? [t('common.count', v), el('span', { class: 'pct', text: t('shadow.share', percentOf(v, tally.judged)) })] : ['–']))),
      el('td', { class: 'num', text: tally.masked ? t('common.count', tally.masked) : '–' }))))) : null;
  // A sub-heading of the section, in the look of the section titles (h2), apart from the note above it; how to read it beside.
  const tallyBlock = table ? [el('div', { class: 'tally-title' }, el('h3', { id: 'tally-title', text: t('shadow.tallyHead') }), el('span', { class: 'small', text: t('shadow.tallyHelp') })), el('div', { class: 'klist tally-card' }, table)] : [];
  const empty = q ? searchEmpty('shadow') : listEmpty('shadow', src ? 'source' : scope ? 'scope' : '');
  $('shadow').replaceChildren(...(folds.length ? folds : [empty]));
  // The judgments and the texts read are not kept by session or source: with every folder and every source only.
  const unknown = src ? 0 : cands.filter((c) => scopedSources(c, ids).includes('unknown')).length;
  $('shadow-lead').replaceChildren(...(sh.problem ? [el('div', { class: 'alert warn' }, el('strong', { text: t('shadow.failedHead') }), el('span', { class: 'alert-detail' }, ...shadowFix(sh.problem)))] : []));
  $('shadow-notes').replaceChildren(
    ...(unknown ? [el('p', { class: 'muted small', text: t('shadow.unknownNote', unknown) })] : []),
    ...tallyBlock,
    ...((scope || src) && Object.keys(SHADOW_KINDS).some((k) => tallyOf(k, sh).any) ? [el('p', { class: 'muted small', text: t('shadow.tallyElsewhere') })] : []));
}

// --- 차단·오류 ---
// By what happened, then why: a row per reason (whyFailed) with how many requests, opening onto
// what to do and the latest few. With every folder the counts go past the list kept (the last 100,
// dashboard.ts KEPT): Activity.reasons counts every one.

/** The failures' groups, in order (names in text-ko.js fails.group). */
const FAIL_GROUPS = ['blocked', 'upstream_error', 'restore_error', 'cancelled'];

/** The files a refused request was refused for (ActivityEvent.files held), with their buttons while values show. */
function refusedFiles(e, kept) {
  const refused = e.outcome === 'blocked' ? (e.files ?? []).filter((f) => f.held) : [];
  return refused.length ? el('span', { class: 'hfiles' }, t('fails.filesBlocked', refused.length), fileButtons(refused, kept)) : null;
}

/** A reason's latest requests: neighbours that read the same (a request sent again, refused each time) as one line with ×N. */
function recentLines(events, total, kept, ids, sessions) {
  const lines = [];
  for (const e of events) {
    const prev = lines.at(-1);
    if (prev && (prev.e.session ?? '') === (e.session ?? '') && !prev.e.files?.length && !e.files?.length) {
      prev.times++;
      prev.oldest = e.time;
      continue;
    }
    if (lines.length === RECENT_FEW) break;
    lines.push({ e, times: 1, oldest: e.time });
  }
  const shown = lines.reduce((t, l) => t + l.times, 0);
  const items = lines.map(({ e, times, oldest }) => el('li', { class: 'hrow wide-time', 'data-key': `req:${e.id}` },
    el('span', { class: 'mono muted htime', text: when(e.time, { seconds: true }), title: times > 1 ? `${dateTime(oldest)} ~ ${dateTime(e.time)}` : dateTime(e.time) }),
    el('div', {},
      el('div', { class: 'hline' },
        times > 1 ? el('span', { class: 'muted small', text: t('fails.times', times), title: t('fails.timesTip', times) }) : null,
        refusedFiles(e, kept)),
      whereLine(e.session ? [e.session] : [], ids, sessions) ?? null)));
  if (total > shown) items.push(el('li', { class: 'hrow wide-time' }, el('span'), el('div', { class: 'muted small', text: t('fails.more', total - shown) })));
  return items;
}

/**
 * The failures by what happened, then why, as the 통계 tab lists them and the 개요 card counts them.
 * keep: whether an event is in what is shown. counted: add Activity.reasons' counts (every folder:
 * they go past the list kept but are not kept by session).
 */
function failGroups(p, keep, counted) {
  const groups = new Map(FAIL_GROUPS.map((g) => [g, new Map()]));
  const row = (outcome, e) => {
    // Past REASONS_MAX the proxy counts new reasons under the outcome alone (status 0, no reason).
    const [why, fix] = !e.status && !e.reason ? [t('fails.otherReason'), ''] : whyFailed(e);
    const rows = groups.get(outcome) ?? groups.set(outcome, new Map()).get(outcome);
    if (!rows.has(why)) rows.set(why, { why, fix, counted: 0, events: [] });
    return rows.get(why);
  };
  // As Activity.reasons keys them (dashboard.ts reasonKey): the reason cut where the count's is.
  for (const e of failuresOf(p)) if (keep(e)) row(e.outcome, { ...e, reason: e.reason?.slice(0, 200) }).events.push(e);
  if (counted) {
    for (const [key, c] of Object.entries(p.reasons ?? {})) {
      const [outcome, status, reason] = key.split('\t');
      row(outcome, { outcome, status: Number(status), reason }).counted += c;
    }
  }
  return [...groups].map(([g, rows]) => ({ g, rows: [...rows.values()].map((r) => ({ ...r, count: Math.max(r.counted, r.events.length) })).filter((r) => r.count).sort((a, b) => b.count - a.count) }))
    .map((x) => ({ ...x, count: x.rows.reduce((t, r) => t + r.count, 0) })).filter((x) => x.count);
}
const failGroupName = (g) => t('fails.group', g) ?? t('outcome.name', g) ?? g;

function renderFails(p, sessions) {
  const ids = scopeIds(sessions);
  const kept = new Set(p.keptFiles ?? []);
  const all = failGroups(p, (e) => inScope(ids, e.session ? [e.session] : []), !scope);
  const total = all.reduce((t, x) => t + x.count, 0);
  $('fails-count').textContent = total ? t('card.amount', total, 'request') : '';
  const box = $('fails');
  if (!total) return box.replaceChildren(listEmpty('fails', scope ? 'scope' : ''));
  box.replaceChildren(...all.map(({ g, rows, count }) => kindFold('fails', g, {
    name: failGroupName(g), count, whole: total, unit: 'request', startsOpen: true,
    rows: rows.map((r) => {
      const fill = el('i');
      fill.style.width = `${(r.count / total) * 100}%`;
      return rowItem('fails', `${g}:${r.why}`, [
        el('span', { class: 'vline wrap' }, el('span', { class: 'v', text: r.why })),
        el('span', { class: 'track bare' }, fill),
        el('span', { class: 'num', text: t('card.amount', r.count, 'request') }),
      ], { wide: true, detail: () => el('div', { class: 'ldetail' },
        r.fix ? el('p', { class: 'why' }, el('span', { class: 'todo', text: /[.!?]$/.test(r.fix) ? r.fix : `${r.fix}.` })) : null,
        el('h4', { text: t('fails.recent') }),
        r.events.length ? el('ol', { class: 'held' }, ...recentLines(r.events, r.count, kept, ids, sessions))
          : el('p', { class: 'muted small', text: t('fails.noRecent') })) });
    }),
  })));
}

// --- images and PDFs kept from going ---
// Shown only with values: an image is as confidential as any value. The bytes are fetched on a
// click, never with the poll, and kept as blob URLs until the server drops the file or values hide.

const FILE_TYPES = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WebP', 'application/pdf': 'PDF' };
const fileUrls = new Map(); // urlKey → blob URL: a file by its id, its covered picture by `c<id>.<rev>`
let fileRun = null; // proxy start the ids belong to: they start over with every run
let openId = null; // file in the viewer (urlKey: a string for its covered picture)
let openArgs = null; // what the viewer shows, to draw it again when the side-by-side box changes
/** An image that went covered ("redact"): listed under 덮어 보낸 이미지, not 제외한 파일. */
const isCovered = (f) => f.outcome === 'covered';
/** The viewer's cache key: a covered picture by its revision too, as a new one replaces it when the boxes change (sent-files.ts coverRev). */
const urlKey = (f, cover) => (cover ? `c${f.id}.${f.coverRev ?? 0}` : f.id);

function fileButtons(files, kept) {
  // The files only with values shown; hidden, the row's summary still says one was kept from going.
  if (!files?.length || !reveal) return null;
  const box = el('span', { class: 'files' });
  for (const f of files) {
    const label = `${FILE_TYPES[f.type] ?? t('file.generic')} ${size(f.bytes)}`;
    if (!kept.has(f.id)) {
      // id 0: a request from before the restart (dashboard.ts loadedEvent), whose file stayed in memory
      box.append(el('span', { class: 'file gone', text: label, title: t('file.goneTip', f.id === 0) }));
      continue;
    }
    const b = el('button', { type: 'button', class: 'file', text: t('file.view', label), title: t('file.viewTip', Boolean(f.sent)) });
    b.addEventListener('click', () => openFile(f, label));
    box.append(b);
  }
  return box;
}

/**
 * The two buttons of an image that went covered: the image as it came, and the covered picture that
 * went in its place (the viewer can show the two side by side). Each while still kept.
 */
function coveredButtons(f, kept) {
  const covers = new Set(last?.proxy?.keptCovers ?? []);
  if (!kept.has(f.id) && !covers.has(f.id)) return el('span', { class: 'muted small', text: t('file.notKept'), title: t('file.notKeptTip') });
  const box = el('span', { class: 'files' });
  const label = `${FILE_TYPES[f.type] ?? t('file.generic')} ${size(f.bytes)}`;
  const button = (text, tip, cover) => {
    const b = el('button', { type: 'button', class: 'file', text, title: tip });
    b.addEventListener('click', () => openFile(f, label, cover));
    return b;
  };
  if (kept.has(f.id)) box.append(button(t('file.original'), t('file.originalTip'), false));
  if (covers.has(f.id)) box.append(button(t('file.covered'), t('file.coveredTip'), true));
  return box;
}

async function fileUrl(f, cover = false) {
  const key = urlKey(f, cover);
  if (fileUrls.has(key)) return fileUrls.get(key);
  const res = await api(`api/file?id=${f.id}${cover ? '&cover=1' : ''}`);
  if (!res.ok) throw new Error(res.status === 404 ? t('file.notFound') : failure(res.status));
  const blob = await res.blob();
  // An id the proxy gave out again after a restart would show another file under this button.
  // A covered picture also changes when its boxes do, before the next refresh tells it.
  if (blob.size !== (cover ? f.coverBytes : f.bytes)) throw new Error(cover ? t('file.coverChanged') : t('file.restarted'));
  const url = URL.createObjectURL(blob);
  fileUrls.set(key, url);
  return url;
}

/**
 * Shows a kept file in the viewer; cover: the covered picture that went in its place, beside the
 * image as it came when the side-by-side box is checked and that is kept too.
 */
async function openFile(f, label, cover = false) {
  const pairBox = $('file-pair-box');
  const pair = cover && pairBox.checked && new Set(last?.proxy?.keptFiles ?? []).has(f.id);
  let url;
  let orig;
  try {
    url = await fileUrl(f, cover);
    if (pair) orig = await fileUrl(f);
  } catch (err) {
    notify(t('file.openFailed', err.message || failure(0)), true);
    return;
  }
  const gone = (u, c) => !fileUrls.has(urlKey(f, c)) || fileUrls.get(urlKey(f, c)) !== u;
  if (!reveal || gone(url, cover) || (orig && gone(orig, false))) {
    // Values were hidden (or the file dropped) while it loaded: nothing of it stays in the page.
    for (const [u, c] of [[url, cover], [orig, false]]) {
      if (!u) continue;
      if (fileUrls.get(urlKey(f, c)) === u) fileUrls.delete(urlKey(f, c));
      URL.revokeObjectURL(u);
    }
    return;
  }
  const view = $('file-view');
  const body = $('file-body');
  body.replaceChildren();
  body.classList.toggle('pair', Boolean(orig));
  const type = cover ? 'image/png' : f.type;
  const title = cover ? t('file.coveredTitle', `${FILE_TYPES['image/png']} ${size(f.coverBytes)}`) : label;
  if (orig) {
    body.append(
      el('figure', {}, el('figcaption', { text: t('file.originalCaption') }), el('img', { src: orig, alt: label })),
      el('figure', {}, el('figcaption', { text: t('file.coveredCaption') }), el('img', { src: url, alt: title })));
  } else if (type.startsWith('image/') && FILE_TYPES[type]) body.append(el('img', { src: url, alt: title }));
  else if (type === 'application/pdf') body.append(el('iframe', { src: url, title }));
  else body.append(el('p', { class: 'muted', text: t('file.noPreview') }));
  $('file-pair').hidden = !cover || !new Set(last?.proxy?.keptFiles ?? []).has(f.id);
  $('file-title').textContent = title;
  const dl = $('file-download');
  dl.href = url;
  dl.download = `trustbutmask-${f.id}${cover ? '-covered' : ''}${{ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf' }[type] ?? '.bin'}`;
  openId = urlKey(f, cover);
  openArgs = [f, label, cover];
  if (!view.open) view.showModal();
}

function closeFile() {
  const view = $('file-view');
  if (view.open) view.close();
  openId = null;
  openArgs = null;
  $('file-body').replaceChildren();
  $('file-download').removeAttribute('href');
}

/** Frees the blob URLs of files not in `kept` (all of them without it; a covered picture by its urlKey). */
function dropFiles(kept) {
  for (const [id, url] of fileUrls) {
    if (kept?.has(id)) continue;
    URL.revokeObjectURL(url);
    fileUrls.delete(id);
  }
  if (!kept || (openId !== null && !kept.has(openId))) closeFile();
}

// --- settings ---
// Loaded when the card opens and dropped when it closes or the tab hides: dictionary terms are
// confidential like values. Each change saves at once (no unsaved form); a change that masks less
// asks first. The server checks everything again and refuses a save over a file edited meanwhile.

const DEFAULT_UPSTREAM = 'https://api.anthropic.com';
const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
/** The xn-- form the server checks too: 회사.example.com → xn--….example.com; '' if the browser rejects it. */
function asciiDomain(d) {
  if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(d)) return ''; // as the server: no symbols, no %2E
  try {
    return new URL(`http://${d}`).hostname;
  } catch {
    return '';
  }
}
let conf = null; // { version, settings, running, applied, team, teamError, teamApplied, warnings }
let confError = '';
let confLoad = null; // { generation, promise } of the load in flight
let confGeneration = 0; // a config reply older than the last open/close is dropped

const entryText = (e) => (typeof e === 'string' ? e : e.pattern);
const isRegex = (e) => typeof e === 'object' && e.regex === true;
const sameEntry = (a, b) => entryText(a) === entryText(b) && isRegex(a) === isRegex(b);

/** "https://Admin.Acme.example.com:8443/path" → "admin.acme.example.com": people paste addresses. */
function domainOf(input) {
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^/@]*@/, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
  return s.replace(/^\*?\./, '').replace(/\.$/, '');
}

/**
 * Whether the settings may be on the page: while their tab shows, or while 마스킹하지 않기 saves from
 * another tab (confHold; the save needs the file's version, and the settings go again after it).
 */
let confHold = 0;
let pendingSeen; // the 개요 warning's pending edit as last drawn (draw): the 설정 tab reloads when it changes
const confWanted = () => (activeTab === 'settings' || confHold > 0) && !document.hidden;

/** Joins a load already in flight, so opening the tab from code and a click share one. */
function loadConfig() {
  if (confLoad?.generation === confGeneration) return confLoad.promise;
  const promise = fetchConfig().finally(() => { if (confLoad?.promise === promise) confLoad = null; });
  confLoad = { generation: confGeneration, promise }; // fetchConfig has already counted itself
  return promise;
}

async function fetchConfig() {
  if (!token) return;
  const mine = ++confGeneration;
  let got = null;
  let error = '';
  try {
    const res = await api('api/config');
    if (!res.ok) throw Object.assign(new Error(await res.text()), { status: res.status });
    got = await res.json();
  } catch (err) {
    error = err.status === 409 ? t('settings.readOnly') : t('settings.readFailed', failure(err.status ?? 0, err.message.slice(0, 300)));
  }
  // Closed (or the tab hidden) while this was in flight: the terms must not come back on screen.
  if (mine !== confGeneration || !confWanted()) return;
  conf = got;
  confError = error;
  renderSettings();
}

/** keepNotice: after 마스킹하지 않기 from another tab, whose notice says what it did with a value on screen there. */
function dropConfig(keepNotice = false) {
  confGeneration++;
  conf = null;
  confError = '';
  if (!keepNotice) clearNotice(); // it can name a term
  clearSettings();
}

/** Empties the settings tab's sections; the ones below the lists hide until filled again. */
function clearSettings() {
  $('settings-body').replaceChildren();
  for (const id of ['protect', 'binary', 'shadowmode', 'learn']) {
    $(`${id}-body`).replaceChildren();
    $(`${id}-section`).hidden = true;
  }
}

/** Fills one of the sections below the lists (protect, learn, binary, shadowmode) and shows it. */
function fillSection(id, ...nodes) {
  $(`${id}-body`).replaceChildren(...nodes);
  $(`${id}-section`).hidden = false;
  if (scrollToSection === id) fillSection.scroll(id);
}
/** A link that asked for this section (toLearn): there once it is drawn, once. */
fillSection.scroll = (id) => {
  scrollToSection = null;
  requestAnimationFrame(() => $(`${id}-section`).scrollIntoView({ block: 'start' }));
};

/**
 * What masks less in `to` than in `from`, in words. Used for hand edits not applied yet: any save
 * applies them too, so they get the same question a change made here would.
 */
function weaker(from, to) {
  const out = [];
  const gone = (key) => from[key].filter((e) => !to[key].some((x) => same(key, x, e)));
  for (const key of ['dictionary', 'domains']) for (const e of gone(key)) out.push(t('weaker.removed', key, entryText(e)));
  for (const e of to.allow.filter((e) => !from.allow.some((x) => same('allow', x, e)))) out.push(t('weaker.allowed', entryText(e)));
  if (to.allowBinary && !from.allowBinary) out.push(t('weaker.binary', sendMode(to) || false));
  else if (to.allowBinary && sendMode(to) === 'redact' && sendMode(from) !== 'redact') out.push(t('weaker.redact'));
  if (to.allowBinary && to.binaryCleanFail === 'send' && from.binaryCleanFail === 'block') out.push(t('weaker.cleanFail'));
  for (const k of (to.skipKinds ?? []).filter((k) => !(from.skipKinds ?? []).includes(k))) out.push(t('weaker.skipped', k));
  return out;
}

// Compared the way the proxy treats them: domains in any case. Order and duplicates do not change what is masked.
const same = (key, a, b) => (key === 'domains' ? a.toLowerCase() === b.toLowerCase() : sameEntry(a, b));

/** Every difference between what runs and the file, for the question of 파일 내용 적용 (applyFileEdits). */
function changes(from, to) {
  const out = [];
  for (const key of ['dictionary', 'domains', 'allow']) {
    // A regex entry and the same text are different entries: said, or one looks added and removed at once.
    const word = (e) => [entryText(e), isRegex(e)];
    const added = to[key].filter((e) => !from[key].some((x) => same(key, x, e))).map(word);
    const removed = from[key].filter((e) => !to[key].some((x) => same(key, x, e))).map(word);
    if (added.length) out.push(t('change.added', key, added));
    if (removed.length) out.push(t('change.removed', key, removed));
  }
  if (to.allowBinary !== from.allowBinary) out.push(t('change.switch', 'allowBinary', to.allowBinary));
  // Only the modes applied while running (proxy.ts pendingFile weighs off as running).
  if (liveModes().includes(to.inspectBinary) && to.inspectBinary !== from.inspectBinary) out.push(t('change.inspect', to.inspectBinary));
  if (to.inspectPdf !== from.inspectPdf) out.push(t('change.inspectPdf', to.inspectPdf));
  if ((to.binaryCleanFail ?? 'send') !== (from.binaryCleanFail ?? 'send')) out.push(t('change.cleanFail', to.binaryCleanFail === 'block'));
  for (const key of ['learnCredentials', 'learnProjects', 'shadowMode']) if (!!to[key] !== !!from[key]) out.push(t('change.switch', key, to[key]));
  const off = (to.skipKinds ?? []).filter((k) => !(from.skipKinds ?? []).includes(k));
  const on = (from.skipKinds ?? []).filter((k) => !(to.skipKinds ?? []).includes(k));
  if (off.length) out.push(t('change.skipOff', off));
  if (on.length) out.push(t('change.skipOn', on));
  return out.length ? out : [NO_REAL_CHANGE];
}
const NO_REAL_CHANGE = t('change.none');

/**
 * Whether one's own config file holds an edit 파일 내용 적용 would apply, as the 개요 warning weighs it
 * (dashboard.ts pendingChange): not the upstream (a restart applies it, 개요 says so on its own), nor
 * only order, duplicates or case.
 */
function handEdited(c) {
  const { upstream: _r, ...running } = c.running;
  const { upstream: _f, ...file } = c.settings;
  return JSON.stringify(running) !== JSON.stringify(file) && changes(c.running, c.settings)[0] !== NO_REAL_CHANGE;
}

/** Save the whole settings object; the server applies it right away. done: what the change did (postSave said). */
async function saveSettings(next, done) {
  // Saving what the file already says (a change the file already has): only the
  // file is in question. Otherwise this change waits on the answer too. Compared by content, since
  // withSetting makes a new object even when the value is the file's.
  if (!handEditsOk(JSON.stringify(next) === JSON.stringify(conf.settings))) {
    renderSettings(); // a switch flipped before asking goes back to what is saved
    return;
  }
  await postSave('api/config', { version: conf.version, settings: next }, () => done);
}

/** Hand edits ride along with any save: ask about the ones that mask less, once. false: not to save. */
function handEditsOk(fileOnly) {
  const pending = conf.applied ? [] : weaker(conf.running, conf.settings);
  return !pending.length || confirm(t('settings.handEditsQuestion', fileOnly, pending));
}

/**
 * POST a save of the settings, say how it went, then load them again. said(reply): what it did, each
 * a code and its words (text-ko.js save.done). refused(status, text): true when it answered a refusal its own way.
 */
async function postSave(path, body, said, refused) {
  const gen = confGeneration;
  // Messages can name a term: none once the section closed or the tab hid meanwhile.
  const say = (show) => {
    if (gen === confGeneration && confWanted()) show();
  };
  try {
    const res = await api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) {
      const r = await res.json();
      say(() => notify(t('save.done', said(r), r.forgotten, r.unlisted, r.warnings)));
      preview.rerun(); // the sentence in the box, under the new settings
    } else {
      const text = await res.text();
      if (refused?.(res.status, text)) {
        // said its own way
      } else if (res.status === 409) {
        say(() => notify(t('save.conflict'), true));
      } else {
        say(() => notify(t('save.failed', res.status === 400 ? t('save.refused', text.replace(/^not saved: /, '')) : failure(res.status, text.slice(0, 300))), true));
      }
    }
  } catch {
    say(() => notify(t('save.failed', failure(0)), true));
  }
  await loadConfig();
  refresh();
}

const withSetting = (key, value) => ({ ...conf.settings, [key]: value });

// --- 보호할 유형 (config "skipKinds") ---
// The kinds the user can leave unprotected (src/protect.ts SKIPPABLE, in its order), grouped by the
// country whose numbers a kind finds (skip.group): the kinds of no one country, or of several, come
// first. Under its group's title a kind goes by its name without the country the title already says
// (skip.label: 사회보장번호 under 미국); the question and the notice after a save say the name the
// other tabs use (the table's skipName: kind.name, IP for its three kinds). A line under a kind says what it
// covers where the name alone does not (skip.what: which countries a kind of several finds). A kind
// turned off is not masked, and no file is left out nor request refused for it: for work where Claude
// must read such values itself.
const SKIP_GROUPS = [
  ['common', ['SECRET', 'CARD', 'EMAIL', 'PHONE', 'PASSPORT', 'DRIVER_LICENSE', 'BANK_ACCOUNT', 'VAT', 'IP', 'MAC', 'AWS_ACCOUNT', 'WALLET', 'HANDLE', 'LINK_ID']],
  ['kr', ['RRN', 'HEALTH_INS', 'BRN', 'ECOM_REG', 'ADDRESS', 'PLATE']],
  ['us', ['SSN', 'ITIN', 'EIN', 'MBI']],
  ['in', ['AADHAAR', 'PAN', 'GSTIN', 'EPIC', 'UPI']],
  ['uk', ['NINO', 'NHS', 'UTR']],
  ['au', ['TFN', 'ABN', 'MEDICARE', 'IHI']],
  ['ca', ['SIN', 'BN', 'HCN']],
];
// Kinds whose question says more: what it costs to leave them out (SECRET says what else goes with it).
const IDENTITY = new Set(['RRN', 'SSN', 'ITIN', 'MBI', 'AADHAAR', 'PAN', 'EPIC', 'NINO', 'NHS', 'UTR', 'TFN', 'MEDICARE', 'IHI', 'SIN', 'HCN', 'PASSPORT', 'DRIVER_LICENSE', 'CARD', 'BANK_ACCOUNT']);

function protectRows(s) {
  const off = new Set(s.skipKinds ?? []);
  const row = (k) => {
    const box = el('input', { type: 'checkbox', role: 'switch' });
    box.checked = !off.has(k);
    box.addEventListener('change', () => {
      // Asked before leaving a kind out: values go out as they are from the next request on.
      if (!box.checked && !confirm(t('skip.question', k, IDENTITY.has(k)))) return renderSettings();
      const next = box.checked ? [...off].filter((x) => x !== k) : [...off, k];
      saveSettings(withSetting('skipKinds', next), [['skip', k, box.checked]]);
    });
    const what = t('skip.what', k);
    return el('label', { class: 'check learn-source' }, box,
      el('span', { class: 'learn-source-text' }, el('span', { class: 'setting-name', text: t('skip.label', k) }), what ? el('span', { class: 'small help', text: what }) : null));
  };
  const groups = SKIP_GROUPS.map(([id, kinds]) => el('div', { class: 'protect-group', role: 'group', 'aria-labelledby': `protect-title protect-group-${id}` },
    el('h3', { class: 'protect-group-name', id: `protect-group-${id}`, text: t('skip.group', id) }),
    el('div', { class: 'protect-kinds' }, ...kinds.map(row))));
  return [el('div', { class: 'setting' }, el('p', { class: 'muted small help' }, t('skip.help')), ...groups)];
}

/**
 * One editable list (config key: dictionary, domains, allow; its words in text-ko.js entries.*): chips
 * with a remove button, and a form to add. marks: entries can be marked unhit (markUnused).
 */
function listEditor({ key, regex, check, confirmAdd, confirmRemove, marks }) {
  const list = conf.settings[key];
  const box = el('div', { class: 'setting' }, el('h3', { text: t('entries.title', key) }), el('p', { class: 'muted small help', text: t('entries.help', key) }));
  const chips = el('ul', { class: 'entries' });
  if (!list.length) chips.append(el('li', { class: 'muted small none', text: t('entries.none', key) }));
  for (const e of list) {
    const rm = el('button', { type: 'button', class: 'remove', 'aria-label': t('entries.removeLabel', entryText(e)), title: t('entries.remove'), text: '×' });
    rm.addEventListener('click', () => {
      if (confirmRemove && !confirm(confirmRemove(e))) return;
      saveSettings(withSetting(key, list.filter((x) => x !== e)), [['remove', key, entryText(e)]]);
    });
    chips.append(el('li', marks ? { 'data-unused': unusedId(key, e) } : {}, isRegex(e) && el('span', { class: 'tag', text: t('entries.regex') }), el('code', { class: 'entry', text: entryText(e) }), rm));
  }
  box.append(chips);

  const input = el('input', { type: 'text', placeholder: t('entries.placeholder', key), 'aria-label': t('entries.addLabel', key), autocomplete: 'off', spellcheck: 'false' });
  const re = regex ? el('input', { type: 'checkbox' }) : null;
  const err = el('p', { class: 'field-error small', role: 'alert' });
  const form = el('form', { class: 'add' }, input,
    re && el('label', { class: 'small check' }, re, ` ${t('entries.regex')}`),
    el('button', { type: 'submit', text: t('entries.add') }));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const r = check(input.value, re?.checked ?? false);
    if (r.error) return void (err.textContent = r.error);
    if (list.some((x) => sameEntry(x, r))) return void (err.textContent = t('entries.duplicate'));
    if (confirmAdd && !confirm(confirmAdd(r))) return;
    saveSettings(withSetting(key, [...list, r]), [['add', key, entryText(r)]]);
  });
  box.append(form, err);
  return box;
}

/** A config entry from the form, or { error } saying what is wrong with it. */
function patternFrom(text, regex, minLength) {
  const s = text.trim();
  if (!s) return { error: t('entries.empty') };
  if (!regex) return s.length < minLength ? { error: t('entries.tooShort', minLength) } : s;
  try {
    new RegExp(s, 'u');
  } catch (e) {
    return { error: t('entries.badRegex', e.message) };
  }
  return { pattern: s, regex: true };
}

/**
 * The rows of the 파일에서 가져오기 section: one per source to read (cred, proj; none while the
 * settings cannot be read), then the button that reads them now with the last scan's result, which
 * the poll keeps painting in learnedBox. What learning is for is said in that last row's help, as
 * every section has only its heading above the card. A row per setting, as on any settings page, so a source added later (the
 * config's "learn" paths) is one more row. Nothing sends file contents.
 */
// The line below sits inside the label, so it lines up with the name whatever the checkbox's width.
const learnSource = (input, name, where) => el('div', { class: 'setting' }, el('label', { class: 'check learn-source' }, input,
  el('span', { class: 'learn-source-text' }, el('span', { class: 'setting-name', text: name }), el('span', { class: 'small help', text: where }))));

function learnRows(cred, proj) {
  return [
    cred && learnSource(cred, t('learn.credName'), t('learn.credWhere')),
    proj && learnSource(proj, t('learn.projName'), t('learn.projWhere')),
    el('div', { class: 'setting' },
      el('div', { class: 'manage-row' },
        el('div', {}, el('h3', { text: LEARN_NOW }),
          el('p', { class: 'muted small help' }, t('learn.nowHelp'))),
        learnButton),
      learnedBox),
  ].filter(Boolean);
}

// The image modes the page switches between while running (proxy.ts modeOf): strip and block while
// files are inspected, redact where an image can be covered (conf.redactable). Off waits for a restart.
const liveModes = () => (conf?.inspecting ? ['strip', ...(conf.redactable ? ['redact'] : []), 'block'] : []);
/**
 * How images would go under settings s once sent: the file's mode where the page can switch it, else
 * the mode running (conf.inspecting: an off in the file waits for a restart, proxy.ts modeOf).
 */
const sendMode = (s) => (liveModes().includes(s.inspectBinary) ? s.inspectBinary : conf?.inspecting);
// The sending choice, named where a blocked request says how to send files.
// From the snapshot, not conf: a block reason names it on the 통계 tab, where the settings are not loaded.
const binSendLabel = () => t('binary.send', last?.inspectMode !== 'off');

/**
 * The settings that need something set up (snapshot "features", dashboard.ts): sending images and
 * PDFs once the inspector reads them, shadow mode once its model is set up. Until then the choice
 * that turns one on is disabled, with how to set it up beside it; turning off always works. Painted
 * again when the snapshot says this changed (draw: a setup done while the page is open).
 */
function renderFeatures() {
  if (!conf) return;
  fillSection('binary', ...binaryRows(conf.settings));
  const shadow = shadowModeRow(conf.settings);
  if (shadow) fillSection('shadowmode', shadow);
  else $('shadowmode-section').hidden = true;
}

// Why a setting cannot be turned on yet, and what to run: a table text of parts (rich).
const setupNote = (parts) => el('p', { class: 'muted small help setup-note' }, ...rich(parts));

/**
 * Whether images and PDFs go (the sending choice only once the inspector reads files: features.inspector
 * "ready"), then, while files are inspected, what an image and a PDF showing values get.
 */
function binaryRows(s) {
  const state = last?.features?.inspector ?? 'checking';
  const usable = state === 'ready';
  const inspecting = !!conf.inspecting;
  const sendOpt = (on, text) => {
    const r = el('input', { type: 'radio', name: 'allow-binary', value: on ? 'send' : 'block' });
    r.checked = !!s.allowBinary === on;
    // Shown as the file has it, but not chosen again: the server refuses it too (proxy.ts refuseUnusable).
    r.disabled = on && !usable;
    r.addEventListener('change', () => {
      if (on && !s.allowBinary && !confirm(t('binary.question', sendMode(s), s.inspectPdf))) return renderSettings();
      saveSettings({ ...conf.settings, allowBinary: on }, [['binary', on]]);
    });
    return el('label', { class: r.disabled ? 'check disabled' : 'check' }, r, ` ${text}`);
  };
  // With the file's sending choice not in effect: what happens to files meanwhile (inspectorNotice).
  const parts = t('binary.note', state, s.allowBinary && last?.inspector ? last.inspector.files : undefined, cmd('inspector-setup'));
  const note = parts ? setupNote(parts) : null;
  // The default first: sending while inspected, else blocking.
  const send = sendOpt(true, t('binary.send', inspecting)), block = sendOpt(false, t('binary.block'));
  // The section (index.html) is images and PDFs; this row, the first of its settings, whether they go.
  const rows = [el('div', { class: 'setting' }, el('h3', { id: 'allow-binary-q', text: t('binary.title') }),
    el('div', { class: 'radios', role: 'radiogroup', 'aria-labelledby': 'binary-title allow-binary-q' }, ...(inspecting ? [send, block] : [block, send])),
    note,
    el('p', { class: 'muted small help', text: t('binary.help', inspecting) }),
    // What to do with a file whose metadata cannot be cleaned ("binaryCleanFail") is left to the
    // config file: a second send/block choice here read as competing with this one.
  )];
  if (!inspecting) return rows;
  /** One kind of file's choice (key: inspectBinary or inspectPdf), applied while running; chosen while files go. */
  const modeRow = (key, id, title, modes, now, help) => {
    const opts = modes.map((m) => {
      const r = el('input', { type: 'radio', name: id, value: m });
      r.checked = now === m;
      r.disabled = !s.allowBinary;
      r.addEventListener('change', () => {
        // Covering lets out what recognition misses in the same image: asked. Leaving out and refusing let out nothing more.
        if (m === 'redact' && !confirm(t('binary.redactQuestion', now))) return renderSettings();
        saveSettings({ ...conf.settings, [key]: m }, [[key === 'inspectBinary' ? 'inspect' : 'inspectPdf', m]]);
      });
      return el('label', { class: r.disabled ? 'check disabled' : 'check' }, r, ` ${t('binary.mode', m)}`);
    });
    return el('div', { class: 'setting' }, el('h3', { id, text: title }),
      el('div', { class: 'radios', role: 'radiogroup', 'aria-labelledby': `binary-title ${id}` }, ...opts),
      help && el('p', { class: 'muted small help', text: help }));
  };
  const image = sendMode(s);
  // Refusing judges the whole conversation again on each request: a file left out before, still in
  // it, refuses the next ones (and one not read too, with "inspectFail" block: conf.unreadBlocks).
  const blockHelp = (file) => t('binary.blockHelp', file, !!conf.unreadBlocks);
  rows.push(
    modeRow('inspectBinary', 'image-mode-q', t('binary.imageTitle'), liveModes(), image, image === 'redact' ? t('binary.redactHelp') : image === 'block' ? blockHelp('image') : null),
    modeRow('inspectPdf', 'pdf-mode-q', t('binary.pdfTitle'), ['strip', 'block'], s.inspectPdf, [t('binary.pdfHelp'), s.inspectPdf === 'block' && blockHelp('pdf')].filter(Boolean).join(' ')),
  );
  return rows;
}

/** Shadow mode's switch (features.shadow, src/shadow-slot.ts): turned on only once its model is set up. Null without one. */
function shadowModeRow(s) {
  const st = last?.features?.shadow;
  if (!st) return null;
  const box = el('input', { type: 'checkbox', role: 'switch' });
  box.checked = st.pinned || !!s.shadowMode;
  // Turning off always works; on only with the model set up. The server refuses it too.
  box.disabled = st.pinned || (!box.checked && !st.installed);
  box.addEventListener('change', () => saveSettings(withSetting('shadowMode', box.checked), [['switch', 'shadowMode', box.checked]]));
  const note = st.pinned
    ? setupNote(t('shadowMode.pinned', st.second === 'restart'))
    : !box.checked && !st.installed
      // The setup fetches both models unless told one (scripts/shadow-setup.mjs): what each costs, and how to take the first alone.
      ? setupNote(t('shadowMode.notInstalled', cmd('shadow-setup'), cmd('shadow-setup', '--model veil-small')))
      : st.on && st.problem
        ? setupNote(t('shadowMode.failed', st.problem, cmd('shadow-setup')))
        : box.checked && !st.on
          // The file says on, but it does not run: a hand edit not applied yet, or a start that failed.
          ? setupNote(t('shadowMode.notRunning'))
          // The first model reads without the second: how to get it, below anything that stops the first.
          : st.second === 'missing'
            ? setupNote(t('shadowMode.secondMissing', cmd('shadow-setup'), box.checked))
            : st.second === 'restart'
              ? setupNote(t('shadowMode.secondReady'))
              : null;
  // Whether the models are at work. Its text changes with nearly every request: updated in place
  // (draw, part 'shadow-read'), so the switch is not built again under the keyboard focus.
  const readNote = el('span', { class: 'small help', id: 'shadow-read', text: shadowReadText() });
  readNote.hidden = !readNote.textContent;
  return el('div', { class: 'setting' },
    el('label', { class: box.disabled ? 'check learn-source disabled' : 'check learn-source' }, box,
      el('span', { class: 'learn-source-text' }, el('span', { class: 'setting-name', text: t('shadowMode.name') }),
        el('span', { class: 'small help', text: t('shadowMode.help', st.second === 'used', Boolean(st.keeps)) }), readNote)),
    note);
}

function renderSettings() {
  const body = $('settings-body');
  clearSettings();
  if (!conf) {
    body.append(el('p', { class: confError ? 'field-error' : 'muted', text: confError || t('settings.loading') }));
    // The scan does not need the settings: its button stays usable when they cannot be read.
    if (confError) fillSection('learn', ...learnRows(null, null));
    return;
  }
  const s = conf.settings;

  // A hand edit not applied yet is warned of on 개요 (renderAlerts), whose link leads here: a quiet line
  // says the form shows the file, not what runs, with the same button (applyFileEdits). Not a second warning.
  // From the settings reply itself (drawn with it), not the polled snapshot: it may not have come yet.
  // A shared file that cannot be read is the warning below instead (nothing can be applied then).
  const own = handEdited(conf);
  if ((own || !conf.teamApplied) && !conf.teamError) {
    const apply = el('button', { type: 'button', class: 'small', text: t('settings.apply') });
    apply.addEventListener('click', applyFileEdits);
    body.append(el('div', { class: 'pending-line' }, el('p', { class: 'muted small', text: t('settings.pending', own) }), apply));
  }
  if (conf.teamError) {
    body.append(el('div', { class: 'alert warn' }, el('strong', { text: t('settings.teamErrorHead') }),
      el('span', { class: 'alert-detail', text: conf.teamError }),
      el('span', { class: 'alert-detail', text: t('settings.teamErrorNote') })));
  }
  for (const w of conf.warnings) {
    // settings.ts settingsWarnings: 마스킹 예외 정규식 "<the pattern, JSON-quoted>": <why>. The
    // pattern may hold any sentence end; its quotes are escaped, so the last '": ' ends it.
    const at = w.lastIndexOf('": ');
    const [head, rest] = at < 0 ? [w, ''] : [w.slice(0, at + 1), w.slice(at + 3)];
    body.append(el('div', { class: 'alert warn' }, el('strong', { text: head }), rest && el('span', { class: 'alert-detail', text: rest })));
  }

  body.append(
    listEditor({
      key: 'dictionary', regex: true,
      check: (text, r) => patternFrom(text, r, 2), marks: true,
      confirmRemove: (e) => t('entries.removeQuestion', 'dictionary', entryText(e), isRegex(e)),
    }),
    listEditor({
      key: 'domains',
      check: (text) => {
        const d = domainOf(text);
        if (!d) return { error: t('entries.noDomain') };
        return DOMAIN_RE.test(asciiDomain(d)) ? d : { error: t('entries.notDomain', d) };
      },
      marks: true,
      confirmRemove: (e) => t('entries.removeQuestion', 'domains', e, false),
    }),
    listEditor({
      key: 'allow', regex: true,
      check: (text, r) => patternFrom(text, r, 1),
      confirmAdd: (e) => t('entries.allowQuestion', entryText(e)),
    }),
  );

  if (conf.team.length) {
    const shared = el('div', { class: 'setting' }, el('h3', { text: t('team.title') }),
      el('p', { class: 'muted small help' }, ...rich(t('team.help'))));
    for (const file of conf.team) {
      // Entries of the two lists that find values are marked unhit as one's own are (markUnused).
      const lists = [['dictionary', true], ['domains', true], ['allow', false]].filter(([key]) => file[key].length);
      shared.append(el('p', { class: 'muted small path-note' }, code(file.path)));
      for (const [key, marked] of lists) {
        const v = file[key];
        shared.append(el('p', { class: 'small' }, t('team.list', key, v.length), ...v.flatMap((e, i) => [i ? ', ' : '',
          el('span', marked ? { 'data-unused': unusedId(key, e) } : {}, el('code', { class: 'entry', text: entryText(e) }))])));
      }
      if (!lists.length) shared.append(el('p', { class: 'muted small', text: t('team.none') }));
    }
    body.append(shared);
  }

  fillSection('protect', ...protectRows(s));
  renderFeatures();

  const cred = el('input', { type: 'checkbox', role: 'switch' });
  cred.checked = !!s.learnCredentials;
  cred.addEventListener('change', () => saveSettings(withSetting('learnCredentials', cred.checked), [['switch', 'learnCredentials', cred.checked]]));
  const proj = el('input', { type: 'checkbox', role: 'switch' });
  proj.checked = !!s.learnProjects;
  proj.addEventListener('change', () => {
    // Asked once here, not on every press of the button: from now on start and every save read them.
    if (proj.checked && !confirm(t('learn.projQuestion'))) return renderSettings();
    saveSettings(withSetting('learnProjects', proj.checked), [['switch', 'learnProjects', proj.checked]]);
  });
  fillSection('learn', ...learnRows(cred, proj));

  // The port, the API address and the config file's path are on the 관리 tab (renderConnection):
  // what is changed in the file by hand. A change here is saved to it without opening it.
  markUnused();
}

// --- entries nothing came from ---
// Marked on their chips, not warned about: most terms of a dictionary never come up, and that is
// fine. An entry nothing came from says "아직 안 나옴" (a misspelling, maybe); one that masked says
// nothing, as how many times tells the user nothing to do. The marks come with the config (GET
// api/config: unused, unusedSince; report.ts names an entry as written, a regex one as /pattern/),
// and again when the snapshot says they may have changed (syncUnused).

const unusedId = (key, e) => `${key}\n${typeof e === 'string' ? e : isRegex(e) ? `/${e.pattern}/` : e.pattern}`;
const unusedSig = (list, since) => JSON.stringify([since ?? '', (list ?? []).map((u) => u.key)]);
/**
 * What can change which entries are unhit without changing the unhit count per key (one forgotten
 * as another is first hit): a forgotten value, a save, a reset, a restart (hand edits). A first hit
 * alone changes that count, so hits are not a cause.
 */
const unusedCause = (p, report) => JSON.stringify([p.started, report?.since, p.vaultSize, p.vaultSlots, last?.settingsRev]);

function markUnused() {
  const body = $('settings-body');
  const cold = new Set((conf?.unused ?? []).map((u) => `${u.key}\n${u.entry}`));
  const since = conf?.unusedSince ? when(conf.unusedSince) : undefined;
  for (const node of body.querySelectorAll('[data-unused]')) {
    const on = cold.has(node.dataset.unused);
    node.classList.toggle('cold', on);
    let note = node.querySelector('.unseen');
    // No legend under the list: what the marks mean is on hover (and in docs/operations.md).
    if (on && !note) node.querySelector('.entry').after(note = el('span', { class: 'unseen', text: t('unused.mark') }));
    if (on) note.title = t('unused.tip', since);
    if (!on && note) note.remove();
  }
}

let unusedSyncing = false;
/** The snapshot has unhit entries by key only: when how many per key or a cause (unusedCause) changed, fetch the card's list again. */
async function syncUnused(p, report) {
  // No stats (a memory-only vault): the list is always empty.
  if (!conf || !report || unusedSyncing || !confWanted()) return;
  const now = report.total ? report.unused : [];
  const cause = unusedCause(p, report);
  const same = unusedSig(now, report.since) === unusedSig(conf.unused, conf.unusedSince);
  // First look after a load (conf.unusedCause unset): fetched once, as something may have changed
  // between that load and this snapshot without changing how many per key.
  if (same && cause === conf.unusedCause) return;
  // Tried once per change, a failure included: a config that does not read (a hand edit
  // half done) is not asked for every 5 seconds.
  conf.unusedCause = cause;
  unusedSyncing = true;
  const gen = confGeneration;
  try {
    const res = await api('api/config');
    if (res.ok) {
      const got = await res.json();
      // Closed, reopened or saved meanwhile: that load brings its own list.
      if (gen === confGeneration && conf && confWanted()) {
        conf.unused = got.unused;
        conf.unusedSince = got.unusedSince;
        markUnused();
      }
    }
  } catch {
    // Tried again on the next change.
  } finally {
    unusedSyncing = false;
  }
}

// --- preview ---
// Type a text, see what would be sent: the real masking on copies, so nothing is learned. Masked as
// you type (after a pause; the request stays on this machine), and again after a save or forget so
// the effect of a change shows at once. Errors show in place: an alert would break the typing.
// The sentence can hold real values: it goes with the tab and with 비우기.

const PREVIEW_MAX = 20000; // the server's limit
const PREVIEW_PAUSE_MS = 300;

const preview = (() => {
  const text = el('textarea', { rows: '8', placeholder: t('preview.placeholder'), id: 'preview-text' });
  const clear = el('button', { type: 'button', class: 'small', text: t('preview.clear') });
  const out = el('div', { class: 'preview-out', 'aria-live': 'polite' });
  let result = null;
  let note = ''; // why there is no result
  let gen = 0; // a reply older than the last run, edit or clear is dropped
  let pause = 0;
  let offline = false;
  let unreached = false; // the last run could not reach the proxy: run again once it answers
  const show = () => {
    out.replaceChildren();
    clear.hidden = !text.value;
    if (note) return void out.append(el('p', { class: 'field-error small', text: note }));
    if (!result) return;
    out.append(el('p', { class: 'preview-label', text: t('preview.outLabel') }),
      el('pre', {}, ...result.masked.split(PLACEHOLDER_SPLIT).map((s, i) => (i % 2 ? el('span', { class: 'mono', text: s }) : s))),
      el('p', { class: 'muted small', text: t('preview.found', result.found) }));
  };
  const settle = (got, why) => {
    result = got;
    note = why;
    show();
  };
  async function run() {
    clearTimeout(pause);
    const mine = ++gen;
    const s = text.value;
    if (!s.trim()) return settle(null, '');
    if (s.length > PREVIEW_MAX) return settle(null, t('preview.tooLong', PREVIEW_MAX, s.length));
    let got = null;
    let why = '';
    let lost = false;
    try {
      const res = await api('api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: s }) });
      if (!res.ok) {
        // A refusal of the sentence (400) says why; another is the status's words alone
        const detail = res.status === 400 ? (await res.text()).slice(0, 200) : undefined;
        why = t('preview.failed', failure(res.status), detail);
      } else got = await res.json();
    } catch {
      lost = true;
      why = t('preview.failed', failure(0));
    }
    if (mine !== gen) return; // edited, cleared or run again meanwhile
    unreached = lost;
    settle(got, why);
  }
  function reset() {
    clearTimeout(pause);
    gen++;
    unreached = false;
    text.value = '';
    settle(null, '');
  }
  text.addEventListener('input', () => {
    clearTimeout(pause);
    gen++; // a reply for the text before this edit must not land after it
    clear.hidden = !text.value;
    if (!text.value.trim()) return settle(null, '');
    pause = setTimeout(run, PREVIEW_PAUSE_MS);
  });
  clear.addEventListener('click', () => (reset(), text.focus()));
  show();
  return {
    mount: (box) => {
      // 비우기 under the result, at the end: between the box and the result it read as either's.
      // A heading over each box: the two look alike, the one typed in and the one that would go out.
      box.append(el('div', { class: 'preview' }, el('label', { for: 'preview-text', class: 'preview-label', text: t('preview.inLabel') }), text, out, clear));
    },
    /** After a save or forget: mask what the box holds now under what runs now. */
    rerun: () => text.value.trim() && run(),
    /**
     * The proxy went away or answers again: once it answers, mask again. Also when the page never
     * reached it before (no snapshot yet, so it was never marked offline) but a run failed for that.
     */
    offline: (on) => {
      if (!on && (offline || unreached) && text.value.trim()) run();
      offline = on;
    },
    reset,
  };
})();

// --- page ---

/**
 * Values remembered other than this computer's names and people's names (a git name is learned at every start)
 * (src/machine.ts), so a fresh install already holds a few and is not "something masked".
 */
const learnedOf = (p) => (p.vaultKinds ?? []).filter((k) => !MACHINE_KINDS.includes(k.kind) && k.kind !== 'NAME').reduce((a, k) => a + k.count, 0);
/** Nothing has come through yet (a fresh install, or Claude Code not pointed here yet). */
const fresh = (p, report) => !p.requests && !failuresOf(p).length && !report?.total && !learnedOf(p);

// Focus across a repaint: a list is rebuilt whenever its data changes (a count, a time), which would
// drop a keyboard user's focus on every poll. Rows carry a data-key; before a part repaints, the keys
// of the rows around the focused element and its place among its row's focusable elements are read,
// and after it the same place is focused again, or the nearest row still there when its own is gone.
// With nothing focused at the repaint, the place of the last focusin stands in: a button disabled
// while its action runs has lost focus by then. A blur the user made (a click on nothing) drops it.
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';
const focusables = (row) => [row, ...row.querySelectorAll(FOCUSABLE)].filter((e) => e.matches(FOCUSABLE));
function spotOf(a) {
  const row = a && a !== document.body ? a.closest?.('[data-key]') : null;
  if (!row) return null;
  const keys = [];
  for (let r = row; r; r = r.parentElement?.closest('[data-key]')) keys.unshift(r.dataset.key);
  return { keys, index: focusables(row).indexOf(a) };
}
let lastSpot = null;
document.addEventListener('focusin', (e) => (lastSpot = spotOf(e.target)));
document.addEventListener('focusout', (e) => {
  // Disabled while its action runs: kept. Left for nothing while still there and enabled: the
  // user's. (Taken out by a repaint, its place was read before.)
  if (!e.relatedTarget && e.target.isConnected && !e.target.disabled) lastSpot = null;
});
// Whether the last input was a pointer: focus put back after a click is then shown without a ring
// (a keyboard user still gets one; a key pressed again brings it back). A modifier or a shortcut
// (Cmd+C, Cmd+Tab) is not moving about by keyboard, as the browser's own :focus-visible counts it.
let byPointer = false;
document.addEventListener('pointerdown', () => (byPointer = true), true);
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || ['Meta', 'Control', 'Alt', 'Shift', 'CapsLock'].includes(e.key)) return;
  byPointer = false;
  document.activeElement?.classList?.remove('quiet-focus');
}, true);
document.addEventListener('focusout', (e) => e.target.classList?.remove('quiet-focus'));
function putFocus(e, preventScroll = true) {
  if (byPointer) e.classList.add('quiet-focus');
  e.focus({ preventScroll, focusVisible: !byPointer });
}
/** Where focus is now, or with nothing focused where it last was. */
const focusSpot = () => (document.activeElement && document.activeElement !== document.body ? spotOf(document.activeElement) : lastSpot);
function restoreFocus(spot) {
  // Only when nothing has focus: left in place (a part that did not hold it), it stays.
  if (!spot || (document.activeElement && document.activeElement !== document.body)) return;
  const rows = [];
  let scope = document;
  for (const k of spot.keys) {
    const row = scope.querySelector(`[data-key="${CSS.escape(k)}"]`);
    if (!row) break;
    rows.push(row);
    scope = row;
  }
  if (!rows.length) return;
  const at = rows.length === spot.keys.length ? focusables(rows.at(-1))[spot.index] : null;
  if (at && !at.disabled) return putFocus(at);
  // Else the first thing that takes focus in the innermost row still there, or the rows around it
  // (a candidate row whose buttons went with values hidden: its kind's header).
  for (const row of rows.reverse()) {
    const first = focusables(row).find((e) => !e.disabled);
    if (first) return putFocus(first);
  }
}

function draw(force = false) {
  if (!last) return;
  const { proxy: p, report } = last;
  const s = $('status');
  // Whether requests are protected first, the cause after: the bar cuts the end off on narrow screens.
  // Green 보호 중 only rests on the installed profiles' settings files, so the hover says what it does
  // not see. With no install record (npm start, a URL set by hand) nothing says sessions come through:
  // 작동 중, the proxy runs. Not responding is not 보호 안 됨: requests fail then, none go out.
  const sw = last.onOff;
  // Each line of the hover one sentence. The state not read: the grey dot, neither claim.
  // The state as text-ko.js status.head names it: off, none (no profile connected), mixed, on, running
  // (no install record), unread (the switch's state not read).
  const state = sw?.state === 'off' ? 'off'
    : sw?.state === 'none' && sw.installed ? 'none'
    : sw?.state === 'mixed' || looseProfiles(sw).length ? 'mixed'
    : sw?.installed ? 'on'
    : sw ? 'running' : 'unread';
  const skipped = state === 'on' ? last.skipKinds ?? [] : []; // the kinds not protected, said while protected
  const [text, why = [], tone = 'down'] = stale ? [stale]
    : [t('status.head', state, skipped.length > 0), t('status.why', state, skipped), { on: 'ok', running: 'ok', unread: '' }[state] ?? 'down'];
  s.className = tone ? `status ${tone}` : 'status';
  s.textContent = text;
  s.title = [text, ...why].join('\n'); // the bar may cut the text short

  // The commands named (cmd) are in many parts: all are drawn again when that form changes.
  if (force || last.cli !== drawnCli) drawn = {};
  drawnCli = last.cli;
  const part = (name, data, paint) => {
    const key = JSON.stringify(data);
    if (drawn[name] === key) return;
    drawn[name] = key;
    const spot = focusSpot();
    paint();
    restoreFocus(spot);
  };
  const fails = failuresOf(p);
  part('top', [today(), shadowHeld(), p.vaultKinds, p.blocked, p.upstreamErrors, p.restoreErrors, p.activitySince, fails.find((e) => e.outcome === 'blocked')?.id, fails.find((e) => e.outcome === 'restore_error')?.id, p.vaultSize, p.vaultSlots, p.vaultRoom?.used, p.requests, fails.length, p.reasons, p.started,
    report && [report.since, report.distinct, report.valuesByKind, report.binary, report.files, report.exposed, (report.exposed ?? []).map((r) => Boolean(exposedRow(report, r)))], p.heldFiles?.map((f) => [f.failed, f.sent, f.outcome, f.acked?.length, ...fileHits(f).map((h) => [h.kind, hitKey(h)])]), p.fileSecrets?.map(hitKey), last.shadow && [last.shadow.candidates.map((c) => c.kind), last.shadow.problem], last.inspectMode, reveal, last.upstream, last.weakened, last.pendingFile, last.learned, last.settingsRev, last.inspector, last.restart, last.keyStore, last.onOff], () => {
    renderMetrics(p, report);
    renderAlerts(p, report);
    // From another tab, a dot on 개요 says something there needs a look.
    const dot = $('tab-overview').querySelector('.tab-dot');
    const levels = [...$('alerts').children].map((a) => (a.classList.contains('bad') ? 'bad' : a.classList.contains('warn') ? 'warn' : 'info'));
    dot.hidden = !levels.length;
    dot.className = `tab-dot ${['bad', 'warn', 'info'].find((l) => levels.includes(l)) ?? 'info'}`;
    // Nothing has come through yet: say what to do, rather than leave two empty lists to guess from.
    $('welcome').hidden = !fresh(p, report);
    // On the 관리 tab, greyed out when there is nothing to clear.
    $('reset').disabled = !report?.total && !report?.binary.length && !report?.files?.length && !p.requests && !fails.length;
    // One start after a reset; 모두 잊기 starts the stats over alone, so then both are named.
    const statsDay = report ? sinceDay(report.since) : '';
    const failsDay = p.activitySince ? sinceDay(p.activitySince) : '';
    $('reset-help').textContent = t('reset.help', Boolean(report), statsDay, failsDay);
    $('forget-all').disabled = !p.vaultSize && !p.vaultSlots && !shadowHeld();
    renderKept(p);
    renderSwitch(last.onOff);
    $('copy-diagnostics').disabled = false;
    learnButton.disabled = learning;
  });
  // The settings that need something set up (renderFeatures), when that changed: a setup done
  // meanwhile turns its switch on without reloading the page. Nothing while the settings are not loaded.
  part('features', [last.features, last.inspector?.files], () => renderFeatures());
  part('shadow-read', [last.shadow?.stats?.read, last.shadow?.stats?.readSecond], () => {
    const e = $('shadow-read');
    if (e) e.hidden = !(e.textContent = shadowReadText());
  });
  // A hand edit made (or applied elsewhere) while the 설정 tab shows: its settings again, so the line at
  // its top comes and goes with the 개요 warning. Only on a change: a reload redraws the form.
  const pendingKey = JSON.stringify([last.pendingFile?.changed, last.pendingFile?.weaker]);
  // Seen only once acted on: a change met while the settings are still loading (or held) is tried at the next draw.
  if (pendingSeen !== undefined && pendingKey !== pendingSeen && activeTab === 'settings') {
    if (!confHold && conf) loadConfig(), (pendingSeen = pendingKey);
  } else pendingSeen = pendingKey;
  part('connection', [last.connection, last.upstream, last.pendingFile?.port, last.pendingFile?.upstream, Boolean(last.onOff?.installed)],
    () => renderConnection(last.connection, last.upstream, last.pendingFile, Boolean(last.onOff?.installed)));
  // The code running, not the one on disk: an update that did not take shows here (and in the restart alert).
  part('version', [last.version], () => {
    $('version-row').hidden = !last.version;
    $('version-value').replaceChildren(code(last.version ?? ''));
    copyable('copy-version', last.version);
  });
  part('unusedDay', [today()], markUnused); // "오늘 09:12부터" becomes "어제 …" after midnight
  syncUnused(p, report);
  part('learned', [today(), last.learned, reveal], () => renderLearned(last.learned));
  // The 통계 tab: the scope first (the parts filter by it), back to every folder once it names
  // nothing listed (a session dropped, the records reset, a folder key from before a restart).
  const sessions = knownSessions();
  const tree = folderTree(sessions);
  if (!scopeShown(sessions, tree)) {
    scope = '';
    sessionStorage.removeItem('trustbutmask-scope');
    // as setScope does: what was open and the sources picked belonged to the scope gone
    for (const k of Object.keys(openRows)) openRows[k] = '';
    for (const k of Object.keys(srcPick)) srcPick[k] = '';
  }
  // A session picked before a reload: its folder opened once, so the list shows what is picked.
  if (scope.startsWith('s:') && scopeOpened !== scope) {
    scopeOpened = scope;
    openFolders.add(sessions.get(scope.slice(2))?.folder ?? 'nofolder');
  }
  const scoped = [scope, [...sessions.values()]];
  part('since', [today(), activeTab, report?.since, p.activitySince], () => renderSince(p, report));
  part('scopes', [today(), ...scoped, [...openFolders], Boolean(report)], () => {
    renderScopeList(sessions, tree);
    renderScopeBar(sessions, tree);
  });
  const detail = last.asked?.detail === openRows.values ? last.labelDetail : undefined;
  part('values', [today(), ...scoped, report?.top, report?.exposed, report?.byKind, scopedReport(), p.vaultKinds, reveal, searches.values, srcPick.values, openRows.values, detail, [...openGroups], [...moreGroups]], () => renderValues(p, sessions));
  part('covered', [today(), ...scoped, p.heldFiles, p.keptFiles, p.keptCovers, reveal, searches.covered, srcPick.covered, openRows.covered, [...openGroups], [...moreGroups]], () => renderCovered(p, sessions));
  part('files', [today(), ...scoped, report?.files, p.heldFiles, p.keptFiles, last.inspectMode, last.sendsUnchecked, reveal, searches.files, srcPick.files, openRows.files, [...openGroups], [...moreGroups]], () => renderFiles(p, sessions));
  part('shadow', [today(), ...scoped, last.shadow, reveal, searches.shadow, srcPick.shadow, openRows.shadow, [...openGroups], [...moreGroups]], () => renderShadow(sessions));
  part('kept', [p.started, p.keptFiles, p.keptCovers, coveredOf(p).map((f) => urlKey(f, true))], () => {
    if (fileRun !== p.started) dropFiles(); // a restart: the same ids now name other files
    fileRun = p.started;
    const covers = new Set(p.keptCovers ?? []);
    dropFiles(new Set([...(p.keptFiles ?? []), ...coveredOf(p).filter((f) => covers.has(f.id)).map((f) => urlKey(f, true))]));
  });
  part('fails', [today(), ...scoped, fails, p.reasons, reveal, p.keptFiles, openRows.fails, [...closedFails]], () => renderFails(p, sessions));
  // Parts painted just now set their buttons from the snapshot: while it is stale they stay off.
  if (stale) setStale(true);
}

function showError(text) {
  const s = $('status');
  s.className = 'status down';
  // What is on screen is from the last good poll: say so, grey it out, and keep its buttons from
  // acting on it.
  stale = last && !locked ? t('status.stale', text, when(last.now, { seconds: true })) : ''; // locked: that screen is hidden
  s.textContent = s.title = stale || text; // the bar may cut the text short
  setStale(Boolean(stale));
}

/** Off again only through a good poll, which redraws every part and so resets the buttons. */
function setStale(on) {
  $('main').classList.toggle('stale', on);
  preview.offline(on);
  if (on) {
    for (const b of document.querySelectorAll('#reset, #forget-all, #copy-diagnostics, #alerts button, #panel-values .act button, #panel-values .dact button, #kept-kinds button, .shadow-actions button, .alert-actions button.small')) b.disabled = true;
    learnButton.disabled = true; // in the settings card, or detached while it is closed
  }
}

/** No token or a wrong one: every part would stay empty and every button would fail, so show only the note. */
function setLocked(on) {
  if (on && !locked) {
    // Out of sight is not gone: drop values, files, terms and the sentence as when the tab hides.
    hideValues();
  }
  locked = on;
  $('main').classList.toggle('locked', on);
  $('token-note').hidden = !on;
  $('reveal').hidden = on;
}

const api = (path, init = {}) => fetch(path, { cache: 'no-store', ...init, headers: { 'x-trustbutmask-token': token ?? '', ...init.headers } });

// One poll at a time: a refresh started while another is in flight makes the older reply stale.
async function refresh() {
  clearTimeout(timer);
  const mine = ++generation;
  if (!token) {
    setLocked(true);
    showError(t('status.noToken'));
    return;
  }
  try {
    const q = new URLSearchParams({ top: String(TOP_ALL) });
    if (reveal) q.set('values', '1');
    const asked = { scope, detail: openRows.values };
    if (asked.scope) q.set('scope', asked.scope);
    if (asked.detail) q.set('detail', asked.detail);
    const res = await api(`api?${q}`);
    if (mine !== generation) return; // an older poll must not lock or unlock over a newer one
    setLocked(res.status === 403);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (mine === generation) {
      const wasStale = Boolean(stale);
      stale = '';
      last = data;
      last.asked = asked; // the scope and value this reply is for: one changed since waits for the next
      setStale(false);
      draw(wasStale); // buttons were disabled while stale: let draw set them again
    }
  } catch (err) {
    if (mine !== generation) return;
    showError(err.message === 'HTTP 403' ? t('status.badToken') : err.message.startsWith('HTTP ') ? t('status.httpError', err.message) : t('status.noAnswer'));
  }
  if (mine !== generation || document.hidden) return;
  clearTimeout(timer);
  timer = setTimeout(refresh, REFRESH_MS);
}

function setReveal(on) {
  reveal = on;
  const b = $('reveal');
  b.setAttribute('aria-pressed', String(on));
  // Only the words: the eye icons beside them swap by aria-pressed in app.css.
  $('reveal-text').textContent = t('reveal.button', on);
}

/**
 * Take every secret off the screen, for the hide button and a hidden tab alike: values in the
 * last snapshot (redrawn now: hiding must not wait for the network), opened files, the settings
 * (dictionary terms are confidential like values; it saves on each change, so nothing is lost),
 * the 통계 tab's searches, the preview sentence and a notice that can name a term. leave: the hide
 * button, before a screen share: the settings tab goes too, to 개요. A hidden browser tab stays
 * on it and loads the settings again when it shows (visibilitychange).
 */
function hideValues(leave = false) {
  setReveal(false);
  generation++; // a ?values=1 poll still in flight must not put the values back into `last`
  dropFiles();
  clearNotice();
  preview.reset();
  for (const k of Object.keys(searches)) {
    searches[k] = '';
    $(`${k}-search`).value = '';
  }
  dropConfig();
  if (leave && activeTab === 'settings') showTab('overview');
  if (last?.report) {
    // The part and length stay: they are sent with values hidden too.
    for (const r of [...last.report.top, ...(last.report.exposed ?? [])]) delete r.value;
  }
  for (const r of last?.scopeReport?.top ?? []) delete r.value;
  // Sent unmasked with values showing: gone until the next poll brings them masked.
  for (const s of [...(last?.sessions ?? []), ...Object.values(last?.sessionNames ?? {})]) {
    delete s.cwd;
    delete s.title;
    delete s.root;
    delete s.worktree;
  }
  for (const f of last?.proxy?.heldFiles ?? []) for (const h of f.hits ?? []) delete h.value;
  for (const h of last?.proxy?.fileSecrets ?? []) delete h.value;
  // The text around a candidate may hold other values the rules missed: gone with the values.
  for (const c of last?.shadow?.candidates ?? []) {
    delete c.value;
    delete c.before;
    delete c.after;
  }
  if (last?.learned) {
    delete last.learned.missing;
    delete last.learned.read;
  }
  draw(true);
}

/** Why an action failed, in words (status 0: no answer); the server's own message (English) stays as a detail. */
const failure = (status, detail) => t('failure', status, detail);

/**
 * What the last action did, as a toast over the page: a teal one goes away on its own, a yellow one
 * (something left to do) stays until × or Esc closes it. Focus on its × goes back where it came from.
 */
let noticeFrom = null;
function clearNotice() {
  clearTimeout(noticeTimer);
  const box = $('notice');
  const had = box.contains(document.activeElement);
  box.hidden = true;
  for (const id of ['notice-text', 'notice-say', 'notice-alert']) $(id).textContent = '';
  if (had && noticeFrom?.isConnected) putFocus(noticeFrom);
  noticeFrom = null;
}

/** warn: it did not work and there is something to do (yellow, as for any warning); else teal. */
function notify(text, warn = false) {
  const box = $('notice');
  if (!box.contains(document.activeElement)) noticeFrom = document.activeElement !== document.body ? document.activeElement : null;
  box.className = `alert ${warn ? 'warn' : 'info'}`;
  $('notice-text').textContent = text;
  // Read out by two fixed regions (a role changed with the words is read out unevenly): a failure at
  // once, as the window alert() it replaces was; a done thing politely.
  const [say, other] = warn ? [$('notice-alert'), $('notice-say')] : [$('notice-say'), $('notice-alert')];
  other.textContent = '';
  // The same words again would change nothing a screen reader hears: a zero-width space tells them apart.
  say.textContent = say.textContent === text ? `${text}\u200b` : text;
  box.hidden = false;
  clearTimeout(noticeTimer);
  // The text goes too: it can name a term.
  if (!warn) noticeTimer = setTimeout(clearNotice, 10000);
}
// Esc closes the toast, when nothing else takes it (a dialog closes itself first).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !e.defaultPrevented && !$('notice').hidden && !document.querySelector('dialog[open]')) clearNotice();
});

/**
 * Confirm, POST, then redraw from the server. done(): what to do and say once it worked.
 * conflict: why this action in particular answers 409, when the general words would be vague.
 */
async function act(question, path, body, failed, done, conflict, busy) {
  if (question && !confirm(question)) return;
  busy?.start();
  let ok = false;
  let reply = null;
  try {
    const init = { method: 'POST' };
    if (body) Object.assign(init, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const res = await api(path, init);
    if (res.ok) [ok, reply] = [true, await res.json().catch(() => null)];
    else if (res.status === 409 && conflict) notify(t('act.failed', failed, conflict), true);
    else notify(t('act.failed', failed, failure(res.status, (await res.text()).slice(0, 300))), true);
  } catch {
    notify(t('act.failed', failed, failure(0)), true);
  }
  busy?.end();
  // Outside the try: the server did it, so a slip in what follows must not say it failed.
  if (ok) {
    try {
      done?.(reply);
    } catch (err) {
      console.error(err);
    }
  }
  refresh();
}

/** A forgotten kind starts closed when it comes back. */
const closeKinds = (kinds) => kinds.forEach((k) => (openGroups.delete(`values:${k}`), moreGroups.delete(`values:${k}`)));

const stats = () => Boolean(last?.report);

// Values seen only with context (DB_PASSWORD=…, an ARN): once forgotten, one without it goes out
// (text-ko.js forget notes say so).
const CONTEXT_KINDS = ['SECRET', 'AWS_ACCOUNT'];
// This computer's names are known ahead, not detected (src/machine.ts): once forgotten they go out
// as written until the next start or settings save learns them again.
const MACHINE_KINDS = ['USERNAME', 'HOSTNAME'];
// How a forgotten value of the kind comes back on its own: this computer's names ('machine'), a
// person's name ('name': one the user chose in shadow mode or the git config's, only the latter comes back), or not ('').
const comesBack = (kind) => (MACHINE_KINDS.includes(kind) ? 'machine' : kind === 'NAME' ? 'name' : '');

// From the 관리 tab's list, whose count is the whole value memory of that kind: the same number here.
const forget = (kind, count) =>
  act(t('forget.question', kind, count, CONTEXT_KINDS.includes(kind), comesBack(kind)),
    'api/forget', { kind }, t('forget.failed'), (reply) => {
      closeKinds([kind]);
      preview.rerun();
      notify(t('forget.done', kind, reply?.removed ?? count));
    });

/**
 * The question before 마스킹하지 않기, by how the kind is found (text-ko.js unmask.question). The
 * value when the whole of it is on screen, else the label; a name's forms are held together
 * (src/machine.ts): allowing one lets them all go out.
 */
const unmaskQuestion = (r, kind) => t('unmask.question', r.value, bare(r.label), kind, MACHINE_KINDS.includes(kind));

/**
 * From a kind's list: stop masking one value. The page sends its label, never the value; the
 * proxy takes out the term or domain that finds it, or puts the value into allow, and saves the
 * settings, which forgets it (src/proxy.ts unmask). The page stays where it is, so several values
 * can go one after another: the settings are loaded for the save (it needs the file's version)
 * and dropped again unless their tab shows.
 */
async function unmaskOne(r, kind) {
  // The numbering the row was drawn under, read before anything waits: a refresh during the load
  // below would bring a newer one, and a label numbered again since (its kind forgotten elsewhere,
  // another value now under the same number) would pass the proxy's check for another value.
  const numbering = last?.proxy.numbering;
  if (!confirm(unmaskQuestion(r, kind))) return;
  confHold++;
  try {
    await unmaskSave(r, numbering);
  } finally {
    confHold--;
    if (!confWanted()) dropConfig(true);
  }
}

/**
 * 파일 내용 적용 from 개요: the settings are loaded for the save (it needs the file's version) and
 * dropped again unless their tab shows, as unmaskOne does. The question lists each change with its
 * entries, and what masks less, since the overview itself names settings only.
 */
let applying = false;
async function applyFileEdits() {
  // A second click while one runs would load again (dropping the first save's message) and post
  // an old version (a false 409).
  if (applying) return;
  applying = true;
  confHold++;
  try {
    await loadConfig();
    if (!conf) {
      notify(t('settings.notApplied', confError), true);
      return;
    }
    if (conf.teamError) {
      notify(t('settings.notAppliedShared', conf.teamError), true);
      return;
    }
    if (conf.applied) return; // applied meanwhile (a restart, another tab)
    const own = handEdited(conf);
    const list = own ? changes(conf.running, conf.settings) : [];
    if (!conf.teamApplied) list.push(t('change.shared'));
    if (!list.length) list.push(...changes(conf.running, conf.settings));
    const less = weaker(conf.running, conf.settings);
    // weaker() weighs one's own lists; a shared entry not to mask is weighed by the proxy (pendingChange).
    if (!less.length && last?.pendingFile?.weaker) less.push(t('weaker.shared'));
    const sharedOnly = !own && !conf.teamApplied;
    if (!confirm(t('settings.applyQuestion', sharedOnly, list, less))) return;
    await postSave('api/config', { version: conf.version, settings: conf.settings }, () => [['fileEdits']]);
  } finally {
    applying = false;
    confHold--;
    if (!confWanted()) dropConfig(true);
    refresh();
  }
}

async function unmaskSave(r, numbering) {
  await loadConfig();
  if (!conf) {
    notify(t('settings.notChanged', confError), true);
    return;
  }
  if (!handEditsOk(false)) return;
  // Worded when the save answers: values hidden meanwhile (hideValues) must not come back in the notice.
  // An entry or value not shown is said without it (undefined; the label's value by its label).
  await postSave('api/unmask', { label: r.label, numbering, version: conf.version }, (res) => [
    ...res.removed.map((x) => ['remove', x.key === 'domains' ? 'domains' : 'dictionary', reveal ? entryText(x.entry) : undefined]),
    ...(res.allowed ? [res.added ? (reveal && r.value !== undefined ? ['add', 'allow', r.value] : ['addHidden', bare(r.label)]) : ['allowedAlready']] : []),
    ...(res.dropped ? [['dropped']] : []),
  ], (status, text) => {
    if (status === 404) return notify(t('unmask.gone')), true;
    if (status === 409 && text.startsWith('labels were numbered')) {
      return notify(t('unmask.renumbered'), true), true;
    }
    return false;
  });
}

/** Shadow mode holds candidates or judgment counts: 모두 잊기 forgets them too. */
const shadowHeld = () => Boolean(last?.shadow && (last.shadow.candidates.length || Object.values(last.shadow.tally ?? {}).some((t) => Object.keys(t ?? {}).length)));

// The count, as forget() above: the 관리 list right above shows every remembered value.
const forgetAll = () => {
  const values = Boolean(last?.proxy.vaultSize); // the question asked decides what to say after
  const slots = Boolean(last?.proxy.vaultSlots);
  const kinds = last?.proxy.vaultKinds ?? [];
  // What it forgets besides the values (text-ko.js forgetAll.question). No values: nothing in a
  // conversation to mask again, only the numbers kept free. The files left out go too (dashboard.ts
  // forget-all), with the values read from them.
  return act(t('forgetAll.question', {
    values, slots, total: kinds.reduce((sum, k) => sum + k.count, 0), stats: stats(), held: Boolean(last?.proxy?.heldFiles?.length),
    shadow: shadowHeld(), context: kinds.some((k) => CONTEXT_KINDS.includes(k.kind)), returns: kinds.some((k) => comesBack(k.kind)),
  }), 'api/forget-all', null, t('forget.failed'), () => {
    openGroups.clear();
    moreGroups.clear();
    preview.rerun();
    notify(t('forgetAll.done', values, slots, stats()));
  });
};

// What the button reads was agreed to when it was turned on: no question here.
const learnNow = () => {
  const s = conf?.running; // what the proxy reads now, not a hand edit of the file not yet applied
  if (s && !s.learnCredentials && !s.learnProjects && !conf.learnPaths) return notify(t('learn.nothingOn'), true);
  return act(null, 'api/learn', null, t('learn.failed'), (r) => {
    if (!r) return;
    preview.rerun(); // learned values change how the sentence is masked
    if (!r.files) return notify(t('learn.noneReadNotice'));
    notify(t('learn.done', r.files, r.added));
  }, t('learn.nothingOnSettings'), learnBusy);
};

/** The button says it is reading and cannot start a second scan; a poll in between keeps it off. */
const learnBusy = {
  start() {
    learning = true;
    learnAll = false;
    const b = learnButton;
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    b.textContent = t('learn.reading');
  },
  end() {
    learning = false;
    const b = learnButton;
    b.disabled = Boolean(stale);
    b.removeAttribute('aria-busy');
    b.textContent = LEARN_NOW;
  },
};

/** The 관리 tab's row: what the switch does from here, and the settings files it leaves alone. */
function renderSwitch(sw) {
  // Hidden only with nothing installed: every profile left alone still says why.
  $('switch-row').hidden = !sw?.installed;
  if (!sw?.installed) return;
  const on = sw.state === 'on';
  const b = $('switch');
  b.hidden = sw.state === 'none';
  b.textContent = t('switch.button', on);
  b.className = on ? 'danger small' : 'small';
  b.setAttribute('aria-label', t('switch.label', on));
  // The state on its own line, as the port's below; what it means in the help.
  $('switch-value').hidden = sw.state === 'none';
  $('switch-value').className = `setting-value state ${on ? 'ok' : 'down'}`;
  $('switch-value').textContent = t('switch.value', sw.state, sw.since ? when(sw.since) : undefined);
  // The settings files it left alone, each with why (src/switch.ts ProfileState)
  $('switch-help').textContent = t('switch.help', sw.state, sw.skipped.map((p) => [p.settings, p.state]));
}

/**
 * The 관리 tab's port and API address, from every refresh (src/dashboard.ts connectionView): the
 * settings tab's api/config carries the terms to mask and is dropped off that tab. Shown when the
 * switch row is not (nothing installed, ANTHROPIC_BASE_URL set by hand) too. A port is applied by
 * the install script, which rewrites ANTHROPIC_BASE_URL: a restart alone (a reboot too) leaves
 * Claude Code sending to the old one. Set by TRUSTBUTMASK_PORT the config's port is not used.
 */
function renderConnection(c, upstream, pend, installed) {
  const port = c?.port;
  // The port the next start takes: the file's, or 9608 with port left out of it.
  const pendNote = pend?.port ? t('port.pending', pend.port, installed) : '';
  $('port-value').replaceChildren(port ? code(`http://127.0.0.1:${port}`) : '–', pendNote);
  // Copied as ANTHROPIC_BASE_URL takes it (the install script writes the same).
  copyable('copy-port', port && `http://127.0.0.1:${port}`);
  $('port-help').replaceChildren(...rich(t('port.help', Boolean(c?.portFromEnv), installed)));
  const upNote = pend?.upstream ? t('upstream.pending', pend.upstream) : '';
  $('upstream-value').replaceChildren(upstream ? code(upstream) : '–', upNote);
  copyable('copy-upstream', upstream);
  // Under 정보, in the same form as the port and API rows: the file they are changed in. None without a config file (tests).
  $('config-row').hidden = !c?.configPath;
  $('config-path').replaceChildren(code(c?.configPath ?? ''));
  copyable('copy-config', c?.configPath);
  // Set by TRUSTBUTMASK_PORT, the port is not changed here (the row above says so).
  $('config-help').textContent = t('config.help', Boolean(c?.portFromEnv));
  // Commands only: removing from here would stop the proxy serving this page mid-way (src/purge.ts).
  $('uninstall-section').hidden = !c?.uninstall;
  $('uninstall-cmd').replaceChildren(code(c?.uninstall?.uninstall ?? ''));
  copyable('copy-uninstall', c?.uninstall?.uninstall);
  $('purge-cmd').replaceChildren(code(c?.uninstall?.purge ?? ''));
  copyable('copy-purge', c?.uninstall?.purge);
}

/** What a connection row's 복사 copies; greyed out with nothing to copy. */
function copyable(id, text) {
  const b = $(id);
  b.dataset.value = text || '';
  b.disabled = !text;
}

/**
 * Copies a connection row's value (what: its text-ko.js COPIED code). Refused (no clipboard
 * permission, an older browser): the value shown is selected to copy by hand.
 */
function copyValue(id, what) {
  const b = $(id);
  const text = b.dataset.value;
  if (!text) return;
  let write;
  try {
    write = navigator.clipboard.writeText(text);
  } catch (err) {
    write = Promise.reject(err);
  }
  write.then(
    () => notify(t('copy.done', what, text)),
    () => {
      const shown = b.parentElement.querySelector('.setting-value code');
      if (shown) getSelection().selectAllChildren(shown);
      notify(t('copy.failed', what), true);
    },
  );
}

/**
 * Cuts or makes Claude Code's connection to the proxy (src/switch.ts): its settings, not the proxy.
 * Cutting asks first: open sessions keep masking until restarted, and a conversation resumed while
 * cut goes out whole.
 */
const flipSwitch = (on) =>
  act(on ? null : t('switch.question'),
    'api/switch', { on }, t('switch.failed', on), (r) => {
      if (r?.state === (on ? 'on' : 'off')) notify(t('switch.done', on));
      else notify(t('switch.partly'), true);
    }, t('switch.conflict'));

/**
 * Changes the screen language (hooks/i18n.mjs writeLanguage: the dashboard, the commands, the hooks and
 * the block messages together) to the other one, then loads the page again: the server writes its
 * text into the page it sends (dashboard.ts pageIn).
 */
const changeLanguage = () => {
  const other = document.documentElement.lang === 'en' ? 'ko' : 'en';
  act(null, 'api/language', { language: other }, t('language.failed'), () => location.reload());
};

/** The stats and the refused and failed requests together (memory-only: no stats, the requests only). */
const resetRecords = () =>
  act(t('reset.question', {
    stats: stats(), files: Boolean(last?.proxy?.keptFiles?.length || last?.proxy?.heldFiles?.length),
    exposed: Boolean(last?.report?.exposed?.length), fileSecrets: Boolean(last?.proxy && secretsInFiles(last.proxy).length),
  }), 'api/reset', null, t('clear.failed'), () => notify(t('reset.done')));

const clearExposed = () =>
  act(t('exposed.question'), 'api/clear-exposed', null, t('clear.failed'),
    () => notify(t('exposed.done')), t('exposed.memoryOnly'));

/**
 * Closes the weakened-settings warning for the settings the page showed (digest). Changed since
 * (409): not closed, the fresh state is drawn instead. No question: nothing is lost by closing.
 */
async function ackWeakened(digest) {
  try {
    const res = await api('api/ack-weakened', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest }) });
    if (!res.ok && res.status !== 409) notify(t('ack.failed', failure(res.status, (await res.text()).slice(0, 300))), true);
  } catch {
    notify(t('ack.failed', failure(0)), true);
  }
  refresh();
}

/**
 * Copies the summary for an issue (src/diagnostics.ts): counts and kinds only, the same with values
 * shown or hidden. The clipboard write starts in the click itself (Safari refuses one after an
 * await); where it is refused anyway, the text opens in a dialog to copy by hand, line breaks kept.
 */
function copyDiagnostics() {
  const text = api('api/diagnostics').then(async (res) => {
    if (!res.ok) throw new Error(failure(res.status, (await res.text()).slice(0, 300)));
    return res.text();
  });
  const show = (summary) => {
    $('diag-text').value = summary;
    const view = $('diag-view');
    if (!view.open) view.showModal();
    $('diag-text').select();
  };
  let write;
  try {
    write = typeof ClipboardItem === 'function' && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((summary) => new Blob([summary], { type: 'text/plain' })) })])
      : text.then((summary) => navigator.clipboard.writeText(summary));
  } catch (err) {
    write = Promise.reject(err);
  }
  write.then(
    () => notify(t('diag.copied')),
    () => text.then(show, (err) => notify(t('diag.failed', err instanceof Error && err.message ? err.message : failure(0)), true)),
  );
}

/**
 * Shows one tab's panel. The settings are on the page only while their tab shows: loaded on the
 * way in, dropped on the way out (dictionary terms are confidential like values). Kept for this
 * browser tab across reloads.
 */
function showTab(name, focus = false) {
  const from = activeTab;
  if (name !== 'settings') scrollToSection = null; // a link's scroll not reached (left before the settings came)
  activeTab = name;
  try {
    sessionStorage.setItem('trustbutmask-tab', name);
  } catch {
    // storage off: this page only
  }
  for (const tab of TABS) {
    const b = $(`tab-${tab}`);
    b.setAttribute('aria-selected', String(tab === name));
    b.tabIndex = tab === name ? 0 : -1;
    $(`panel-${tab}`).hidden = tab !== name;
  }
  if (focus) $(`tab-${name}`).focus();
  // The tabs stay on top, so one can be pressed far down another: the new one starts at its top, not where the old one was.
  if (from !== name) window.scrollTo(0, 0);
  draw(); // the stats' start in the header shows on two tabs
  if (name === 'settings') {
    if (!conf) renderSettings(); // "불러오는 중…" until it comes
    loadConfig();
  } else if (from === 'settings' && !confHold) dropConfig();
}

document.addEventListener('DOMContentLoaded', () => {
  fillText();
  preview.mount($('preview'));
  showTab(activeTab);
  for (const tab of TABS) $(`tab-${tab}`).addEventListener('click', () => activeTab !== tab && showTab(tab));
  // Arrow keys move between tabs (the WAI-ARIA tabs pattern), Home and End to the ends.
  $('tab-overview').parentElement.addEventListener('keydown', (ev) => {
    const i = TABS.indexOf(activeTab);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: TABS.length - 1 }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    showTab(TABS[(to + TABS.length) % TABS.length], true);
  });
  $('welcome-preview').addEventListener('click', () => {
    showTab('settings');
    $('preview').querySelector('textarea')?.focus();
  });
  for (const k of Object.keys(searches)) {
    $(`${k}-search`).addEventListener('input', (ev) => {
      searches[k] = ev.target.value.trim().toLowerCase();
      draw();
    });
  }
  $('scope-bar-all').addEventListener('click', () => setScope(''));
  $('reveal').addEventListener('click', () => {
    if (reveal) hideValues(true);
    else setReveal(true);
    refresh();
  });
  $('reset').addEventListener('click', resetRecords);
  $('forget-all').addEventListener('click', forgetAll);
  $('switch').addEventListener('click', () => flipSwitch(last?.onOff?.state !== 'on'));
  $('language').addEventListener('click', changeLanguage);
  learnButton.addEventListener('click', learnNow);
  $('copy-diagnostics').addEventListener('click', copyDiagnostics);
  for (const what of ['version', 'port', 'upstream', 'config', 'uninstall', 'purge']) $(`copy-${what}`).addEventListener('click', () => copyValue(`copy-${what}`, what));
  $('notice-close').addEventListener('click', clearNotice);
  $('diag-close').addEventListener('click', () => $('diag-view').close());
  $('file-close').addEventListener('click', closeFile);
  $('file-pair-box').addEventListener('change', () => openArgs && openFile(...openArgs));
  $('file-view').addEventListener('close', closeFile);
  // Values and settings leave the screen with the browser tab; no polling while it is hidden.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hideValues();
      clearTimeout(timer);
      generation++;
    } else {
      if (activeTab === 'settings') {
        renderSettings(); // "불러오는 중…" until it comes
        loadConfig();
      }
      refresh();
    }
  });
  refresh();
});
