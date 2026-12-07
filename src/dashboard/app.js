// TrustButMask dashboard. Polls /_trustbutmask/api while the tab is visible, with the token from the address
// `npm run dashboard` prints. Values are fetched only while "실제 값 보기" is on.
//
// Four tabs, one question each: is anything wrong and what happened lately (개요: alerts, summary
// numbers, recent requests with a filter), what does it mask (통계: kinds with a search, each
// opening onto its labels and the forget button; then the images/PDFs not sent, a row per kind they
// showed or reason they were not read, opening onto the files), what to mask and how a sentence
// would go (설정: loaded only while its tab shows, the preview beside it), and what to clear (관리).
// Whether it runs and the values toggle stay in the header above them.
'use strict';

const REFRESH_MS = 5000;
const TOP_ALL = 1000; // every label, grouped by kind here
const LABELS_FEW = 8;
const RECENT_FEW = 10;
const KIND_NAMES = {
  SECRET: '비밀번호·키', RRN: '주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '건강보험증번호', BANK_ACCOUNT: '계좌번호', BRN: '사업자번호', PHONE: '전화번호', EMAIL: '이메일', CARD: '카드번호',
  DICT: '단어', DOMAIN: '도메인', IP: 'IP(옛 버전)', PRIVATE_IP: '사설 IP', PUBLIC_IP: '공인 IP', ECOM_REG: '통신판매업 신고번호',
  WALLET: '지갑 주소', AWS_ACCOUNT: 'AWS 계정', MAC: 'MAC 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID', USERNAME: '사용자명', HOSTNAME: 'PC 이름', ADDRESS: '주소', NAME: '사람 이름', LITERAL: '자리표시자처럼 쓴 글자',
};
const OUTCOMES = { ok: '전달', blocked: '차단', upstream_error: 'API 오류', restore_error: '응답 복원 오류', cancelled: '취소됨' };
// Cancelled (Claude Code hung up, e.g. Esc) is the user's doing, not a problem to point at.
const isBad = (e) => e.outcome !== 'ok' && e.outcome !== 'cancelled';
const PATHS = { '/v1/messages': '메시지', '/v1/messages/count_tokens': '토큰 세기' };
const PATH_TIPS = { '/v1/messages/count_tokens': 'Claude Code가 보내기 전에 크기만 재 보는 요청' };
// Why the upstream could not be reached, from the system error code the proxy recorded (src/proxy.ts connectCode).
const CERT_WHY = 'HTTPS 인증서를 확인하지 못함';
const CONNECT_WHY = [
  [/^(ENOTFOUND|EAI_AGAIN)$/, 'DNS에서 주소를 찾지 못함'],
  [/^(ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)$/, '연결 시간 초과'],
  [/^ECONNREFUSED$/, '연결 거부됨'],
  [/^(ECONNRESET|EPIPE|UND_ERR_SOCKET)$/, '연결이 끊김'],
  [/^(ENETUNREACH|EHOSTUNREACH|ENETDOWN)$/, '네트워크에 닿지 않음'],
  [/^(EPERM|EACCES)$/, '이 컴퓨터에서 연결이 막힘(방화벽 등)'],
  [/CERT|SSL|TLS|SIGNATURE|ISSUER/, CERT_WHY],
];
const unreachable = (code) => {
  const why = code && CONNECT_WHY.find(([re]) => re.test(code))?.[1];
  const what = `API 서버에 연결할 수 없음${code ? `(${why ? `${why}, ` : ''}${code})` : ''}`;
  return why === CERT_WHY
    ? [what, '회사 보안 프로그램이나 프록시가 HTTPS를 가로채는지, 관리 탭의 API 주소가 맞는지 확인하세요']
    : [what, '계속되면 인터넷 연결·VPN과 관리 탭의 API 주소를 확인하세요(한 번뿐이면 Claude Code가 다시 보내 할 일 없음)'];
};

// The proxy records fixed English reasons (src/proxy.ts, BlockedError in src/mask.ts). Shown here
// in Korean by prefix as [why, what to do]; anything not listed is shown as it came.
const REASONS = [
  ['browser request', () => ['브라우저에서 온 요청']],
  ['endpoint not allowed: ', (rest) => [`받지 않는 요청(${rest})`]],
  ['request body is not valid JSON', () => ['본문이 JSON이 아님']],
  ['request system field is neither', () => ['본문의 system이 문자열도 배열도 아님']],
  ['request contains a base64 image/PDF', () => ['이미지·PDF를 보내지 않도록 설정되어 있음', `대화에서 빼거나(/rewind, /clear) 설정 탭의 이미지·PDF에서 "${binSendLabel()}"을 고르세요`]],
  ['request contains an image/PDF whose metadata could not be cleaned', (rest) => [`메타데이터를 정리하지 못한 이미지·PDF가 들어 있음${uncleanWhy(rest)}`, '대화에서 빼거나(/rewind, /clear) 설정 파일의 "binaryCleanFail"을 "send"로 바꾸세요']],
  ['request contains an image/PDF whose text holds values to mask', (rest) => [`글자에 가려야 할 값이 보이는 이미지·PDF가 들어 있음${kindsIn(rest)}`, '대화에서 빼거나(/rewind, /clear) 값이 보이지 않게 다시 찍어 보내세요']],
  ['request contains an image/PDF that could not be inspected', (rest) => rest.startsWith(' (it is still being read)')
    ? ['글자 검사가 아직 끝나지 않은 이미지·PDF가 들어 있음', '잠시 뒤 다시 보내면 검사 결과로 판단합니다']
    : rest.startsWith(' (the inspector is not set up)')
      ? ['글자 검사 프로그램이 설치되지 않아 이미지·PDF를 막음', 'npm run inspector-setup으로 설치하거나, 검사 없이 보내려면 설정 파일에 "inspectBinary": "off"와 "allowBinary": true를 넣으세요']
      : ['글자를 검사하지 못한 이미지·PDF가 들어 있음', '대화에서 빼거나(/rewind, /clear) 설정의 "inspectFail"을 "send"로 바꾸세요']],
  ['egress check found an unmasked known value', () => ['보내기 직전 검사에서 가리지 않은 값이 나옴(프록시 버그)', '관리 탭의 진단 요약을 복사해 TrustButMask 저장소의 버그 이슈에 붙여 주세요(최근 막힌 요청의 출구 검사 진단이 들어 있고 값은 없음)']],
  ['too many separate escapes to inspect', () => ['한 문자열에 따로 떨어진 인코딩이 너무 많아 검사할 수 없음', '그런 큰 파일·출력을 대화에서 빼세요(/rewind, /clear)']],
  ['a value to mask is too long', () => ['가릴 값 하나가 너무 길어 가릴 수 없음', '그 글을 대화에서 빼세요(/rewind, /clear)']],
  ['values to mask are too many', () => ['가릴 값이 기억한 값과 합쳐 너무 많아 가릴 수 없음', '값이 아주 많이 든 글이면 대화에서 빼거나(/rewind, /clear) 기억한 값을 잊으세요(통계 탭의 가린 값에서 유형별로, 관리 탭에서 모두)']],
  ['internal error while masking', () => ['가리는 중 내부 오류']],
  ['value memory could not be saved', () => ['값 기억 파일을 저장하지 못함', '디스크 공간과 폴더 권한을 확인하세요']],
  ['client disconnected during inspection', () => ['이미지·PDF 글자 검사를 기다리는 중에 Claude Code에서 중단함(Esc 등)', '검사는 계속해서, 다시 보내면 그 결과로 판단합니다']],
  ['client disconnected', () => ['Claude Code에서 중단함(Esc 등)']],
  ['upstream unreachable', (rest) => unreachable(/^ \(([A-Z0-9_]+)\)/.exec(rest)?.[1])],
  ['response restore failed', () => ['응답을 원래 값으로 되돌리지 못함', '계속되면 프록시 로그에서 이 시각의 줄을 찾아 TrustButMask 저장소의 이슈로 알려 주세요']],
  ['unexpected upstream content-type', () => ['API 응답 형식이 예상과 다름']],
];
// The API's own refusals carry no reason, only a status: the common ones in words, as [why, what to do].
const RETRY = '잠시 뒤 다시 시도하세요';
const HTTP_WHY = {
  400: ['요청이 거부됨'], 401: ['인증 실패', 'Claude Code에서 다시 로그인하세요(/login)'], 403: ['권한 없음'], 404: ['없는 주소', '관리 탭의 API 주소를 확인하세요'],
  413: ['요청이 너무 큼', '큰 파일·출력을 대화에서 빼세요(/rewind, /clear)'], 429: ['사용 한도 초과', '한도가 풀릴 때까지 기다리세요'],
  500: ['서버 문제', RETRY], 502: ['서버 문제', RETRY], 503: ['서버 일시 중단', RETRY], 504: ['서버 응답 없음', RETRY], 529: ['서버 과부하', RETRY],
};
// Why a file could not be cleaned (src/mask.ts UNCLEAN_TEXT, src/binmeta.ts UncleanReason).
const UNCLEAN = {
  'unknown-format': '정리할 수 없는 형식', malformed: '파일 구조를 해석하지 못함', encrypted: '암호화된 PDF',
  packed: 'PDF의 메타데이터가 압축된 객체 안에 있음', unsupported: 'PDF 메타데이터의 인코딩을 덮어쓸 수 없음',
};
const UNCLEAN_EN = {
  'a format it cannot clean': 'unknown-format', 'a file structure it cannot parse': 'malformed', 'an encrypted PDF': 'encrypted',
  'PDF metadata inside a compressed object stream': 'packed', 'PDF metadata in an encoding it cannot overwrite': 'unsupported',
};
/** "(암호화된 PDF)" from the block reason's "(an encrypted PDF)", or nothing. */
const uncleanWhy = (rest) => {
  const k = UNCLEAN_EN[/^ \(([^)]*)\)/.exec(rest)?.[1]];
  return k ? `(${UNCLEAN[k]})` : '';
};
/** "(이메일, 비밀키)" from the block reason's " (EMAIL, SECRET)." (src/mask.ts checkInspections), or nothing. */
const kindsIn = (rest) => {
  const list = /^ \(([A-Z_, ]*)\)/.exec(rest)?.[1];
  return list ? `(${list.split(', ').map((k) => KIND_NAMES[k] ?? k).join(', ')})` : '';
};
const reasonText = (r) => {
  for (const [prefix, ko] of REASONS) if (r.startsWith(prefix)) return ko(r.slice(prefix.length));
  return [r];
};
/** Why a request did not go through, and what to do if anything: the recorded reason, else its status. */
function whyFailed(e) {
  if (e.reason) return reasonText(e.reason);
  const [why, fix] = HTTP_WHY[e.status] ?? [];
  return [why ? `${why}(HTTP ${e.status})` : `HTTP ${e.status}`, fix];
}

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('ko-KR');
const n = (v) => fmt.format(v);
const kindName = (k) => KIND_NAMES[k] ?? k;
/** '' (no final consonant), 'ㄹ' or 'o' (another one): picks 을/를, 은/는, (으)로 for a word. */
function finalOf(word) {
  const c = [...String(word).trim()].at(-1) ?? '';
  const h = c.charCodeAt(0) - 0xac00;
  if (h >= 0 && h < 11172) return h % 28 === 0 ? '' : h % 28 === 8 ? 'ㄹ' : 'o';
  if (/[178]/.test(c)) return 'ㄹ'; // 일 칠 팔
  if (/[036]/.test(c)) return 'o'; // 영 삼 육
  if (/[lL]/.test(c)) return 'ㄹ';
  if (/[mnMN]/.test(c)) return 'o';
  return '';
}
const eul = (w) => (finalOf(w) ? '을' : '를');
const eun = (w) => (finalOf(w) ? '은' : '는');
const SEE_VALUES = '실제 값 보기를 켜면';

let timer = 0;
let generation = 0;
let reveal = false;
let recentAll = false;
// Which requests the list shows: notable (something new, a file, a failure), problems, or all.
const RECENT_FILTERS = ['notable', 'problems', 'all'];
let recentFilter = RECENT_FILTERS.includes(sessionStorage.getItem('trustbutmask-recent')) ? sessionStorage.getItem('trustbutmask-recent') : 'notable';
const TABS = ['overview', 'values', 'settings', 'manage'];
let activeTab = TABS.includes(sessionStorage.getItem('trustbutmask-tab')) ? sessionStorage.getItem('trustbutmask-tab') : 'overview';
let search = ''; // the kinds' search, lowercased; can hold a value, so it goes with hideValues
let fileSearch = ''; // the same over the images/PDFs not sent
// The Claude Code session the kinds list is narrowed to (its id, as the proxy got it), '' for all.
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
let sessionFilter = SESSION_ID.test(sessionStorage.getItem('trustbutmask-session') ?? '') ? sessionStorage.getItem('trustbutmask-session') : '';
let sessionsAll = false; // every session, not only the last ones
let learnAll = false; // every file of the last scan, not only the first ones
let learning = false; // a scan the button started is running
const openKinds = new Set(); // kept across redraws
const allLabels = new Set(); // kinds showing every label
let last = null; // last snapshot, so hiding values can redraw at once
let locked = false; // no token or a wrong one: only the token note shows
let stale = ''; // status text while the proxy cannot be reached; the page then shows the last good poll
let noticeTimer = 0;
// What each part shows now: a part is redrawn only when its own data changes, so focus, a text
// selection or a click in one part survives polling while requests keep arriving in another.
let drawn = {};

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

/** Where learnCredentials reads (src/learn.ts CREDENTIAL_FILES), by folder or file, on one line. */
const CREDENTIAL_WHERE = '~/.aws · ~/.config/gh · ~/.npmrc · ~/.docker · ~/.netrc · ~/.pgpass · Git 자격증명';

function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}초`;
  if (s < 3600) return `${Math.floor(s / 60)}분`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`;
  return `${Math.floor(s / 86400)}일 ${Math.floor((s % 86400) / 3600)}시간`;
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
 * request's line), and there today's goes without "오늘" (the list is mostly today's).
 */
function when(iso, { seconds = false } = {}) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  const now = new Date();
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}${seconds ? `:${pad(d.getSeconds())}` : ''}`;
  if (sameDay(d, now)) return seconds ? time : `오늘 ${time}`;
  if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return `어제 ${time}`;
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

// --- summary numbers + alerts ---

/**
 * A card: the number, what it counts, and when from (or why there is no number). With go, a button
 * to what breaks the number down: a part of the 통계 tab, or the recent requests filtered.
 */
function statCard(label, value, sub, { tone = '', title = '', go = null } = {}) {
  const card = el(go ? 'button' : 'div', { class: `stat${tone ? ` ${tone}` : ''}${go ? ' go' : ''}`, title, ...(go && { type: 'button' }) },
    el('span', { class: 'stat-label', text: label }),
    el('span', { class: 'stat-num', text: value }),
    el('span', { class: 'stat-sub', text: sub }));
  if (go) card.addEventListener('click', go);
  return card;
}

/** Filters the recent requests (one of RECENT_FILTERS), kept for this tab. */
function setRecentFilter(f) {
  if (!f || f === recentFilter) return;
  recentFilter = f;
  recentAll = false;
  try {
    sessionStorage.setItem('trustbutmask-recent', f);
  } catch {
    // storage off: this page only
  }
  draw();
}

/** The recent requests under the cards, filtered; the focus goes to their heading, like toStats. */
function toRecent(f) {
  setRecentFilter(f);
  $('recent-title').focus({ preventScroll: true });
  $('recent-title').scrollIntoView({ block: 'start' });
}

/** Shows the 통계 tab at a part of it; the focus goes to its heading, as the card pressed is hidden now. */
function toStats(heading) {
  showTab('values');
  $(heading).focus({ preventScroll: true });
  if (heading === 'kinds-title') window.scrollTo(0, 0);
  else $(heading).scrollIntoView({ block: 'start' });
}

/**
 * The 기억한 값 card. Remembered values are masked by one regex with a size limit (vault.ts
 * MAX_REGEX); once it is full, a request bringing a new value is refused until values are
 * forgotten. The card says so from 80% on, before the first refusal.
 */
const ROOM_WARN = 0.8;
const ROOM_BAD = 0.95;
function vaultCard(p, go) {
  const kinds = `유형 ${n((p.vaultKinds ?? []).length)}개`;
  const share = p.vaultRoom?.max ? p.vaultRoom.used / p.vaultRoom.max : 0;
  if (share < ROOM_WARN) return statCard('기억한 값', n(p.vaultSize), kinds, { title: '같은 값은 늘 같은 자리표시자로 가립니다.', go });
  const pct = Math.min(100, Math.floor(share * 100));
  return statCard('기억한 값', n(p.vaultSize), `가리기 한도 ${pct}% 사용`, {
    tone: share >= ROOM_BAD ? 'bad' : 'warn',
    title: `기억한 값을 가리는 데 한도의 ${pct}%를 쓰고 있습니다.\n남은 만큼보다 새 값이 많이 든 요청은 막습니다.\n통계 탭의 가린 값에서 쓰지 않는 유형을 펼쳐 잊거나 관리 탭에서 모두 잊으면 다시 넉넉해집니다.`,
    go,
  });
}

function renderStats(p, report) {
  const since = p.activitySince ? `${when(p.activitySince)}부터` : '';
  const problems = p.blocked + p.upstreamErrors + p.restoreErrors;
  const toKinds = () => toStats('kinds-title');
  // Images/PDFs only once one came, like their part of the 통계 tab: the ones not sent, as masked
  // values count what did not go as it was.
  const held = p.heldFiles ?? [];
  let files = null;
  if (report?.files?.length || held.length) {
    const toFiles = () => toStats('files-title');
    const count = heldCount(report);
    const sent = (report?.files ?? []).filter((r) => !HELD_OUTCOMES.has(r.outcome)).reduce((t, r) => t + r.count, 0);
    const unchecked = report?.files?.find((r) => r.outcome === 'unchecked')?.count ?? 0;
    // Inspection off (inspectBinary, read at start): nothing is left out, and a 0 would read as checked.
    files = last.inspectMode === 'off' && !count && !held.length
      ? statCard('보내지 않은 이미지·PDF', '–', '글자 검사 꺼짐', { go: toFiles, title: `이미지·PDF 속 글자를 검사하지 않고 보냅니다. 보낸 파일은 ${n(sent)}개입니다.` })
      : report
      // Inspection on, yet some went unread (inspectFail "send"): the one thing here worse than a
      // file left out, so it takes the line under the number.
      ? statCard('보내지 않은 이미지·PDF', n(count), unchecked ? `검사 없이 보냄 ${n(unchecked)}` : `${when(report.since)}부터`, { tone: count || held.length || unchecked ? 'warn' : '', go: toFiles,
        title: `${dateTime(report.since)}부터 가릴 값이 보이거나 검사하지 못해 빼거나 막은 파일입니다. 보낸 파일은 ${n(sent)}개${unchecked ? `이고, 그중 ${n(unchecked)}개는 글자를 검사하지 못했는데 설정 "inspectFail"이 "send"여서 그대로 보냈습니다` : '입니다'}.` })
      : statCard('보내지 않은 이미지·PDF', '–', '메모리 전용이라 세지 않음', { tone: held.length ? 'warn' : '', go: toFiles });
  }
  $('stats').replaceChildren(
    report
      ? statCard('가린 횟수', n(report.total), `${when(report.since)}부터`, { title: `${dateTime(report.since)}부터`, go: toKinds })
      : statCard('가린 횟수', '–', '메모리 전용이라 세지 않음', { title: '메모리 전용으로 실행 중이라 자리표시자가 실행마다 바뀝니다. 기억한 값과 최근 요청은 보입니다.', go: toKinds }),
    vaultCard(p, toKinds),
    ...(files ? [files] : []),
    statCard('요청', n(p.requests), since, { go: () => toRecent('all') }),
    statCard('차단·오류', n(problems), since, { tone: problems ? 'bad' : '', go: () => toRecent('problems') }),
  );
}

// --- learning ahead (the button, startup, a settings save) ---

/** What a scan did with each value it found. In the explanation, a one-item array is shown as code. */
const LEARN_TILES = [
  ['added', '새로 기억', '처음 보는 비밀이라 기억했습니다. 이제부터 어디에 나와도 가립니다.'],
  ['known', '이미 기억', '대화에 나와서 이미 기억하고 있던 값입니다.'],
  ['onSight', '모양으로 알아봄', [['sk-ant-…'], ' 같은 키처럼 값만 봐도 알아보는 값입니다. 미리 기억할 필요가 없습니다.']],
  ['weak', '기억하지 않음', ['짧거나 흔하거나 설정처럼 생긴 값, 또는 이름이 ', ['PASSWORD'], '·', ['TOKEN'], '·', ['SECRET'], ' 같은 말로 끝나지 않는 항목의 값입니다. 미리 기억하면 어디서나 가려지므로 이런 값은 대화에 문맥과 함께 나올 때만 가립니다.']],
];

/** Folded details that stay open across redraws (the settings card and the scan result are redrawn often). */
const openFolds = new Set();
function fold(id, summary, ...children) {
  const d = el('details', { class: 'fold' }, el('summary', {}, summary), ...children);
  d.open = openFolds.has(id);
  d.addEventListener('toggle', () => (d.open ? openFolds.add(id) : openFolds.delete(id)));
  return d;
}
const SKIPPED = { big: '1MB 넘음', binary: '바이너리', unreadable: '읽지 못함', limit: '파일 500개 한도 넘음' };
const LEARN_ROWS = 15; // files shown before "모두 보기"

/** Files with something to say first: new, left out, already known, then skipped and empty ones. */
function learnRank(f) {
  if (f.skipped) return f.skipped === 'unreadable' ? 3 : 4;
  if (f.added) return 0;
  if (f.weak) return 1;
  return f.known || f.onSight ? 2 : 5;
}

const addedTotal = (added) => Object.values(added).reduce((a, b) => a + b, 0);
const addedText = (added) => Object.entries(added).map(([k, c]) => `${kindName(k)} ${n(c)}개`).join(', ');

/** One file: a small badge per outcome, or why it was not read. */
function fileOutcome(f) {
  if (f.skipped) return [el('span', { class: `outcome skipped ${f.skipped}`, text: `건너뜀 · ${SKIPPED[f.skipped] ?? f.skipped}` })];
  const badges = LEARN_TILES.filter(([k]) => f[k]).map(([k, label]) => el('span', { class: `outcome ${k}`, text: `${label} ${n(f[k])}` }));
  return badges.length ? badges : [el('span', { class: 'outcome none', text: '비밀 없음' })];
}

// The scan's button and result live in the settings card (renderSettings places them), under the
// two source switches. Kept outside it: the poll paints the result while the card is closed,
// and the card's body is thrown away on close.
const learnedBox = el('div', { id: 'learned', class: 'learn-card' });
const LEARN_NOW = '지금 읽기';
const learnButton = el('button', { type: 'button', id: 'learn-now', class: 'small', text: LEARN_NOW });

/** What the last scan did (nothing before one: the settings say what the button does). File paths only with values. */
function renderLearned(l) {
  const body = learnedBox;
  if (!l) {
    body.replaceChildren();
    return;
  }
  const values = { ...l, added: addedTotal(l.added) };
  const at = `${when(l.at)}에 읽음`;
  if (!l.files && !l.skippedFiles) {
    // Zeros would read like a result; say why nothing was read instead.
    body.replaceChildren(el('div', { class: 'learn-summary' }, el('p', { class: 'learn-meta muted', text: at }),
      el('p', { class: 'learn-empty' }, '읽은 파일이 없습니다.',
        // One sentence per source that was asked for, so none is left unexplained.
        ...(l.projects !== undefined ? [' 프로젝트에 ', code('.env'), '가 없거나, 프로젝트 목록(', code('~/.claude.json'), ')을 찾지 못했습니다.'] : []),
        ...(l.credentials !== undefined ? [' 자격증명 파일을 찾지 못했습니다.'] : []),
        ...(l.patterns ? [' 설정의 ', code('learn'), ' 경로에 맞는 파일이 없습니다.'] : []))));
    return;
  }
  // One sentence on what matters, values newly remembered; every other outcome is folded below.
  // Skipped files are not among the files read: named as files of their own, after the rest.
  const skipped = l.skippedFiles ? ` 파일 ${n(l.skippedFiles)}개는 건너뛰었습니다.` : '';
  const line = el('p', { class: 'learn-line' }, ...(values.added
    ? [`${when(l.at)}에 파일 ${n(l.files)}개를 읽어 `, el('strong', { class: 'learn-added', text: addedText(l.added) }), `를 새로 기억했습니다.${skipped}`]
    : l.files
      ? [`${when(l.at)}에 파일 ${n(l.files)}개를 읽었습니다. 새로 기억한 값은 없습니다.${skipped}`]
      : [`${when(l.at)}에 읽은 파일이 없습니다.${skipped}`]));
  const sources = [l.projects !== undefined && `프로젝트 ${n(l.projects)}개`, l.credentials !== undefined && `자격증명 파일 ${n(l.credentials)}개`].filter(Boolean);
  const explain = el('dl', { class: 'learn-explain' }, ...LEARN_TILES.flatMap(([k, label, why]) => [
    el('dt', { text: `${label} ${n(values[k])}` }), el('dd', {}, ...[why].flat(1).map((p) => (Array.isArray(p) ? code(p[0]) : p)))]));
  let files;
  // reveal && !l.read: redrawn without values, e.g. the fetch after turning values on failed.
  if (!reveal || !l.read) files = el('p', { class: 'learn-files-note muted', text: reveal ? '불러오는 중…' : `${SEE_VALUES} 읽은 파일과 파일별 결과가 보입니다.` });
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
      more = el('button', { type: 'button', class: 'link learn-more', text: learnAll ? '접기' : `${n(sorted.length)}개 모두 보기` });
      more.addEventListener('click', () => {
        learnAll = !learnAll;
        renderLearned(last.learned);
      });
    }
    files = el('div', {}, list, more);
  }
  body.replaceChildren(el('div', { class: 'learn-summary' }, line,
    fold('learn-detail', '자세히', sources.length ? el('p', { class: 'learn-meta muted', text: `읽은 곳: ${sources.join(' · ')}` }) : null, explain, files)));
}

/** Changes with every new failure, also one that turns an older request into a restore error,
 * and with a cleared list. A restart keeps it: the counts are saved (a memory-only run starts
 * them over, and its start then changes activitySince). */
const badKey = (p) => [p.activitySince, p.blocked, p.upstreamErrors, p.restoreErrors].join('|');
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
  const b = el('button', { type: 'button', class: 'close', 'aria-label': '닫기', text: '×', title });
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

const WEAK_TEXT = {
  allow: (c) => `가리지 않을 값 ${n(c)}개`,
  inspectBinary: () => '이미지·PDF를 글자 검사 없이 보냄',
  inspectFail: () => '검사하지 못한 이미지·PDF도 보냄',
};

// src/dashboard.ts PendingKey, by name only: the overview carries no entry.
const PENDING_TEXT = {
  dictionary: '가릴 단어', domains: '가릴 도메인', allow: '가리지 않을 값', allowBinary: '이미지·PDF 보내기',
  binaryCleanFail: '메타데이터를 빼지 못한 파일', learnCredentials: '자격증명 파일 미리 기억', learnProjects: '프로젝트 .env 미리 기억',
  team: '공용 설정 파일',
};

/** The config file edited by hand and not applied yet: on 개요 only, by setting name (no entry). */
function pendingAlert({ shared, weaker, weakText, lines, buttons }) {
  // Masking as much as now or more: worth a look, not a warning.
  return el('div', { class: `alert ${weaker || weakText ? 'warn' : 'info'}` },
    // Only a shared file changed (a teammate's update, say): not a hand edit of one's own file.
    el('strong', { text: shared ? '공용 설정 파일이 바뀌었고 아직 적용되지 않았습니다.' : '설정 파일이 직접 수정되었고 아직 적용되지 않았습니다.' }),
    // A line each: sentences, not fragments to join with ' · '.
    ...lines.map((t) => el('span', { class: 'alert-detail', text: t })),
    weaker && el('span', { class: 'alert-detail', text: '적용하면 일부 내용이 가려지지 않고 Anthropic으로 나갈 수 있습니다.' }),
    weakText && el('span', { class: 'alert-detail', text: `지금도 일부 내용이 가려지지 않고 나갈 수 있습니다(${weakText}).` }),
    weaker && !shared && el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 파일(config.json)을 확인하세요.' }),
    el('span', {}, ...buttons));
}

const weakTextOf = (weak) => (weak?.items.length ? weak.items.map((w) => WEAK_TEXT[w.key]?.(w.count) ?? w.key).join(', ') : '');

/** From an overview warning about the port or the API address to the 관리 tab's rows for them. */
function toManage() {
  const go = el('button', { type: 'button', class: 'link', text: '관리 탭에서 보기' });
  go.addEventListener('click', () => showTab('manage', true));
  return go;
}

/** Only what needs a look, worst first. Nothing to show, nothing on screen. */
function renderAlerts(p, report) {
  const box = $('alerts');
  box.replaceChildren();
  // Disconnected (src/switch.ts): first, and never closed while it lasts. Nothing below counts what
  // went out meanwhile: new sessions do not come through here.
  const sw = last.onOff;
  if (sw && (sw.state === 'off' || sw.state === 'mixed')) {
    const on = el('button', { type: 'button', class: 'small', text: '연결' });
    on.addEventListener('click', () => flipSwitch(true));
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: sw.state === 'off' ? '프록시 연결이 끊겨 있습니다.' : '일부 프로필에서 프록시 연결이 끊겨 있습니다.' }),
      el('span', { class: 'alert-detail', text: `${sw.state === 'mixed' ? '끊어 둔 프로필에서 ' : ''}새로 여는 Claude Code 세션은 TrustButMask를 거치지 않고 가리지 않은 채 Anthropic에 바로 보냅니다${sw.since ? ` · ${when(sw.since)}부터` : ''} · 그동안 보낸 것은 여기 기록되지 않습니다${sw.skipped.length ? ' · 연결하지 못하는 파일은 관리 탭에 있습니다' : ''}` }),
      el('span', {}, on)));
  }
  // Never closed by itself: it goes when the user says the keys were replaced (clearExposed).
  const exposed = report?.exposed ?? [];
  if (exposed.length) {
    const clear = el('button', { type: 'button', class: 'small', text: '교체했으니 목록 초기화' });
    clear.addEventListener('click', clearExposed);
    // A value forgotten one by one stays listed (its key may still need replacing): said so, values shown or not.
    const shown = (r) => (r.missing ? ' 잊은 값(기억에 없음)' : reveal && r.value !== undefined ? ` ${r.value}` : r.length !== undefined ? ` ${hiddenPart(r)} · ${r.length}자` : '');
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: `이미 Anthropic으로 나간 비밀 ${n(exposed.length)}개. 키를 교체하세요.` }),
      fold('exposed-why', '나간 까닭', el('p', { class: 'alert-detail', text: `처음 나갈 때는 앞뒤 문맥이 없어 비밀로 알아보지 못했다가 나중에 기억한 값입니다. 이렇게 나간 것 중 일부만 여기 보입니다.${reveal ? '' : ` ${SEE_VALUES} 전체 값이 보입니다.`}` })),
      el('span', { class: 'chips' }, ...exposed.map((r) => el('code', { text: `${bare(r.label)}${shown(r)}`, title: `처음 본 때 ${dateTime(r.at)}` }))),
      el('span', {}, clear)));
  }
  const problems = p.blocked + p.upstreamErrors + p.restoreErrors;
  const lastBad = p.recent.find(isBad);
  if (problems && dismissed.bad !== badKey(p)) {
    const parts = [[OUTCOMES.blocked, p.blocked], [OUTCOMES.upstream_error, p.upstreamErrors], [OUTCOMES.restore_error, p.restoreErrors]].filter(([, c]) => c);
    // The why only: what to do is on the request's red line below, where the button leads.
    let see = null;
    if (lastBad) {
      see = el('button', { type: 'button', class: 'link', text: '최근 요청에서 보기' });
      see.addEventListener('click', () => {
        const row = $('recent').querySelector('li.bad');
        row?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    box.append(el('div', { class: 'alert bad' }, closer('bad', badKey(p), '새 차단·오류가 생기면 다시 보입니다. 기록은 그대로 둡니다.'),
      el('strong', { text: parts.map(([k, c]) => `${k} ${n(c)}건`).join(', '), title: p.activitySince ? `${dateTime(p.activitySince)}부터` : '' }),
      lastBad && el('span', { class: 'alert-detail', text: `마지막: ${clock(lastBad.time)} ${OUTCOMES[lastBad.outcome] ?? lastBad.outcome}: ${whyFailed(lastBad)[0]}` }),
      see && el('span', {}, see)));
  }
  const l = last.learned;
  if (l?.missingCount) {
    const detail = reveal && l.missing
      ? el('span', { class: 'chips' }, ...l.missing.map((m) => el('code', { text: m })))
      : el('span', { class: 'alert-detail', text: `${n(l.missingCount)}개 · ${reveal ? '불러오는 중…' : `${SEE_VALUES} 경로가 보입니다`}` });
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, '설정 파일의 ', code('learn'), ' 경로 중 파일이 없는 것이 있습니다.'), detail));
  }
  if (l?.truncated) {
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, '설정 파일의 ', code('learn'), ' 패턴이 너무 넓어 끝까지 훑지 못했습니다.'),
      el('span', { class: 'alert-detail' }, code('~/**'), ' 대신 비밀이 모인 파일이나 폴더를 직접 적으세요.')));
  }
  // Entries no hit came from are marked on the settings card instead (markUnused): most terms of a
  // dictionary never come up, so a warning here would stand all the time.
  // No button: the API address is changed in the config file and a restart only (it gets the Claude
  // credentials, and anything holding the dashboard token could press one).
  if (last.upstream && last.upstream !== DEFAULT_UPSTREAM) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '기본이 아닌 API 주소로 보내고 있습니다.' }),
      el('span', { class: 'alert-detail', text: `${last.upstream} · Claude 로그인 정보도 이 주소로 갑니다` }),
      el('span', { class: 'alert-detail' }, '직접 바꾼 게 아니면 설정 파일(config.json)의 ', code('upstream'), '을 빼고 프록시를 다시 시작하세요.'),
      el('span', {}, toManage())));
  }
  // The config file, one warning for both stages. Edited by hand and not applied yet
  // (src/dashboard.ts pendingChange): which settings, by name, and whether applying it masks less;
  // the entries go in the question of 파일 내용 적용 (applyFileEdits). Applied (a restart, say) and masking less than a fresh install
  // (weakenedSettings): closable. The proxy keeps what was closed (and carries it over a save from
  // this page), so it comes back when an entry changes otherwise.
  const weak = last.weakened;
  const pend = last.pendingFile;
  const weakText = weakTextOf(weak);
  if (pend?.upstream) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '설정 파일의 API 주소가 바뀌었습니다. 프록시를 다시 시작하면 적용됩니다.' }),
      el('span', { class: 'alert-detail', text: `${pend.upstream} · 다시 시작하면 요청과 Claude 로그인 정보가 이 주소로 갑니다` }),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 다시 시작하기 전에 설정 파일(config.json)을 되돌리세요.' }),
      el('span', {}, toManage())));
  }
  // The port the next start takes (proxy.ts pendingFile). Installed, ANTHROPIC_BASE_URL still names
  // the running one: a restart alone, a reboot too, fails every request (or sends them, unmasked, to
  // whatever listens on the old port), until the install script is run again.
  if (pend?.port) {
    const installed = Boolean(last.onOff?.installed);
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: installed ? '설정 파일의 포트가 바뀌었습니다. 설치 스크립트를 다시 실행해야 적용됩니다.' : '설정 파일의 포트가 바뀌었습니다. 프록시를 다시 시작하면 적용됩니다.' }),
      installed
        ? el('span', { class: 'alert-detail', text: `127.0.0.1:${pend.port} · 그 전에 프록시만 다시 시작되면(상시 실행이면 컴퓨터를 다시 켤 때도) Claude Code가 옛 포트로 보내 요청이 모두 실패합니다` })
        : el('span', { class: 'alert-detail' }, `127.0.0.1:${pend.port} · 다시 시작한 뒤 Claude Code의 `, code('ANTHROPIC_BASE_URL'), '도 이 포트로 바꾸세요'),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 파일(config.json)을 되돌리세요.' }),
      el('span', {}, toManage())));
  }
  if (pend?.changed.length) {
    const apply = el('button', { type: 'button', class: 'small', text: '파일 내용 적용' });
    apply.addEventListener('click', applyFileEdits);
    const go = el('button', { type: 'button', class: 'link', text: '설정 탭에서 보기' });
    go.addEventListener('click', () => showTab('settings', true));
    box.append(pendingAlert({ shared: pend.changed.every((k) => k === 'team'), weaker: pend.weaker, weakText,
      lines: [`바뀐 것: ${pend.changed.map((k) => PENDING_TEXT[k] ?? k).join(', ')}`], buttons: [apply, ' ', go] }));
  } else if (weakText) {
    const close = el('button', { type: 'button', class: 'close', 'aria-label': '닫기', text: '×', title: '설정 파일을 직접 고쳐 이 설정이 바뀌면 다시 보입니다.' });
    close.addEventListener('click', () => ackWeakened(weak.digest));
    box.append(el('div', { class: 'alert warn' }, close,
      el('strong', { text: '일부 내용이 가려지지 않고 Anthropic으로 나갈 수 있습니다.' }),
      el('span', { class: 'alert-detail', text: weakText }),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 파일(config.json)을 확인하세요.' })));
  }
  // Updated (or the code edited) without a restart: fixes on disk, security ones too, do not apply yet.
  if (last.restart) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '업데이트한 코드가 아직 적용되지 않았습니다.' }),
      el('span', { class: 'alert-detail', text: `실행 중 ${last.restart.running} · 디스크 ${last.restart.disk} · 운영 문서의 "프록시 다시 시작·멈추기"대로 다시 시작하세요` })));
  }
  // The inspector not set up: every image and PDF is left out (or blocked, or sent unread) without
  // a word anywhere else until one is attached. Goes once it reads a file.
  if (last.inspector) {
    const { problem, files } = last.inspector;
    const what = { strip: '빼고 보냅니다', block: '담은 요청을 막습니다', send: '검사 없이 보냅니다' }[files] ?? '빼고 보냅니다';
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: problem === 'models-missing'
        ? `OCR 모델이 없어 이미지·PDF를 ${what}.`
        : `글자 검사 프로그램이 없어 이미지·PDF를 ${what}.` }),
      el('span', { class: 'alert-detail' }, '터미널에서 ', code('npm run inspector-setup'), `을 ${problem === 'models-missing' ? '다시 ' : ''}실행하세요. 프록시는 다시 시작하지 않아도 됩니다.`),
      problem === 'models-missing' ? null : fold('inspector-off', '검사 없이 보내려면',
        el('p', { class: 'alert-detail' }, '설정 파일에 ', code('"inspectBinary": "off"'), '와 ', code('"allowBinary": true'), '를 넣으세요.'))));
  }
  // No key store (src/keystore.ts NoKeyStore): memory-only though nobody chose it (TRUSTBUTMASK_VAULT=memory
  // says nothing). Fixed for the run: goes after the store is there and the proxy restarted.
  if (last.keyStore) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: last.keyStore === 'secret-tool'
        ? '키 저장소 명령(secret-tool)이 없어 기억한 값을 메모리에만 둡니다.'
        : '키 저장소가 없어 기억한 값을 메모리에만 둡니다.' }),
      el('span', { class: 'alert-detail', text: '프록시를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다.' }),
      last.keyStore === 'secret-tool'
        ? el('span', { class: 'alert-detail' }, '데스크톱에 로그인해 쓰면 ', code('libsecret-tools'), ' 패키지와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 운영 문서의 "프록시 다시 시작·멈추기"대로 다시 시작하세요. 서버·SSH면 운영 문서의 "키 보관 위치"대로 키를 파일에 두세요.')
        : el('span', { class: 'alert-detail', text: '키를 파일에 두거나 이 알림을 끄는 법은 운영 문서의 "키 보관 위치"에 있습니다.' })));
  }
  // Images and PDFs sent unchecked: a setting the user turned on, said on each request's row and
  // counted in their own part (renderFiles), not here.
}

// --- kinds ---

/** The whole value while values show, else its part and length (report.ts partOf). */
function valueOf(r) {
  if (r.missing) return el('span', { class: 'value muted', text: '잊은 값(기억에 없음)' });
  if (reveal && r.value !== undefined) return el('span', { class: 'value mono', text: r.value });
  if (r.length !== undefined) {
    return el('span', { class: 'value muted', title: reveal ? '불러오는 중…' : `${r.hint ? '일부만' : '글자 수만'} 보입니다. ${SEE_VALUES} 전체 값이 보입니다.` },
      el('span', { class: 'mono', text: hiddenPart(r) }), ` · ${r.length}자`);
  }
  // Not a run of dots: that would read as a value of that many characters.
  return el('span', { class: 'value muted', text: reveal ? '불러오는 중…' : '숨김' });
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

/** truncated: the top list stopped before every label (TOP_ALL), so a kind may show fewer than it has. */
function kindPanel(k, report, truncated) {
  const panel = el('div', { class: 'panel' });
  if (!report) {
    panel.append(el('p', { class: 'muted small', text: '메모리 전용으로 실행 중이라 자리표시자별 횟수를 기록하지 않습니다.' }));
  } else if (k.labels.length) {
    // A search shows every label it matched: the matches are what was asked for.
    const shown = allLabels.has(k.kind) || k.matched ? k.labels : k.labels.slice(0, LABELS_FEW);
    // Only while values show: the button is for a value seen to be wrong. The page sends the label
    // alone (api/unmask); the proxy decides between taking a term or domain out and putting the
    // value into allow.
    const one = (r) => {
      if (!reveal || k.kind === 'LITERAL') return null;
      const b = el('button', { type: 'button', class: 'small', text: '가리지 않기', title: UNMASK_TIPS[k.kind] ?? '가리지 않을 값에 넣습니다. 앞으로 이 값은 그대로 보냅니다.' });
      // Not before the whole value came (the question names it), nor for one forgotten: the button
      // keeps its room unseen, so the count and placeholder line up with the rows around it.
      if (r.missing || r.value === undefined) {
        b.disabled = true;
        b.tabIndex = -1;
        return el('span', { class: 'row-actions room-only', 'aria-hidden': 'true' }, b);
      }
      b.addEventListener('click', () => unmaskOne(r, k.kind));
      return el('span', { class: 'row-actions' }, b);
    };
    panel.append(el('ul', { class: 'labels' }, ...shown.map((r) =>
      el('li', { 'data-key': `label:${r.label}` }, valueOf(r), el('span', { class: 'num muted', text: `${n(r.count)}번` }), el('span', { class: 'mono label muted small', text: bare(r.label), title: '이 값 대신 보내는 자리표시자입니다. 훅이 막은 도구 입력이나 보낸 본문에서 본 자리표시자를 찾을 때 씁니다.' }), one(r)))));
    if (k.labels.length > LABELS_FEW && !k.matched) {
      const more = el('button', { type: 'button', class: 'link', 'data-key': 'more', text: allLabels.has(k.kind) ? '접기' : `${n(k.labels.length - LABELS_FEW)}개 더 보기` });
      more.addEventListener('click', () => {
        allLabels.has(k.kind) ? allLabels.delete(k.kind) : allLabels.add(k.kind);
        draw(true);
      });
      panel.append(more);
    }
    if (truncated) panel.append(el('p', { class: 'muted small', text: `자리표시자가 많아 전체 ${n(report.distinct)}개 중 횟수 상위 ${n(TOP_ALL)}개만 보입니다.` }));
  } else if (k.hits) {
    panel.append(el('p', { class: 'muted small', text: `이 유형의 자리표시자는 횟수 상위 ${n(TOP_ALL)}개에 들지 않았습니다.` }));
  } else {
    panel.append(el('p', { class: 'muted small', text: '통계를 세기 시작한 뒤로 걸린 적이 없습니다.' }));
  }
  const hint = (report && k.labels.length && fixHint(k)) || (k.kept ? '유형을 통째로 잊습니다.' : '');
  if (k.kept) {
    const btn = el('button', { type: 'button', class: 'danger', 'data-key': 'forget', text: `${kindName(k.kind)} ${n(k.kept)}개 잊기` });
    btn.addEventListener('click', () => forget(k.kind, k.kept, k.hits));
    panel.append(el('div', { class: 'forget' }, el('span', { class: 'muted small', text: hint }), btn));
  } else if (hint) {
    panel.append(el('p', { class: 'muted small', text: hint }));
  }
  return panel;
}

// Values from the settings' own lists: the button takes the entry out (src/proxy.ts unmask).
const UNMASK_TIPS = {
  DICT: '이 값을 찾은 가릴 단어 항목을 설정에서 뺍니다.',
  DOMAIN: '이 도메인을 가릴 도메인에서 뺍니다.',
};

/** What to do about a value masked by mistake, for a kind's panel. */
function fixHint(k) {
  if (k.kind === 'LITERAL') return '';
  if (!reveal) return '잘못 가려진 값이 있으면 실제 값 보기를 켜고 위 목록에서 가리지 않기를 누르세요.';
  if (k.labels.every((r) => r.missing)) return ''; // every one forgotten: no button to point at
  if (k.kind === 'DICT') return '가릴 단어로 찾은 값입니다. 가리지 않기를 누르면 그 값을 찾은 항목을 설정에서 뺍니다.';
  if (k.kind === 'DOMAIN') return '가릴 도메인으로 찾은 값입니다. 가리지 않기를 누르면 그 도메인을 설정에서 뺍니다.';
  return '잘못 가려진 값은 가리지 않기를 누르세요.';
}

/** A label row a search (q) finds: by its label, or by the value shown (whole while values show, else its part). */
function matches(r, q = search) {
  if (r.label && bare(r.label).toLowerCase().includes(q)) return true;
  return [reveal && r.value, r.hint].some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}

/**
 * One row per kind: hits from the stats, remembered values from the vault, labels from the top list.
 * sess: one session's counts (snapshot sessionReport), which then stand for the report's, and only
 * the kinds that session masked show.
 */
function renderKinds(p, all, sess) {
  const report = sess ?? all;
  const since = $('kinds-since');
  // A session's share of the whole beside its start: what the box narrowed, in numbers.
  const share = sess && all ? ` · ${n(sess.total)}번 · 전체 ${n(all.total)}번` : '';
  since.textContent = report?.since ? `${sess ? '이 세션 ' : ''}${when(report.since)}부터${share}` : '';
  since.title = report?.since ? `${dateTime(report.since)}부터` : '';
  const box = $('kinds');
  box.replaceChildren();
  const rows = new Map();
  const row = (kind) => rows.get(kind) ?? rows.set(kind, { kind, hits: 0, kept: 0, labels: [] }).get(kind);
  for (const k of report?.byKind ?? []) row(k.kind).hits = k.count;
  for (const k of p.vaultKinds ?? []) if (!sess || rows.has(k.kind)) row(k.kind).kept = k.count;
  for (const r of report?.top ?? []) row(r.kind).labels.push(r);
  let list = [...rows.values()].sort((a, b) => b.hits - a.hits || b.kept - a.kept);
  if (!list.length) return box.append(el('p', { class: 'empty', text: sess ? '이 세션에서 가린 값이 없습니다.' : '아직 가린 값이 없습니다.' }));
  if (search) {
    // A kind whose name matches keeps all its labels; otherwise only the labels that match, and
    // kinds with none go. Whole values are searched only while they show.
    list = list.flatMap((k) => {
      if (kindName(k.kind).toLowerCase().includes(search) || k.kind.toLowerCase().includes(search)) return [k];
      const labels = k.labels.filter((r) => matches(r));
      return labels.length ? [{ ...k, labels, matched: true }] : [];
    });
    if (!list.length) {
      return box.append(el('p', { class: 'empty', text: reveal ? '찾는 자리표시자·유형·값이 없습니다.' : `찾는 자리표시자·유형·값이 없습니다. ${SEE_VALUES} 전체 값으로 찾습니다.` }));
    }
  }

  const max = Math.max(1, ...list.map((r) => r.hits));
  const truncated = report ? report.top.length < report.distinct : false;
  for (const k of list) {
    const bar = el('span', { class: 'bar' });
    bar.style.width = `${(k.hits / max) * 100}%`;
    bar.hidden = !k.hits;
    const d = el('details', { class: 'kind', 'data-key': `kind:${k.kind}` },
      el('summary', {},
        el('span', { class: 'kind-name' },
          el('span', { class: 'kind-label', text: kindName(k.kind), title: k.kind }),
          k.kept ? el('span', { class: 'badge', text: `${n(k.kept)}개 기억`, title: `기억한 값 ${n(k.kept)}개 · 같은 값은 늘 같은 자리표시자로 가립니다` }) : null),
        el('span', { class: report ? 'track' : 'track none' }, bar),
        el('span', { class: 'kind-hits', text: report ? `${n(k.hits)}번 가림` : '' })),
      kindPanel(k, report, truncated));
    d.open = Boolean(k.matched) || openKinds.has(k.kind);
    // Opened by a search: not remembered as opened by hand.
    if (!k.matched) d.addEventListener('toggle', () => (d.open ? openKinds.add(k.kind) : openKinds.delete(k.kind)));
    box.append(d);
  }
}

const SESSIONS_FEW = 5;

/** A session's name on the page: its folder and title (src/sessions.ts), or the start of its id when Claude Code's file is gone. */
function sessionName(s) {
  const id = s.id.slice(0, 8);
  return { folder: s.cwd ?? `세션 ${id}`, title: s.title ?? (s.cwd ? `세션 ${id}` : '') };
}

/**
 * A folder short enough for the narrow session list beside the box: its last part, or for a git
 * worktree under .claude/worktrees the repository and the worktree's name (the last part alone, the
 * worktree's name, would not say which repository). The whole path stays in the row's tooltip.
 */
function shortFolder(folder) {
  const wt = folder.match(/^.*\/([^/]+)\/\.claude\/worktrees\/([^/]+)\/?$/);
  if (wt) return `${wt[1]} › ${wt[2]}`;
  const parts = folder.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : folder;
}

/**
 * The box around what the session list narrows (the masked values, images/PDFs, names/addresses),
 * named by what is chosen: grey for 모든 세션, the accent for one session, so the list reads as what
 * picks and the box as what was picked either way. On a wide screen the list goes left of the box
 * (app.css, the panel's has-sessions); on a narrow one a chosen session also gets the bar under the
 * header (it stays down the whole tab). No sessions to list: neither, the tab as one column.
 */
function renderScope(sessions, since) {
  const listed = (sessions ?? []).length > 0;
  // Not in the list (no stats to list sessions by): still said, by its id, so it can be cleared.
  const s = sessionFilter ? ((sessions ?? []).find((x) => x.id === sessionFilter) ?? { id: sessionFilter }) : undefined;
  $('panel-values').classList.toggle('has-sessions', listed);
  $('session-bar').hidden = !s;
  const scope = $('session-scope');
  scope.classList.toggle('on', listed || Boolean(s));
  scope.classList.toggle('all', !s);
  const tag = $('session-scope-tag');
  tag.hidden = !listed && !s;
  if (!s) {
    tag.textContent = `모든 세션${since ? ` · ${when(since)}부터` : ''}`;
    tag.title = since ? `세션을 고르지 않았습니다. ${dateTime(since)}부터 모든 세션의 기록입니다.` : '';
    return;
  }
  const { folder, title } = sessionName(s);
  $('session-bar-name').textContent = `세션으로 거르는 중: ${folder}`;
  $('session-bar-name').title = folder;
  $('session-bar-title').textContent = title;
  $('session-bar-title').title = title;
  tag.textContent = `이 세션: ${title ? `${folder} · ${title}` : folder}`;
  tag.title = tag.textContent;
}

function setSessionFilter(id) {
  sessionFilter = id;
  id ? sessionStorage.setItem('trustbutmask-session', id) : sessionStorage.removeItem('trustbutmask-session');
  refresh();
}

/**
 * The Claude Code sessions that masked something, had a file held or a candidate found, last first
 * (snapshot sessions). Pressing one narrows the box (renderScope) to it; pressing it again, or
 * 모든 세션, widens it back. total: the whole count, beside 모든 세션.
 */
function renderSessions(sessions, total) {
  const section = $('sessions-section');
  const list = sessions ?? [];
  section.hidden = !list.length;
  $('kinds-head').classList.toggle('first', !list.length);
  const box = $('sessions');
  box.replaceChildren();
  const more = $('sessions-more');
  more.hidden = true;
  if (!list.length) return;
  // The chosen one shows even when further down than the first few.
  const shown = sessionsAll ? list : list.filter((s, i) => i < SESSIONS_FEW || s.id === sessionFilter);
  const max = Math.max(1, ...list.map((s) => s.total));
  const item = (label, sub, count, pressed, onClick, key, width) => {
    const bar = el('span', { class: 'bar' });
    bar.style.width = `${width * 100}%`;
    bar.hidden = !width;
    const b = el('button', { type: 'button', class: 'session', 'aria-pressed': String(pressed) },
      el('span', { class: 'session-name' }, label, sub),
      el('span', { class: 'track' }, bar),
      el('span', { class: 'kind-hits' }, count));
    b.addEventListener('click', onClick);
    return el('li', { 'data-key': key }, b);
  };
  // 모든 세션: not a session but what shows with none chosen, with the whole count beside it.
  const allSub = el('span', { class: 'muted small session-title', text: `세션 ${n(list.length)}개` });
  box.append(item(el('span', { class: 'kind-label', text: '모든 세션' }), allSub, total ? `${n(total)}번` : '', !sessionFilter, () => setSessionFilter(''), 'session:all', 0));
  for (const s of shown) {
    const { folder, title } = sessionName(s);
    const times = s.first === s.last || when(s.first) === when(s.last) ? when(s.last) : `${when(s.first)} ~ ${when(s.last)}`;
    // The folder and the times on one line, the title on a line of its own: it is the longest, and
    // what tells two sessions in one folder apart. Cut short only past the row's width (whole on hover).
    // Beside the box (app.css, a wide screen) the list is narrow: the folder's short form instead of
    // the whole path, then the title, then the times, each on a line of its own.
    const tip = `${folder}${title ? `\n${title}` : ''}\n세션 ID ${s.id}`;
    const label = el('span', { class: 'session-head' },
      el('span', { class: 'kind-label mono session-path', text: folder, title: tip }),
      el('span', { class: 'kind-label mono session-folder', text: shortFolder(folder), title: tip }),
      el('span', { class: 'muted small session-time', text: times, title: `${dateTime(s.first)} ~ ${dateTime(s.last)}` }));
    const sub = title ? el('span', { class: 'muted small session-title', text: title, title }) : null;
    const on = s.id === sessionFilter;
    // No hits: only a file held, or a candidate found (stats.ts: a held file, or HitStats.touch). The
    // placeholder count drops beside the box (too narrow), kept in the tooltip.
    const count = s.total
      ? el('span', { title: `자리표시자 ${n(s.distinct)}개` }, `${n(s.total)}번`, el('span', { class: 'session-distinct', text: ` · ${n(s.distinct)}개` }))
      : '가린 값 없음';
    box.append(item(label, sub, count, on, () => setSessionFilter(on ? '' : s.id), `session:${s.id}`, s.total / max));
  }
  if (sessionsAll ? list.length > SESSIONS_FEW : list.length > shown.length) {
    more.hidden = false;
    more.textContent = sessionsAll ? '접기' : `${n(list.length - shown.length)}개 더 보기`;
  }
}

// --- images/PDFs ---
// What inspection kept from going since the stats started (report.ts FileRow), laid out like the
// masked values: a row per kind a file's text showed or per reason it could not be read, opening
// onto the files this run kept back for it. Files that went are not counted here (the overview card
// counts the ones that did not); their text is never masked, so this part stays apart from the
// masked values.

/** The outcomes that keep a file from going. */
const HELD_OUTCOMES = new Set(['shown', 'unread', 'blocked']);
/** Why a file's text could not be read (inspect.ts InspectFailure), short. */
const FILE_FAILURES = {
  unavailable: '검사 프로그램 없음', pending: '검사 중', timeout: '시간 초과', 'too-slow': '시간 초과', crashed: '검사 프로그램 멈춤',
  'bad-request': '받지 못함', 'unsupported-type': '읽을 수 없는 형식', unreadable: '열지 못함', 'too-large': '너무 큰 이미지·PDF',
  animated: '움직이는 이미지', encrypted: '암호화된 PDF', 'too-many-pages': '쪽수 초과', attachment: '읽을 수 없는 첨부 파일', 'models-missing': 'OCR 모델 없음', internal: '검사 프로그램 오류',
};

/** What to do about a file inspection could not read, where there is something to do. */
const FILE_FIXES = {
  unavailable: '검사 프로그램을 설치하세요: npm run inspector-setup',
  'models-missing': 'OCR 모델을 다시 받으세요: npm run inspector-setup',
  pending: '다음 요청에서 다시 검사합니다.', timeout: '다음 요청에서 다시 검사합니다.', crashed: '다음 요청에서 다시 검사합니다.', internal: '다음 요청에서 다시 검사합니다.',
};
const openFileRows = new Set(); // kept across redraws, like openKinds

/** How many files inspection kept from going since the stats started. */
const heldCount = (report) => (report?.files ?? []).filter((r) => HELD_OUTCOMES.has(r.outcome)).reduce((t, r) => t + r.count, 0);

/** A row's name: the kind its files showed, or why they were not read. */
const groupName = (g) => (g.key.startsWith('kind:') ? kindName(g.key.slice(5)) : g.key.slice(4));

/** What a held file is filed under: each kind its text showed, or why it was not read. */
function heldKeys(f) {
  const kinds = Object.keys(f.found ?? {});
  if (kinds.length) return kinds.map((k) => `kind:${k}`);
  return [`why:${FILE_FAILURES[f.failed] ?? '그 밖의 이유'}`];
}

/**
 * A row per kind or reason: the files counted for it, left out or refused, and the files this run
 * has for it. Two reasons with one name (timeout, too-slow) are one row.
 */
function fileGroups(report, held) {
  const groups = new Map();
  const group = (key) => groups.get(key) ?? groups.set(key, { key, left: 0, blocked: 0, files: [], fix: '' }).get(key);
  for (const r of report?.files ?? []) {
    if (!HELD_OUTCOMES.has(r.outcome)) continue;
    const add = (key, c) => {
      const g = group(key);
      if (r.outcome === 'blocked') g.blocked += c;
      else g.left += c;
      return g;
    };
    for (const k of r.kinds ?? []) add(`kind:${k.kind}`, k.count);
    for (const x of r.reasons ?? []) add(`why:${FILE_FAILURES[x.reason] ?? '그 밖의 이유'}`, x.count).fix ||= FILE_FIXES[x.reason] ?? '';
  }
  for (const f of held) {
    for (const key of heldKeys(f)) {
      const g = group(key);
      g.files.push(f);
      if (key.startsWith('why:')) g.fix ||= FILE_FIXES[f.failed] ?? '';
    }
  }
  return [...groups.values()]
    .map((g) => ({ ...g, count: g.left + g.blocked }))
    .sort((a, b) => b.count - a.count || b.files.length - a.files.length);
}

/**
 * held: the files inspection kept from going this run (dashboard.ts heldView), latest first.
 * kept: ids of the files still kept for viewing. sess: a chosen session's id: only the files its
 * requests left out or refused (held this run), without the counts (those are not kept by session).
 */
function renderFiles(report, held, kept, sess = '') {
  const rows = new Map((report?.files ?? []).map((r) => [r.outcome, r]));
  const section = $('files').closest('section');
  section.hidden = !rows.size && !held.length;
  if (section.hidden) return;
  const heldAll = held.length;
  if (sess) {
    held = held.filter((f) => f.sessions?.includes(sess));
    report = null;
  }
  const since = $('files-since');
  since.textContent = sess ? `이 세션 · 이번 실행 · 파일 ${n(held.length)}개 · 전체 ${n(heldAll)}개` : report?.since ? `${when(report.since)}부터` : '';
  since.title = sess ? '고른 세션의 요청에서 이번 실행 동안 빼거나 막은 파일만 보입니다. 횟수는 세션별로 세지 않습니다.' : report?.since ? `${dateTime(report.since)}부터` : '';

  const foot = [];
  const unchecked = sess ? 0 : (rows.get('unchecked')?.count ?? 0);
  if (unchecked) foot.push(`검사하지 않고 보낸 파일이 ${n(unchecked)}개 있습니다. 글자 검사가 꺼져 있었거나, 검사하지 못했는데 설정 "inspectFail"이 "send"였습니다.`);
  const earlier = sess ? 0 : (rows.get('earlier')?.count ?? 0);
  if (earlier) foot.push(`예전 버전에서 보낸 ${n(earlier)}개는 검사 결과를 몰라 넣지 않았습니다. 기록을 초기화하면 사라집니다.`);
  $('files-foot').textContent = foot.join(' ');

  const box = $('files');
  box.replaceChildren();
  let groups = fileGroups(report, held);
  if (!groups.length) return box.append(el('p', { class: 'empty', text: sess ? '이 세션에서 이번 실행 동안 빼거나 막은 파일이 없습니다.' : '가릴 값이 보이거나 검사하지 못해 빼거나 막은 파일이 없습니다.' }));
  if (fileSearch) {
    // As over the masked values: a row whose name matches keeps all its files; otherwise only the
    // files one of whose values matches, and rows with none go.
    groups = groups.flatMap((g) => {
      const kind = g.key.startsWith('kind:') ? g.key.slice(5) : '';
      if (groupName(g).toLowerCase().includes(fileSearch) || kind.toLowerCase().includes(fileSearch)) return [g];
      // A kind's row by the values of that kind its files showed, so a phone number finds the 전화번호
      // row only. A value shown under the kind it was remembered as (dashboard.ts heldHit) can differ
      // from the kind found: a file with no value of the row's kind is searched by all of them.
      const files = g.files.filter((f) => {
        const hits = f.hits ?? [];
        const own = hits.filter((h) => h.kind === kind);
        return (own.length ? own : hits).some((h) => matches(h, fileSearch));
      });
      return files.length ? [{ ...g, files, matched: true }] : [];
    });
    if (!groups.length) {
      return box.append(el('p', { class: 'empty', text: reveal ? '찾는 자리표시자·유형·이유·값이 없습니다.' : `찾는 자리표시자·유형·이유·값이 없습니다. ${SEE_VALUES} 전체 값으로 찾습니다.` }));
    }
  }
  // No count: running memory-only (nothing is counted), or not counted yet (the stats reset since,
  // or a file read again next time).
  const uncounted = report ? '아직 세지 않았습니다. 기록을 초기화한 뒤이거나, 다음 요청에서 다시 검사해 결과가 나오면 셉니다.' : '메모리 전용으로 실행 중이라 세지 않습니다.';
  const max = Math.max(1, ...groups.map((g) => g.count));
  for (const g of groups) {
    const blocked = g.blocked > 0 || g.files.some((f) => f.outcome === 'blocked');
    const left = g.left > 0 || g.files.some((f) => f.outcome !== 'blocked');
    const [verb, done] = blocked && left ? ['빼거나 막음', '빼거나 막은'] : blocked ? ['막음', '막은'] : ['뺌', '뺀'];
    const kind = g.key.startsWith('kind:') ? g.key.slice(5) : '';
    const bar = el('span', { class: 'bar' });
    bar.style.width = `${(g.count / max) * 100}%`;
    bar.hidden = !g.count;
    const d = el('details', { class: 'kind', 'data-key': `group:${g.key}` },
      el('summary', {},
        el('span', { class: 'kind-name' },
          el('span', { class: 'kind-label', text: groupName(g), title: kind }),
          kind ? null : el('span', { class: 'badge', text: '읽지 못함', title: '글자를 읽지 못한 이유입니다.' }),
          g.files.length ? el('span', { class: 'badge', text: `파일 ${n(g.files.length)}개`, title: `이번 실행에서 ${done} 파일 중 최근 요청 목록에 남아 펼쳐 볼 수 있는 파일입니다.` }) : null),
        el('span', { class: report ? 'track' : 'track none' }, bar),
        sess
          ? el('span', { class: 'kind-hits uncounted', text: '세션별로 세지 않음', title: '빼거나 막은 횟수는 세션마다 따로 세지 않습니다. 모든 세션을 고르면 보입니다.' })
          : el('span', { class: 'kind-hits', text: g.count ? `${n(g.count)}번 ${verb}` : '–', title: g.count ? '대화에 남은 파일은 요청마다 다시 실리지만 파일마다 한 번만 셉니다.' : uncounted })),
      filePanel(g, kept, done));
    d.open = Boolean(g.matched) || openFileRows.has(g.key);
    // Opened by a search: not remembered as opened by hand.
    if (!g.matched) d.addEventListener('toggle', () => (d.open ? openFileRows.add(g.key) : openFileRows.delete(g.key)));
    box.append(d);
  }
}

/** A row's files this run, or why there are none, and what to do about a reason. */
function filePanel(g, kept, done) {
  const panel = el('div', { class: 'panel' });
  if (g.files.length) {
    panel.append(el('ul', { class: 'held-files' }, ...g.files.map((f) => heldRow(f, kept))));
    const which = `이번 실행에서 ${done} 파일 중 최근 요청 목록에 남은 것만, 최근 것부터 보입니다. 다시 시작하면 개수만 남습니다.`;
    panel.append(el('p', { class: 'muted small', text: reveal
      ? `${which}${g.files.some((f) => f.hits?.some((h) => h.label)) ? ' 가리지 않기를 누르면 그 파일은 다음 요청에서 다시 검사합니다.' : ''}`
      : `${which} ${SEE_VALUES} 전체 값과 파일이 보입니다.` }));
  } else {
    panel.append(el('p', { class: 'muted small', text: '최근 요청 목록에 남은 파일이 없습니다. 파일은 다시 시작하면 개수만 남습니다.' }));
    if (g.fix) panel.append(el('p', { class: 'muted small', text: g.fix }));
  }
  return panel;
}

/** One held file: when, what, what its text showed (or why it was not read), and with values the values and the file. */
function heldRow(f, kept) {
  const why = f.failed ? FILE_FAILURES[f.failed] ?? '그 밖의 이유' : '';
  const verb = f.outcome === 'blocked' ? '막음' : '뺌';
  const tags = Object.entries(f.found ?? {}).map(([k, c]) => el('span', { class: 'pill', text: c > 1 ? `${kindName(k)} ${n(c)}` : kindName(k) }));
  const line = el('div', { class: 'held-line' },
    el('span', { text: `${FILE_TYPES[f.type] ?? '파일'} · ${size(f.bytes)}` }),
    ...tags,
    !tags.length ? el('span', { class: 'pill', text: why || '그 밖의 이유' }) : null,
    f.outcome === 'blocked' ? el('span', { class: 'flag', text: '요청을 막음' }) : null,
    f.times > 1 && !sessionFilter ? el('span', { class: 'muted small', text: `요청 ${n(f.times)}번에서 ${verb}`, title: '대화에 남아 있는 동안 요청마다 다시 실립니다. 개수는 한 번만 셉니다.' }) : null,
    f.sent ? el('span', { class: 'flag', text: '보낸 적 있음', title: '앞선 요청에서 이 파일을 빼지 않고 보냈거나(그때는 가릴 값을 몰랐습니다) 뺀 뒤에 다시 보냈습니다.' }) : null);
  const main = el('div', { class: 'held-main' }, line);
  if (f.failed && FILE_FIXES[f.failed] && !tags.length) main.append(el('p', { class: 'muted small held-note', text: FILE_FIXES[f.failed] }));
  // The values it showed, in part by default and whole with values shown, like the masked values.
  const hits = f.hits ?? [];
  if (hits.length) {
    main.append(el('ul', { class: 'labels hits' }, ...hits.map((h) => el('li', {},
      el('span', { class: 'kind-label small', text: kindName(h.kind) }),
      valueOf(h),
      h.label ? unmaskButton(h)
        : h.unknown ? el('span', { class: 'muted small', text: '파일에서만 보임', title: '파일 글자에서 찾았고 기억하지 않은 값입니다. 파일을 읽은 글자 그대로라 잘못 읽은 글자일 수 있습니다.' })
        : el('span', { class: 'muted small', text: '설정 항목으로 찾음', title: '설정의 가릴 단어·도메인이 찾은 값입니다. 잘못 찾았으면 설정에서 그 항목을 고치세요.' })))));
  }
  return el('li', { class: 'held-file-row', 'data-key': `file:${f.id}` },
    el('span', { class: 'mono muted held-time', text: clock(f.last), title: `${dateTime(f.last)}에 마지막으로 ${verb}` }),
    main,
    el('div', { class: 'held-actions' }, (reveal && fileButtons([f], kept)) || ''));
}

/** 가리지 않기 for a remembered value a held file showed: the same as in the kind's list. */
function unmaskButton(h) {
  if (!reveal || h.kind === 'LITERAL' || h.value === undefined) return null;
  const b = el('button', { type: 'button', class: 'small', text: '가리지 않기', title: UNMASK_TIPS[h.kind] ?? '가리지 않을 값에 넣습니다. 앞으로 이 값은 그대로 보냅니다.' });
  b.addEventListener('click', () => unmaskOne(h, h.kind));
  return el('span', { class: 'row-actions' }, b);
}

// --- shadow mode ---
// Names and addresses the detection model read in what went out unmasked (docs/model-shadow.md "대시보드"). Judged and
// masked only with values shown: a part says too little to judge. Judging and masking are apart:
// the judgment counts how often the model is right, 가리기 remembers the value.

const SHADOW_CONTEXTS = { prose: '대화', code: '코드 파일', data: '데이터 파일', doc: '문서 파일', command: '명령 출력', other: '그 밖의 도구' };
// What the model read a candidate as. The verdict "name" is "맞음" for an address too.
const SHADOW_KINDS = { name: { word: '이름', long: '사람 이름' }, address: { word: '주소', long: '주소' } };
const shadowKind = (k) => SHADOW_KINDS[k] ?? SHADOW_KINDS.name;
const verdictText = (k, v) => (v === 'unsure' ? '모르겠음' : `${shadowKind(k).word} ${v === 'name' ? '맞음' : '아님'}`);
const verdictTip = (k, v) => ({
  name: `${shadowKind(k).long}${k === 'address' ? '가' : '이'} 맞습니다. 모델이 맞혔는지 세는 데만 씁니다. 가리려면 가리기를 누르세요.`,
  not: `${shadowKind(k).long}${k === 'address' ? '가' : '이'} 아닙니다. 목록에서 빼고 다시 후보로 올리지 않습니다(값은 남기지 않습니다).`,
  unsure: '판단하기 어렵습니다. 목록에 남깁니다.',
})[v];

const openShadowKinds = new Set(); // kept across redraws, like openKinds
const shadowKey = (k) => (k === 'address' ? 'address' : 'name');

/**
 * sess: a chosen session's id: only the candidates its requests showed (dashboard.ts shadowView
 * sessions), without the judgment counts (those are not kept by session). A candidate found before
 * sessions were kept has none, and shows under 모든 세션 only.
 */
function renderShadow(sh, sess = '') {
  const section = $('shadow-section');
  section.hidden = !sh;
  if (!sh) return;
  const allCount = sh.candidates.length;
  if (sess) sh = { ...sh, candidates: sh.candidates.filter((c) => c.sessions?.includes(sess)), tally: {}, sess: true };
  $('shadow-since').textContent = sess ? `이 세션 · 후보 ${n(sh.candidates.length)}개 · 전체 ${n(allCount)}개` : '';
  // A row per kind the model read, opening onto its candidates, like the masked values.
  const folds = Object.keys(SHADOW_KINDS).map((kind) => shadowFold(kind, sh)).filter(Boolean);
  const empty = sess ? '이 세션에서 찾은 후보가 없습니다. 세션별 기록을 시작하기 전에 찾은 후보는 모든 세션에서만 보입니다.' : '아직 후보가 없습니다. 보낸 글에서 이름이나 주소처럼 보이는 것을 찾으면 여기에 보입니다.';
  $('shadow').replaceChildren(...(folds.length ? folds : [el('p', { class: 'muted small empty', text: empty })]));
  const parts = [
    sh.stats ? `이번 실행에 읽은 글 ${n(sh.stats.read)}개` : '',
    sh.problem ? '탐지 모델을 띄우지 못함(프록시 로그의 [shadow] 줄 확인)' : '',
  ].filter(Boolean);
  $('shadow-foot').textContent = parts.join(' · ');
}

/** A kind's judgments and values masked: how often the model is right is a figure of its own for names and for addresses. */
function shadowTally(kind, sh) {
  const sum = (key) => Object.values(sh.tally?.[kind] ?? {}).reduce((t, row) => t + (row[key] ?? 0), 0);
  const counts = [['맞음', sum('name')], ['아님', sum('not')], ['모르겠음', sum('unsure')]].filter(([, c]) => c);
  return [counts.length ? `판정 ${counts.map(([t, c]) => `${t} ${n(c)}`).join(', ')}` : '', sum('masked') ? `가림 ${n(sum('masked'))}` : ''].filter(Boolean).join(' · ');
}

/**
 * One kind's row, or none while it has neither candidates nor judgments. The candidates keep the
 * order they came in (not judged first, then random: docs/model-shadow.md), so judging from the
 * top judges a random sample.
 */
function shadowFold(kind, sh) {
  const cands = sh.candidates.filter((c) => shadowKey(c.kind) === kind);
  const counted = shadowTally(kind, sh);
  if (!cands.length && !counted) return null;
  // A session chosen: the judgments are not kept by session, said where they would be.
  const tally = sh.sess ? '판정 개수는 세션별로 세지 않음' : counted;
  const { word, long } = shadowKind(kind);
  const left = cands.filter((c) => !c.verdict).length;
  const d = el('details', { class: 'kind', 'data-key': `shadow:${kind}` },
    el('summary', {},
      el('span', { class: 'kind-name' },
        el('span', { class: 'kind-label', text: word, title: `모델이 ${long}${kind === 'address' ? '로' : '으로'} 읽은 후보입니다.` }),
        cands.length ? el('span', { class: 'badge', text: `후보 ${n(cands.length)}개` }) : null),
      // The judgments are the only measure shadow mode keeps: in the row, where the bar is elsewhere; in the panel when too narrow.
      el('span', { class: 'track shadow-tally muted small', text: tally, title: tally }),
      el('span', { class: 'kind-hits', text: left ? `판정하지 않음 ${n(left)}개` : cands.length ? '모두 판정함' : '–' })),
    el('div', { class: 'panel' },
      cands.length ? el('ol', { class: 'held-files' }, ...cands.map(shadowRow)) : el('p', { class: 'muted small', text: `남은 ${word} 후보가 없습니다.` }),
      tally ? el('p', { class: 'muted small shadow-tally-narrow', text: tally }) : null));
  d.open = openShadowKinds.has(kind);
  d.addEventListener('toggle', () => (d.open ? openShadowKinds.add(kind) : openShadowKinds.delete(kind)));
  return d;
}

function shadowRow(c) {
  const line = el('div', { class: 'held-line' },
    valueOf(c),
    el('span', { class: 'pill', text: SHADOW_CONTEXTS[c.context] ?? c.context }),
    c.seen > 1 ? el('span', { class: 'muted small', text: `${n(c.seen)}번 봄`, title: `${dateTime(c.at)}에 처음 봤습니다.` }) : null,
    c.verdict ? el('span', { class: 'flag', text: verdictText(c.kind, c.verdict) }) : null);
  const main = el('div', { class: 'held-main' }, line);
  // The sent text around it, with values shown only: it may hold other values the rules missed.
  if (reveal && c.value !== undefined) {
    main.append(el('p', { class: 'muted small mono shadow-context' }, `…${c.before}`, el('mark', { text: c.value }), `${c.after}…`));
  }
  return el('li', { class: 'held-file-row', 'data-key': `cand:${c.id}` },
    el('span', { class: 'mono muted held-time', text: clock(c.last), title: `${dateTime(c.last)}에 마지막으로 봄` }),
    main,
    el('div', { class: 'held-actions' }, shadowButtons(c) ?? ''));
}

/**
 * A judgment or 가리기, one at a time (a second click would find the candidate gone). A candidate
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
    else if (res.status === 404) notify('이미 목록에 없는 후보입니다. 목록을 새로 불러왔습니다.');
    else if (res.status === 409 && conflict) alert(`${failed}. ${conflict}`);
    else alert(`${failed}. ${failure(res.status, (await res.text()).slice(0, 300))}`);
  } catch {
    alert(`${failed}. ${failure(0)}`);
  }
  shadowBusy = false;
  refresh();
}

function shadowButtons(c) {
  if (!reveal || c.value === undefined) return null;
  const judge = el('span', { class: 'segmented', role: 'group', 'aria-label': '판정' },
    ...['name', 'not', 'unsure'].map((v) => {
      const b = el('button', { type: 'button', class: 'small', text: verdictText(c.kind, v), title: verdictTip(c.kind, v), 'aria-pressed': String(c.verdict === v) });
      b.addEventListener('click', () => shadowAct(null, 'api/shadow', { id: c.id, verdict: v }, '판정하지 못했습니다', () => notify(v === 'not' ? `${shadowKind(c.kind).word}${c.kind === 'address' ? '가' : '이'} 아니라고 판정해 목록에서 뺐습니다.` : `${verdictText(c.kind, v)}으로 판정했습니다.`)));
      return b;
    }));
  const long = shadowKind(c.kind).long;
  const mask = el('button', { type: 'button', class: 'small', text: '가리기', title: `기억한 값(${long})으로 옮겨 앞으로 가립니다.` });
  mask.addEventListener('click', () => shadowAct(
    `이 값을 기억한 값(${long})으로 옮겨 가릴까요?\n\n- 이미 보낸 요청에 들어간 값은 되돌릴 수 없습니다. 다음 요청부터 가립니다.\n- 진행 중인 대화에 남아 있는 이 값도 다음 요청에서 자리표시자로 다시 가립니다.\n- 더 긴 낱말 안에 들어 있어도 가립니다.\n- ${CACHE_COST}`,
    'api/shadow-mask', { id: c.id }, '가리지 못했습니다', () => notify('기억한 값으로 옮겼습니다. 다음 요청부터 가립니다.'),
    '가리지 않을 값에 들어 있거나 기억한 값이 너무 많습니다. 설정의 가리지 않을 값을 확인하거나 기억한 값을 잊으세요.'));
  return el('span', { class: 'row-actions shadow-actions' }, judge, mask);
}

// --- recent ---
// A row: one head line (what happened), then a line per item under a short tag (파일, 응답, 할 일),
// and the repeat count and a low cache share in a column of their own at the right.

/** Labels a response left as labels (restore.ts Unresolved). withheld is the restore policy at work, the rest are faults. */
// [alone, beside a count]: a line with several kinds counts each, and a count reads better after a noun.
const UNRESOLVED = { variant: ['모델이 모양을 바꿈', '모양 바뀜'], truncated: ['응답 끝에서 잘림', '끝 잘림'], invented: ['보내지 않은 번호', '보내지 않은 번호'] };
const WITHHELD_TIP = '안전을 위해 도구 입력에 일부러 원래 값으로 되돌리지 않고 남긴 자리표시자입니다. 네트워크 명령, 파일 읽기의 비밀번호·키 등이 그렇습니다. 정상입니다.';
function unresolvedLines(u) {
  if (!u) return [];
  const bad = Object.entries(UNRESOLVED).filter(([k]) => u[k]);
  const total = bad.reduce((s, [k]) => s + u[k], 0);
  const why = bad.length === 1 ? bad[0][1][0] : bad.map(([k, [, short]]) => `${short} ${n(u[k])}개`).join(', ');
  return [
    total && { text: `원래 값으로 되돌리지 못한 자리표시자 ${n(total)}개(${why})`, cls: 'warn' },
    u.withheld && { text: `일부러 자리표시자로 둔 곳 ${n(u.withheld)}개(네트워크 명령 등)`, cls: 'muted', title: WITHHELD_TIP },
  ].filter(Boolean);
}

// Strings sent before, first seen again in this request, that hold a value learned since (ActivityEvent.late).
const LATE_TIP = '처음 보낼 때는 몰랐던 값이라 가리지 않은 채 나갔습니다. 프롬프트 캐시를 지키려고 그 글은 이후에도 보낸 그대로 다시 보냅니다. 비밀번호·키였다면 맨 위 경고에 나오니 바꾸세요.';
function lateLines(late) {
  return late ? [{ text: `앞서 가리지 않고 나간 글 ${n(late)}개(나중에 알게 된 값이 든 것)`, cls: 'warn', title: LATE_TIP }] : [];
}

/** Percent of a reply's input the prompt cache served (restore.ts CacheUse); null when the cache was not used at all. */
function cacheShare(c) {
  if (!c || !(c.read + c.write)) return null;
  return Math.floor((c.read / (c.input + c.read + c.write)) * 100);
}

// High is the normal case and says nothing: the share shows only below this.
const CACHE_LOW = 50;
const CACHE_WHY = '앞 대화를 프롬프트 캐시에서 다시 쓰지 못한 만큼 응답이 느리고 사용량이 더 듭니다.';
const CACHE_NORMAL = '대화의 첫 요청에서는 낮은 것이 정상입니다. 캐시가 만료된 뒤(보통 5분 넘게 쉰 뒤), 프록시를 다시 시작하거나 설정 저장·미리 기억하기·잊기를 한 뒤, Claude Code에서 도구 목록·모델이 바뀌거나 대화를 압축한 뒤에도 그렇습니다. 그런 일 없이 이어지는 대화에서 계속 낮으면 보내는 내용이 요청마다 달라졌을 수 있습니다. TRUSTBUTMASK_DUMP_DIR로 보낸 본문을 비교해 보세요.';

/**
 * The cache share of a row's newest request, when it is low. A row of several requests is judged by
 * the newest: a conversation's first request (low, as it should be) must not mark the run after it.
 */
function cacheBadge(c, share, low, high, times, used) {
  // Nothing read back at all is a cache just being written (a first request, an expired one): normal.
  if (share === null || share >= CACHE_LOW || !c.read) return null;
  const detail = times > 1
    ? `연달아 ${n(times)}번 중 가장 최근 값입니다. 캐시를 이용한 ${n(used)}번 중 가장 낮은 값은 ${low}%, 가장 높은 값은 ${high}%입니다.`
    : `입력 ${n(c.input + c.read + c.write)}토큰 중 캐시에서 다시 쓴 것이 ${n(c.read)}, 캐시에 새로 쓴 것이 ${n(c.write)}, 캐시 없이 처리한 것이 ${n(c.input)}토큰입니다.`;
  return el('span', { class: 'cache', text: `캐시 재사용 ${share}%`, title: `${detail} ${CACHE_WHY} ${CACHE_NORMAL}` });
}

/** What the metadata cleanup of a request's files did (src/binmeta.ts categories). */
const META = { location: '위치(GPS)', device: '기기·촬영 정보', author: '작성자·저작권', software: '편집 프로그램', time: '날짜', text: '설명·주석', thumbnail: '미리보기 이미지', history: '이전 판(증분 저장)', other: '그 밖의 정보' };

/** "이미지 1개, PDF 1개" when the kept files cover all of them, else the count of both together. */
function binaryCount(e) {
  const files = (e.files ?? []).filter((f) => !f.held);
  if (files.length !== e.binary) return `이미지·PDF ${n(e.binary)}개`;
  const images = files.filter((f) => f.type.startsWith('image/')).length;
  const pdfs = files.filter((f) => f.type === 'application/pdf').length;
  const rest = files.length - images - pdfs;
  return [images && `이미지 ${n(images)}개`, pdfs && `PDF ${n(pdfs)}개`, rest && `파일 ${n(rest)}개`].filter(Boolean).join(', ');
}

/**
 * Files left out by the text check, by why (proxy.ts fileOutcomes): a value seen in the text, or text
 * it could not read. A file the record does not carry (one past the keeping limit, a held value this
 * page does not know) keeps the line naming both.
 */
function withheldLines(e, held, kept) {
  if (!e.withheld) return [];
  const shown = held.filter((f) => f.held === 'shown');
  const unread = held.filter((f) => f.held === 'unread');
  const rest = e.withheld - shown.length - unread.length;
  const note = '(모델에는 뺐다는 안내가 감)';
  return [
    shown.length && { text: `이미지·PDF ${n(shown.length)}개는 글자에 가릴 값이 보여 빼고 보냄${note}`, cls: 'warn', extra: fileButtons(shown, kept) },
    unread.length && { text: `이미지·PDF ${n(unread.length)}개는 글자를 검사하지 못해 빼고 보냄${note}`, cls: 'warn', extra: fileButtons(unread, kept) },
    rest > 0 && { text: `이미지·PDF ${n(rest)}개는 글자에 가릴 값이 보이거나 검사하지 못해 빼고 보냄${note}`, cls: 'warn' },
  ];
}

function fileLines(e, kept) {
  const held = (e.files ?? []).filter((f) => f.held);
  const refused = e.outcome === 'blocked' ? held : [];
  if (!e.binary && !e.withheld && !refused.length) return [];
  const c = e.cleaned;
  const why = (c?.reasons ?? []).map((k) => UNCLEAN[k] ?? k).join(', ');
  return [
    e.binary && { text: `${binaryCount(e)}, 안의 글자는 가리지 않고 보냄`, extra: fileButtons((e.files ?? []).filter((f) => !f.held), kept) },
    ...withheldLines(e, held, kept),
    refused.length && { text: `이미지·PDF ${n(refused.length)}개 때문에 막음`, cls: 'warn', extra: fileButtons(refused, kept) },
    c?.removed.length && { text: `뺀 메타데이터: ${c.removed.map((k) => META[k] ?? k).join(', ')}` },
    c?.unclean && { text: `${n(c.unclean)}개는 메타데이터를 정리하지 못해 그대로 보냄${why ? `(${why})` : ''}`, cls: 'warn' },
  ].filter(Boolean);
}

const MACHINE_WHY = 'Claude Code는 작업 폴더 경로를 요청마다 보내므로 그 안의 사용자명이 늘 가려집니다.';

/** The values a request went out with that it did not find new (ActivityEvent.masked minus found), this computer's names apart. */
function knownOf(e) {
  const kinds = Object.entries(e.masked ?? {}).map(([k, c]) => [k, Math.max(0, c - (e.found?.[k] ?? 0))]).filter(([, c]) => c);
  const other = kinds.filter(([k]) => !MACHINE_KINDS.includes(k));
  return {
    known: other.reduce((a, [, c]) => a + c, 0),
    machine: kinds.some(([k]) => MACHINE_KINDS.includes(k)),
    knownKinds: other.map(([k, c]) => `${kindName(k)} ${n(c)}개`).join(', '),
  };
}

const FOLDER_SHORT = 48;

/**
 * A recent request's session line: the folder and the title (sessionName), the folder cut at its
 * start when long, both whole on hover. None for a request without a session (sent before they were
 * recorded, or by another client) unless a row with one is above: it is not that session's.
 */
function recentSessionLine(id, names, afterOne) {
  if (!id) return afterOne ? el('span', { class: 'sub muted' }, el('span', { class: 'tag', text: '세션' }), el('span', { class: 'body', text: '알 수 없음' })) : null;
  const { folder, title } = sessionName({ id, ...names[id] });
  const short = folder.length > FOLDER_SHORT ? `…${folder.slice(-(FOLDER_SHORT - 1))}` : folder;
  return el('span', { class: 'sub session' },
    el('span', { class: 'tag', text: '세션' }),
    el('span', { class: 'body', title: [folder, title, `세션 ID ${id}`].filter(Boolean).join('\n') },
      el('span', { class: 'mono', text: short }), title ? ` · ${title}` : ''));
}

/** since: when the list starts (the first run, or the last clear). names: the rows' sessions' folder and title by id (snapshot recentSessions). */
function renderRecent(recent, since, kept, problems, names = {}) {
  const box = $('recent');
  box.replaceChildren();
  if (!recent.length) box.append(el('li', { class: 'empty', text: since ? `${when(since)}부터 받은 요청이 없습니다.` : '받은 요청이 없습니다.' }));
  // Back-to-back requests that read the same (a retried request blocked each time, too) become one
  // row with a count.
  const rows = [];
  for (const e of recent) {
    const ok = e.outcome === 'ok';
    const found = Object.entries(e.found ?? {}).map(([k, c]) => `${kindName(k)} ${n(c)}개`);
    // Values already known that went out masked too: a request with nothing new is still masked.
    // This computer's names apart: the working folder path in every request carries the user name.
    const { known, machine, knownKinds } = knownOf(e);
    const [why, fix] = ok ? [] : whyFailed(e);
    // A failed request can still have sent its files (no reply, or a reply that failed to restore).
    const groups = [
      ['파일', fileLines(e, kept)],
      ['앞서 보낸 글', lateLines(e.late)],
      ['응답', unresolvedLines(e.unresolved)],
      ['할 일', fix ? [{ text: fix, cls: 'fix' }] : []],
    ];
    // Whether known values went too, not how many: a conversation's count grows by the turn.
    const key = JSON.stringify([e.session ?? '', e.outcome, e.path, found, known > 0, machine, why, groups.map(([tag, lines]) => [tag, lines.map((l) => l.text)])]);
    const prev = rows.at(-1);
    const share = cacheShare(e.cache);
    // Not rows with files: merged, only the newest one's buttons would show. Nor with late: each is a count of its own.
    // Only requests next to each other: the server drops ordinary requests from older parts of the
    // list, and two rows it left on both sides of a gap did not come back to back.
    if (prev && prev.oldestId - e.id === 1 && !prev.e.binary && !e.binary && !prev.e.files?.length && !e.files?.length && !prev.e.late && !e.late && prev.key === key) {
      prev.times++;
      prev.oldest = e.time;
      prev.oldestId = e.id;
      if (share !== null) {
        prev.used++;
        prev.low = prev.low === null ? share : Math.min(prev.low, share);
        prev.high = prev.high === null ? share : Math.max(prev.high, share);
      }
      continue;
    }
    rows.push({ e, ok, key, found, known, machine, knownKinds, why, groups, times: 1, oldest: e.time, oldestId: e.id, low: share, high: share, used: share === null ? 0 : 1 });
  }
  // The filter first: most rows of a conversation only mask what was known already, and hide the
  // few that say something: a failure, a value seen first, a file, a line about the reply. Names
  // left as labels on purpose (muted) are normal and do not count.
  // dashboard.ts isNotable keeps the newest 100 of these: change both together.
  const notable = (r) => isBad(r.e) || r.found.length > 0 || r.groups.some(([, lines]) => lines.some((l) => l.cls !== 'muted'));
  const listed = rows.filter(recentFilter === 'problems' ? (r) => isBad(r.e) : recentFilter === 'notable' ? notable : () => true);
  // Collapsed, failures past the first few still show: the alert above points at them.
  const collapsed = listed.filter((r, i) => i < RECENT_FEW || !r.ok);
  const shown = recentAll ? listed : collapsed;
  const hiddenCount = rows.length - listed.length;
  $('recent-quiet').textContent = hiddenCount && recent.length
    ? `${recentFilter === 'problems' ? '차단·오류가 아닌' : '새로 가린 값이나 문제가 없는'} 요청 ${n(hiddenCount)}줄을 숨겼습니다.`
    : '';
  if (recent.length && !listed.length) {
    box.append(el('li', { class: 'empty', text: recentFilter !== 'problems' ? '최근 요청에 새로 가린 값이나 문제가 없습니다.'
      // The card counts since the stats started; the list keeps only the latest requests.
      : problems ? '최근 요청에는 차단·오류가 없습니다. 카드의 수는 기록을 센 뒤로 모두 센 것이고, 목록에는 최근 요청만 남습니다.' : '최근 요청에 차단·오류가 없습니다.' }));
  }
  // Every row today: the time alone. Otherwise every row with its date, so the columns line up.
  const allToday = shown.every(({ e }) => sameDay(new Date(e.time), new Date()));
  // The session line only where the session changes from the row above: a run of one session's
  // requests reads as one block under it.
  let above;
  for (const { e, ok, found, known, machine, knownKinds, why, groups, times, oldest, low, high, used } of shown) {
    const sessionLine = e.session !== above ? recentSessionLine(e.session, names, above !== undefined) : null;
    above = e.session;
    const span = times > 1 ? `${dateTime(oldest)} ~ ${dateTime(e.time)}` : dateTime(e.time);
    // Hidden, the file buttons are gone: say where they are while a file of the row is still kept.
    const fileHint = !reveal && e.files?.some((f) => kept.has(f.id)) ? '실제 값 보기를 켜면 파일을 볼 수 있습니다.' : '';
    const okTip = !found.length && !known && !machine ? '이 요청에는 가릴 값이 없었습니다.' : [
      found.length ? '새로 가림은 이 요청에서 처음 본 값입니다.' : '처음 보는 값은 없었습니다.',
      known ? `이미 기억한 값(${knownKinds})을 같은 자리표시자로 가렸습니다.` : '',
      machine ? `이 컴퓨터의 사용자명·PC 이름${known ? '도' : '을'} 가렸습니다. ${MACHINE_WHY}` : '',
    ].filter(Boolean).join(' ');
    const tip = [ok ? okTip : '', e.outcome === 'cancelled' && e.reason === 'client disconnected' ? 'API 요청도 멈췄습니다.' : '', fileHint].filter(Boolean).join('\n');
    const quiet = (ok && !found.length) || e.outcome === 'cancelled';
    const head = ok
      ? found.length
        ? el('span', { class: 'head', title: tip }, '새로 가림 ', ...found.map((f) => el('span', { class: 'chip', text: f })),
          known ? el('span', { class: 'chip known', text: `이미 기억한 값 ${n(known)}개` }) : null)
        : el('span', { class: 'head quiet', text: known ? `기억한 값 ${n(known)}개 가림` : machine ? '사용자명·PC 이름만 가림' : '가릴 값 없음', title: tip })
      : el('span', { class: quiet ? 'head quiet' : 'head', title: tip }, `${OUTCOMES[e.outcome] ?? e.outcome}: `, el('span', { class: 'why', text: why }));
    const sub = groups.flatMap(([tag, lines]) => lines.map((l, i) =>
      el('span', { class: `sub${l.cls ? ` ${l.cls}` : ''}` },
        el('span', { class: 'tag', text: i ? '' : tag }),
        el('span', { class: 'body', text: l.text, ...(l.title && { title: l.title }) }, l.extra))));
    const side = [times > 1 && el('span', { class: 'times', text: `×${n(times)}`, title: `연달아 ${n(times)}번` }), cacheBadge(e.cache, cacheShare(e.cache), low, high, times, used)].filter(Boolean);
    box.append(el('li', { class: isBad(e) ? 'bad' : '', 'data-key': `req:${e.id}` },
      el('span', { class: 'mono muted when', text: clock(e.time, !allToday), title: span }),
      el('span', { class: `dot ${e.outcome}`, title: `${OUTCOMES[e.outcome] ?? e.outcome} · HTTP ${e.status}${e.maskMs !== undefined ? ` · 가림 ${e.maskMs}ms` : ''}` }),
      PATHS[e.path] || !e.path ? el('span', { class: 'path', text: PATHS[e.path] ?? '–', title: PATH_TIPS[e.path] ?? e.path ?? '' }) : el('code', { class: 'path', text: e.path, title: e.path }),
      head,
      side.length ? el('span', { class: 'side' }, ...side) : null,
      sessionLine,
      ...sub));
  }
  const more = $('recent-more');
  more.hidden = collapsed.length === listed.length;
  more.textContent = recentAll ? '접기' : `${n(listed.length)}줄 모두 보기`;
  for (const b of $('recent-filter').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.filter === recentFilter));
}

// --- sent images and PDFs ---
// Shown only with values: an image is as confidential as any value. The bytes are fetched on a
// click, never with the poll, and kept as blob URLs until the server drops the file or values hide.

const FILE_TYPES = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WebP', 'application/pdf': 'PDF' };
const fileUrls = new Map(); // file id → blob URL
let fileRun = null; // proxy start the ids belong to: they start over with every run
let openId = null; // file in the viewer

function fileButtons(files, kept) {
  // The files only with values shown; hidden, the row's summary still says one went.
  if (!files?.length || !reveal) return null;
  const box = el('span', { class: 'files' });
  for (const f of files) {
    const label = `${FILE_TYPES[f.type] ?? '파일'} ${size(f.bytes)}`;
    // a file it could not clean went as it came: flagged beside it, and in the window title
    const flag = f.unclean && el('span', { class: 'flag', text: '메타데이터 남음', title: '메타데이터를 정리하지 못해 받은 그대로 보낸 파일' });
    if (!kept.has(f.id)) {
      // id 0: a request from before the restart (dashboard.ts loadedEvent), whose file stayed in memory
      const why = f.id === 0 ? '파일은 메모리에만 보관해서 프록시를 다시 시작하면 볼 수 없습니다.' : '보관 용량(100MB)을 넘었거나 이미지·PDF 보내기를 꺼서 더는 보관하지 않습니다.';
      box.append(el('span', { class: 'file gone', text: label, title: why }), flag || '');
      continue;
    }
    const title = f.held || f.outcome
      ? `${f.sent ? '이 요청에서는 보내지 않은 파일(앞선 요청에서 보낸 적 있음)' : '보내지 않은 파일'}(메타데이터를 뺀 것)`
      : f.unclean ? '메타데이터를 정리하지 못해 받은 그대로 보낸 파일' : conf?.inspecting ? '보낸 파일(메타데이터를 뺀 것)' : '내용 검사 없이 보낸 파일(메타데이터를 뺀 것)';
    const b = el('button', { type: 'button', class: 'file', text: `${label} 보기`, title });
    b.addEventListener('click', () => openFile(f, f.unclean ? `${label}(메타데이터 남음)` : label));
    box.append(b, flag || '');
  }
  return box;
}

async function fileUrl(f) {
  if (fileUrls.has(f.id)) return fileUrls.get(f.id);
  const res = await api(`api/file?id=${f.id}`);
  if (!res.ok) throw new Error(res.status === 404 ? '보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 껐거나, 프록시가 다시 시작해 더는 보관하지 않습니다.' : failure(res.status));
  const blob = await res.blob();
  // An id the proxy gave out again after a restart would show another file under this button.
  if (blob.size !== f.bytes) throw new Error('프록시가 다시 시작해 그 파일은 더는 없습니다.');
  const url = URL.createObjectURL(blob);
  fileUrls.set(f.id, url);
  return url;
}

async function openFile(f, label) {
  let url;
  try {
    url = await fileUrl(f);
  } catch (err) {
    alert(`열지 못했습니다. ${err.message || failure(0)}`);
    return;
  }
  if (!reveal || !fileUrls.has(f.id)) {
    // Values were hidden (or the file dropped) while it loaded: nothing of it stays in the page.
    if (fileUrls.get(f.id) === url) fileUrls.delete(f.id);
    URL.revokeObjectURL(url);
    return;
  }
  const view = $('file-view');
  const body = $('file-body');
  body.replaceChildren();
  if (f.type.startsWith('image/') && FILE_TYPES[f.type]) body.append(el('img', { src: url, alt: label }));
  else if (f.type === 'application/pdf') body.append(el('iframe', { src: url, title: label }));
  else body.append(el('p', { class: 'muted', text: '이 형식은 화면에 띄우지 않습니다. 다운로드해서 확인하세요.' }));
  $('file-title').textContent = label;
  const dl = $('file-download');
  dl.href = url;
  dl.download = `trustbutmask-${f.id}${{ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf' }[f.type] ?? '.bin'}`;
  openId = f.id;
  if (!view.open) view.showModal();
}

function closeFile() {
  const view = $('file-view');
  if (view.open) view.close();
  openId = null;
  $('file-body').replaceChildren();
  $('file-download').removeAttribute('href');
}

/** Frees the blob URLs of files not in `kept` (all of them without it). */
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
 * Whether the settings may be on the page: while their tab shows, or while 가리지 않기 saves from
 * another tab (confHold; the save needs the file's version, and the settings go again after it).
 */
let confHold = 0;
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
    error = err.status === 409 ? '지금 실행 방식에서는 대시보드로 설정을 바꿀 수 없습니다.' : `설정을 읽지 못했습니다. ${failure(err.status ?? 0, err.message.slice(0, 300))}`;
  }
  // Closed (or the tab hidden) while this was in flight: the terms must not come back on screen.
  if (mine !== confGeneration || !confWanted()) return;
  conf = got;
  confError = error;
  renderSettings();
}

/** keepNotice: after 가리지 않기 from another tab, whose notice says what it did with a value on screen there. */
function dropConfig(keepNotice = false) {
  confGeneration++;
  conf = null;
  confError = '';
  if (!keepNotice) clearNotice(); // it can name a term
  $('settings-body').replaceChildren();
}

/**
 * What masks less in `to` than in `from`, in words. Used for hand edits not applied yet: any save
 * applies them too, so they get the same question a change made here would.
 */
function weaker(from, to) {
  const out = [];
  const gone = (key) => from[key].filter((e) => !to[key].some((x) => same(key, x, e)));
  for (const e of gone('dictionary')) out.push(`가릴 단어에서 "${entryText(e)}" 빠짐(새 설정이 더는 찾지 않는 값은 잊음)`);
  for (const e of gone('domains')) out.push(`가릴 도메인에서 "${e}" 빠짐(새 설정이 더는 찾지 않는 값은 잊음)`);
  for (const e of to.allow.filter((e) => !from.allow.some((x) => same('allow', x, e)))) out.push(`가리지 않을 값에 "${entryText(e)}" 들어감`);
  if (to.allowBinary && !from.allowBinary) out.push(conf?.inspecting ? '이미지·PDF를 보냄(안의 글자 검사 뒤, 가리지는 않음)' : '이미지·PDF를 내용 검사 없이 보냄');
  if (to.allowBinary && to.binaryCleanFail === 'send' && from.binaryCleanFail === 'block') out.push('메타데이터를 정리하지 못한 이미지·PDF도 그대로 보냄(binaryCleanFail)');
  return out;
}

// Compared the way the proxy treats them: domains in any case. Order and duplicates do not change what is masked.
const same = (key, a, b) => (key === 'domains' ? a.toLowerCase() === b.toLowerCase() : sameEntry(a, b));

/** Every difference between what runs and the file, for the question of 파일 내용 적용 (applyFileEdits). */
function changes(from, to) {
  const out = [];
  for (const [key, name] of [['dictionary', '가릴 단어'], ['domains', '가릴 도메인'], ['allow', '가리지 않을 값']]) {
    // A regex entry and the same text are different entries: said, or one looks added and removed at once.
    const word = (e) => (isRegex(e) ? `${entryText(e)} (정규식)` : entryText(e));
    const added = to[key].filter((e) => !from[key].some((x) => same(key, x, e))).map(word);
    const removed = from[key].filter((e) => !to[key].some((x) => same(key, x, e))).map(word);
    if (added.length) out.push(`${name}에 추가: ${added.join(', ')}`);
    if (removed.length) out.push(`${name}에서 빠짐: ${removed.join(', ')}`);
  }
  if (to.allowBinary !== from.allowBinary) out.push(`이미지·PDF ${to.allowBinary ? '켜짐' : '꺼짐'}`);
  if ((to.binaryCleanFail ?? 'send') !== (from.binaryCleanFail ?? 'send')) out.push(`메타데이터를 빼지 못한 파일 ${to.binaryCleanFail === 'block' ? '보내지 않음' : '그대로 보냄'}(binaryCleanFail)`);
  if (!!to.learnCredentials !== !!from.learnCredentials) out.push(`자격증명 파일 미리 기억 ${to.learnCredentials ? '켜짐' : '꺼짐'}`);
  if (!!to.learnProjects !== !!from.learnProjects) out.push(`프로젝트 .env 미리 기억 ${to.learnProjects ? '켜짐' : '꺼짐'}`);
  return out.length ? out : ['순서나 중복, 표기만 바뀜(가리는 대상은 같음)'];
}

/** Save the whole settings object; the server applies it right away. ok(): say what changed. */
async function saveSettings(next, ok) {
  // Saving what the file already says (a change the file already has): only the
  // file is in question. Otherwise this change waits on the answer too. Compared by content, since
  // withSetting makes a new object even when the value is the file's.
  if (!handEditsOk(JSON.stringify(next) === JSON.stringify(conf.settings))) {
    renderSettings(); // a switch flipped before asking goes back to what is saved
    return;
  }
  await postSave('api/config', { version: conf.version, settings: next }, () => ok);
}

/** Hand edits ride along with any save: ask about the ones that mask less, once. false: not to save. */
function handEditsOk(fileOnly) {
  const pending = conf.applied ? [] : weaker(conf.running, conf.settings);
  const question = fileOnly ? '설정 파일에 직접 고친 내용을 적용할까요?' : '이번 변경과 함께 설정 파일에 직접 고친 내용도 적용할까요?\n\n- 취소하면 이번 변경도 저장하지 않습니다.';
  return !pending.length || confirm(`${question}\n\n덜 가리게 되는 것:\n- ${pending.join('\n- ')}`);
}

/**
 * POST a save of the settings, say how it went, then load them again. said(reply): what changed,
 * ahead of "바로 적용했습니다". refused(status, text): true when it answered a refusal its own way.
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
      const gone = `${r.forgotten ? ` 가리지 않을 값에 해당하는 기억한 값 ${n(r.forgotten)}개를 잊었습니다.` : ''}${r.unlisted ? ` 뺀 항목으로 기억한 값 ${n(r.unlisted)}개를 잊었습니다.` : ''}`;
      say(() => notify(`${said(r)} 바로 적용했습니다.${gone}${r.warnings.length ? ` 주의: ${r.warnings.join(' ')}` : ''}`));
      preview.rerun(); // the sentence in the box, under the new settings
    } else {
      const text = await res.text();
      if (refused?.(res.status, text)) {
        // said its own way
      } else if (res.status === 409) {
        say(() => alert('설정 파일이 그사이 바뀌어 저장하지 않았습니다. 최신 내용을 다시 불러옵니다. 확인한 뒤 다시 바꾸세요.'));
      } else {
        say(() => alert(`저장하지 않았습니다. ${res.status === 400 ? saveRefusal(text) : failure(res.status, text.slice(0, 300))}`));
      }
    }
  } catch {
    say(() => alert(`저장하지 않았습니다. ${failure(0)}`));
  }
  await loadConfig();
  refresh();
}

const withSetting = (key, value) => ({ ...conf.settings, [key]: value });

/** A 400 from a save: the proxy's own checks answer in Korean; anything else is kept as a detail. */
function saveRefusal(text) {
  const t = text.replace(/^not saved: /, '');
  return /[가-힣]/.test(t) ? t : `설정 값이 올바르지 않습니다.\n\n(${t.slice(0, 300)})`;
}

/** One editable list: chips with a remove button, and a form to add. marks: entries can be marked unhit (markUnused). */
function listEditor({ key, title, help, placeholder, regex, check, confirmAdd, confirmRemove, marks }) {
  const list = conf.settings[key];
  const box = el('div', { class: 'setting' }, el('h3', { text: title }), el('p', { class: 'muted small help', text: help }));
  const chips = el('ul', { class: 'entries' });
  if (!list.length) chips.append(el('li', { class: 'muted small none', text: '아직 없습니다.' }));
  for (const e of list) {
    const rm = el('button', { type: 'button', class: 'remove', 'aria-label': `${entryText(e)} 빼기`, title: '빼기', text: '×' });
    rm.addEventListener('click', () => {
      if (confirmRemove && !confirm(confirmRemove(e))) return;
      saveSettings(withSetting(key, list.filter((x) => x !== e)), `${title}에서 "${entryText(e)}"${eul(entryText(e))} 뺐고`);
    });
    chips.append(el('li', marks ? { 'data-unused': unusedId(key, e) } : {}, isRegex(e) && el('span', { class: 'tag', text: '정규식', title: '정규식' }), el('code', { class: 'entry', text: entryText(e) }), rm));
  }
  box.append(chips);

  const input = el('input', { type: 'text', placeholder, 'aria-label': `${title} 추가`, autocomplete: 'off', spellcheck: 'false' });
  const re = regex ? el('input', { type: 'checkbox' }) : null;
  const err = el('p', { class: 'field-error small', role: 'alert' });
  const form = el('form', { class: 'add' }, input,
    re && el('label', { class: 'small check', title: '고급: 패턴으로 찾습니다. 예) CUST-\\d{6}' }, re, ' 정규식'),
    el('button', { type: 'submit', text: '추가' }));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const r = check(input.value, re?.checked ?? false);
    if (r.error) return void (err.textContent = r.error);
    if (list.some((x) => sameEntry(x, r))) return void (err.textContent = '이미 목록에 있습니다.');
    if (confirmAdd && !confirm(confirmAdd(r))) return;
    saveSettings(withSetting(key, [...list, r]), `${title}에 "${entryText(r)}"${eul(entryText(r))} 넣었고`);
  });
  box.append(form, err);
  return box;
}

/** A config entry from the form, or { error } saying what is wrong with it. */
function patternFrom(text, regex, minLength) {
  const t = text.trim();
  if (!t) return { error: '내용을 입력하세요.' };
  if (!regex) return t.length < minLength ? { error: `${minLength}글자 이상이어야 합니다.` } : t;
  try {
    new RegExp(t, 'u');
  } catch (e) {
    return { error: `정규식이 올바르지 않습니다: ${e.message}` };
  }
  return { pattern: t, regex: true };
}

/**
 * Learning ahead in one place: the switches for what to read (cred, proj; none while the settings
 * cannot be read), and the button that reads it now with the last scan's result, which the poll
 * keeps painting in learnedBox. Nothing sends file contents.
 */
// The line below sits inside the label, so it lines up with the name whatever the checkbox's width.
const learnSource = (input, name, where) => el('label', { class: 'check learn-source' }, input,
  el('span', { class: 'learn-source-text' }, el('span', { text: name }), el('span', { class: 'muted small', text: where })));

function learnSetting(cred, proj) {
  return el('div', { class: 'setting' }, el('h3', { text: '미리 기억하기' }),
    el('p', { class: 'muted small help' }, '비밀번호처럼 문맥이 있어야 알아보는 값을 파일에서 미리 기억해 처음부터 가립니다. 파일 내용은 보내지 않습니다.'),
    // Both alike: a short name, and below it where the files are.
    cred && learnSource(cred, '자격증명 파일', CREDENTIAL_WHERE),
    proj && learnSource(proj, '프로젝트 .env 파일', 'Claude Code로 작업한 프로젝트마다 .env · .env.local'),
    el('div', { class: 'learn-row' },
      el('p', { class: 'small muted' }, '켜 둔 것은 프록시를 시작할 때와 설정을 저장할 때 읽습니다. 꺼도 이미 기억한 값은 잊지 않습니다.'),
      learnButton),
    learnedBox);
}

// The "allowBinary" choice by whether the proxy reads the text in files ("inspectBinary", fixed at startup).
// The label says what happens to a file, so no help line is needed to tell the choices apart.
const binSendLabel = () => ({ strip: '값이 보이는 파일만 빼고 요청을 보냄', block: '값이 안 보일 때만 요청을 보냄' })[conf?.inspecting] ?? '요청을 그대로 보냄';
const BIN_BLOCK = '요청을 보내지 않음';
// What happens to a file whose text shows values ("strip": left out, "block": the request refused).
const binAction = () => (conf?.inspecting === 'strip' ? '그 파일만 빼고 보내지만' : '막지만');

function renderSettings() {
  const body = $('settings-body');
  body.replaceChildren();
  if (!conf) {
    body.append(el('p', { class: confError ? 'field-error' : 'muted', text: confError || '불러오는 중…' }));
    // The scan does not need the settings: its button stays usable when they cannot be read.
    if (confError) body.append(learnSetting(null, null));
    return;
  }
  const s = conf.settings;

  // A hand edit not applied yet is said on 개요 only (renderAlerts, applyFileEdits): the form below shows the file.
  if (conf.teamError) {
    body.append(el('div', { class: 'alert warn' }, el('strong', { text: '공용 설정 파일을 읽지 못했습니다.' }),
      el('span', { class: 'alert-detail', text: conf.teamError }),
      el('span', { class: 'alert-detail', text: '고치기 전에는 설정을 저장할 수 없습니다. 지금은 마지막으로 읽은 내용으로 가립니다.' })));
  }
  for (const w of conf.warnings) body.append(el('p', { class: 'alert warn small', text: w }));

  body.append(
    listEditor({
      key: 'dictionary', title: '가릴 단어',
      help: '코드명·고객사명·사람 이름처럼 자동으로는 못 찾지만 밖으로 나가면 안 되는 말을 넣습니다. 대소문자와 상관없이 가립니다.',
      placeholder: '예) Project Falcon, 홍길동, Acme', regex: true,
      check: (t, r) => patternFrom(t, r, 2), marks: true,
      confirmRemove: (e) => `"${entryText(e)}"${eul(entryText(e))} 가릴 단어에서 뺄까요?\n\n- 이 단어로 기억한 값은 남은 설정이 더는 찾지 않으면 잊습니다. 잊은 값은 앞으로 그대로 보냅니다.${isRegex(e) ? '\n- 앞뒤 문맥을 보는 정규식이면 기억한 값을 알아보지 못해 잊지 않을 수 있습니다. 그때는 통계 탭의 가린 값에서 그 값의 가리지 않기를 누르세요.' : ''}\n- ${CACHE_COST}`,
    }),
    listEditor({
      key: 'domains', title: '가릴 도메인',
      help: '이 도메인과 하위 도메인을 가립니다. 이 도메인에만 접속하는 ssh·curl은 원래 주소로 실행하고 gh·git push 등은 막습니다.',
      placeholder: '예) example.com',
      check: (t) => {
        const d = domainOf(t);
        if (!d) return { error: '도메인을 입력하세요.' };
        return DOMAIN_RE.test(asciiDomain(d)) ? d : { error: `도메인 모양이 아닙니다: ${d}` };
      },
      marks: true,
      confirmRemove: (e) => `"${e}"${eul(e)} 가릴 도메인에서 뺄까요?\n\n- 이 도메인으로 기억한 값은 남은 설정이 더는 찾지 않으면 잊습니다. 잊은 값은 앞으로 그대로 보냅니다.\n- ${CACHE_COST}`,
    }),
    listEditor({
      key: 'allow', title: '가리지 않을 값',
      help: '잘못 가려지는 값(오탐)을 넣으면 그 값은 그대로 보냅니다. 값 전체가 같을 때만 적용됩니다.',
      placeholder: '예) test-build-01', regex: true,
      check: (t, r) => patternFrom(t, r, 1),
      confirmAdd: (e) => `"${entryText(e)}"${eul(entryText(e))} 가리지 않을 값에 넣을까요?\n\n- 앞으로 이 값은 가리지 않고 그대로 보냅니다.\n- 이미 기억한 값이면 그 값도 잊습니다.`,
    }),
  );

  if (conf.team.length) {
    const shared = el('div', { class: 'setting' }, el('h3', { text: '공용 설정(읽기 전용)' }),
      el('p', { class: 'muted small help' }, '설정 파일의 ', code('include'), '에 적은 팀 공용 파일입니다. 여기 항목도 위 목록과 함께 적용됩니다. 고치려면 그 파일을 고친 뒤 개요 경고의 "파일 내용 적용"을 누르세요.'));
    for (const t of conf.team) {
      const lists = [['가릴 단어', t.dictionary, 'dictionary'], ['가릴 도메인', t.domains, 'domains'], ['가리지 않을 값', t.allow]].filter(([, v]) => v.length);
      shared.append(el('p', { class: 'muted small path-note' }, code(t.path)));
      for (const [name, v, key] of lists) {
        shared.append(el('p', { class: 'small' }, `${name} ${v.length}개: `, ...v.flatMap((e, i) => [i ? ', ' : '',
          el('span', key ? { 'data-unused': unusedId(key, e) } : {}, el('span', { class: 'entry', text: entryText(e) }))])));
      }
      if (!lists.length) shared.append(el('p', { class: 'muted small', text: '항목이 없습니다.' }));
    }
    body.append(shared);
  }

  const binOpt = (on, text) => {
    const r = el('input', { type: 'radio', name: 'allow-binary', value: on ? 'send' : 'block' });
    r.checked = !!s.allowBinary === on;
    r.addEventListener('change', () => {
      const ask = conf.inspecting
        ? `이미지·PDF를 보낼까요?\n\n- 안의 글자를 읽어 가릴 값이 보이면 ${binAction()}, 글자 인식이 완전하지 않아 놓치는 값이 있습니다.\n- 파일 안의 값을 가리지는 않습니다.`
        : '이미지·PDF를 내용 검사 없이 보낼까요?\n\n- 그 안에 든 글자(스크린샷 속 이메일, 문서 속 주민번호 등)는 가려지지 않습니다.';
      if (on && !confirm(ask)) return renderSettings();
      saveSettings(withSetting('allowBinary', on), on ? '이미지·PDF를 보내기로 했고' : '이미지·PDF를 보내지 않기로 했고');
    });
    return el('label', { class: 'check' }, r, ` ${text}`);
  };
  // The default first: sending while inspected, else blocking.
  const binOpts = () => {
    const block = binOpt(false, BIN_BLOCK);
    const send = binOpt(true, binSendLabel());
    return conf.inspecting ? [send, block] : [block, send];
  };
  body.append(el('div', { class: 'setting' }, el('h3', { id: 'allow-binary-q', text: '이미지·PDF' }),
    el('div', { class: 'radios', role: 'radiogroup', 'aria-labelledby': 'allow-binary-q' }, ...binOpts()),
    el('p', { class: 'muted small help', text: conf.inspecting
      ? '글자 인식이 놓치는 값은 나갑니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.'
      : '안의 글자는 검사하지 않습니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.' }),
    // What to do with a file whose metadata cannot be cleaned ("binaryCleanFail") is left to the
    // config file: a second send/block choice here read as competing with this one.
  ));

  const cred = el('input', { type: 'checkbox' });
  cred.checked = !!s.learnCredentials;
  cred.addEventListener('change', () => saveSettings(withSetting('learnCredentials', cred.checked), cred.checked ? '자격증명 파일 미리 기억을 켰고' : '자격증명 파일 미리 기억을 껐고'));
  const proj = el('input', { type: 'checkbox' });
  proj.checked = !!s.learnProjects;
  proj.addEventListener('change', () => {
    // Asked once here, not on every press of the button: from now on start and every save read them.
    if (proj.checked && !confirm('Claude Code가 작업한 프로젝트마다 .env와 .env.local을 읽을까요?\n\n- 지금, 그리고 프록시를 시작할 때와 설정을 저장할 때마다 읽습니다.\n- 이름이 비밀번호·토큰 같은 말로 끝나는 항목의 값 중 짧지도 흔하지도 않은 것만 미리 기억합니다.\n- 파일 내용은 밖으로 보내지 않습니다.\n- 비밀이 아닌 값이 잘못 기억되면 설정의 "가리지 않을 값"에 넣으세요.')) return renderSettings();
    saveSettings(withSetting('learnProjects', proj.checked), proj.checked ? '프로젝트 .env 미리 기억을 켰고' : '프로젝트 .env 미리 기억을 껐고');
  });
  body.append(learnSetting(cred, proj));

  // The port, the API address and the config file's path are on the 관리 tab (renderConnection):
  // what is changed in the file by hand. A change here is saved to it without opening it.
  markUnused();
}

// --- how many times each entry masked ---
// Marked on their chips, not warned about: most terms of a dictionary never come up, and that is
// fine. An entry nothing came from says "아직 안 나옴", one that masked says how many times. Both
// come with the config (GET api/config: unused, counts, unusedSince; report.ts names an entry as
// written, a regex one as /pattern/), and again when the snapshot says they may have changed
// (syncUnused).

const unusedId = (key, e) => `${key}\n${typeof e === 'string' ? e : isRegex(e) ? `/${e.pattern}/` : e.pattern}`;
const unusedSig = (list, since) => JSON.stringify([since ?? '', (list ?? []).map((u) => u.key)]);
/**
 * What can change the counts or which entries are unhit without changing the unhit count per key
 * (one forgotten as another is first hit): a hit (total), a new label, a forgotten value, a save, a
 * reset, a restart (hand edits).
 */
const unusedCause = (p, report) => JSON.stringify([p.started, report?.since, report?.total, report?.distinct, p.vaultSize, p.vaultSlots, last?.settingsRev]);

function markUnused() {
  const body = $('settings-body');
  const cold = new Set((conf?.unused ?? []).map((u) => `${u.key}\n${u.entry}`));
  const counts = new Map((conf?.counts ?? []).filter((c) => c.count > 0).map((c) => [`${c.key}\n${c.entry}`, c.count]));
  const since = conf?.unusedSince ? `${when(conf.unusedSince)}부터` : '통계를 센 뒤로';
  for (const node of body.querySelectorAll('[data-unused]')) {
    const on = cold.has(node.dataset.unused);
    node.classList.toggle('cold', on);
    let note = node.querySelector('.unseen');
    // No legend under the list: what the marks mean is on hover (and in docs/operations.md).
    if (on && !note) node.querySelector('.entry').after(note = el('span', { class: 'unseen', text: '아직 안 나옴' }));
    if (on) note.title = `${since} 가린 적이 없습니다. 철자가 틀렸을 수도 있습니다.`;
    if (!on && note) note.remove();
    const count = on ? undefined : counts.get(node.dataset.unused);
    node.classList.toggle('counted', count !== undefined);
    let hits = node.querySelector('.entry-hits');
    if (count === undefined) hits?.remove();
    else {
      if (!hits) node.querySelector('.entry').after(hits = el('span', { class: 'entry-hits' }));
      hits.textContent = `${n(count)}번`;
      hits.title = `${since} ${n(count)}번 가림`;
    }
  }
}

let unusedSyncing = false;
/** The snapshot has unhit entries by key only: when their counts or a cause (unusedCause) changed, fetch the card's list again. */
async function syncUnused(p, report) {
  // No stats (a memory-only vault): the list is always empty.
  if (!conf || !report || unusedSyncing || !confWanted()) return;
  const now = report.total ? report.unused : [];
  const cause = unusedCause(p, report);
  const same = unusedSig(now, report.since) === unusedSig(conf.unused, conf.unusedSince);
  // First look after a load (conf.unusedCause unset): fetched once, as something may have changed
  // between that load and this snapshot without changing the counts.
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
        conf.counts = got.counts;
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
// The sentence can hold real values: it goes with the tab and with 지우기.

const PREVIEW_MAX = 20000; // the server's limit
const PREVIEW_PAUSE_MS = 300;

const preview = (() => {
  const text = el('textarea', { rows: '8', placeholder: '보낼 문장을 넣으면 바로 가려 봅니다. 예) Project Falcon 일정은 010-1234-5678로 연락 주세요', 'aria-label': '미리 가려 볼 문장' });
  const clear = el('button', { type: 'button', class: 'small', text: '지우기' });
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
    const found = Object.entries(result.found).map(([k, c]) => `${kindName(k)} ${n(c)}개`);
    out.append(el('pre', { class: 'mono', text: result.masked }),
      el('p', { class: 'muted small', text: found.length ? `처음 보는 값: ${found.join(', ')} · 미리 가려 보기라 기억하지 않습니다` : '처음 보는 값이 없습니다. 이미 기억한 값은 같은 자리표시자로 가립니다.' }));
  };
  const settle = (got, why) => {
    result = got;
    note = why;
    show();
  };
  async function run() {
    clearTimeout(pause);
    const mine = ++gen;
    const t = text.value;
    if (!t.trim()) return settle(null, '');
    if (t.length > PREVIEW_MAX) return settle(null, `${n(PREVIEW_MAX)}자까지 가려 볼 수 있습니다. 지금 ${n(t.length)}자입니다.`);
    let got = null;
    let why = '';
    let lost = false;
    try {
      const res = await api('api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) });
      if (!res.ok) {
        const detail = res.status === 400 ? `(${(await res.text()).slice(0, 200)})` : '';
        why = `가려 보지 못했습니다. ${failure(res.status)}${detail}`;
      } else got = await res.json();
    } catch {
      lost = true;
      why = `가려 보지 못했습니다. ${failure(0)}`;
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
      // 지우기 under the result, at the end: between the box and the result it read as either's.
      box.append(el('div', { class: 'preview' }, text, out, clear));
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
const fresh = (p, report) => !p.requests && !p.recent.length && !report?.total && !learnedOf(p);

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
  if (at && !at.disabled) return at.focus({ preventScroll: true });
  // Else the first thing that takes focus in the innermost row still there, or the rows around it
  // (a candidate row whose buttons went with values hidden: its kind's header).
  for (const row of rows.reverse()) {
    const first = focusables(row).find((e) => !e.disabled);
    if (first) return first.focus({ preventScroll: true });
  }
}

function draw(force = false) {
  if (!last) return;
  const { proxy: p, report } = last;
  const s = $('status');
  // Disconnected, the proxy runs but new sessions skip it: not green.
  const off = last.onOff && (last.onOff.state === 'off' || last.onOff.state === 'mixed');
  s.className = stale || off ? 'status down' : 'status ok';
  s.textContent = stale || (off ? (last.onOff.state === 'mixed' ? '일부 프로필만 연결 끊김' : '연결 끊김 · 가리지 않음') : `${ago(p.started)}째 작동 중`);
  s.title = stale || `${dateTime(p.started)} 시작 · ${dateTime(last.now)} 갱신`; // the bar may cut the text short

  if (force) drawn = {};
  const part = (name, data, paint) => {
    const key = JSON.stringify(data);
    if (drawn[name] === key) return;
    drawn[name] = key;
    const spot = focusSpot();
    paint();
    restoreFocus(spot);
  };
  const lastBad = p.recent.find(isBad);
  part('top', [today(), p.vaultKinds, p.blocked, p.upstreamErrors, p.restoreErrors, p.activitySince, lastBad?.id, lastBad?.outcome, p.vaultSize, p.vaultSlots, p.vaultRoom?.used, p.requests, p.recent.length > 0, p.started,
    report && [report.since, report.total, report.distinct, report.binary, report.files, report.exposed], p.heldFiles?.length, last.inspectMode, reveal, last.upstream, last.weakened, last.pendingFile, last.learned, last.settingsRev, last.inspector, last.restart, last.keyStore, last.onOff], () => {
    renderStats(p, report);
    renderAlerts(p, report);
    // From another tab, a dot on 개요 says something there needs a look.
    $('tab-overview').querySelector('.tab-dot').hidden = !$('alerts').children.length;
    // Nothing has come through yet: say what to do, rather than leave two empty lists to guess from.
    $('welcome').hidden = !fresh(p, report);
    // On the 관리 tab, greyed out when there is nothing to clear.
    $('reset').disabled = !report?.total && !report?.binary.length && !report?.files?.length && !p.requests && !p.recent.length;
    // One start after a reset; 모두 잊기 starts the stats over alone, so then both are named.
    $('reset').title = report && report.since !== p.activitySince
      ? `가린 횟수는 ${dateTime(report.since)}부터, 최근 요청은 ${dateTime(p.activitySince)}부터 센 기록`
      : `${dateTime(p.activitySince)}부터 센 기록`;
    $('reset-help').textContent = report ? '가린 횟수와 최근 요청 목록, 차단·오류 횟수를 처음부터 다시 셉니다.' : '최근 요청 목록과 차단·오류 횟수를 처음부터 다시 셉니다.';
    $('forget-all').disabled = !p.vaultSize && !p.vaultSlots && !shadowHeld();
    renderSwitch(last.onOff);
    $('copy-diagnostics').disabled = false;
    learnButton.disabled = learning;
  });
  part('connection', [last.connection, last.upstream, last.pendingFile?.port, last.pendingFile?.upstream, Boolean(last.onOff?.installed)],
    () => renderConnection(last.connection, last.upstream, last.pendingFile, Boolean(last.onOff?.installed)));
  part('unusedDay', [today()], markUnused); // "오늘 09:12부터" becomes "어제 …" after midnight
  syncUnused(p, report);
  part('learned', [today(), last.learned, reveal], () => renderLearned(last.learned));
  // A session no longer counted (the stats were reset, or it was among the oldest dropped): back to all.
  if (sessionFilter && last.sessions && !last.sessions.some((s) => s.id === sessionFilter)) {
    sessionFilter = '';
    sessionStorage.removeItem('trustbutmask-session');
  }
  const sess = sessionFilter && last.sessionReport?.id === sessionFilter ? last.sessionReport : null;
  part('sessions', [today(), last.sessions, sessionFilter, sessionsAll, report?.total], () => renderSessions(last.sessions, report?.total));
  part('scope', [today(), last.sessions, sessionFilter, report?.since], () => renderScope(last.sessions, report?.since));
  part('kinds', [today(), report?.since, report?.byKind, report?.top, report?.distinct, p.vaultKinds, reveal, search, sess], () => renderKinds(p, report, sess));
  part('files', [today(), report?.since, report?.files, p.heldFiles, p.keptFiles, reveal, fileSearch, sessionFilter], () => renderFiles(report, p.heldFiles ?? [], new Set(p.keptFiles ?? []), sessionFilter));
  part('shadow', [today(), last.shadow, reveal, sessionFilter], () => renderShadow(last.shadow, sessionFilter));
  part('recent', [today(), p.started, p.recent, p.activitySince, recentAll, recentFilter, reveal, p.keptFiles, p.blocked + p.upstreamErrors + p.restoreErrors > 0], () => {
    const kept = new Set(p.keptFiles ?? []);
    if (fileRun !== p.started) dropFiles(); // a restart: the same ids now name other files
    fileRun = p.started;
    dropFiles(kept);
    renderRecent(p.recent, p.activitySince, kept, p.blocked + p.upstreamErrors + p.restoreErrors, p.recentSessions);
  });
  // Parts painted just now set their buttons from the snapshot: while it is stale they stay off.
  if (stale) setStale(true);
}

function showError(text) {
  const s = $('status');
  s.className = 'status down';
  // What is on screen is from the last good poll: say so, grey it out, and keep its buttons from
  // acting on it.
  stale = last && !locked ? `${text} · ${dateTime(last.now)} 기준 화면` : ''; // locked: that screen is hidden
  s.textContent = s.title = stale || text; // the bar may cut the text short
  setStale(Boolean(stale));
}

/** Off again only through a good poll, which redraws every part and so resets the buttons. */
function setStale(on) {
  $('main').classList.toggle('stale', on);
  preview.offline(on);
  if (on) {
    for (const b of document.querySelectorAll('#reset, #forget-all, #copy-diagnostics, #alerts button, .forget button, .labels button, .shadow-actions button')) b.disabled = true;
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
    showError('토큰 없음');
    return;
  }
  try {
    const q = new URLSearchParams({ top: String(TOP_ALL) });
    if (reveal) q.set('values', '1');
    if (sessionFilter) q.set('session', sessionFilter);
    const res = await api(`api?${q}`);
    if (mine !== generation) return; // an older poll must not lock or unlock over a newer one
    setLocked(res.status === 403);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (mine === generation) {
      const wasStale = Boolean(stale);
      stale = '';
      last = data;
      setStale(false);
      draw(wasStale); // buttons were disabled while stale: let draw set them again
    }
  } catch (err) {
    if (mine !== generation) return;
    showError(err.message === 'HTTP 403' ? '토큰이 맞지 않음' : err.message.startsWith('HTTP ') ? `프록시 응답 오류(${err.message})` : '프록시가 응답하지 않음(꺼져 있거나 다시 시작하는 중)');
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
  $('reveal-text').textContent = on ? '실제 값 숨기기' : '실제 값 보기';
}

/**
 * Take every secret off the screen, for the hide button and a hidden tab alike: values in the
 * last snapshot (redrawn now: hiding must not wait for the network), opened files, the settings
 * (dictionary terms are confidential like values; it saves on each change, so nothing is lost),
 * the kinds' and files' searches, the preview sentence and a notice that can name a term. leave: the hide
 * button, before a screen share: the settings tab goes too, to 개요. A hidden browser tab stays
 * on it and loads the settings again when it shows (visibilitychange).
 */
function hideValues(leave = false) {
  setReveal(false);
  generation++; // a ?values=1 poll still in flight must not put the values back into `last`
  dropFiles();
  clearNotice();
  preview.reset();
  search = fileSearch = '';
  $('kind-search').value = $('file-search').value = '';
  dropConfig();
  if (leave && activeTab === 'settings') showTab('overview');
  if (last?.report) {
    // The part and length stay: they are sent with values hidden too.
    for (const r of [...last.report.top, ...(last.report.exposed ?? [])]) delete r.value;
  }
  for (const r of last?.sessionReport?.top ?? []) delete r.value;
  // Sent unmasked with values showing: gone until the next poll brings them masked.
  for (const s of last?.sessions ?? []) {
    delete s.cwd;
    delete s.title;
  }
  for (const f of last?.proxy?.heldFiles ?? []) for (const h of f.hits ?? []) delete h.value;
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

/** Why an action failed, in words; the server's own message (English) stays as a detail. */
function failure(status, detail) {
  const why = {
    403: '토큰이 맞지 않습니다. 터미널에서 npm run dashboard -- --open으로 다시 여세요.',
    409: '지금 실행 방식에서는 쓸 수 없는 기능입니다.',
    500: '프록시가 파일을 읽거나 쓰지 못했거나 내부 오류가 났습니다. 프록시 로그를 확인하세요.',
    503: '그사이 다른 프로그램이 파일을 계속 고치고 있었습니다. 잠시 뒤 다시 하세요.',
  }[status] ?? (status ? `HTTP ${status}` : '프록시가 응답하지 않습니다.');
  return detail ? `${why}\n\n(${detail})` : why;
}

/** A line under the summary saying what the last action did; it goes away on its own. */
function clearNotice() {
  clearTimeout(noticeTimer);
  $('notice').hidden = true;
  $('notice').textContent = '';
}

function notify(text) {
  const box = $('notice');
  box.textContent = text;
  box.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(clearNotice, 10000); // the text goes too: it can name a term
}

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
    else if (res.status === 409 && conflict) alert(`${failed}. ${conflict}`);
    else alert(`${failed}. ${failure(res.status, (await res.text()).slice(0, 300))}`);
  } catch {
    alert(`${failed}. ${failure(0)}`);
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
const closeKinds = (kinds) => kinds.forEach((k) => (openKinds.delete(k), allLabels.delete(k)));

const CACHE_COST = '다음 요청 한 번은 프롬프트 캐시를 다시 만들어서 조금 느리고 비용이 더 듭니다.';
const CACHE_NOTE = `- 진행 중인 대화에 그 값이 남아 있으면 다음 요청에서 새 자리표시자로 다시 가립니다.\n- ${CACHE_COST}`;

const stats = () => Boolean(last?.report);

const forget = (kind, count, hits) =>
  act(`${kindName(kind)} 값을 모두(${n(count)}개) 잊을까요?\n\n${stats() ? '- 이 유형의 가린 횟수는 통계에서 빠집니다.\n' : ''}${CONTEXT_NOTE(kind)}${MACHINE_NOTE(kind)}${CACHE_NOTE}`,
    'api/forget', { kind }, '잊지 못했습니다', () => {
      closeKinds([kind]);
      preview.rerun();
      notify(`${kindName(kind)} ${n(count)}개를 잊었습니다.${stats() && hits ? ` 가린 횟수에서 ${n(hits)}번이 빠졌습니다.` : ''}`);
    });

// Values seen only with context (DB_PASSWORD=…, an ARN): once forgotten, one without it goes out.
const CONTEXT_NOTE = (kind) => ['SECRET', 'AWS_ACCOUNT'].includes(kind)
  ? '- 주의: 비밀번호·계정 ID처럼 앞뒤 문맥이 있어야 알아보는 값은 잊은 뒤 문맥 없이 나오면 가리지 않고 나갑니다. 실제 비밀이면 취소하세요. 프로젝트 .env 파일의 값이면 잊어도 설정의 미리 기억하기에서 "지금 읽기"로 다시 배울 수 있습니다.\n' : '';

// This computer's names are known ahead, not detected (src/machine.ts): once forgotten they go out
// as written until the next start or settings save learns them again.
const MACHINE_KINDS = ['USERNAME', 'HOSTNAME'];
// A person's name (NAME) is one the user chose in shadow mode or the git config's: only the latter comes back.
const MACHINE_NOTE = (kind) => MACHINE_KINDS.includes(kind)
  ? '- 사용자명·PC 이름은 탐지하는 값이 아니라 미리 기억하는 값이라, 잊으면 다음에 프록시가 시작하거나 설정을 저장할 때까지 가리지 않고 나갑니다. 그때 다시 기억합니다. 앞으로 가리지 않으려면 설정의 "가리지 않을 값"에 넣으세요.\n'
  : kind === 'NAME' ? '- git 설정에 적힌 이름은 다음에 프록시가 시작하거나 설정을 저장할 때 다시 기억합니다. 앞으로 가리지 않으려면 설정의 "가리지 않을 값"에 넣으세요.\n' : '';

/** The question before 가리지 않기, by how the kind is found. shown: the whole value is on screen. */
function unmaskQuestion(r, kind) {
  const shown = r.value !== undefined;
  const what = shown ? `"${r.value}"` : `${bare(r.label)}의 값`;
  // A name's forms are held together (src/machine.ts): allowing one lets them all go out.
  const machine = MACHINE_KINDS.includes(kind) ? `- 이 컴퓨터의 ${kindName(kind)}${eun(kindName(kind))} 여러 모양(전체 이름, 줄인 이름, 소문자)을 한 묶음으로 가립니다. 하나를 넣으면 묶음 전체를 가리지 않습니다.\n` : '';
  const how = {
    DICT: '- 이 값을 찾은 가릴 단어 항목을 설정에서 뺍니다. 그 항목으로 찾던 다른 모양(대소문자가 다른 것 등)도 함께 가리지 않습니다.\n- 정규식이나 공용 설정의 항목으로 찾은 값이면 이 값만 가리지 않을 값에 넣습니다.\n',
    DOMAIN: '- 이 도메인을 가릴 도메인에서 뺍니다. 하위 도메인과 대소문자가 다른 모양도 함께 가리지 않습니다.\n- 공용 설정의 도메인이면 이 값만 가리지 않을 값에 넣습니다.\n',
  }[kind] ?? `- 가리지 않을 값에 넣습니다. 앞으로 이 값은 가리지 않고 그대로 보냅니다.\n${machine}`;
  // A key or password found by its context: say what a mistake costs.
  const blind = kind === 'SECRET' ? '- 비밀번호·키로 찾은 값입니다. 실제 비밀이면 누르지 마세요. 앞으로 가리지 않고 그대로 보냅니다.\n' : '';
  return `${what}${eul(shown ? r.value : '값')} 가리지 않을까요?\n\n${how}${blind}- 기억한 값도 잊습니다.\n- ${CACHE_COST}`;
}

/**
 * From a kind's list: stop masking one value. The page sends its label, never the value; the
 * proxy takes out the term or domain that finds it, or puts the value into allow, and saves the
 * settings, which forgets it (src/proxy.ts unmask). The page stays where it is, so several values
 * can go one after another: the settings are loaded for the save (it needs the file's version)
 * and dropped again unless their tab shows.
 */
async function unmaskOne(r, kind) {
  if (!confirm(unmaskQuestion(r, kind))) return;
  confHold++;
  try {
    await unmaskSave(r, kind);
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
      alert(`적용하지 않았습니다. ${confError || '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.'}`);
      return;
    }
    if (conf.teamError) {
      alert(`적용하지 않았습니다. 공용 설정 파일을 읽지 못했습니다. ${conf.teamError}`);
      return;
    }
    if (conf.applied) return; // applied meanwhile (a restart, another tab)
    const own = JSON.stringify(conf.running) !== JSON.stringify(conf.settings);
    const list = own ? changes(conf.running, conf.settings) : [];
    if (!conf.teamApplied) list.push('공용 설정 파일');
    if (!list.length) list.push(...changes(conf.running, conf.settings));
    const less = weaker(conf.running, conf.settings);
    // weaker() weighs one's own lists; a shared entry not to mask is weighed by the proxy (pendingChange).
    if (!less.length && last?.pendingFile?.weaker) less.push('공용 설정 파일의 변경으로 일부 내용이 가려지지 않고 나갈 수 있음');
    const sharedOnly = !own && !conf.teamApplied;
    if (!confirm(`${sharedOnly ? '공용 설정 파일의 바뀐 내용을 적용할까요?' : '설정 파일에 직접 고친 내용을 적용할까요?'}\n\n바뀐 것:\n- ${list.join('\n- ')}${less.length ? `\n\n덜 가리게 되는 것:\n- ${less.join('\n- ')}` : ''}`)) return;
    await postSave('api/config', { version: conf.version, settings: conf.settings }, () => '설정 파일 내용을');
  } finally {
    applying = false;
    confHold--;
    if (!confWanted()) dropConfig(true);
    refresh();
  }
}

async function unmaskSave(r, kind) {
  await loadConfig();
  if (!conf) {
    alert(`바꾸지 않았습니다. ${confError || '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.'}`);
    return;
  }
  if (!handEditsOk(false)) return;
  // Worded when the save answers: values hidden meanwhile (hideValues) must not come back in the notice.
  await postSave('api/unmask', { label: r.label, numbering: last?.proxy.numbering, version: conf.version }, (res) => [
    ...res.removed.map((x) => `${x.key === 'domains' ? '가릴 도메인' : '가릴 단어'}에서 ${reveal ? `"${entryText(x.entry)}"${eul(entryText(x.entry))}` : '항목 하나를'} 뺐고`),
    ...(res.allowed ? [res.added ? `가리지 않을 값에 ${reveal && r.value !== undefined ? `"${r.value}"${eul(r.value)}` : `${bare(r.label)}의 값을`} 넣었고` : '이미 가리지 않을 값에 있는 값이라 기억만 잊었고'] : []),
    ...(res.dropped ? ['더는 찾는 항목이 없는 값이라 기억만 잊었고'] : []),
  ].join(', '), (status, text) => {
    if (status === 404) return notify('이미 기억에 없는 값입니다.'), true;
    if (status === 409 && text.startsWith('labels were numbered')) {
      return alert('이 화면을 연 뒤 다른 곳에서 값을 유형째 잊었거나 프록시가 다시 시작해서, 같은 자리표시자가 지금은 다른 값일 수 있습니다. 바꾸지 않았습니다. 새로 고친 목록에서 다시 고르세요.'), true;
    }
    return false;
  });
}

/** Shadow mode holds candidates or judgment counts: 모두 잊기 forgets them too. */
const shadowHeld = () => Boolean(last?.shadow && (last.shadow.candidates.length || Object.values(last.shadow.tally ?? {}).some((t) => Object.keys(t ?? {}).length)));
const SHADOW_NOTE = () => (shadowHeld() ? '\n- 그림자 모드의 후보와 판정 기록도 잊습니다.' : '');

const forgetAll = () => {
  const values = Boolean(last?.proxy.vaultSize); // the question asked decides what to say after
  const slots = Boolean(last?.proxy.vaultSlots);
  return act(values
    ? `기억한 값을 모두(${n(last.proxy.vaultSize)}개) 잊을까요?\n\n${stats() ? '- 통계도 처음부터 셉니다.\n' : ''}${SHADOW_NOTE().slice(1)}${shadowHeld() ? '\n' : ''}${last.proxy.vaultKinds.some((k) => CONTEXT_NOTE(k.kind)) ? CONTEXT_NOTE('SECRET') : ''}${last.proxy.vaultKinds.some((k) => MACHINE_NOTE(k.kind)) ? MACHINE_NOTE('USERNAME') : ''}${CACHE_NOTE}`
    // No values: nothing in a conversation to mask again, only the numbers kept free.
    : !last?.proxy.vaultSlots
      ? `그림자 모드의 후보와 판정 기록을 잊을까요?\n\n- 기억한 값은 없습니다.${stats() ? '\n- 통계도 처음부터 셉니다.' : ''}`
      : `남겨 둔 번호 기록을 비울까요?\n\n- 기억한 값은 없지만 하나씩 잊은 값의 번호를 다시 쓰지 않으려고 남겨 둔 기록이 있습니다.${stats() ? '\n- 통계도 처음부터 셉니다.' : ''}${SHADOW_NOTE()}`,
    'api/forget-all', null, '잊지 못했습니다', () => {
      closeKinds([...openKinds, ...allLabels]);
      preview.rerun();
      notify(`${values ? '기억한 값을 모두 잊었습니다.' : slots ? '남겨 둔 번호 기록을 비웠습니다.' : '그림자 모드의 후보와 판정 기록을 잊었습니다.'}${stats() ? ' 가린 횟수도 처음부터 다시 셉니다.' : ''}`);
    });
};

// What the button reads was agreed to when it was turned on: no question here.
const learnNow = () => {
  const s = conf?.running; // what the proxy reads now, not a hand edit of the file not yet applied
  if (s && !s.learnCredentials && !s.learnProjects && !conf.learnPaths) return notify('읽을 파일이 없습니다. 위에서 읽을 것을 먼저 켜세요.');
  return act(null, 'api/learn', null, '미리 기억하지 못했습니다', (r) => {
    if (!r) return;
    preview.rerun(); // learned values change how the sentence is masked
    if (!r.files) return notify('읽은 파일이 없습니다. 자세한 내용은 설정의 미리 기억하기에 있습니다.');
    const added = addedText(r.added);
    notify(`파일 ${n(r.files)}개를 읽었습니다. ${added ? `${added}를 새로 기억했습니다.` : '새로 기억한 값은 없습니다.'} 자세한 결과는 설정의 미리 기억하기에 있습니다.`);
  }, '읽을 파일이 없습니다. 설정의 미리 기억하기에서 읽을 것을 먼저 켜세요.', learnBusy);
};

/** The button says it is reading and cannot start a second scan; a poll in between keeps it off. */
const learnBusy = {
  start() {
    learning = true;
    learnAll = false;
    const b = learnButton;
    b.disabled = true;
    b.setAttribute('aria-busy', 'true');
    b.textContent = '읽는 중…';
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
/** Why the switch left a settings file alone (src/switch.ts ProfileState). */
const SKIP_WHY = {
  other: '다른 API 주소가 있음',
  nohooks: '훅이 없어 설치 스크립트를 다시 실행해야 함',
  gone: '파일이 없음',
  unreadable: '올바른 settings 파일이 아님',
};

function renderSwitch(sw) {
  // Hidden only with nothing installed: every profile left alone still says why.
  $('switch-row').hidden = !sw?.installed;
  if (!sw?.installed) return;
  const on = sw.state === 'on';
  const b = $('switch');
  b.hidden = sw.state === 'none';
  b.textContent = on ? '끊기' : '연결';
  b.className = on ? 'danger small' : 'small';
  b.setAttribute('aria-label', on ? '프록시 연결 끊기' : '프록시 연결');
  const skipped = sw.skipped.length ? ` 바꾸지 않은 파일이 있습니다. ${sw.skipped.map((p) => `${p.settings}(${SKIP_WHY[p.state] ?? p.state})`).join(', ')}` : '';
  $('switch-help').textContent = sw.state === 'none'
    ? `연결하거나 끊을 수 있는 프로필이 없습니다.${skipped}`
    : on
    ? `연결되어 있습니다. 끊으면 새로 여는 Claude Code 세션이 TrustButMask를 거치지 않고 가리지 않은 채 Anthropic에 바로 보냅니다. 대시보드는 계속 열립니다.${skipped}`
    : `${sw.state === 'off' ? '끊겨 있습니다' : '일부 프로필만 끊겨 있습니다'}${sw.since ? `(${when(sw.since)}부터)` : ''}. 새로 여는 세션은 TrustButMask를 거치지 않아 가리지 않습니다. 연결하면 열려 있는 세션도 다음 메시지부터 가립니다.${skipped}`;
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
  const pendNote = pend?.port ? (installed ? `(바뀔 포트 ${pend.port}, 설치 스크립트를 다시 실행해야 적용됨)` : `(다음 시작부터 ${pend.port})`) : '';
  $('port-value').replaceChildren(port ? code(`127.0.0.1:${port}`) : '–', pendNote);
  // Copied as ANTHROPIC_BASE_URL takes it (the install script writes the same).
  copyable('copy-port', port && `http://127.0.0.1:${port}`);
  $('port-help').replaceChildren(...(c?.portFromEnv
    ? ['환경변수 ', code('TRUSTBUTMASK_PORT'), '로 정한 포트라 설정 파일의 ', code('port'), '는 쓰지 않습니다. ',
      installed ? '바꾸려면 그 값을 바꿔 설치 스크립트를 다시 실행하고 열려 있는 Claude Code 세션을 다시 시작하세요.' : ['바꾸려면 그 값을 바꿔 프록시를 다시 시작하고 Claude Code의 ', code('ANTHROPIC_BASE_URL'), '도 새 포트로 바꾸세요.']].flat()
    : installed
    ? ['Claude Code가 요청을 보내는 곳입니다. 바꾸려면 설정 파일의 ', code('port'), '를 고치고 설치 스크립트를 다시 실행한 뒤 열려 있는 Claude Code 세션을 다시 시작하세요. 프록시만 다시 시작하면 Claude Code가 옛 포트로 보내 요청이 모두 실패합니다.']
    : ['Claude Code가 요청을 보내는 곳입니다. 바꾸려면 설정 파일의 ', code('port'), '를 고치고 프록시를 다시 시작한 뒤 Claude Code의 ', code('ANTHROPIC_BASE_URL'), '도 새 포트로 바꾸세요.']));
  const upNote = pend?.upstream ? `(설정 파일은 ${pend.upstream}, 다음 시작부터)` : '';
  $('upstream-value').replaceChildren(upstream ? code(upstream) : '–', upNote);
  copyable('copy-upstream', upstream);
  // Under 문제 해결, in the same form as the port and API rows: the file they are changed in. None without a config file (tests).
  $('config-row').hidden = !c?.configPath;
  $('config-path').replaceChildren(code(c?.configPath ?? ''));
  copyable('copy-config', c?.configPath);
  // Set by TRUSTBUTMASK_PORT, the port is not changed here (the row above says so).
  $('config-help').textContent = `${c?.portFromEnv ? 'API 주소는' : '포트와 API 주소는'} 이 파일에서 고칩니다. 설정 탭에서 바꾼 것도 이 파일에 저장됩니다.`;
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
 * Copies a connection row's value. Refused (no clipboard permission, an older browser): the value
 * shown is selected to copy by hand, with what to add when it is not the whole of what is copied.
 */
function copyValue(id, what, byHand = '') {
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
    () => notify(`${what} 복사했습니다(${text}).`),
    () => {
      const shown = b.parentElement.querySelector('.setting-value code');
      if (shown) getSelection().selectAllChildren(shown);
      notify(`${what} 복사하지 못했습니다. 선택한 글을 직접 복사하세요.${byHand}`);
    },
  );
}

/**
 * Cuts or makes Claude Code's connection to the proxy (src/switch.ts): its settings, not the proxy.
 * Cutting asks first: open sessions keep masking until restarted, and a conversation resumed while
 * cut goes out whole.
 */
const flipSwitch = (on) =>
  act(on ? null : '프록시 연결을 끊을까요?\n\n- 새로 여는 Claude Code 세션은 TrustButMask를 거치지 않고 Anthropic에 바로 보냅니다. 가리지 않습니다.\n- 열려 있는 세션은 계속 거쳐 가며 가립니다. 끊긴 상태로 쓰려면 그 세션을 닫고 다시 여세요.\n- 끊긴 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 가리지 않고 나갑니다.\n- 그동안 보낸 것은 통계·최근 요청에 남지 않습니다.',
    'api/switch', { on }, on ? '연결하지 못했습니다' : '끊지 못했습니다', (r) => {
      if (r?.state === (on ? 'on' : 'off')) notify(on ? '프록시에 연결했습니다. 열려 있는 세션도 다음 메시지부터 가립니다.' : '프록시 연결을 끊었습니다. 새로 여는 세션부터 가리지 않습니다.');
      else notify('일부 settings 파일은 바꾸지 못했습니다. 관리 탭의 프록시 연결 설명을 확인하세요.');
    }, '이 실행 방식에서는 연결하거나 끊을 수 없습니다.');

/** The stats and the recent requests together (memory-only: no stats, the recent requests only). */
const resetRecords = () =>
  act(`기록을 초기화할까요?\n\n- ${stats() ? '가린 횟수와 ' : ''}최근 요청 목록, 차단·오류 횟수를 처음부터 다시 셉니다.${last?.proxy?.keptFiles?.length || last?.proxy?.heldFiles?.length ? '\n- 보관한 이미지·PDF를 비웁니다.' : ''}\n- 기억한 값과 자리표시자는 그대로입니다.${last?.report?.exposed?.length ? '\n- 이미 나간 비밀 목록도 그대로입니다.' : ''}`, 'api/reset', null, '초기화하지 못했습니다',
    () => notify('기록을 초기화했습니다. 지금부터 다시 셉니다.'));

const clearExposed = () =>
  act('이미 나간 비밀 목록을 초기화할까요?\n\n- 목록만 비웁니다. 기억한 값은 그대로 두고 계속 가립니다.\n- 지금 목록의 비밀은 진행 중인 대화가 다시 보내도 목록에 다시 올리지 않습니다.\n- 키를 아직 교체하지 않았다면 그대로 두세요.', 'api/clear-exposed', null, '초기화하지 못했습니다',
    () => notify('이미 나간 비밀 목록을 초기화했습니다.'), '메모리 전용으로 실행 중이라 기록하지 않습니다.');

/**
 * Closes the weakened-settings warning for the settings the page showed (digest). Changed since
 * (409): not closed, the fresh state is drawn instead. No question: nothing is lost by closing.
 */
async function ackWeakened(digest) {
  try {
    const res = await api('api/ack-weakened', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest }) });
    if (!res.ok && res.status !== 409) alert(`닫지 못했습니다. ${failure(res.status, (await res.text()).slice(0, 300))}`);
  } catch {
    alert(`닫지 못했습니다. ${failure(0)}`);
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
  const show = (t) => {
    $('diag-text').value = t;
    const view = $('diag-view');
    if (!view.open) view.showModal();
    $('diag-text').select();
  };
  let write;
  try {
    write = typeof ClipboardItem === 'function' && navigator.clipboard?.write
      ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((t) => new Blob([t], { type: 'text/plain' })) })])
      : text.then((t) => navigator.clipboard.writeText(t));
  } catch (err) {
    write = Promise.reject(err);
  }
  write.then(
    () => notify('진단 요약을 복사했습니다. 이슈에 붙여 넣기 전에 한 번 읽어 보세요.'),
    () => text.then(show, (err) => alert(`진단 요약을 만들지 못했습니다. ${err instanceof Error && err.message ? err.message : failure(0)}`)),
  );
}

/**
 * Shows one tab's panel. The settings are on the page only while their tab shows: loaded on the
 * way in, dropped on the way out (dictionary terms are confidential like values). Kept for this
 * browser tab across reloads.
 */
function showTab(name, focus = false) {
  const from = activeTab;
  activeTab = name;
  try {
    sessionStorage.setItem('trustbutmask-tab', name);
  } catch {
    // storage off: this page only
  }
  for (const t of TABS) {
    const b = $(`tab-${t}`);
    b.setAttribute('aria-selected', String(t === name));
    b.tabIndex = t === name ? 0 : -1;
    $(`panel-${t}`).hidden = t !== name;
  }
  if (focus) $(`tab-${name}`).focus();
  // The tabs stay on top, so one can be pressed far down another: the new one starts at its top, not where the old one was.
  if (from !== name) window.scrollTo(0, 0);
  if (name === 'settings') {
    if (!conf) renderSettings(); // "불러오는 중…" until it comes
    loadConfig();
  } else if (from === 'settings' && !confHold) dropConfig();
}

document.addEventListener('DOMContentLoaded', () => {
  preview.mount($('preview'));
  showTab(activeTab);
  for (const t of TABS) $(`tab-${t}`).addEventListener('click', () => activeTab !== t && showTab(t));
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
  $('kind-search').addEventListener('input', (ev) => {
    search = ev.target.value.trim().toLowerCase();
    draw();
  });
  $('file-search').addEventListener('input', (ev) => {
    fileSearch = ev.target.value.trim().toLowerCase();
    draw();
  });
  $('session-bar-clear').addEventListener('click', () => setSessionFilter(''));
  $('sessions-more').addEventListener('click', () => {
    sessionsAll = !sessionsAll;
    draw();
  });
  $('reveal').addEventListener('click', () => {
    if (reveal) hideValues(true);
    else setReveal(true);
    refresh();
  });
  $('recent-more').addEventListener('click', () => {
    recentAll = !recentAll;
    draw();
  });
  $('recent-filter').addEventListener('click', (ev) => setRecentFilter(ev.target.closest('button')?.dataset.filter));
  $('reset').addEventListener('click', resetRecords);
  $('forget-all').addEventListener('click', forgetAll);
  $('switch').addEventListener('click', () => flipSwitch(last?.onOff?.state !== 'on'));
  learnButton.addEventListener('click', learnNow);
  $('copy-diagnostics').addEventListener('click', copyDiagnostics);
  $('copy-port').addEventListener('click', () => copyValue('copy-port', 'ANTHROPIC_BASE_URL 값을', ' 앞에 http://를 붙여 쓰세요.'));
  $('copy-upstream').addEventListener('click', () => copyValue('copy-upstream', 'API 주소를'));
  $('copy-config').addEventListener('click', () => copyValue('copy-config', '설정 파일 경로를'));
  $('copy-uninstall').addEventListener('click', () => copyValue('copy-uninstall', '설치 제거 명령을'));
  $('copy-purge').addEventListener('click', () => copyValue('copy-purge', '남김없이 지우기 명령을'));
  $('diag-close').addEventListener('click', () => $('diag-view').close());
  $('file-close').addEventListener('click', closeFile);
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
