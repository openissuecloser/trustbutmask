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
const KIND_NAMES = {
  SECRET: '비밀번호·키', RRN: '주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '건강보험증번호', BANK_ACCOUNT: '계좌번호', BRN: '사업자번호', PHONE: '전화번호', EMAIL: '이메일', CARD: '카드번호',
  DICT: '단어', DOMAIN: '도메인', IP: 'IP(옛 버전)', PRIVATE_IP: '사설 IP', PUBLIC_IP: '공인 IP', ECOM_REG: '통신판매업 신고번호',
  WALLET: '지갑 주소', AWS_ACCOUNT: 'AWS 계정', MAC: 'MAC 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID', USERNAME: '사용자명', HOSTNAME: 'PC 이름', ADDRESS: '주소', NAME: '사람 이름', ORG: '조직 이름', PLATE: '차량 번호', INTERNAL_ID: '내부 번호', LITERAL: '자리표시자처럼 쓴 글자',
};
const OUTCOMES = { ok: '전달', blocked: '차단', upstream_error: 'API 오류', restore_error: '응답 복원 오류', cancelled: '취소됨' };
/**
 * The 차단·오류 list (dashboard.ts isFailure): the failures, and a request cancelled while it
 * waited for inspection (it says what to do). Another cancel (Esc) is the user's doing: not listed.
 */
const failuresOf = (p) => p.failures ?? [];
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
  [/^(EPERM|EACCES)$/, '이 컴퓨터에서 연결이 막힘'],
  [/CERT|SSL|TLS|SIGNATURE|ISSUER/, CERT_WHY],
];
const unreachable = (code) => {
  const why = code && CONNECT_WHY.find(([re]) => re.test(code))?.[1];
  // Under API 오류 already: the cause alone when it is known.
  const what = why ? `${why}(${code})` : `API 서버에 연결하지 못함${code ? `(${code})` : ''}`;
  return why === CERT_WHY
    ? [what, '회사 보안 프로그램이나 회사 프록시가 HTTPS를 가로채는지, 관리 탭의 API 주소가 맞는지 확인하세요']
    : [what, '계속되면 인터넷 연결·VPN과 관리 탭의 API 주소를 확인하세요(한 번뿐이면 Claude Code가 다시 보내 할 일 없음)'];
};

// The proxy records fixed English reasons (src/proxy.ts, BlockedError in src/mask.ts). Shown here
// in Korean by prefix as [why, what to do]; anything not listed is shown as it came.
const REASONS = [
  ['browser request', () => ['브라우저에서 온 요청']],
  ['endpoint not allowed: ', (rest) => [`받지 않는 요청(${rest})`]],
  ['request token missing', () => ['요청 토큰이 없음', `Claude Code면 설치를 다시 실행하고(${cmdInstall()}), 프록시 연결을 끊어 두었다면 다시 연결하세요. Claude 데스크톱 앱이면 연결 설정의 사용자 지정 추론 헤더에 요청 토큰을 넣으세요`]],
  ['request token wrong', () => ['요청 토큰이 맞지 않음', `설치를 다시 실행하세요(${cmdInstall()}). TrustButMask를 직접 띄웠다면 다시 시작하고, 셸이나 직접 넣은 토큰 줄·Claude 데스크톱 앱의 연결 설정 헤더 값은 지금 토큰으로 바꾸세요`]],
  ['request token unavailable', () => ['요청 토큰 파일을 만들지 못함', 'TrustButMask 로그의 [warn] 줄에서 원인을 확인해 고친 뒤 TrustButMask를 다시 시작하세요(토큰은 시작할 때 읽습니다)']],
  ['request body is not valid JSON', () => ['본문이 JSON이 아님']],
  ['request system field is neither', () => ['본문의 system 형식이 틀림']],
  ['request contains a base64 image/PDF', () => ['이미지·PDF 보내기가 꺼져 있음', `대화에서 빼거나(/rewind, /clear) ${binOnHint()}`]],
  ['request contains an image/PDF whose metadata could not be cleaned', (rest) => [`이미지·PDF 메타데이터를 정리하지 못함${uncleanWhy(rest)}`, '대화에서 빼거나(/rewind, /clear) 설정 파일의 "binaryCleanFail"을 "send"로 바꾸세요']],
  ['request contains an image/PDF whose text holds values to mask', (rest) => [`이미지·PDF에 마스킹할 값이 보임${kindsIn(rest)}`, '대화에서 빼거나(/rewind, /clear) 값이 보이지 않게 다시 찍어 보내세요']],
  ['request contains an image/PDF that could not be inspected', (rest) => rest.startsWith(' (it is still being read)')
    ? ['이미지·PDF OCR 검사가 끝나지 않음', '잠시 뒤 다시 보내면 검사 결과로 판단합니다']
    : rest.startsWith(' (the inspector is not set up)')
      ? ['OCR 검사기가 설치되지 않음', `${cmd('inspector-setup')}으로 설치하거나, 검사 없이 보내려면 설정 파일에 "inspectBinary": "off"와 "allowBinary": true를 넣으세요`]
      : ['이미지·PDF 글자를 검사하지 못함', '대화에서 빼거나(/rewind, /clear) 설정의 "inspectFail"을 "send"로 바꾸세요']],
  ['egress check found an unmasked known value', () => ['최종 검사에서 실제 값이 남음(TrustButMask 버그)', '보내기 직전 검사에서 마스킹되지 않은 값이 나왔으니 관리 탭의 진단 요약을 복사해 TrustButMask 저장소의 버그 이슈에 붙여 주세요(최근 차단한 요청의 최종 검사 진단이 들어 있고 값은 없음)']],
  ['too many separate escapes to inspect', () => ['인코딩된 조각이 너무 많음', '큰 파일·출력을 대화에서 빼세요(/rewind, /clear)']],
  ['a value to mask is too long', () => ['마스킹할 값이 너무 김', '그 글을 대화에서 빼세요(/rewind, /clear)']],
  ['values to mask are too many', () => ['마스킹할 값이 너무 많음', '값이 아주 많이 든 글이면 대화에서 빼거나(/rewind, /clear) 기억한 값을 잊으세요(관리 탭의 기억한 값에서 유형별로 또는 모두)']],
  ['detection took too long', (rest) => rest.startsWith(' (dictionary entry)')
    ? ['마스킹할 단어 정규식이 느림', 'TrustButMask 로그에서 몇 번째 항목인지 확인해 설정 탭이나 공용 설정 파일에서 고치거나 빼세요']
    : rest.startsWith(' (allow entry)')
      ? ['마스킹 예외 정규식이 느림', '다시 보내고(그 항목은 이제 건너뜀) TrustButMask 로그에서 몇 번째 항목인지 확인해 설정 탭이나 공용 설정 파일에서 고치세요']
      : rest.startsWith(' (built-in rule')
        ? ['기본 탐지 규칙이 느림', '그 글을 대화에서 빼고(/rewind, /clear) 글 내용 없이 TrustButMask 저장소의 이슈로 알려 주세요']
        : ['글이 많아 값 찾기 시간 초과', '큰 파일·출력을 대화에서 빼세요(/rewind, /clear)']],
  ['internal error while masking', () => ['마스킹 중 내부 오류']],
  ['value memory could not be saved', () => ['값 기억 파일을 저장하지 못함', '디스크 공간과 폴더 권한을 확인하세요']],
  ['client disconnected during inspection', () => ['OCR 검사 중에 중단함(Esc 등)', '검사는 계속해서, 다시 보내면 그 결과로 판단합니다']],
  ['client disconnected', () => ['Claude Code에서 중단함(Esc 등)']],
  ['upstream unreachable', (rest) => unreachable(/^ \(([A-Z0-9_]+)\)/.exec(rest)?.[1])],
  ['response restore failed', () => ['응답을 원래 값으로 되돌리지 못함', '계속되면 TrustButMask 로그에서 이 시각의 줄을 찾아 TrustButMask 저장소의 이슈로 알려 주세요']],
  ['unexpected upstream content-type', () => ['API 응답 형식이 예상과 다름']],
];
// The API's own refusals carry no reason, only a status: the common ones in words, as [why, what to do].
const RETRY = '잠시 뒤 다시 시도하세요';
const HTTP_WHY = {
  400: ['요청이 거부됨'], 401: ['인증 실패', 'Claude Code에서 다시 로그인하세요(/login)'], 403: ['권한 없음'], 404: ['없는 주소', '관리 탭의 API 주소를 확인하세요'],
  413: ['요청이 너무 큼', '큰 파일·출력을 대화에서 빼세요(/rewind, /clear)'], 429: ['사용 한도 초과', '한도가 풀릴 때까지 기다리세요'],
  500: ['서버 문제', RETRY], 502: ['서버 문제', RETRY], 503: ['서버 일시 중단', RETRY], 504: ['서버 응답 없음', RETRY], 529: ['서버 과부하', RETRY],
};
// Why a file could not be cleaned (src/binmeta.ts UncleanReason), as hooks/text-ko.mjs UNCLEAN says it.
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
const TABS = ['overview', 'values', 'settings', 'manage'];
let activeTab = TABS.includes(sessionStorage.getItem('trustbutmask-tab')) ? sessionStorage.getItem('trustbutmask-tab') : 'overview';
// The Claude Code session the kinds list is narrowed to (its id, as the proxy got it), '' for all.
let learnAll = false; // every file of the last scan, not only the first ones
let learning = false; // a scan the button started is running
let last = null; // last snapshot, so hiding values can redraw at once
/** A command to run (src/cli-hint.ts): `trustbutmask …` when the proxy says that command runs it, else the npm script. */
const cmd = (sub, args = '') => (last?.cli ? `trustbutmask ${sub}${args ? ` ${args}` : ''}` : `npm run ${sub}${args ? ` -- ${args}` : ''}`);
/** Install rerun as the refusals name it (src/proxy.ts installHint, hooks/text-ko.mjs installAt): no npm script runs install. */
const cmdInstall = () => (last?.cli ? 'trustbutmask install' : 'TrustButMask 폴더에서 node scripts/install.mjs');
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

/** Where learnCredentials reads (src/learn.ts CREDENTIAL_FILES), by folder or file, on one line. */
const CREDENTIAL_WHERE = '~/.aws · ~/.config/gh · ~/.npmrc · ~/.docker · ~/.netrc · ~/.pgpass · Git 자격증명 · Composer · ~/.ncloud · ~/.kube · Podman · ~/.s3cfg · ~/.my.cnf · ~/.pypirc · ~/.cargo · gcloud';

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
  if (sameDay(d, now)) return `오늘 ${time}`;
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
/** Splits a masked text at its placeholders, kept (odd items): the preview sets them in monospace. */
const PLACEHOLDER_SPLIT = /(\u27e6[A-Z][A-Z_]*_\d+\u27e7)/u;

// --- summary cards + alerts ---

/** Bars a card shows; past one more, the rest go in one muted row. */
const BARS_MAX = 5;

/**
 * A card of the 개요 tab, one per part of the 통계 tab and all of one shape: what it counts, the
 * number and its unit, what the bars break it into, and a link to that part. rows: [label, count],
 * all bars of one colour: not coloured to tell rows apart (their labels already do), and a file
 * left out or blocked for a value it showed is the proxy working. rest: what the rows are, for
 * the line that sums those past BARS_MAX. note: a line in place of the bars (nothing to break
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
    const pct = share * 100 < 1 ? '1% 미만' : `${count < total ? Math.min(99, Math.round(share * 100)) : 100}%`;
    return el('div', { class: 'brow' }, el('span', { text, title: text }),
      el('span', { class: 'track', title: `전체 ${n(total)}${unit} 중 ${pct}` }, fill), el('span', { class: 'num', text: `${n(count)}${unit}` }));
  });
  // The rest as one row, its total without a bar: it is not one kind, and a long bar for it would
  // read as one.
  if (shown.length < rows.length) {
    const text = `그 밖 ${rest ? `${rest} ` : ''}${n(rows.length - BARS_MAX)}개`;
    bars.push(el('div', { class: 'brow rest' }, el('span', { text, title: text }), el('span'), el('span', { class: 'num', text: `${n(rows.slice(BARS_MAX).reduce((t, r) => t + r[1], 0))}${unit}` })));
  }
  // Named with the card: three buttons with one name tell nothing apart in a list of controls.
  const link = el('button', { type: 'button', class: 'link', text: '통계 탭에서 보기 →', 'aria-label': `${label} 통계 탭에서 보기` });
  link.addEventListener('click', go);
  // data-key: a redraw (every request changes the part's key) puts the focus back on its link.
  return el('section', { class: 'metric', 'aria-label': label, 'data-key': `card:${label}` },
    el('span', { class: 'm-label', text: label }),
    el('span', { class: 'm-num' }, num, unit ? el('small', { text: unit }) : null),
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

/**
 * Remembered values are masked by one regex with a size limit (vault.ts MAX_REGEX); once it is
 * full, a request bringing a new value is refused until values are forgotten. An alert says so from
 * 80% on, before the first refusal.
 */
const ROOM_WARN = 0.8;
const ROOM_BAD = 0.95;
const MEMORY_ONLY = '메모리 전용으로 실행 중이라 세지 않습니다.';

/**
 * The masked values: how many distinct ones went out masked since the counts started, by kind
 * (report.ts valuesByKind). Not the hits: those grow with how often a word comes up, not with what
 * was kept from going. Nor the remembered values: some never came up in a request (learned ahead).
 */
function kindsCard(report) {
  const go = () => toStats('kinds-title');
  if (!report) return metricCard({ label: '마스킹한 값', num: '–', note: MEMORY_ONLY, go });
  return metricCard({ label: '마스킹한 값', num: n(report.distinct), unit: '개', sub: '유형별 개수', rest: '유형', total: report.distinct,
    rows: (report.valuesByKind ?? []).map((k) => [kindName(k.kind), k.count]), note: report.distinct ? '' : '마스킹한 값이 없습니다.', go });
}

/**
 * The images/PDFs not sent: the values their text showed (left out and refused together, one per
 * value however many files showed it), one bar per kind by the kind's name alone like the 마스킹한 값
 * card. Those not read have no value to count: a line of their own under the bars, not in the
 * number. Whether a file was left out or blocked is in the 통계 tab. Only once a file came, like
 * their part of the 통계 tab.
 */
function filesCard(p, report) {
  const held = p.heldFiles ?? [];
  if (!report?.files?.length && !held.length) return null;
  const label = '제외한 파일에서 보인 값';
  const go = () => toStats('files-title');
  // Inspection off (inspectBinary, read at start): nothing is left out, and a 0 would read as checked.
  if (last.inspectMode === 'off' && !heldCount(report) && !held.length) {
    if (last.sendsUnchecked === false) return metricCard({ label, num: '–', note: 'OCR 검사가 꺼져 있고, 이미지·PDF가 든 요청은 보내지 않습니다.', go });
    return metricCard({ label, num: '–', warn: el('p', { class: 'm-note warn', text: 'OCR 검사가 꺼져 있어 이미지·PDF를 검사하지 않고 보냅니다.' }), go });
  }
  if (!report) return metricCard({ label, num: '–', note: MEMORY_ONLY, go });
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
  const unlisted = Math.max(0, valued - held.filter((f) => f.hits?.length).length);
  const uncheckedRow = report.files.find((r) => r.outcome === 'unchecked');
  const reasons = uncheckedRow?.reasons ?? [];
  const failedSent = reasons.filter((x) => x.reason !== 'off').reduce((t, x) => t + x.count, 0);
  const older = (uncheckedRow?.count ?? 0) - reasons.reduce((t, x) => t + x.count, 0);
  const notes = [
    unread ? el('p', { class: 'm-note', text: `읽지 못해 빼거나 요청째 차단한 파일 ${n(unread)}개`, title: '글자를 읽지 못해 값을 셀 수 없는 파일입니다. 통계 탭에서 이유를 볼 수 있습니다.' }) : null,
    unlisted ? el('p', { class: 'm-note', text: `기록이 남지 않은 파일 ${n(unlisted)}개`, title: '값이 보여 빼거나 차단했지만 기록이 남지 않아 개수만 있는 파일입니다(예전 버전에서 뺐거나 최근 200개 밖).' }) : null,
    failedSent ? el('p', { class: 'm-note warn', text: FAILED_SENT(failedSent), title: '검사하지 못한 파일도 그대로 보내도록 설정되어 있습니다(설정 파일의 inspectFail).' }) : null,
    older > 0 ? el('p', { class: 'm-note warn', text: OLDER_SENT(older), title: 'OCR 검사가 꺼져 있었거나, 검사하지 못한 파일도 그대로 보내도록 설정되어 있었습니다.' }) : null,
  ].filter(Boolean);
  let warn = null;
  if (notes.length) {
    warn = document.createDocumentFragment();
    warn.append(...notes);
  }
  return metricCard({ label, num: n(count), unit: '개', sub: '유형별 개수', rest: '유형', rows, total: count, note: count || unread || unlisted ? '' : '제외한 파일이 없습니다.', warn, go });
}

/** Files sent unread, said in the same words on the card and over the 통계 tab's part (sentBox). */
const FAILED_SENT = (c) => `검사하지 못하고 그대로 보낸 이미지·PDF ${n(c)}개`;
const OLDER_SENT = (c) => `예전 버전에서 검사했는지 모른 채 보낸 이미지·PDF ${n(c)}개`;
/** Something already gone or broken, over a part of the 통계 tab: the warning's one shape (as uncheckedBox). */
const leadBox = (head, ...details) => el('div', { class: 'alert warn' }, el('strong', { text: head }), ...details.map((t) => el('span', { class: 'alert-detail', text: t })));

/** The candidates of the shadow mode (dashboard.ts shadowView), by what the model read them as. Only with it on. */
function shadowCard(sh) {
  if (!sh) return null;
  const by = (kind) => sh.candidates.filter((c) => shadowKey(c.kind) === kind).length;
  const rows = Object.keys(SHADOW_KINDS).map((kind) => [shadowName(kind), by(kind)]).filter(([, c]) => c);
  const label = '놓친 값 후보';
  const go = () => toStats('shadow-title');
  if (!sh.candidates.length && sh.problem) return metricCard({ label, num: '–', warn: el('p', { class: 'm-note warn' }, '탐지 모델을 띄우지 못했습니다. ', ...shadowFix(sh.problem)), go });
  const note = sh.candidates.length ? '' : '놓친 값 후보가 없습니다.';
  // Not counted since the header's date: they stay through a reset, as the 통계 tab says.
  return metricCard({ label, num: n(sh.candidates.length), unit: '개', sub: '유형별 개수 · 초기화해도 남음', rows, total: sh.candidates.length, note, go });
}

/**
 * The requests refused and the errors, by what happened (every folder, as the 통계 tab counts them).
 * The API's errors too, which no alert shows (nothing to act on).
 */
function failsCard(p, report) {
  const all = failGroups(p, () => true, true);
  const total = all.reduce((t, x) => t + x.count, 0);
  // Counted since the last reset, as the header's date; 모두 잊기 restarts that date alone, and memory only has none: then its own.
  const since = p.activitySince && (!report || sinceDay(p.activitySince) !== sinceDay(report.since)) ? ` · ${sinceDay(p.activitySince)}부터` : '';
  return metricCard({ label: '차단·오류', num: n(total), unit: '건', sub: `종류별 건수${since}`, rows: all.map((x) => [failGroupName(x.g), x.count]), total,
    note: total ? '' : '차단한 요청이나 오류가 없습니다.', go: () => toStats('fails-title') });
}

function renderMetrics(p, report) {
  $('metrics').replaceChildren(...[kindsCard(report), filesCard(p, report), shadowCard(last.shadow), failsCard(p, report)].filter(Boolean));
}

// --- learning ahead (the button, startup, a settings save) ---

/** What a scan did with each value it found. In the explanation, a one-item array is shown as code. */
const LEARN_TILES = [
  ['added', '새로 기억', '처음 보는 비밀이라 기억했습니다. 이제부터 어디에 나와도 마스킹합니다.'],
  ['known', '이미 기억', '대화에 나와서 이미 기억하고 있던 값입니다.'],
  ['onSight', '모양으로 알아봄', [['sk-ant-…'], ' 같은 키처럼 값만 봐도 알아보는 값입니다. 파일에서 가져올 필요가 없습니다.']],
  ['weak', '기억하지 않음', ['짧거나 흔하거나 설정처럼 생긴 값, 또는 이름이 ', ['PASSWORD'], '·', ['TOKEN'], '·', ['SECRET'], ' 같은 말로 끝나지 않는 항목의 값입니다. 파일에서 가져오면 어디서나 마스킹되므로 이런 값은 대화에 문맥과 함께 나올 때만 마스킹합니다.']],
];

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
const SKIPPED = { big: '1MB 넘음', binary: '바이너리', unreadable: '읽지 못함', limit: '파일 500개 한도 넘음', project: '프로젝트당 20개 한도 넘음', slow: '값을 찾는 데 너무 오래 걸림' };
const LEARN_ROWS = 15; // files shown before "N개 더 보기"

/** Files with something to say first: new, left out, already known, then skipped and empty ones. */
function learnRank(f) {
  if (f.skipped) return f.skipped === 'unreadable' || f.skipped === 'slow' ? 3 : 4;
  if (f.added) return 0;
  if (f.weak) return 1;
  return f.known || f.onSight ? 2 : 5;
}

const addedTotal = (added) => Object.values(added).reduce((a, b) => a + b, 0);
const addedText = (added) => Object.entries(added).map(([k, c]) => `${kindName(k)} ${n(c)}개`).join(', ');

/** One file: a small badge per outcome, or why it was not read. */
function fileOutcome(f) {
  if (f.skipped) return [el('span', { class: `outcome skipped ${f.skipped}`, text: `건너뜀 · ${SKIPPED[f.skipped] ?? f.skipped}` })];
  const badges = LEARN_TILES.filter(([k]) => f[k]).map(([k, label]) => el('span', { class: `outcome ${k}`, text: `${label} ${n(f[k])}개` }));
  return badges.length ? badges : [el('span', { class: 'outcome none', text: '비밀 없음' })];
}

// The scan's button and result live in the 파일에서 가져오기 section's last row (renderSettings places
// them), under the source switches. Kept outside it: the poll paints the result while the card is closed,
// and the card's body is thrown away on close.
const learnedBox = el('div', { id: 'learned', class: 'learn-card' });
const LEARN_NOW = '지금 가져오기';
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
        ...(l.projects !== undefined ? [' 프로젝트에 ', code('.env'), ' 같은 비밀 파일이 없거나, 프로젝트 목록(', code('~/.claude.json'), ')을 찾지 못했습니다.'] : []),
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
    el('dt', { text: `${label} ${n(values[k])}개` }), el('dd', {}, ...[why].flat(1).map((p) => (Array.isArray(p) ? code(p[0]) : p)))]));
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
      more = el('button', { type: 'button', class: 'link learn-more', text: learnAll ? '접기' : `${n(sorted.length - LEARN_ROWS)}개 더 보기` });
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
  const b = el('button', { type: 'button', class: 'close', 'aria-label': '경고 닫기', text: '×', title });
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
  allow: (c) => `마스킹 예외 ${n(c)}개`,
  skipKinds: (c) => `보호하지 않는 유형 ${n(c)}개`,
  inspectBinary: () => '이미지·PDF를 OCR 검사 없이 보냄',
  inspectFail: () => '검사하지 못한 이미지·PDF도 보냄',
};

// src/dashboard.ts PendingKey, by name only: the overview carries no entry.
const PENDING_TEXT = {
  dictionary: '마스킹할 단어', domains: '마스킹할 도메인', allow: '마스킹 예외', allowBinary: '이미지·PDF 보내기',
  binaryCleanFail: '메타데이터를 빼지 못한 파일', learnCredentials: '자격증명 파일 가져오기', learnProjects: '프로젝트 비밀 파일 가져오기',
  shadowMode: 'AI 관찰 모드', skipKinds: '보호할 유형', team: '공용 설정 파일',
};

/** The config file edited by hand and not applied yet: the warning on 개요, by setting name (no entry). The 설정 tab has a quiet line instead. */
function pendingAlert({ shared, weaker, weakText, lines, buttons }) {
  // Masking as much as now or more: worth a look, not a warning.
  return el('div', { class: `alert ${weaker || weakText ? 'warn' : 'info'}` },
    // Only a shared file changed (a teammate's update, say): not a hand edit of one's own file.
    el('strong', { text: shared ? '공용 설정 파일이 바뀌었고 아직 적용되지 않았습니다.' : '설정 파일이 직접 수정되었고 아직 적용되지 않았습니다.' }),
    // A line each: sentences, not fragments to join with ' · '.
    ...lines.map((t) => el('span', { class: 'alert-detail', text: t })),
    weaker && el('span', { class: 'alert-detail', text: '적용하면 일부 내용이 마스킹되지 않은 채 Anthropic으로 나갈 수 있습니다.' }),
    weakText && el('span', { class: 'alert-detail', text: `지금도 일부 내용이 마스킹되지 않은 채 나갈 수 있습니다(${weakText}).` }),
    weaker && !shared && el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 파일(config.json)을 확인하세요.' }),
    el('span', { class: 'alert-actions' }, ...buttons));
}

const weakTextOf = (weak) => (weak?.items.length ? weak.items.map((w) => WEAK_TEXT[w.key]?.(w.count) ?? w.key).join(', ') : '');
/** The same, a sentence each for the warning of its own. */
const WEAK_LINE = {
  allow: (c) => `마스킹 예외가 ${n(c)}개 있습니다.`,
  skipKinds: (c) => `보호하지 않는 유형이 ${n(c)}개 있습니다.`,
  inspectBinary: () => '이미지·PDF를 OCR 검사 없이 보냅니다.',
  inspectFail: () => '검사하지 못한 이미지·PDF도 그대로 보냅니다.',
};

/**
 * OCR 검사를 켜는 방법: a link opening the steps under it (the 통계 tab's box, the overview). Open
 * or not is kept by id in openFolds, as fold() keeps its own: a request coming in redraws the alerts.
 */
function inspectHow(id) {
  const open = openFolds.has(id);
  const how = el('p', { class: 'alert-detail', ...(open ? {} : { hidden: '' }) }, '설정 파일에서 ', code('"inspectBinary": "off"'), '를 빼고 TrustButMask를 다시 시작하세요. OCR 검사기가 없으면 먼저 터미널에서 ', code(cmd('inspector-setup')), '을 실행하세요.');
  const show = el('button', { type: 'button', class: 'link how', 'aria-expanded': String(open) }, 'OCR 검사를 켜는 방법', chev());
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
  $('forget-help').textContent = total
    ? `${n(total)}개를 기억하고 있습니다. 유형마다 잊거나 모두 잊을 수 있습니다.`
    : shadowHeld() ? '기억한 값은 없습니다. 모두 잊기는 AI 관찰 모드의 후보와 판정 기록을 잊습니다.' : '기억한 값이 없습니다.';
  $('kept-kinds').replaceChildren(...kinds.map((k) => {
    const b = el('button', { type: 'button', class: 'danger small', text: '잊기', 'aria-label': `${kindName(k.kind)} 모두 잊기` });
    b.addEventListener('click', () => forget(k.kind, k.count));
    return el('li', { 'data-key': `kept:${k.kind}` },
      el('span', { class: 'kn', text: kindName(k.kind) }), el('span', { class: 'khits', text: `${n(k.count)}개` }), b);
  }));
}

/** To the 관리 tab's remembered values (the room alert, the 마스킹한 값 note): forgetting is there. */
function toKept() {
  const go = el('button', { type: 'button', class: 'link', text: '관리 탭에서 보기 →', 'aria-label': '기억한 값 관리 탭에서 보기' });
  go.addEventListener('click', () => { showTab('manage', true); $('kept-setting').scrollIntoView({ block: 'center' }); });
  return go;
}

/** From an overview warning about the learn paths to the 설정 tab's 파일에서 가져오기, where they are listed. */
function toLearn() {
  const go = el('button', { type: 'button', class: 'link', text: '설정 탭에서 보기 →', 'aria-label': '파일에서 가져오기 설정 탭에서 보기' });
  go.addEventListener('click', () => {
    // The 설정 tab loads its settings anew (dropped on leaving): the section shows once they come (fillSection).
    scrollToSection = 'learn';
    showTab('settings', true);
    if (!$('learn-section').hidden) fillSection.scroll('learn');
  });
  return go;
}
let scrollToSection = null;

/** From an overview warning about the port or the API address to the 관리 tab's rows for them; area names it for a screen reader. */
function toManage(area) {
  const go = el('button', { type: 'button', class: 'link', text: '관리 탭에서 보기 →', 'aria-label': `${area} 관리 탭에서 보기` });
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
 * Installed profiles whose settings no longer point here and were not switched off on purpose
 * (another URL, no URL and no hook, a broken file: LOOSE). A settings file gone counts only when no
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
    const on = el('button', { type: 'button', class: 'small', text: '연결하기' });
    on.addEventListener('click', () => flipSwitch(true));
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: sw.state === 'off' ? '프록시 연결이 끊겨 있습니다.' : '일부 프로필에서 프록시 연결이 끊겨 있습니다.' }),
      el('span', { class: 'alert-detail', text: `${sw.since ? `${when(sw.since)}부터 ` : ''}${sw.state === 'mixed' ? '끊어 둔 프로필에서 ' : ''}새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다.` }),
      el('span', { class: 'alert-detail', text: `그동안 보낸 것은 여기 기록되지 않습니다.${sw.skipped.length ? ' 연결하지 못하는 파일은 관리 탭에 있습니다.' : ''}` }),
      el('span', { class: 'alert-actions' }, on)));
  }
  // Installed, but a profile's settings no longer point here and it was not switched off on purpose:
  // its new sessions skip the proxy. Never closed while it lasts, as the disconnected alert.
  const loose = looseProfiles(sw);
  if (loose.length) {
    box.append(el('div', { class: 'alert bad' },
      el('strong', { text: sw.state === 'none' ? '프록시에 연결된 프로필이 없습니다.' : '프록시에 연결되지 않은 프로필이 있습니다.' }),
      el('span', { class: 'alert-detail', text: '이런 프로필에서 새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 보낼 수 있습니다.' }),
      ...loose.flatMap((q) => [
        el('span', { class: 'alert-detail' }, code(q.settings), ` · ${LOOSE[q.state]?.why ?? q.state}`),
        LOOSE[q.state] && el('span', { class: 'alert-detail' }, ...LOOSE[q.state].fix),
      ]),
      // Not a command: a bare rerun fixes the default profile only, and moves the one service to the
      // env of whoever ran it (operations.md 업데이트 runs the others with --no-service).
      el('span', { class: 'alert-detail' }, '설치 스크립트를 그 프로필을 설치할 때와 같은 옵션·환경변수(기본 폴더가 아니면 ', code('CLAUDE_CONFIG_DIR'), ')로 실행하고, 상시 실행을 다른 프로필로 설치했으면 ', code('--no-service'), '도 붙이세요. 더 쓰지 않거나 일부러 다른 주소로 쓰는 프로필이면 같은 방법으로 ', code('uninstall --no-service'), '를 실행해 그 프로필만 제거하세요.'),
      el('span', { class: 'alert-actions' }, toManage('프록시 연결'))));
  }
  // No button: the API address is changed in the config file and a restart only (it gets the Claude
  // credentials, and anything holding the dashboard token could press one).
  if (last.upstream && last.upstream !== DEFAULT_UPSTREAM) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '기본이 아닌 API 주소로 보내고 있습니다.' }),
      el('span', { class: 'alert-detail' }, code(last.upstream), ' · Claude 로그인 정보도 이 주소로 갑니다'),
      el('span', { class: 'alert-detail' }, '직접 바꾼 게 아니면 설정 파일(config.json)의 ', code('upstream'), '을 빼고 TrustButMask를 다시 시작하세요.'),
      el('span', { class: 'alert-actions' }, toManage('API 주소'))));
  }
  // The config file's edits not applied yet (proxy.ts pendingFile): the API address and the port here,
  // with where requests go; the other settings further down.
  const weak = last.weakened;
  const pend = last.pendingFile;
  const weakText = weakTextOf(weak);
  if (pend?.upstream) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '설정 파일의 API 주소가 바뀌었습니다. TrustButMask를 다시 시작하면 적용됩니다.' }),
      el('span', { class: 'alert-detail' }, code(pend.upstream), ' · 다시 시작하면 요청과 Claude 로그인 정보가 이 주소로 갑니다'),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 다시 시작하기 전에 설정 파일(config.json)을 되돌리세요.' }),
      el('span', { class: 'alert-actions' }, toManage('API 주소'))));
  }
  // The port the next start takes (proxy.ts pendingFile). Installed, ANTHROPIC_BASE_URL still names
  // the running one: a restart alone, a reboot too, fails every request (or sends them, unmasked, to
  // whatever listens on the old port), until the install script is run again.
  if (pend?.port) {
    const installed = Boolean(last.onOff?.installed);
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: installed ? '설정 파일의 포트가 바뀌었습니다. 설치 스크립트를 다시 실행해야 적용됩니다.' : '설정 파일의 포트가 바뀌었습니다. TrustButMask를 다시 시작하면 적용됩니다.' }),
      installed
        ? el('span', { class: 'alert-detail' }, code(`http://127.0.0.1:${pend.port}`), ' · 그 전에 TrustButMask만 다시 시작되면(상시 실행이면 컴퓨터를 다시 켤 때도) Claude Code가 옛 포트로 보내 요청이 모두 실패합니다')
        : el('span', { class: 'alert-detail' }, code(`http://127.0.0.1:${pend.port}`), ' · 다시 시작한 뒤 Claude Code의 ', code('ANTHROPIC_BASE_URL'), '도 이 포트로 바꾸세요'),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 파일(config.json)을 되돌리세요.' }),
      el('span', { class: 'alert-actions' }, toManage('프록시 주소'))));
  }
  // Never closed by itself: it goes when the user says the keys were replaced (clearExposed).
  const exposed = report?.exposed ?? [];
  const viaFiles = secretsInFiles(p);
  if (exposed.length || viaFiles.length) {
    const clear = el('button', { type: 'button', class: 'small', text: '목록 초기화' });
    clear.addEventListener('click', clearExposed);
    // A value forgotten one by one stays listed (its key may still need replacing): said so, values shown or not.
    // One let go as not secret (마스킹 예외) is off the list, its file rows too (sent-files.ts forget ack).
    const shown = (r) => (r.missing ? ' 잊은 값(기억에 없음)' : reveal && r.value !== undefined ? ` ${r.value}` : r.length !== undefined ? ` ${hiddenPart(r)} · ${r.length}자` : '');
    const why = [
      exposed.length ? `${viaFiles.length ? '글로 나간 것: ' : ''}${EXPOSED_WHY} 이렇게 나간 것 중 일부만 여기 보입니다.` : '',
      viaFiles.length ? `${exposed.length ? '이미지·PDF로 나간 것: ' : ''}그때는 마스킹할 값을 몰라 이 값이 보이는 이미지·PDF를 빼지 않고 보냈습니다. 지금은 그 파일을 빼고 보냅니다.` : '',
    ].filter(Boolean);
    const see = viaFiles.length ? el('button', { type: 'button', class: 'link', text: '제외한 파일에서 보기 →', 'aria-label': '이미지·PDF로 나간 비밀 통계 탭에서 보기' }) : null;
    see?.addEventListener('click', () => toStats('files-title'));
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: `Anthropic에 노출된 비밀 ${n(exposed.length + viaFiles.length)}개. 키를 교체하세요.` }),
      fold('exposed-why', '노출된 까닭', ...why.map((t) => el('p', { class: 'alert-detail', text: t })),
        reveal ? null : el('p', { class: 'alert-detail', text: `${SEE_VALUES} 전체 값이 보입니다.` })),
      el('span', { class: 'chips' },
        ...exposed.map((r) => el('code', { text: `${bare(r.label)}${shown(r)}`, title: `${dateTime(r.at)}에 나간 것을 알아챔` })),
        ...viaFiles.map((h) => el('code', { title: '앞선 요청에서 이 값이 보이는 이미지·PDF를 빼지 않고 보냈습니다.' },
          `${h.label ? bare(h.label) : ''}${shown(h)}`.trim(), el('span', { class: 'chip-tag', text: '이미지·PDF' })))),
      el('span', { class: 'alert-actions' }, clear, see)));
  }
  // A reply not restored is a fault of the proxy (red); a request refused kept a value from going
  // and only stopped the work (teal: yellow is kept for what went and for what to fix, as on the 통계 tab). The API's own errors are listed on the 통계 tab alone: nothing
  // here to act on. The why only: what to do is on the request's line there, where the button leads.
  const fails = failuresOf(p);
  const failAlert = (outcome, count, key, cls, head, tail) => {
    if (!count || dismissed[outcome] === key) return;
    const latest = fails.find((e) => e.outcome === outcome);
    const see = el('button', { type: 'button', class: 'link', text: '통계 탭에서 보기 →', 'aria-label': '차단·오류 통계 탭에서 보기' });
    see.addEventListener('click', () => toStats('fails-title'));
    box.append(el('div', { class: `alert ${cls}` }, closer(outcome, key, '새로 생기면 다시 보입니다. 기록은 그대로 둡니다.'),
      el('strong', { text: head, title: p.activitySince ? `${dateTime(p.activitySince)}부터` : '' }),
      latest && el('span', { class: 'alert-detail', text: `마지막: ${clock(latest.time)} · ${whyFailed(latest)[0]}` }),
      el('span', { class: 'alert-detail', text: tail }),
      el('span', { class: 'alert-actions' }, see)));
  };
  failAlert('restore_error', p.restoreErrors, restoreKey(p), 'bad', `응답 ${n(p.restoreErrors)}건을 원래 값으로 되돌리지 못했습니다.`,
    'Claude Code에서 그 응답이 중간에 끊겼습니다. 되풀이되면 관리 탭의 진단 요약을 이슈에 붙여 알려 주세요.');
  // Not closable: past the share, requests bringing a new value start to be refused.
  const share = p.vaultRoom?.max ? p.vaultRoom.used / p.vaultRoom.max : 0;
  if (share >= ROOM_WARN) {
    const pct = Math.min(100, Math.floor(share * 100));
    const see = toKept();
    box.append(el('div', { class: `alert ${share >= ROOM_BAD ? 'bad' : 'warn'}` },
      el('strong', { text: `기억한 값이 많아 마스킹 한도의 ${pct}%를 쓰고 있습니다.` }),
      el('span', { class: 'alert-detail', text: '남은 만큼보다 새 값이 많이 든 요청은 차단합니다. 관리 탭의 기억한 값에서 쓰지 않는 유형을 잊거나 모두 잊으면 다시 넉넉해집니다.' }),
      el('span', { class: 'alert-actions' }, see)));
  }
  // The config file, one warning for both stages. Edited by hand and not applied yet
  // (src/dashboard.ts pendingChange): which settings, by name, and whether applying it masks less;
  // the entries go in the question of 파일 내용 적용 (applyFileEdits). Applied (a restart, say) and masking less than a fresh install
  // (weakenedSettings): closable. The proxy keeps what was closed (and carries it over a save from
  // this page), so it comes back when an entry changes otherwise.
  if (pend?.changed.length) {
    const apply = el('button', { type: 'button', class: 'small', text: '파일 내용 적용' });
    apply.addEventListener('click', applyFileEdits);
    const go = el('button', { type: 'button', class: 'link', text: '설정 탭에서 보기 →' });
    go.addEventListener('click', () => showTab('settings', true));
    box.append(pendingAlert({ shared: pend.changed.every((k) => k === 'team'), weaker: pend.weaker, weakText,
      lines: [`바뀐 것: ${pend.changed.map((k) => PENDING_TEXT[k] ?? k).join(', ')}`], buttons: [apply, go] }));
  } else if (weakText) {
    const close = el('button', { type: 'button', class: 'close', 'aria-label': '경고 닫기', text: '×', title: '설정 파일을 직접 고쳐 이 설정이 바뀌면 다시 보입니다.' });
    close.addEventListener('click', () => ackWeakened(weak.digest));
    // Each item the 설정 tab undoes: the values not to mask, and 요청을 보내지 않음 for both image ones (they need allowBinary).
    const go = el('button', { type: 'button', class: 'link', text: '설정 탭에서 보기 →' });
    go.addEventListener('click', () => showTab('settings', true));
    const how = weak.items.some((w) => w.key === 'inspectBinary') ? inspectHow('weak-inspect') : null;
    box.append(el('div', { class: 'alert warn' }, close,
      el('strong', { text: '일부 내용이 마스킹되지 않은 채 Anthropic으로 나갈 수 있습니다.' }),
      ...weak.items.map((w) => el('span', { class: 'alert-detail', text: WEAK_LINE[w.key]?.(w.count) ?? w.key })),
      el('span', { class: 'alert-detail', text: '직접 바꾸지 않았다면 설정 탭이나 설정 파일(config.json)에서 되돌리세요.' }),
      el('span', { class: 'alert-actions' }, go, how?.show),
      how?.how));
  }
  const l = last.learned;
  if (l?.missingCount) {
    const detail = reveal && l.missing
      ? el('span', { class: 'chips' }, ...l.missing.map((m) => el('code', { text: m })))
      : el('span', { class: 'alert-detail', text: `${n(l.missingCount)}개 · ${reveal ? '불러오는 중…' : `${SEE_VALUES} 경로가 보입니다`}` });
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, '설정 파일의 ', code('learn'), ' 경로 중 파일이 없는 것이 있습니다.'), detail, el('span', { class: 'alert-actions' }, toLearn())));
  }
  if (l?.truncated) {
    box.append(el('div', { class: 'alert warn' }, el('strong', {}, '설정 파일의 ', code('learn'), ' 패턴이 너무 넓어 끝까지 훑지 못했습니다.'),
      el('span', { class: 'alert-detail' }, code('~/**'), ' 대신 비밀이 모인 파일이나 폴더를 직접 적으세요.'), el('span', { class: 'alert-actions' }, toLearn())));
  }
  // Entries no hit came from are marked on the settings card instead (markUnused): most terms of a
  // dictionary never come up, so a warning here would stand all the time.
  // Updated (or the code edited) without a restart: fixes on disk, security ones too, do not apply yet.
  if (last.restart) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: '업데이트한 코드가 아직 적용되지 않았습니다.' }),
      el('span', { class: 'alert-detail', text: `실행 중 ${last.restart.running} · 디스크 ${last.restart.disk} · 운영 문서의 "TrustButMask 다시 시작·멈추기"대로 다시 시작하세요` })));
  }
  // The inspector not set up: every image and PDF is left out (or blocked, or sent unread) without
  // a word anywhere else until one is attached. Goes once it reads a file or a start loads its models
  // (tried again in the background: proxy.ts inspectorState while the dashboard polls, inspectorNotice).
  if (last.inspector) {
    const { problem, files } = last.inspector;
    const what = { strip: '빼고 보냅니다', block: '담은 요청을 차단합니다', send: '검사 없이 보냅니다' }[files] ?? '빼고 보냅니다';
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: problem === 'models-missing'
        ? `OCR 모델이 없어 이미지·PDF를 ${what}.`
        : `OCR 검사기가 없어 이미지·PDF를 ${what}.` }),
      el('span', { class: 'alert-detail' }, '터미널에서 ', code(cmd('inspector-setup')), `을 ${problem === 'models-missing' ? '다시 ' : ''}실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.`),
      problem === 'models-missing' ? null : fold('inspector-off', '검사 없이 보내려면', true,
        el('p', { class: 'alert-detail' }, '설정 파일에 ', code('"inspectBinary": "off"'), '와 ', code('"allowBinary": true'), '를 넣으세요.'))));
  }
  // No key store (src/keystore.ts NoKeyStore): memory-only though nobody chose it (TRUSTBUTMASK_VAULT=memory
  // says nothing). Fixed for the run: goes after the store is there and the proxy restarted.
  if (last.keyStore) {
    box.append(el('div', { class: 'alert warn' },
      el('strong', { text: last.keyStore === 'secret-tool'
        ? '키 저장소 명령(secret-tool)이 없어 기억한 값을 메모리에만 둡니다.'
        : '키 저장소가 없어 기억한 값을 메모리에만 둡니다.' }),
      el('span', { class: 'alert-detail', text: 'TrustButMask를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다.' }),
      last.keyStore === 'secret-tool'
        ? el('span', { class: 'alert-detail' }, '데스크톱에 로그인해 쓰면 ', code('libsecret-tools'), ' 패키지와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 운영 문서의 "TrustButMask 다시 시작·멈추기"대로 다시 시작하세요. 서버·SSH면 운영 문서의 "키 보관 위치"대로 키를 파일에 두세요.')
        : el('span', { class: 'alert-detail', text: '키를 파일에 두거나 이 알림을 끄는 법은 운영 문서의 "키 보관 위치"에 있습니다.' })));
  }
  // Last: nothing went and nothing is to fix.
  failAlert('blocked', p.blocked, blockedKey(p), 'info', `요청 ${n(p.blocked)}건을 보내지 않고 차단했습니다.`,
    '값은 나가지 않았고, 요청을 보낸 쪽(Claude Code 등)에서는 그 요청이 오류로 끝났습니다.');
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
const openRows = { values: '', files: '', shadow: '', fails: '' }; // the one row open in each part
const searches = { values: '', files: '', shadow: '' }; // lowercased; can hold a value, so cleared with hideValues
const srcPick = { values: '', files: '', shadow: '' }; // the source each part is narrowed to ('' for 전체); back to 전체 with the scope

const LABEL_TIP = '이 값 대신 보내는 자리표시자입니다. 훅이 막은 도구 입력이나 보낸 본문에서 본 자리표시자를 찾을 때 씁니다.';
const labelTip = (label) => `${bare(label)}\n${LABEL_TIP}`;
const keyTip = (kind) => (kind === 'SECRET' ? ' 키를 교체하세요.' : '');
/** A value seen in a file sent whole: 노출됨 for a secret (the 개요 warning lists it), 이미 나감 for the rest. */
const GONE_WORD = (kind) => (kind === 'SECRET' ? '노출됨' : '이미 나감');
// Facts only: the first time the value went out, nothing found it (no context, or a rule missed it,
// or a candidate masked later); then it was remembered, which the basis line below says why.
const EXPOSED_WHY = '처음 나갈 때는 비밀로 찾지 못했다가 나중에 기억한 값입니다.';
// Why a value was masked when first remembered (report TopRow.basis, detect.ts BASES): one sentence
// on an opened value, no heading, with the kind's name in it (k) where it says what was looked at.
// Facts only: what was seen, never what the value is or how likely. None for a name this version
// does not know; an older value, with no basis at all, has BASIS_NONE instead (basisLine). A
// wallet, and a seed phrase or wallet key (SECRET), check a 체크섬; the rest a 검증 숫자
// (detection.md's words). A placeholder-like text never shows (stats leave LITERAL out), its
// sentence kept so that every basis has one.
const BASIS_TEXT = {
  both: (k) => `${k}의 검증 숫자가 맞고 앞뒤 문맥도 있어 마스킹했습니다.`,
  checksum: (k) => `${k}의 검증 숫자가 맞아 마스킹했습니다.`,
  format: () => '알려진 키 형식에 맞아 마스킹했습니다.',
  keyword: (k) => `앞뒤 문맥을 보고 ${k} 값으로 마스킹했습니다.`,
  shape: (k) => `${k} 모양으로 찾아 마스킹했습니다.`,
  dictionary: () => '설정의 마스킹할 단어로 찾아 마스킹했습니다.',
  domain: () => '설정의 마스킹할 도메인으로 찾아 마스킹했습니다.',
  literal: () => '자리표시자처럼 쓴 글자라 마스킹했습니다.',
  learned: () => '파일에서 가져오기가 읽어 기억한 값입니다.',
  candidate: () => '놓친 값 후보에서 마스킹하기를 눌러 기억한 값입니다.',
  // A one-word git name that looks like an account is kept as a user name (machine.ts).
  machine: (k, kind) => MACHINE_TEXT[kind] ?? '이 컴퓨터에서 읽은 이름이라 마스킹했습니다.',
  // variantOf: only an encoded form (base64, hex, dump) holds a value of another kind.
  variant: (k, kind, of) => (of ? `${kindName(of)} 값이 든 인코딩된 모양이라 마스킹했습니다.` : '이미 기억한 값을 다르게 쓴 모양이라 마스킹했습니다.'),
  run: () => '기억한 값끼리 겹쳐 있어 하나로 마스킹했습니다.',
};
const MACHINE_TEXT = {
  USERNAME: '이 컴퓨터의 사용자명이나 git 설정에 적힌 이름이라 마스킹했습니다.',
  HOSTNAME: '이 컴퓨터의 PC 이름이라 마스킹했습니다.',
  NAME: 'git 설정에 적힌 이름이라 마스킹했습니다.',
};
const CHECKSUM_TEXT = {
  checksum: { WALLET: '지갑 주소의 체크섬이 맞아 마스킹했습니다.', SECRET: '시드 문구·지갑 키의 체크섬이 맞아 마스킹했습니다.' },
  both: { WALLET: '지갑 주소의 체크섬이 맞고 앞뒤 문맥도 있어 마스킹했습니다.', SECRET: '시드 문구의 체크섬이 맞고 앞뒤 문맥도 있어 마스킹했습니다.' },
};
const BASIS_NONE = '마스킹한 까닭은 남아 있지 않습니다.';
function basisText(r) {
  const b = r.basis;
  if (typeof b !== 'string' || !Object.hasOwn(BASIS_TEXT, b)) return null;
  if (Object.hasOwn(CHECKSUM_TEXT, b) && Object.hasOwn(CHECKSUM_TEXT[b], r.kind)) return CHECKSUM_TEXT[b][r.kind];
  return BASIS_TEXT[b](kindName(r.kind), r.kind, r.variantOf);
}
/**
 * The opened value's line: its reason, or, kept with none (remembered before reasons were, or saved
 * by an older version), a faint BASIS_NONE. Never back-filled: the value alone cannot tell the
 * context or where it came from. No line for a name this version does not know (a reason is kept)
 * or a value no longer remembered (its row says so).
 */
function basisLine(r) {
  const text = basisText(r);
  if (text) return { text, none: false };
  return r.basis === undefined && !r.missing ? { text: BASIS_NONE, none: true } : null;
}
const SENT_TIP = '앞선 요청에서 이 파일을 빼지 않고 보냈거나(그때는 마스킹할 값을 몰랐습니다) 뺀 뒤에 다시 보냈습니다.';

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
const sessionText = (s) => s.title ?? `세션 ${s.id.slice(0, 8)}`;
const sessionLabel = (s) => (s.title ? el('span', { text: s.title }) : el('span', { class: 'mono', text: `세션 ${s.id.slice(0, 8)}` }));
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
 * Pressing one narrows the four parts to it. Hidden with no sessions to list: the tab is one column.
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
    const b = el('button', { type: 'button', class: 'sc-caret', 'aria-expanded': String(open), 'aria-label': `${name} 세션 ${open ? '접기' : '펼치기'}` }, chev());
    b.addEventListener('click', () => {
      open ? openFolders.delete(key) : openFolders.add(key);
      draw();
    });
    return b;
  };
  const sessionRows = (list) => el('ul', { class: 'sc-sessions' }, ...list.map((s) => {
    const sub = [s.worktree ? `워크트리 ${s.worktree}` : '', s.last ? when(s.last) : ''].filter(Boolean).join(' · ');
    const tip = `${folderName(s) ? `${folderName(s)}\n` : ''}${s.title ? `${s.title}\n` : ''}세션 ID ${s.id}`;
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
    el('div', { class: 'sc-line' }, pick('', '', [el('span', { class: 'sc-name', text: '모든 폴더' }), el('span', { class: 'sc-sub', text: `세션 ${n(sessions.size)}개` })])))];
  for (const f of tree.folders) items.push(group(f.key, `f:${f.key}`, f.name, `세션 ${n(f.sessions.length)}개`, f.sessions));
  if (tree.none.length) items.push(group('nofolder', 'nofolder', '폴더 모름', `대화 기록 파일이 지워진 세션 · 세션 ${n(tree.none.length)}개`, tree.none, 'unk unk-first'));
  if (last.report) {
    items.push(el('li', { class: `unk${tree.none.length ? '' : ' unk-first'}`, 'data-key': 'scope:loose' },
      el('div', { class: 'sc-line' }, pick('loose', 'ic', [icon('session'), el('span', { class: 'sc-name', text: '어느 세션인지 모름' }),
        el('span', { class: 'sc-sub', text: '세션 ID 없는 요청 · 오래된 세션', title: 'Claude Code가 아닌 프로그램처럼 세션 ID 없이 온 요청, 최근 200개보다 오래된 세션의 몫, 세션별로 세기 전의 몫입니다.' })]))));
  }
  box.replaceChildren(...items);
}

/** On a narrow screen the list scrolls away: what is picked stays in a bar under the header. None for every folder. */
function renderScopeBar(sessions, tree) {
  const bar = $('scope-bar');
  bar.hidden = !scope;
  if (!scope) return;
  const text = $('scope-bar-text');
  if (scope === 'loose') text.replaceChildren(el('span', { class: 'sb-name', text: '어느 세션인지 모름' }));
  else if (scope === 'nofolder') text.replaceChildren(el('span', { class: 'sb-name', text: '폴더 모름' }));
  else if (scope.startsWith('f:')) text.replaceChildren(el('span', { class: 'sb-name' }, pathText(tree.folders.find((f) => f.key === scope.slice(2))?.name ?? '')));
  else {
    const s = sessions.get(scope.slice(2)) ?? { id: scope.slice(2) };
    text.replaceChildren(el('span', { class: 'sb-name' }, sessionLabel(s)), folderName(s) ? el('span', { class: 'sb-sub' }, pathText(folderName(s))) : null);
  }
}

/** The stats' start in the header, after the status (보호 중 and the like): on the two tabs that show counts. */
/** A day as the header says when counting started: "12월 1일", the year when not this one's. */
function sinceDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`;
}

function renderSince(p, report) {
  const since = $('since');
  const at = report?.since;
  since.hidden = !at || (activeTab !== 'overview' && activeTab !== 'values');
  if (since.hidden) return;
  since.textContent = `${sinceDay(at)}부터`;
  const fails = p.activitySince && p.activitySince !== at ? ` 차단·오류는 ${dateTime(p.activitySince)}부터 셉니다.` : '';
  since.title = `${dateTime(at)}부터 프록시를 거친 요청에서 셉니다.${fails} 연결을 끊었거나 TrustButMask가 멈춘 동안의 요청은 세지 않습니다. 관리 탭에서 기록을 초기화하면 그때부터 다시 셉니다.`;
}

// --- sources ---
// Where in the requests something came up (src/sources.ts), by the request's structure only: a tool
// result by the tool's name. Each part narrows to one with its chips; a row is under every source
// it came up in, so the chips' counts can add up past the whole.

const SOURCES = [
  { id: 'user', name: '사용자 메시지', tip: '사용자 메시지의 글과 붙인 이미지·PDF입니다. Claude Code가 끼워 넣는 CLAUDE.md·메모리 내용도 여기에 듭니다.' },
  { id: 'system', name: '시스템 프롬프트', tip: 'Claude Code가 요청마다 앞에 붙이는 지시문입니다.' },
  { id: 'Read', name: 'Read 결과' },
  { id: 'Bash', name: 'Bash 결과' },
  { id: 'Grep', name: 'Grep 결과' },
  { id: 'tool', name: '다른 도구 결과', tip: 'WebFetch·MCP·Agent 등 위에 없는 도구의 결과입니다.' },
  { id: 'out', name: '이전 답·도구 입력', tip: 'Claude가 앞서 쓴 답과 도구 입력(Write·Edit 내용 등)을 다음 요청에 다시 보낸 것입니다. 대개 다른 곳에서 읽은 값이 옮겨 온 것입니다.' },
  { id: 'other', name: '그 밖', tip: '질문 답 등 위에 없는 자리입니다.' },
  // Counted or found before sources were kept (an earlier version).
  { id: 'unknown', name: '출처 모름' },
];
const sourceName = (id) => (SOURCES.find((s) => s.id === id) ?? SOURCES.at(-1)).name;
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
  return SOURCES.map((s) => s.id).filter((s) => out.has(s));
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
  const list = SOURCES.filter((s) => counts.has(s.id) || picked === s.id);
  if (!list.length) return null;
  const chip = (id, name, count, tip) => {
    const b = el('button', { type: 'button', class: 'chip', 'data-key': `src:${part}:${id}`, 'aria-pressed': String(picked === id), ...(tip && { title: tip }) },
      name, count ? el('span', { class: 'muted', text: `${n(count)}개` }) : null);
    b.addEventListener('click', () => pickSource(part, id));
    return b;
  };
  return el('div', { class: 'srcf', role: 'group', 'aria-label': label },
    chip('', '전체', whole), ...list.map((s) => chip(s.id, s.name, counts.get(s.id), s.id === 'unknown' ? unknownTip : s.tip)));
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
      const why = unsure ? '이 세션에서 이 출처로 나왔는지 알 수 없습니다.' : '이 세션 밖에서만 나왔습니다.';
      return el('li', { class: 'plain muted', title: why },
        el('span', { class: 'grow', text: sourceName(id) }), el('span', { class: 'vh', text: unsure ? ' (이 세션에서 이 출처로 나왔는지 모름)' : ' (이 세션 밖)' }),
        cnt ? el('span', { class: 'cnt', text: cnt }) : null);
    }
    const b = el('button', { type: 'button', class: 'pick', title: `${sourceName(id)}만 봅니다.` },
      el('span', { class: 'grow', text: sourceName(id) }), cnt ? el('span', { class: 'cnt', text: cnt }) : null);
    b.addEventListener('click', () => {
      pickSource(part, id);
      const chip = $(`${part}-src`).querySelector(`[data-key="src:${part}:${id}"]`);
      if (chip) putFocus(chip, false); // the row it was in may be gone
    });
    return el('li', {}, b);
  });
  return el('div', {}, el('h4', { text: '출처' }), el('ul', {}, ...li));
}

// --- shared row parts ---

/** The whole value while values show, else its part and length (report.ts partOf). */
function valueText(r) {
  if (r.missing) return el('span', { class: 'v muted', text: '잊은 값(기억에 없음)' });
  // Seen in a file before a restart and not remembered: its length is all that was kept (dashboard.ts pastHit).
  if (r.past) return el('span', { class: 'v muted', title: PAST_TIP }, el('span', { class: 'mono', text: hiddenPart(r) }), ` · ${r.length}자`);
  if (reveal && r.value !== undefined) return el('span', { class: 'v mono', text: r.value, title: r.value });
  if (r.length !== undefined) {
    return el('span', { class: 'v muted', title: reveal ? '불러오는 중…' : `${r.hint ? '일부만' : '글자 수만'} 보입니다. ${SEE_VALUES} 전체 값이 보입니다.` },
      el('span', { class: 'mono', text: hiddenPart(r) }), ` · ${r.length}자`);
  }
  // Not a run of dots: that would read as a value of that many characters.
  return el('span', { class: 'v muted', text: reveal ? '불러오는 중…' : '숨김' });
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
const PAST_TIP = '파일에서 읽은 값은 다시 시작하거나 이미지·PDF를 끄면 버리므로, 기억한 값이 아니면 글자 수만 남습니다.';

/** A row a search (q) finds: by its label, or by the value shown (whole while values show, else its part). */
function matches(r, q) {
  if (r.label && bare(r.label).toLowerCase().includes(q)) return true;
  return [reveal && r.value, r.hint].some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}
const searchEmpty = (what) => el('p', { class: 'empty', text: `찾는 ${what} 없습니다.${reveal ? '' : ` ${SEE_VALUES} 전체 값으로 찾습니다.`}` });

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
function kindFold(part, kind, { name, badges = [], count, whole, unit = '개', countText = `${n(count)}${unit}`, rows, foot = [], forced = false, startsOpen = false }) {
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
  const more = el('button', { type: 'button', class: 'link', 'data-key': `more:${key}`, text: all ? '접기' : `${n(rows.length - ROWS_FEW)}개 더 보기` });
  more.addEventListener('click', () => {
    all ? moreGroups.delete(key) : moreGroups.add(key);
    draw();
  });
  return { shown: all ? rows : rows.slice(0, ROWS_FEW), more: el('span', { class: 'morebar' }, more) };
}

/**
 * Where a row came up, in the scope: the folders (with how many of its sessions), the latest
 * sessions, and the requests of no session. Each name narrows the page to it. One session picked:
 * that alone would repeat the scope, so every place it came up shows, the picked session first and
 * marked (the rest are then plainly outside it).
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
    ? item(`f:${k}`, pathText(f.name), `세션 ${n(f.count)}개`, `${f.name} 폴더만 봅니다.`)
    : item('nofolder', el('span', { text: '폴더 모름' }), `세션 ${n(f.count)}개`, '폴더를 모르는 세션만 봅니다.'));
  const looseLine = loose && (!scope || scope === 'loose' || whole) ? el('li', { class: 'plain muted', text: '어느 세션인지 모르는 요청에서도 나옴' }) : null;
  const sessionTip = (s) => {
    const parts = [s.title, folderName(s), s.last ? when(s.last) : '', '이 세션만 봅니다'].filter(Boolean);
    return parts.length > 1 ? parts.join(' · ') : '이 세션만 봅니다.'; // a lone sentence ends with a period
  };
  // The picked session first, marked as the scope list marks it, and not a button (it is the page already).
  const here = whole ? mine.findIndex((s) => `s:${s.id}` === scope) : -1;
  if (here > 0) mine.unshift(...mine.splice(here, 1));
  const hereTip = (s) => [s.title, folderName(s), s.last ? when(s.last) : ''].filter(Boolean).join(' · ');
  const shown = mine.slice(0, PLACES_FEW).map((s, i) => i === 0 && here >= 0
    ? el('li', { class: 'plain here', 'aria-current': 'true', ...(hereTip(s) && { title: hereTip(s) }) }, el('span', { class: 'grow' }, sessionLabel(s)))
    : item(`s:${s.id}`, sessionLabel(s), '', sessionTip(s)));
  if (mine.length > PLACES_FEW) shown.push(el('li', { class: 'plain muted', text: `외 세션 ${n(mine.length - PLACES_FEW)}개` }));
  const srcs = sourceCol?.(mine, Boolean(looseLine)) ?? null;
  if (!folders.length && !looseLine) {
    const gone = el('p', { class: 'muted small', text: '어디에서 나왔는지는 남아 있지 않습니다. 세션은 최근 200개까지 남습니다.' });
    return srcs ? el('div', {}, gone, el('div', { class: 'cols three' }, srcs)) : gone;
  }
  return el('div', {},
    el('div', { class: `cols${srcs ? ' three' : ''}` },
      el('div', {}, el('h4', { text: '폴더' }), el('ul', {}, ...folders, looseLine)),
      el('div', {}, el('h4', { text: '세션' }), el('ul', {}, ...shown, shown.length ? null : el('li', { class: 'plain muted', text: '없음' }))),
      srcs));
}

/** The folder and session something came in, for a line under it; nothing when one session is picked. */
function whereLine(list, ids, sessions) {
  if (oneSession()) return null;
  const mine = (list ?? []).filter((id) => !ids || ids.has(id));
  if (!mine.length) return el('div', { class: 'where', text: '어느 세션인지 모름' });
  const s = sessions.get(mine.at(-1)) ?? { id: mine.at(-1) };
  const more = mine.length > 1 ? ` 외 세션 ${n(mine.length - 1)}개` : '';
  // A long session title is cut, and the count after it with it: the whole line in the tooltip.
  return el('div', { class: 'where', title: `${folderName(s) ? `${folderName(s)} · ` : ''}${sessionText(s)}${more}` },
    folderName(s) ? pathText(folderName(s)) : null, folderName(s) ? ' · ' : null, sessionLabel(s), more || null);
}

// --- 마스킹한 값 ---

// Values from the settings' own lists: the button takes the entry out (src/proxy.ts unmask).
const UNMASK_TIPS = {
  DICT: '이 값을 찾은 마스킹할 단어 항목을 설정 탭에서 뺍니다.',
  DOMAIN: '이 도메인을 마스킹할 도메인에서 뺍니다.',
};

/**
 * 마스킹하지 않기, only while values show: it is for a value seen to be wrong. The page sends the
 * label alone (api/unmask); the proxy decides between taking a term or domain out and putting the
 * value into allow. Not before the whole value came (the question names it), nor for one forgotten.
 */
function unmaskButton(r, kind) {
  if (!reveal || kind === 'LITERAL') return null;
  const b = el('button', { type: 'button', class: 'small', text: '마스킹하지 않기', title: UNMASK_TIPS[kind] ?? '마스킹 예외에 넣습니다. 앞으로 이 값은 그대로 보냅니다.' });
  if (r.missing || r.value === undefined) b.disabled = true;
  else b.addEventListener('click', () => unmaskOne(r, kind));
  return b;
}

/** An opened value: when it was seen to have gone already, why it was masked, where it came up, and its action on a narrow screen. */
function valueDetail(r, gone, sessions) {
  const box = el('div', { class: 'ldetail' });
  if (gone) {
    box.append(el('p', { class: 'expline' },
      el('span', {}, el('b', { text: `${when(gone.at)}에 나간 것을 알아챔`, title: dateTime(gone.at) }), ` · ${EXPOSED_WHY}`),
      r.kind === 'SECRET' ? el('span', { class: 'todo', text: '키를 교체하세요.' }) : null));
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
    const order = SOURCES.map((s) => s.id);
    const here = countSources(r.count, r.src); // what the chips count it under in the scope
    return sourceColumn('values', [...bySrc].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).map(([id, c]) => ({ id, cnt: c ? `세션 ${n(c)}개` : '', out: !here.includes(id) })), here.includes('unknown'));
  };
  box.append(d === undefined ? el('p', { class: 'muted small', text: '불러오는 중…' }) : places(Object.keys(d?.sessions ?? {}), (d?.loose ?? 0) > 0, sessions, d && sourceCol));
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
  if (!last.report) return box.replaceChildren(el('p', { class: 'empty', text: '메모리 전용으로 실행 중이라 마스킹한 값을 세지 않습니다.' }));
  const chipsBox = $('values-src');
  chipsBox.replaceChildren();
  const rep = scopedReport();
  if (rep === undefined) return box.replaceChildren(el('p', { class: 'empty', text: '불러오는 중…' }));
  const q = searches.values;
  const src = srcPick.values;
  // A chip per source with how many of the scope's values came up there (the search aside: it narrows what shows, not the chips).
  const bySrc = new Map();
  for (const r of rep?.top ?? []) for (const id of countSources(r.count, r.src)) bySrc.set(id, (bySrc.get(id) ?? 0) + 1);
  const chips = sourceChips('values', bySrc, rep?.top.length ?? 0, '마스킹한 값 출처로 거르기', '출처를 세기 전에 마스킹한 값입니다.');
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
  count.textContent = total ? `${n(total)}개` : '';
  const keptNote = () => notes.append(el('p', { class: 'muted small' }, '기억한 값을 유형마다 잊는 곳은 관리 탭입니다. ', toKept()));
  if (!total) {
    // Remembered but none counted (after 기록 초기화, or values brought in ahead): still say where to forget.
    if (p.vaultKinds?.some((k) => k.count)) keptNote();
    return box.replaceChildren(q ? searchEmpty('마스킹한 값이') : el('p', { class: 'empty', text: src ? '이 출처에서 마스킹한 값이 없습니다.' : scope ? '이 범위에서 마스킹한 값이 없습니다.' : '마스킹한 값이 없습니다.' }));
  }
  box.replaceChildren(...kinds.map(({ kind, rows }) => {
    const { shown, more } = fewRows('values', kind, rows, Boolean(q));
    const goneHere = rows.filter((r) => gone.has(r.label)).length;
    return kindFold('values', kind, {
      name: kindName(kind), count: rows.length, whole: total, forced: Boolean(q),
      badges: goneHere ? [warnBadge(`노출됨 ${n(goneHere)}개`, `Anthropic에 노출된 값이 ${n(goneHere)}개 있습니다.${keyTip(kind)}`)] : [],
      rows: shown.map((r) => {
        const g = gone.get(r.label);
        return rowItem('values', r.label, [
          el('span', { class: 'vline' }, valueText(r), g ? warnBadge('노출됨', `${EXPOSED_WHY}${keyTip(r.kind)}`) : null),
          el('span', { class: 'lab mono muted', text: bare(r.label), title: labelTip(r.label) }),
        ], { action: unmaskButton(r, kind), detail: () => valueDetail(r, g, sessions) });
      }),
      foot: [more],
    });
  }));
  const note = (text) => notes.append(el('p', { class: 'muted small', text }));
  const unknown = src ? 0 : kinds.reduce((t, k) => t + k.rows.filter((r) => countSources(r.count, r.src).includes('unknown')).length, 0);
  if (unknown) note(`출처 모름 ${n(unknown)}개는 출처를 세기 전에 마스킹한 값입니다. 이 표시는 기록을 초기화하면 없어지고, 값은 계속 마스킹합니다.`);
  if (rep.top.length < rep.distinct) note(`자리표시자가 많아 전체 ${n(rep.distinct)}개 중 자주 마스킹한 ${n(TOP_ALL)}개만 보입니다.`);
  if (!reveal) note('잘못 마스킹한 값이 있으면 실제 값 보기를 켜고 마스킹하지 않기를 누르세요.');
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

/** Why a file's text could not be read (inspect.ts InspectFailure): its name, what it means, what to do (a function where it holds code: a node goes in one place). */
const NOTHING_TO_DO = '따로 할 일은 없습니다.';
const AGAIN = `다음 요청에서 다시 검사합니다. ${NOTHING_TO_DO}`;
const FILE_FAILURES = {
  unavailable: ['OCR 검사기 없음', '글자를 읽는 OCR 검사기가 설치되어 있지 않습니다.', () => ['터미널에서 ', code(cmd('inspector-setup')), '을 실행하세요.']],
  'models-missing': ['OCR 모델 없음', '글자를 읽는 OCR 모델 파일이 없습니다.', () => ['터미널에서 ', code(cmd('inspector-setup')), '을 다시 실행하세요.']],
  pending: ['검사 중', '요청이 왔을 때 OCR 검사가 아직 끝나지 않았습니다.', AGAIN],
  timeout: ['시간 초과', '시간 안에 글자를 다 읽지 못했습니다.', AGAIN],
  'too-slow': ['시간 초과(다시 읽지 않음)', '두 번 모두 시간 안에 글자를 다 읽지 못해, 같은 파일은 다시 읽지 않습니다.', '보내야 하면 크기를 줄이거나 필요한 부분만 잘라 붙이세요.'],
  crashed: ['OCR 검사기 멈춤', 'OCR 검사기가 읽던 중에 멈췄습니다.', '다음 요청에서 다시 검사합니다. 계속되면 TrustButMask 로그를 확인하세요.'],
  internal: ['OCR 검사기 오류', 'OCR 검사기 안에서 오류가 났습니다.', '다음 요청에서 다시 검사합니다. 계속되면 TrustButMask 로그를 확인하세요.'],
  'bad-request': ['받지 못함', 'OCR 검사기가 파일을 받지 못했습니다.', NOTHING_TO_DO],
  'unsupported-type': ['읽을 수 없는 형식', '글자를 읽을 수 없는 형식의 파일입니다.', '보내야 하면 PNG·JPEG·PDF로 바꿔 붙이세요.'],
  unreadable: ['열지 못함', '파일이 깨졌거나 형식이 맞지 않아 열지 못했습니다.', '보내야 하면 파일을 다시 저장해 붙이세요.'],
  'too-large': ['너무 큰 이미지·PDF', '이미지·PDF가 너무 커서 읽지 않았습니다.', '보내야 하면 크기를 줄여 붙이세요.'],
  animated: ['움직이는 이미지', '움직이는 이미지는 모든 장면을 읽을 수 없어 읽지 않았습니다.', '보내야 하면 필요한 장면을 정지 이미지로 저장해 붙이세요.'],
  encrypted: ['암호화된 PDF', '암호가 걸린 PDF라 열 수 없습니다.', '보내야 하면 암호를 푼 파일을 붙이세요.'],
  'too-many-pages': ['쪽수 초과', 'PDF가 검사할 쪽수 상한을 넘어 읽지 않았습니다.', '보내야 하면 필요한 쪽만 따로 저장해 붙이세요.'],
  attachment: ['읽을 수 없는 첨부 파일', 'PDF 안에 글자로 읽을 수 없는 첨부 파일이나 소리·영상이 들어 있습니다.', '보내야 하면 첨부를 뺀 PDF로 저장해 붙이세요.'],
};
const failureOf = (reason) => FILE_FAILURES[reason] ?? ['그 밖의 이유', '글자를 읽지 못했습니다.', NOTHING_TO_DO];

/** One file kept from going: when, what, whether it went before or its request was refused, where it came, and with values the file. */
function fileLine(f, kept, ids, sessions) {
  let view = null;
  if (reveal) {
    view = kept.has(f.id) ? fileButtons([f], kept)
      : el('span', { class: 'muted small', text: '더는 보관하지 않음', title: 'TrustButMask를 다시 시작했거나, 보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 꺼서 파일은 더는 보관하지 않습니다. 파일 기록은 남습니다.' });
  }
  return el('li', { class: 'hrow', 'data-key': `file:${f.id}` },
    el('span', { class: 'mono muted htime', text: when(f.last), title: dateTime(f.last) }),
    el('div', {},
      el('div', { class: 'hline' },
        // where it came in the scope's sessions (as the chips count it): words, as the type and size; a pill or badge says a state only
        el('span', { text: [FILE_TYPES[f.type] ?? '파일', size(f.bytes), ...scopedSources(f, ids).map(sourceName)].join(' · ') }),
        f.sent ? warnBadge('이미 보냄', SENT_TIP) : null,
        f.outcome === 'blocked' ? el('span', { class: 'pill', text: '요청을 차단함', title: '이 파일이 든 요청을 보내지 않았습니다.' }) : null),
      whereLine(f.sessions, ids, sessions)),
    el('div', { class: 'hacts' }, view));
}

/** The values a held file showed; found but none kept (not expected): one per kind, the value not shown. */
const fileHits = (f) => (f.hits?.length ? f.hits : Object.keys(f.found ?? {}).map((kind) => ({ kind })));
/** A value's row in the list: by its HMAC id (dashboard.ts heldHit), else what is known of it. */
const hitKey = (h) => h.id ?? h.label ?? `${h.kind}|${h.hint ?? ''}|${h.length}`;

function renderFiles(p, sessions) {
  const held = p.heldFiles ?? [];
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
  const chips = sourceChips('files', bySrc, fileValues(scoped), '제외한 파일 출처로 거르기', '출처를 남기기 전에 보관한 파일입니다.');
  chipsBox.replaceChildren(...(chips ? [chips] : []));
  const mine = src ? scoped.filter((f) => srcOf(f).includes(src)) : scoped;
  // Values by kind, each with the files that showed it; files not read, by reason.
  const kinds = new Map();
  const unread = new Map();
  const unreadRow = (reason) => unread.get(reason) ?? unread.set(reason, { reason, files: [], counted: 0 }).get(reason);
  for (const f of mine) {
    const hits = fileHits(f);
    if (!hits.length) unreadRow(f.failed ?? 'other').files.push(f);
    for (const h of hits) {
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
  $('files-count').textContent = [valueCount ? `값 ${n(valueCount)}개` : '', unreadCount ? `읽지 못한 파일 ${n(unreadCount)}개` : ''].filter(Boolean).join(' · ');

  // Sent without a look inside (every folder: not counted by session).
  const lead = $('files-lead');
  lead.replaceChildren();
  const notes = $('files-notes');
  notes.replaceChildren();
  const note = (...text) => notes.append(el('p', { class: 'muted small' }, ...text));
  const unchecked = scope || src ? null : outcomes.get('unchecked');
  // Not kept by session or source: say where they show rather than leave the warning gone.
  const uncheckedAll = scope || src ? (outcomes.get('unchecked')?.count ?? 0) : 0;
  if (uncheckedAll) lead.append(el('p', { class: 'quiet', text: `마스킹할 값이 있었는지 모른 채 보낸 이미지·PDF ${n(uncheckedAll)}개는 세션·출처별로 세지 않아 모든 폴더·전체 출처에서만 셉니다.` }));
  const off = unchecked?.reasons?.find((x) => x.reason === 'off')?.count ?? 0;
  const failedSent = (unchecked?.reasons ?? []).filter((x) => x.reason !== 'off').reduce((t, x) => t + x.count, 0);
  const older = (unchecked?.count ?? 0) - off - failedSent; // counted before the reasons were
  if (off && last.inspectMode === 'off') lead.append(uncheckedBox(off, last.sendsUnchecked === false));
  else if (off) lead.append(el('p', { class: 'quiet', text: `OCR 검사를 켜기 전에 검사하지 않고 보낸 이미지·PDF가 ${n(off)}개 있습니다. 지금은 새 파일을 검사합니다.` }));
  if (failedSent) lead.append(leadBox(FAILED_SENT(failedSent), '검사하지 못한 파일도 그대로 보내도록 설정되어 있어(설정 파일의 inspectFail), 이 파일들에 마스킹할 값이 있었는지 알 수 없습니다.'));
  if (older > 0) lead.append(leadBox(OLDER_SENT(older), 'OCR 검사가 꺼져 있었거나 검사하지 못한 파일도 그대로 보내도록 설정되어 있던 때에 보낸 파일이라, 마스킹할 값이 있었는지 알 수 없습니다.'));
  const earlier = outcomes.get('earlier')?.count ?? 0;
  // Counted with no record left: refused or left out by a version that kept none, or a record past the oldest kept.
  // Those a value showed in: a refused file can be one not read, counted by its reason. None while searching (no values).
  const counted = ['shown', 'blocked'].reduce((t, o) => t + (outcomes.get(o)?.count ?? 0) - (outcomes.get(o)?.reasons ?? []).reduce((r, x) => r + x.count, 0), 0);
  const unlisted = q ? 0 : Math.max(0, counted - held.filter((f) => f.hits?.length).length);
  if (!scope && !src) {
    if (earlier) note(`예전 버전에서 보낸 ${n(earlier)}개는 검사 결과를 몰라 넣지 않았습니다. 기록을 초기화하면 사라집니다.`);
    if (unlisted) note(`이미지·PDF ${n(unlisted)}개는 기록이 남지 않아 개수만 있고 값을 볼 수 없습니다.`);
  } else {
    // Not kept by session or source either: say so rather than drop them unsaid. The files not read
    // count past the records with every folder (above), here only those kept: the rest go unsaid too.
    let unreadOver = 0;
    if (!q) {
      const keptBy = new Map();
      for (const f of held) if (!fileHits(f).length) keptBy.set(f.failed ?? 'other', (keptBy.get(f.failed ?? 'other') ?? 0) + 1);
      for (const r of last.report?.files ?? []) {
        if (HELD_OUTCOMES.has(r.outcome)) for (const x of r.reasons ?? []) keptBy.set(x.reason, (keptBy.get(x.reason) ?? 0) - x.count);
      }
      unreadOver = [...keptBy.values()].reduce((t, c) => t + Math.max(0, -c), 0);
    }
    if (earlier || unlisted || unreadOver) note('기록 없이 개수만 남은 이미지·PDF는 모든 폴더·전체 출처에서만 셉니다.');
  }
  const past = [...kinds.values()].reduce((t, rows) => t + [...rows.values()].filter((r) => r.hit.past).length, 0);
  if (past) note(`값 ${n(past)}개는 글자 수만 남아 있습니다. 파일에서 읽은 값은 다시 시작하거나 이미지·PDF를 끄면 버리고, 기억한 값만 다시 보입니다.`);
  if (valueCount && !reveal) note(`${SEE_VALUES} 전체 값과 파일이 보입니다.`);

  const box = $('files');
  // Only files counted with no record left (the note above): not "none", which the note would contradict.
  if (!valueCount && !unreadCount) {
    return box.replaceChildren(q ? searchEmpty('값이 든 제외한 파일이') : el('p', { class: 'empty', text: src ? '이 출처에서 제외한 파일이 없습니다.' : scope ? '이 범위에서 제외한 파일이 없습니다.' : unlisted ? '기록이 남은 제외한 파일이 없습니다.' : '제외한 파일이 없습니다.' }));
  }
  const gone = (row) => row.files.some((f) => f.sent);
  const folds = [...kinds].map(([kind, map]) => ({ kind, rows: [...map.values()].sort((a, b) => Number(gone(b)) - Number(gone(a)) || b.files.length - a.files.length) }))
    .sort((a, b) => b.rows.length - a.rows.length)
    .map(({ kind, rows }) => {
      const { shown, more } = fewRows('files', kind, rows, Boolean(q));
      const goneHere = rows.filter(gone).length;
      return kindFold('files', kind, {
        name: kindName(kind), count: rows.length, whole: valueCount, forced: Boolean(q),
        // 노출됨 for a secret only, as on the 마스킹한 값 list and the 개요 warning: a key to replace. The rest went too, nothing to replace.
        badges: goneHere ? [warnBadge(`${GONE_WORD(kind)} ${n(goneHere)}개`, `빼지 않고 보낸 적 있는 파일에서 보인 값이 ${n(goneHere)}개 있습니다.${keyTip(kind)}`)] : [],
        rows: shown.map((row) => rowItem('files', `${kind}:${row.key}`, [
          el('span', { class: 'vline' }, valueText(row.hit), gone(row) ? warnBadge(GONE_WORD(kind), `앞선 요청에서 이 값이 보이는 파일을 빼지 않고 보냈습니다(그때는 마스킹할 값을 몰랐습니다).${keyTip(kind)}`) : null),
          row.hit.label ? el('span', { class: 'lab mono muted', text: bare(row.hit.label), title: labelTip(row.hit.label) })
            : el('span', { class: 'lab muted small', text: row.hit.unknown ? '파일에서만 보임' : '설정 항목으로 찾음',
              title: row.hit.unknown ? '파일 글자에서 찾았고 기억하지 않은 값입니다. 파일을 읽은 글자 그대로라 잘못 읽은 글자일 수 있습니다.' : '마스킹할 단어·도메인이 찾은 값입니다. 잘못 찾았으면 설정 탭에서 그 항목을 고치세요.' }),
        ], { detail: () => el('div', { class: 'ldetail' }, el('ol', { class: 'held' }, ...row.files.slice().sort(byLast).map((f) => fileLine(f, kept, ids, sessions)))) })),
        foot: [more],
      });
    });
  if (unreadRows.length) {
    folds.push(kindFold('files', 'unread', {
      name: '글자를 읽지 못함', count: unreadCount, countText: `파일 ${n(unreadCount)}개`, whole: null,
      rows: unreadRows.map((u) => {
        const [name, means, todo] = failureOf(u.reason);
        const fill = el('i');
        fill.style.width = `${(u.count / unreadCount) * 100}%`;
        return rowItem('files', `unread:${u.reason}`, [
          el('span', { class: 'vline' }, el('span', { class: 'v', text: name, title: name })),
          el('span', { class: 'track bare' }, fill),
          el('span', { class: 'num', text: `파일 ${n(u.count)}개` }),
        ], { wide: true, detail: () => el('div', { class: 'ldetail' },
          el('p', { class: 'why' }, el('span', { text: means }), el('span', { class: 'todo' }, ...[typeof todo === 'function' ? todo() : todo].flat())),
          u.files.length ? el('ol', { class: 'held' }, ...u.files.slice().sort(byLast).map((f) => fileLine(f, kept, ids, sessions)))
            : el('p', { class: 'muted small', text: '파일 기록이 남지 않아 개수만 있습니다.' })) });
      }),
    }));
  }
  box.replaceChildren(...folds);
}

/** Files sent with inspection off: what it means, how to turn it on, and the switch that stops them all meanwhile. */
/** stopped: files already refused (allowBinary off), so the button has nothing left to do. */
function uncheckedBox(count, stopped) {
  const { show, how } = inspectHow('files-inspect');
  const stop = el('button', { type: 'button', class: 'small', text: '이미지·PDF 보내지 않기', title: '설정 탭의 이미지·PDF를 "요청을 보내지 않음"으로 바꿉니다. 이미지·PDF가 든 요청은 보내지 않습니다.' });
  if (stopped) stop.disabled = true;
  else stop.addEventListener('click', stopBinaries);
  return el('div', { class: 'alert warn' },
    el('strong', { text: `검사하지 않고 보낸 이미지·PDF ${n(count)}개` }),
    el('span', { class: 'alert-detail', text: 'OCR 검사가 꺼져 있어, 이 파일들에 마스킹할 값이 있었는지 알 수 없습니다.' }),
    stopped ? el('span', { class: 'alert-detail', text: '지금은 이미지·PDF가 든 요청을 보내지 않습니다.' }) : null,
    el('span', { class: 'alert-actions' }, show, stop),
    how);
}

/** 이미지·PDF 보내지 않기 from the 통계 tab: the settings loaded for the save and dropped again, as unmaskOne does. */
async function stopBinaries() {
  confHold++;
  try {
    await loadConfig();
    if (!conf) return notify(`바꾸지 않았습니다. ${confError || '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.'}`, true);
    if (conf.settings.allowBinary === false) return notify('이미 이미지·PDF가 든 요청은 보내지 않도록 되어 있습니다.');
    await saveSettings(withSetting('allowBinary', false), '이미지·PDF가 든 요청은 보내지 않기로 했고');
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
// is everywhere (KIND_NAMES). The verdict "name" is "맞음" for an address and an organization too.
// Secrets and internal numbers come from the second model (when set up).
const SHADOW_KINDS = { name: 'NAME', address: 'ADDRESS', org: 'ORG', secret: 'SECRET', id: 'INTERNAL_ID' };
const shadowKey = (k) => (Object.hasOwn(SHADOW_KINDS, k) ? k : 'name');
const shadowName = (k) => kindName(SHADOW_KINDS[shadowKey(k)]);
// 이 after a final consonant (사람 이름, 조직 이름), 가 after a vowel (주소, 내부 번호, 비밀번호·키).
const subj = (word) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? '이' : '가');
// The kind is on the line above the buttons (the row's kind): the verdict alone.
const VERDICTS = { name: '맞음', not: '아님', unsure: '모르겠음' };
const verdictTip = (k, v) => ({
  name: `${shadowName(k)}${subj(shadowName(k))} 맞습니다. 모델이 맞혔는지 세는 데만 씁니다. 마스킹하려면 마스킹하기를 누르세요.`,
  not: `${shadowName(k)}${subj(shadowName(k))} 아닙니다. 목록에서 빼고 다시 후보로 올리지 않습니다(값은 남기지 않습니다).`,
  unsure: '판단하기 어렵습니다. 목록에 남깁니다.',
})[v];

/** A kind's judgments and values masked: how often the model is right is a figure of its own for each kind. */
function tallyOf(kind, sh) {
  const sum = (key) => Object.values(sh.tally?.[kind] ?? {}).reduce((t, row) => t + (row[key] ?? 0), 0);
  const t = { name: sum('name'), not: sum('not'), unsure: sum('unsure'), masked: sum('masked') };
  return { ...t, judged: t.name + t.not + t.unsure, any: t.name + t.not + t.unsure + t.masked > 0 };
}
// The two models as the settings row and shadow-setup call them.
const MODEL_NAMES = ['첫 번째 탐지 모델', '두 번째 탐지 모델'];
// models-missing is mended by the setup; unavailable may also be no sandbox, a folder too wide or a
// process that quit (shadow.ts), which the setup does not mend: the log says which.
const shadowFix = (problem) => problem === 'models-missing'
  ? ['터미널에서 ', code(cmd('shadow-setup')), '을 다시 실행하세요.']
  : ['터미널에서 ', code(cmd('shadow-setup')), '을 실행하세요. 설치했는데도 그대로면 TrustButMask 로그의 [shadow] 줄을 확인하세요.'];
// A share in whole percent, never 0% or 100% when it is not none or all (as metricCard's bars): one
// that rounds to 0 is said as under 1%, one that rounds to 100 with others left stops at 99%.
const percentOf = (v, of) => { const p = v < of ? Math.min(99, Math.round((100 * v) / of)) : 100; return p ? `${p}%` : '1% 미만'; };
/** Texts read by the models since shadow mode was turned on (each turn-on makes a new ShadowWatch: shadow-slot.ts), or '' when it does not run. */
const shadowReadText = () => {
  const st = last?.features?.shadow;
  const read = st?.on && !st.problem && last.shadow?.stats;
  return read ? `켠 뒤 읽은 글: ${read.readSecond ? `${MODEL_NAMES[0]} ${n(read.read)}개 · ${MODEL_NAMES[1]} ${n(read.readSecond)}개` : `${n(read.read)}개`}` : '';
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
    else if (res.status === 404) notify('이미 목록에 없는 후보입니다. 목록을 새로 불러왔습니다.');
    else if (res.status === 409 && conflict) notify(`${failed}. ${conflict}`, true);
    else notify(`${failed}. ${failure(res.status, (await res.text()).slice(0, 300))}`, true);
  } catch {
    notify(`${failed}. ${failure(0)}`, true);
  }
  shadowBusy = false;
  refresh();
}

function maskButton(c) {
  if (!reveal || c.value === undefined) return null;
  const long = shadowName(c.kind);
  const b = el('button', { type: 'button', class: 'small', text: '마스킹하기', title: `기억한 값(${long})으로 옮겨 앞으로 마스킹합니다.` });
  b.addEventListener('click', () => shadowAct(
    `이 값을 기억한 값(${long})으로 옮겨 마스킹할까요?\n\n- 이미 보낸 요청에 들어간 값은 되돌릴 수 없습니다. 다음 요청부터 마스킹합니다.\n- 진행 중인 대화에 남아 있는 이 값도 다음 요청에서 자리표시자로 다시 마스킹합니다.\n- ${c.kind === 'id' ? '앞뒤에 숫자가 이어진 더 긴 숫자 안에서는 마스킹하지 않지만, 글자 사이에 있으면 마스킹합니다.' : '더 긴 낱말 안에 들어 있어도 마스킹합니다.'}\n- ${CACHE_COST}${c.kind === 'secret' ? `\n- ${stats() ? '노출된 비밀 목록에 올립니다. 키나 비밀번호를 교체하세요.' : 'Anthropic에 노출된 비밀이니 키나 비밀번호를 교체하세요.'}` : ''}`,
    'api/shadow-mask', { id: c.id }, '마스킹하지 못했습니다', () => notify('기억한 값으로 옮겼습니다. 다음 요청부터 마스킹합니다.'),
    '마스킹 예외에 들어 있거나, 보호하지 않는 유형이거나, 기억한 값이 너무 많습니다. 설정 탭의 마스킹 예외와 보호할 유형을 확인하거나 기억한 값을 잊으세요.'));
  return b;
}

/** An opened candidate: the sent text around it (with values only: it may hold other values the rules missed), where, and the judgment. */
function candidateDetail(c, sessions) {
  const box = el('div', { class: 'ldetail' });
  if (reveal && c.value !== undefined) {
    box.append(el('h4', { text: '보낸 글' }), el('p', { class: 'ctxline mono' }, `…${c.before ?? ''}`, el('mark', { text: c.value }), `${c.after ?? ''}…`));
  }
  // As a value's column: the scope's sources, and with one session picked the others it came up in, muted.
  const here = scopedSources(c, scopeIds(sessions));
  // every session it came up in: a session whose share was not kept adds 출처 모름, as a value's does
  const all = new Set([...(c.sources ?? []), ...scopedSources(c, new Set(c.sessions ?? []))]);
  if (!all.size) all.add('unknown');
  const shown = oneSession() ? new Set([...here, ...all]) : new Set(here);
  const items = SOURCES.map((s) => s.id).filter((id) => shown.has(id)).map((id) => ({ id, cnt: '', out: !here.includes(id) }));
  box.append(places(c.sessions ?? [], !c.sessions?.length, sessions, () => sourceColumn('shadow', items, here.includes('unknown'))));
  if (reveal && c.value !== undefined) {
    const judge = el('span', { class: 'segmented', role: 'group', 'aria-label': '판정' },
      ...['name', 'not', 'unsure'].map((v) => {
        const b = el('button', { type: 'button', text: VERDICTS[v], title: verdictTip(c.kind, v), 'aria-pressed': String(c.verdict === v) });
        b.addEventListener('click', () => shadowAct(null, 'api/shadow', { id: c.id, verdict: v }, '판정하지 못했습니다', () => notify(v === 'not' ? `${shadowName(c.kind)}${subj(shadowName(c.kind))} 아니라고 판정해 목록에서 뺐습니다.` : `${shadowName(c.kind)} 후보를 ${VERDICTS[v]}으로 판정했습니다.`)));
        return b;
      }));
    const mask = maskButton(c);
    box.append(el('div', { class: 'judge shadow-actions' }, judge, mask && el('span', { class: 'nar' }, mask)));
  } else {
    box.append(el('p', { class: 'muted small', text: `${SEE_VALUES} 보낸 글을 보고 판정하거나 마스킹할 수 있습니다.` }));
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
  const chips = sourceChips('shadow', bySrc, scoped.length, '놓친 값 후보 출처로 거르기', '출처를 남기기 전에 찾은 후보입니다.');
  $('shadow-src').replaceChildren(...(chips ? [chips] : []));
  const cands = scoped.filter((c) => (!q || matches(c, q)) && (!src || scopedSources(c, ids).includes(src)));
  const left = cands.filter((c) => !c.verdict).length;
  $('shadow-count').textContent = cands.length ? `${n(cands.length)}개${left ? ` · 미판정 ${n(left)}개` : ''} · 초기화해도 남음` : '';
  const folds = Object.keys(SHADOW_KINDS).map((kind) => {
    const rows = cands.filter((c) => shadowKey(c.kind) === kind);
    if (!rows.length) return null;
    const { shown, more } = fewRows('shadow', kind, rows, Boolean(q));
    return kindFold('shadow', kind, {
      name: shadowName(kind), count: rows.length, whole: cands.length, forced: Boolean(q),
      rows: shown.map((c) => rowItem('shadow', c.id, [
        el('span', { class: 'vline' }, valueText(c)),
        // never empty: 미판정 as the header counts them
        el('span', { class: 'lab muted small', text: c.verdict ? VERDICTS[c.verdict] : '미판정' }),
      ], { action: maskButton(c), detail: () => candidateDetail(c, sessions) })),
      foot: [more],
    });
  }).filter(Boolean);
  // The judgments are not kept by session or source: with every folder and every source only, said so otherwise.
  const tallies = scope || src ? [] : Object.keys(SHADOW_KINDS).map((k) => [k, tallyOf(k, sh)]).filter(([, t]) => t.any);
  // A card like the candidate list above (.klist), its numbers ending on the line of the list's counts;
  // the label above it as a note, named to the table by aria-labelledby.
  const table = tallies.length ? el('table', { class: 'tally', 'aria-labelledby': 'tally-title' },
    el('thead', {}, el('tr', {}, ...['유형', '맞음', '아님', '모르겠음', '마스킹한 후보'].map((h, i) => el('th', { scope: 'col', class: i ? 'num' : '', text: h })))),
    el('tbody', {}, ...tallies.map(([k, t]) => el('tr', {},
      el('th', { scope: 'row', text: shadowName(k) }),
      // A share of the judged (모르겠음 counted too); the count first, with its unit.
      // The share in its own span: on a narrow screen it goes under the count (app.css).
      ...[t.name, t.not, t.unsure].map((v) => el('td', { class: 'num' }, ...(v ? [`${n(v)}개`, el('span', { class: 'pct', text: ` (${percentOf(v, t.judged)})` })] : ['–']))),
      el('td', { class: 'num', text: t.masked ? `${n(t.masked)}개` : '–' }))))) : null;
  // A sub-heading of the section, in the look of the section titles (h2), apart from the note above it; how to read it beside.
  const tallyBlock = table ? [el('div', { class: 'tally-title' }, el('h3', { id: 'tally-title', text: '모델이 맞혔는지' }), el('span', { class: 'small', text: '괄호 안은 판정한 후보 중 비율입니다. 초기화해도 남습니다.' })), el('div', { class: 'klist tally-card' }, table)] : [];
  const empty = q ? searchEmpty('놓친 값 후보가') : el('p', { class: 'empty', text: src ? '이 출처에서 놓친 값 후보가 없습니다.' : scope ? '이 범위에서 놓친 값 후보가 없습니다.' : '놓친 값 후보가 없습니다.' });
  $('shadow').replaceChildren(...(folds.length ? folds : [empty]));
  // The judgments and the texts read are not kept by session or source: with every folder and every source only.
  const unknown = src ? 0 : cands.filter((c) => scopedSources(c, ids).includes('unknown')).length;
  $('shadow-lead').replaceChildren(...(sh.problem ? [el('div', { class: 'alert warn' }, el('strong', { text: '탐지 모델을 띄우지 못했습니다.' }), el('span', { class: 'alert-detail' }, ...shadowFix(sh.problem)))] : []));
  $('shadow-notes').replaceChildren(
    ...(unknown ? [el('p', { class: 'muted small', text: `출처 모름 ${n(unknown)}개는 출처를 남기기 전에 찾은 후보입니다.` })] : []),
    ...tallyBlock,
    ...((scope || src) && Object.keys(SHADOW_KINDS).some((k) => tallyOf(k, sh).any) ? [el('p', { class: 'muted small', text: '모델이 맞혔는지는 모든 폴더·전체 출처에서만 셉니다.' })] : []));
}

// --- 차단·오류 ---
// By what happened, then why: a row per reason (whyFailed) with how many requests, opening onto
// what to do and the latest few. With every folder the counts go past the list kept (the last 100,
// dashboard.ts KEPT): Activity.reasons counts every one.

const FAIL_GROUPS = [['blocked', '차단한 요청'], ['upstream_error', 'API 오류'], ['restore_error', '응답 복원 오류'], ['cancelled', '취소됨']];

/** The files a refused request was refused for (ActivityEvent.files held), with their buttons while values show. */
function refusedFiles(e, kept) {
  const refused = e.outcome === 'blocked' ? (e.files ?? []).filter((f) => f.held) : [];
  return refused.length ? el('span', { class: 'hfiles' }, `이미지·PDF ${n(refused.length)}개 때문에 차단함`, fileButtons(refused, kept)) : null;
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
        times > 1 ? el('span', { class: 'muted small', text: `×${n(times)}`, title: `같은 일이 ${n(times)}번 이어졌습니다(사이에 보낸 요청은 세지 않음).` }) : null,
        refusedFiles(e, kept)),
      whereLine(e.session ? [e.session] : [], ids, sessions) ?? null)));
  if (total > shown) items.push(el('li', { class: 'hrow wide-time' }, el('span'), el('div', { class: 'muted small', text: `외 ${n(total - shown)}건` })));
  return items;
}

/**
 * The failures by what happened, then why, as the 통계 tab lists them and the 개요 card counts them.
 * keep: whether an event is in what is shown. counted: add Activity.reasons' counts (every folder:
 * they go past the list kept but are not kept by session).
 */
function failGroups(p, keep, counted) {
  const groups = new Map(FAIL_GROUPS.map(([g]) => [g, new Map()]));
  const row = (outcome, e) => {
    // Past REASONS_MAX the proxy counts new reasons under the outcome alone (status 0, no reason).
    const [why, fix] = !e.status && !e.reason ? ['그 밖의 이유', ''] : whyFailed(e);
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
const failGroupName = (g) => FAIL_GROUPS.find(([k]) => k === g)?.[1] ?? OUTCOMES[g] ?? g;

function renderFails(p, sessions) {
  const ids = scopeIds(sessions);
  const kept = new Set(p.keptFiles ?? []);
  const all = failGroups(p, (e) => inScope(ids, e.session ? [e.session] : []), !scope);
  const total = all.reduce((t, x) => t + x.count, 0);
  $('fails-count').textContent = total ? `${n(total)}건` : '';
  const box = $('fails');
  if (!total) return box.replaceChildren(el('p', { class: 'empty', text: scope ? '이 범위에서 차단한 요청이나 오류가 없습니다.' : '차단한 요청이나 오류가 없습니다.' }));
  box.replaceChildren(...all.map(({ g, rows, count }) => kindFold('fails', g, {
    name: failGroupName(g), count, whole: total, unit: '건', startsOpen: true,
    rows: rows.map((r) => {
      const fill = el('i');
      fill.style.width = `${(r.count / total) * 100}%`;
      return rowItem('fails', `${g}:${r.why}`, [
        el('span', { class: 'vline wrap' }, el('span', { class: 'v', text: r.why })),
        el('span', { class: 'track bare' }, fill),
        el('span', { class: 'num', text: `${n(r.count)}건` }),
      ], { wide: true, detail: () => el('div', { class: 'ldetail' },
        r.fix ? el('p', { class: 'why' }, el('span', { class: 'todo', text: /[.!?]$/.test(r.fix) ? r.fix : `${r.fix}.` })) : null,
        el('h4', { text: '최근' }),
        r.events.length ? el('ol', { class: 'held' }, ...recentLines(r.events, r.count, kept, ids, sessions))
          : el('p', { class: 'muted small', text: '최근 기록이 남아 있지 않습니다. 최근 100건만 남깁니다.' })) });
    }),
  })));
}

// --- images and PDFs kept from going ---
// Shown only with values: an image is as confidential as any value. The bytes are fetched on a
// click, never with the poll, and kept as blob URLs until the server drops the file or values hide.

const FILE_TYPES = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/gif': 'GIF', 'image/webp': 'WebP', 'application/pdf': 'PDF' };
const fileUrls = new Map(); // file id → blob URL
let fileRun = null; // proxy start the ids belong to: they start over with every run
let openId = null; // file in the viewer

function fileButtons(files, kept) {
  // The files only with values shown; hidden, the row's summary still says one was kept from going.
  if (!files?.length || !reveal) return null;
  const box = el('span', { class: 'files' });
  for (const f of files) {
    const label = `${FILE_TYPES[f.type] ?? '파일'} ${size(f.bytes)}`;
    if (!kept.has(f.id)) {
      // id 0: a request from before the restart (dashboard.ts loadedEvent), whose file stayed in memory
      const why = f.id === 0 ? '파일은 메모리에만 보관해서 TrustButMask를 다시 시작하면 볼 수 없습니다.' : '보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 껐거나, 모두 잊기를 해서 더는 보관하지 않습니다.';
      box.append(el('span', { class: 'file gone', text: label, title: why }));
      continue;
    }
    const title = `${f.sent ? '이 요청에서 제외한 파일(앞선 요청에서 보낸 적 있음)' : '제외한 파일'}(메타데이터를 뺀 것)`;
    const b = el('button', { type: 'button', class: 'file', text: `${label} 보기`, title });
    b.addEventListener('click', () => openFile(f, label));
    box.append(b);
  }
  return box;
}

async function fileUrl(f) {
  if (fileUrls.has(f.id)) return fileUrls.get(f.id);
  const res = await api(`api/file?id=${f.id}`);
  if (!res.ok) throw new Error(res.status === 404 ? '보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 껐거나, 기록을 초기화했거나, TrustButMask가 다시 시작해 더는 보관하지 않습니다.' : failure(res.status));
  const blob = await res.blob();
  // An id the proxy gave out again after a restart would show another file under this button.
  if (blob.size !== f.bytes) throw new Error('TrustButMask가 다시 시작해 그 파일은 더는 없습니다.');
  const url = URL.createObjectURL(blob);
  fileUrls.set(f.id, url);
  return url;
}

async function openFile(f, label) {
  let url;
  try {
    url = await fileUrl(f);
  } catch (err) {
    notify(`열지 못했습니다. ${err.message || failure(0)}`, true);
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
    error = err.status === 409 ? '지금 실행 방식에서는 대시보드로 설정을 바꿀 수 없습니다.' : `설정을 읽지 못했습니다. ${failure(err.status ?? 0, err.message.slice(0, 300))}`;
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
  for (const e of gone('dictionary')) out.push(`마스킹할 단어에서 "${entryText(e)}" 빠짐(새 설정이 더는 찾지 않는 값은 잊음)`);
  for (const e of gone('domains')) out.push(`마스킹할 도메인에서 "${e}" 빠짐(새 설정이 더는 찾지 않는 값은 잊음)`);
  for (const e of to.allow.filter((e) => !from.allow.some((x) => same('allow', x, e)))) out.push(`마스킹 예외에 "${entryText(e)}" 들어감`);
  if (to.allowBinary && !from.allowBinary) out.push(conf?.inspecting ? '이미지·PDF를 보냄(OCR 검사 뒤, 파일 안의 값은 그대로)' : '이미지·PDF를 내용 검사 없이 보냄');
  if (to.allowBinary && to.binaryCleanFail === 'send' && from.binaryCleanFail === 'block') out.push('메타데이터를 정리하지 못한 이미지·PDF도 그대로 보냄(binaryCleanFail)');
  for (const k of (to.skipKinds ?? []).filter((k) => !(from.skipKinds ?? []).includes(k))) out.push(`보호할 유형에서 ${skipName(k)} 꺼짐(그 유형의 값을 실제 값으로 보냄)`);
  return out;
}

// Compared the way the proxy treats them: domains in any case. Order and duplicates do not change what is masked.
const same = (key, a, b) => (key === 'domains' ? a.toLowerCase() === b.toLowerCase() : sameEntry(a, b));

/** Every difference between what runs and the file, for the question of 파일 내용 적용 (applyFileEdits). */
function changes(from, to) {
  const out = [];
  for (const [key, name] of [['dictionary', '마스킹할 단어'], ['domains', '마스킹할 도메인'], ['allow', '마스킹 예외']]) {
    // A regex entry and the same text are different entries: said, or one looks added and removed at once.
    const word = (e) => (isRegex(e) ? `${entryText(e)} (정규식)` : entryText(e));
    const added = to[key].filter((e) => !from[key].some((x) => same(key, x, e))).map(word);
    const removed = from[key].filter((e) => !to[key].some((x) => same(key, x, e))).map(word);
    if (added.length) out.push(`${name}에 추가: ${added.join(', ')}`);
    if (removed.length) out.push(`${name}에서 빠짐: ${removed.join(', ')}`);
  }
  if (to.allowBinary !== from.allowBinary) out.push(`이미지·PDF ${to.allowBinary ? '켜짐' : '꺼짐'}`);
  if ((to.binaryCleanFail ?? 'send') !== (from.binaryCleanFail ?? 'send')) out.push(`메타데이터를 빼지 못한 파일 ${to.binaryCleanFail === 'block' ? '보내지 않음' : '그대로 보냄'}(binaryCleanFail)`);
  if (!!to.learnCredentials !== !!from.learnCredentials) out.push(`자격증명 파일 가져오기 ${to.learnCredentials ? '켜짐' : '꺼짐'}`);
  if (!!to.learnProjects !== !!from.learnProjects) out.push(`프로젝트 비밀 파일 가져오기 ${to.learnProjects ? '켜짐' : '꺼짐'}`);
  if (!!to.shadowMode !== !!from.shadowMode) out.push(`AI 관찰 모드 ${to.shadowMode ? '켜짐' : '꺼짐'}`);
  const off = (to.skipKinds ?? []).filter((k) => !(from.skipKinds ?? []).includes(k));
  const on = (from.skipKinds ?? []).filter((k) => !(to.skipKinds ?? []).includes(k));
  if (off.length) out.push(`보호할 유형에서 꺼짐: ${off.map(skipName).join(', ')}`);
  if (on.length) out.push(`보호할 유형에서 켜짐: ${on.map(skipName).join(', ')}`);
  return out.length ? out : [NO_REAL_CHANGE];
}
const NO_REAL_CHANGE = '순서나 중복, 표기만 바뀜(마스킹하는 대상은 같음)';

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
  return !pending.length || confirm(`${question}\n\n덜 마스킹하게 되는 것:\n- ${pending.join('\n- ')}`);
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
      const gone = `${r.forgotten ? ` 마스킹 예외에 해당하는 기억한 값 ${n(r.forgotten)}개를 잊었습니다.` : ''}${r.unlisted ? ` 뺀 항목으로 기억한 값 ${n(r.unlisted)}개를 잊었습니다.` : ''}`;
      say(() => notify(`${said(r)} 바로 적용했습니다.${gone}${r.warnings.length ? ` 주의: ${r.warnings.join(' ')}` : ''}`));
      preview.rerun(); // the sentence in the box, under the new settings
    } else {
      const text = await res.text();
      if (refused?.(res.status, text)) {
        // said its own way
      } else if (res.status === 409) {
        say(() => notify('설정 파일이 그사이 바뀌어 저장하지 않았습니다. 최신 내용을 다시 불러옵니다. 확인한 뒤 다시 바꾸세요.', true));
      } else {
        say(() => notify(`저장하지 않았습니다. ${res.status === 400 ? saveRefusal(text) : failure(res.status, text.slice(0, 300))}`, true));
      }
    }
  } catch {
    say(() => notify(`저장하지 않았습니다. ${failure(0)}`, true));
  }
  await loadConfig();
  refresh();
}

const withSetting = (key, value) => ({ ...conf.settings, [key]: value });

// --- 보호할 유형 (config "skipKinds") ---
// The kinds the user can leave unprotected (src/protect.ts SKIPPABLE, in its order), by the names
// the other tabs use (KIND_NAMES), IP for its three kinds. what: shown under a kind whose name alone
// does not say what it covers. A kind turned off is not masked, and no file is left out nor request
// refused for it: for work where Claude must read such values itself.
const SKIP_KINDS = [
  ['SECRET', '비밀번호, API 키·토큰, 쿠키, 개인 키, 시드 문구, 접속 문자열의 비밀번호'], ['RRN'], ['DRIVER_LICENSE'], ['PASSPORT'], ['HEALTH_INS'],
  ['BANK_ACCOUNT'], ['CARD'], ['BRN'], ['ECOM_REG'], ['PHONE'], ['EMAIL'], ['ADDRESS'], ['PLATE'], ['IP', '사설·공인 IP 함께'], ['MAC'], ['AWS_ACCOUNT'],
  ['WALLET', '주소만. 지갑의 개인 키·시드 문구는 비밀번호·키'], ['HANDLE'], ['LINK_ID'],
];
const skipName = (k) => (k === 'IP' ? 'IP 주소' : kindName(k));
// Kinds whose question says more: what else goes with them, or what it costs to leave them out.
const IDENTITY = new Set(['RRN', 'PASSPORT', 'DRIVER_LICENSE', 'CARD', 'BANK_ACCOUNT']);
const skipQuestion = (k) => {
  const more = k === 'SECRET'
    ? '\n- API 키·토큰·쿠키·개인 키·시드 문구도 함께 나갑니다. 자리표시자가 없으니 Claude가 그 값을 명령에 그대로 쓸 수 있습니다.\n- 진짜 키였다면 작업이 끝난 뒤 교체하는 편이 안전합니다.'
    : IDENTITY.has(k) ? '\n- 개인을 알아보거나 금융 피해로 이어질 수 있는 정보입니다. 작업이 끝나면 다시 켜세요.' : '';
  return `${skipName(k)}의 보호를 끌까요?\n\n- 이 유형의 값을 실제 값으로 Anthropic에 보냅니다. 그 값이 보이는 이미지·PDF도 빼지 않고, 그 값 때문에 요청을 차단하지도 않습니다.\n- 진행 중인 대화에서 앞서 마스킹한 이 유형의 값도 다음 요청부터 실제 값으로 다시 나갑니다.\n- 마스킹할 단어·도메인에 넣은 값은 계속 마스킹합니다.${more}\n- ${CACHE_COST}`;
};

function protectRows(s) {
  const off = new Set(s.skipKinds ?? []);
  const rows = SKIP_KINDS.map(([k, what]) => {
    const box = el('input', { type: 'checkbox', role: 'switch' });
    box.checked = !off.has(k);
    box.addEventListener('change', () => {
      // Asked before leaving a kind out: values go out as they are from the next request on.
      if (!box.checked && !confirm(skipQuestion(k))) return renderSettings();
      const next = box.checked ? [...off].filter((x) => x !== k) : [...off, k];
      saveSettings(withSetting('skipKinds', next), `${skipName(k)}의 보호를 ${box.checked ? '켰고' : '껐고'}`);
    });
    return el('label', { class: 'check learn-source' }, box,
      el('span', { class: 'learn-source-text' }, el('span', { class: 'setting-name', text: skipName(k) }), what ? el('span', { class: 'small help', text: what }) : null));
  });
  return [
    el('div', { class: 'setting' },
      el('p', { class: 'muted small help' }, '켠 유형의 값은 마스킹하고, 그 값이 보이는 이미지·PDF는 빼거나 요청을 차단해 보호합니다. 끈 유형의 값은 보호하지 않고 실제 값으로 보냅니다. Claude가 그 값을 직접 읽어야 하는 작업에만 끄고, 끝나면 다시 켜세요. 마스킹할 단어·도메인에 넣은 값은 꺼도 마스킹합니다. 끈 동안 보낸 값은 기억하지 않아, 다시 켜면 탐지 규칙이 다시 찾는 자리에서만 마스킹합니다.'),
      el('div', { class: 'protect-kinds', role: 'group', 'aria-labelledby': 'protect-title' }, ...rows)),
  ];
}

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
  if (!list.length) chips.append(el('li', { class: 'muted small none', text: `${title}${subj(title)} 없습니다.` }));
  for (const e of list) {
    const rm = el('button', { type: 'button', class: 'remove', 'aria-label': `${entryText(e)} 빼기`, title: '빼기', text: '×' });
    rm.addEventListener('click', () => {
      if (confirmRemove && !confirm(confirmRemove(e))) return;
      saveSettings(withSetting(key, list.filter((x) => x !== e)), `${title}에서 "${entryText(e)}"${eul(entryText(e))} 뺐고`);
    });
    chips.append(el('li', marks ? { 'data-unused': unusedId(key, e) } : {}, isRegex(e) && el('span', { class: 'tag', text: '정규식' }), el('code', { class: 'entry', text: entryText(e) }), rm));
  }
  box.append(chips);

  const input = el('input', { type: 'text', placeholder, 'aria-label': `${title} 추가`, autocomplete: 'off', spellcheck: 'false' });
  const re = regex ? el('input', { type: 'checkbox' }) : null;
  const err = el('p', { class: 'field-error small', role: 'alert' });
  const form = el('form', { class: 'add' }, input,
    re && el('label', { class: 'small check' }, re, ' 정규식'),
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
    cred && learnSource(cred, '자격증명 파일', CREDENTIAL_WHERE),
    proj && learnSource(proj, '프로젝트 비밀 파일', 'Claude Code로 작업한 프로젝트마다 .env · .env.production · .envrc · .dev.vars · terraform.tfvars 같은 파일과 Rails 키(.env.example 같은 예시 제외)'),
    el('div', { class: 'setting' },
      el('div', { class: 'manage-row' },
        el('div', {}, el('h3', { text: '지금 가져오기' }),
          el('p', { class: 'muted small help' }, '켜 둔 파일에서 비밀번호처럼 문맥이 있어야 알아보는 값을 가져와 기억해 두고 처음부터 마스킹합니다. TrustButMask를 시작할 때와 설정을 저장할 때 읽고, 파일 내용은 보내지 않습니다. 꺼도 이미 기억한 값은 잊지 않습니다.')),
        learnButton),
      learnedBox),
  ].filter(Boolean);
}

// The "allowBinary" choice by whether the proxy reads the text in files ("inspectBinary", fixed at startup).
// The label says what happens to a file, so no help line is needed to tell the choices apart.
const binSendLabel = () => ({ strip: '값이 보이는 파일만 빼고 요청을 보냄', block: '값이 안 보일 때만 요청을 보냄' })[conf?.inspecting] ?? '요청을 그대로 보냄';
const BIN_BLOCK = '요청을 보내지 않음';
// What happens to a file whose text shows values ("strip": left out, "block": the request refused).
const binAction = () => (conf?.inspecting === 'strip' ? '그 파일만 빼고 보내지만' : '요청을 차단하지만');

/**
 * The settings that need something set up (snapshot "features", dashboard.ts): sending images and
 * PDFs once the inspector reads them, shadow mode once its model is set up. Until then the choice
 * that turns one on is disabled, with how to set it up beside it; turning off always works. Painted
 * again when the snapshot says this changed (draw: a setup done while the page is open).
 */
function renderFeatures() {
  if (!conf) return;
  fillSection('binary', binaryRow(conf.settings));
  const shadow = shadowModeRow(conf.settings);
  if (shadow) fillSection('shadowmode', shadow);
  else $('shadowmode-section').hidden = true;
}

// How to turn images and PDFs on, as the 설정 tab offers it now (binaryRow): its choice only once the inspector reads files.
function binOnHint() {
  const state = last?.features?.inspector;
  if (state === 'ready') return `설정 탭의 이미지·PDF에서 "${binSendLabel()}"을 고르세요`;
  if (state === 'off') return '설정 파일에서 "allowBinary"를 true로 바꾸세요';
  if (state === 'checking') return '잠시 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요';
  if (state === 'failed') return 'TrustButMask 로그의 [inspector] 줄을 확인한 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요';
  return `${cmd('inspector-setup')}으로 OCR 검사기를 설치한 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요`;
}

// Why a setting cannot be turned on yet: the words, then what to run (a code element) and what follows.
const setupNote = (text, run, after) => el('p', { class: 'muted small help setup-note' }, text, ...(run ? [' 터미널에서 ', code(run), after] : []));

/** Whether images and PDFs go. The sending choice only once the inspector reads files (features.inspector "ready"). */
function binaryRow(s) {
  const state = last?.features?.inspector ?? 'checking';
  const usable = state === 'ready';
  const binOpt = (on, text) => {
    const r = el('input', { type: 'radio', name: 'allow-binary', value: on ? 'send' : 'block' });
    r.checked = !!s.allowBinary === on;
    // Shown as the file has it, but not chosen again: the server refuses it too (proxy.ts refuseUnusable).
    r.disabled = on && !usable;
    r.addEventListener('change', () => {
      const ask = `이미지·PDF를 보낼까요?\n\n- 안의 글자를 읽어 마스킹할 값이 보이면 ${binAction()}, 글자 인식이 완전하지 않아 놓치는 값이 있습니다.\n- 파일 안의 값은 바꾸지 않고 그대로 보냅니다.`;
      if (on && !confirm(ask)) return renderSettings();
      saveSettings(withSetting('allowBinary', on), on ? '이미지·PDF를 보내기로 했고' : '이미지·PDF를 보내지 않기로 했고');
    });
    return el('label', { class: r.disabled ? 'check disabled' : 'check' }, r, ` ${text}`);
  };
  // The default first: sending while inspected, else blocking.
  const block = binOpt(false, BIN_BLOCK);
  const send = binOpt(true, binSendLabel());
  // With the file's sending choice not in effect: what happens to files meanwhile (inspectorNotice).
  const now = s.allowBinary && last?.inspector ? { strip: ' 지금은 이미지·PDF를 빼고 보냅니다.', block: ' 지금은 이미지·PDF가 든 요청을 차단합니다.', send: ' 지금은 이미지·PDF를 검사 없이 보냅니다.' }[last.inspector.files] : '';
  const note = {
    checking: () => setupNote('OCR 검사기를 확인하는 중입니다. 확인이 끝나면 보내는 쪽을 고를 수 있습니다.'),
    unavailable: () => setupNote(`OCR 검사기가 설치되지 않아 보내는 쪽을 고를 수 없습니다.${now}`, cmd('inspector-setup'), '을 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.'),
    'models-missing': () => setupNote(`글자를 읽는 OCR 모델이 없어 보내는 쪽을 고를 수 없습니다.${now}`, cmd('inspector-setup'), '을 다시 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.'),
    failed: () => setupNote(`OCR 검사기를 띄우지 못해 보내는 쪽을 고를 수 없습니다.${now} TrustButMask 로그의 [inspector] 줄을 확인하세요. 30초마다 다시 확인합니다.`),
    off: () => el('p', { class: 'muted small help setup-note' }, '설정 파일에서 OCR 검사를 꺼 두어(', code('"inspectBinary": "off"'), ') 여기서는 보내는 쪽으로 바꿀 수 없습니다. 검사하려면 터미널에서 ', code(cmd('inspector-setup')), '을 실행하고, 설정 파일에서 이 줄을 뺀 뒤 TrustButMask를 다시 시작하세요.'),
  }[state]?.();
  // The section (index.html) is images and PDFs; this row, the first of its settings, whether they go.
  return el('div', { class: 'setting' }, el('h3', { id: 'allow-binary-q', text: '요청 처리' }),
    el('div', { class: 'radios', role: 'radiogroup', 'aria-labelledby': 'binary-title allow-binary-q' }, ...(conf.inspecting ? [send, block] : [block, send])),
    note ?? null,
    el('p', { class: 'muted small help', text: conf.inspecting
      ? '글자 인식이 놓치는 값은 나갑니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.'
      : '안의 글자는 검사하지 않습니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.' }),
    // What to do with a file whose metadata cannot be cleaned ("binaryCleanFail") is left to the
    // config file: a second send/block choice here read as competing with this one.
  );
}

/** Shadow mode's switch (features.shadow, src/shadow-slot.ts): turned on only once its model is set up. Null without one. */
function shadowModeRow(s) {
  const st = last?.features?.shadow;
  if (!st) return null;
  const box = el('input', { type: 'checkbox', role: 'switch' });
  box.checked = st.pinned || !!s.shadowMode;
  // Turning off always works; on only with the model set up. The server refuses it too.
  box.disabled = st.pinned || (!box.checked && !st.installed);
  box.addEventListener('change', () => saveSettings(withSetting('shadowMode', box.checked), box.checked ? 'AI 관찰 모드를 켰고' : 'AI 관찰 모드를 껐고'));
  const note = st.pinned
    ? setupNote(`개발용 환경변수(TRUSTBUTMASK_SHADOW_MODEL)로 켜 두어 여기서는 끌 수 없습니다.${st.second === 'restart' ? ' 두 번째 탐지 모델은 TrustButMask를 다시 시작해야 씁니다.' : ''}`)
    : !box.checked && !st.installed
      // The setup fetches both models unless told one (scripts/shadow-setup.mjs): what each costs, and how to take the first alone.
      ? el('p', { class: 'muted small help setup-note' }, '탐지 모델이 설치되지 않아 켤 수 없습니다. 터미널에서 ', code(cmd('shadow-setup')),
        '을 실행하세요. 사람 이름·주소·조직 이름을 찾는 첫 번째 탐지 모델(약 32MB)과 비밀번호·키·내부 번호를 찾는 두 번째 탐지 모델(약 300MB)을 함께 받고, 쓰면 메모리가 각각 200MB, 950MB 안팎 더 듭니다. 첫 번째 모델만 받으려면 ',
        code(cmd('shadow-setup', '--model veil-small')), '을 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.')
      : st.on && st.problem
        ? el('p', { class: 'muted small help setup-note' }, '탐지 모델을 띄우지 못했습니다. ', ...shadowFix(st.problem), ' 끄려면 스위치를 끄세요.')
        : box.checked && !st.on
          // The file says on, but it does not run: a hand edit not applied yet, or a start that failed.
          ? setupNote('설정 파일에는 켜져 있지만 지금은 돌고 있지 않습니다. 이 탭 맨 위에 "파일 내용 적용"이나 공용 설정 파일 경고가 있으면 그것부터 처리하고, 없으면 TrustButMask 로그의 [shadow] 줄을 확인하세요.')
          // The first model reads without the second: how to get it, below anything that stops the first.
          : st.second === 'missing'
            ? setupNote('비밀번호·키·내부 번호까지 찾으려면 두 번째 탐지 모델(약 300MB)을 설치하세요. 쓰면 메모리가 950MB 안팎 더 듭니다.', cmd('shadow-setup'), box.checked ? '을 실행한 뒤 스위치를 껐다 켜세요.' : '을 실행하세요.')
            : st.second === 'restart'
              ? setupNote('두 번째 탐지 모델이 설치되었습니다. 비밀번호·키·내부 번호까지 찾으려면 스위치를 껐다 켜세요.')
              : null;
  const kinds = st.second === 'used' ? '사람 이름·주소·조직 이름·비밀번호·키·내부 번호를' : '사람 이름·주소·조직 이름을';
  // Whether the models are at work. Its text changes with nearly every request: updated in place
  // (draw, part 'shadow-read'), so the switch is not built again under the keyboard focus.
  const readNote = el('span', { class: 'small help', id: 'shadow-read', text: shadowReadText() });
  readNote.hidden = !readNote.textContent;
  return el('div', { class: 'setting' },
    el('label', { class: box.disabled ? 'check learn-source disabled' : 'check learn-source' }, box,
      el('span', { class: 'learn-source-text' }, el('span', { class: 'setting-name', text: '놓친 값 찾기' }),
        el('span', { class: 'small help', text: `요청을 보낸 뒤 이 컴퓨터에서 도는 탐지 모델이 그 글을 바깥으로 보내지 않고 읽어, 마스킹되지 않은 채 나간 것 같은 ${kinds} 놓친 값 후보로 통계 탭에 보입니다. 이미 보낸 요청에 들어간 값은 되돌릴 수 없고, 마스킹하기를 누르면 다음 요청부터 마스킹합니다. ${st.keeps ? '꺼도 후보는 남아 있어 다시 켜면 이어서 보입니다.' : '값 기억이 메모리 전용이라 끄면 후보와 판정도 버립니다.'}` }), readNote)),
    note);
}

function renderSettings() {
  const body = $('settings-body');
  clearSettings();
  if (!conf) {
    body.append(el('p', { class: confError ? 'field-error' : 'muted', text: confError || '불러오는 중…' }));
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
    const apply = el('button', { type: 'button', class: 'small', text: '파일 내용 적용' });
    apply.addEventListener('click', applyFileEdits);
    body.append(el('div', { class: 'pending-line' },
      el('p', { class: 'muted small', text: own
        ? '설정 파일을 직접 고친 내용이 아직 적용되지 않았습니다. 아래는 파일 내용이고, 여기서 무엇이든 저장하면 함께 적용됩니다.'
        : '공용 설정 파일이 바뀌었고 아직 적용되지 않았습니다. 여기서 무엇이든 저장하면 함께 적용됩니다.' }), apply));
  }
  if (conf.teamError) {
    body.append(el('div', { class: 'alert warn' }, el('strong', { text: '공용 설정 파일을 읽지 못했습니다.' }),
      el('span', { class: 'alert-detail', text: conf.teamError }),
      el('span', { class: 'alert-detail', text: '고치기 전에는 설정을 저장할 수 없습니다. 지금은 마지막으로 읽은 내용으로 마스킹합니다.' })));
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
      key: 'dictionary', title: '마스킹할 단어',
      help: '코드명·고객사명·사람 이름처럼 자동으로는 못 찾지만 밖으로 나가면 안 되는 말을 넣습니다. 대소문자와 상관없이 마스킹합니다. 정규식을 켜면 패턴으로 찾습니다(예: CUST-\\d{6}).',
      placeholder: '예) Project Falcon, 홍길동, Acme', regex: true,
      check: (t, r) => patternFrom(t, r, 2), marks: true,
      confirmRemove: (e) => `"${entryText(e)}"${eul(entryText(e))} 마스킹할 단어에서 뺄까요?\n\n- 이 단어로 기억한 값은 남은 설정이 더는 찾지 않으면 잊습니다. 잊은 값은 앞으로 그대로 보냅니다.${isRegex(e) ? '\n- 앞뒤 문맥을 보는 정규식이면 기억한 값을 알아보지 못해 잊지 않을 수 있습니다. 그때는 통계 탭의 마스킹한 값에서 그 값의 마스킹하지 않기를 누르세요.' : ''}\n- ${CACHE_COST}`,
    }),
    listEditor({
      key: 'domains', title: '마스킹할 도메인',
      help: '이 도메인과 하위 도메인을 마스킹합니다. 이 도메인에만 접속하는 ssh·curl은 원래 주소로 실행하고 gh·git push 등은 막습니다.',
      placeholder: '예) example.com',
      check: (t) => {
        const d = domainOf(t);
        if (!d) return { error: '도메인을 입력하세요.' };
        return DOMAIN_RE.test(asciiDomain(d)) ? d : { error: `도메인 모양이 아닙니다: ${d}` };
      },
      marks: true,
      confirmRemove: (e) => `"${e}"${eul(e)} 마스킹할 도메인에서 뺄까요?\n\n- 이 도메인으로 기억한 값은 남은 설정이 더는 찾지 않으면 잊습니다. 잊은 값은 앞으로 그대로 보냅니다.\n- ${CACHE_COST}`,
    }),
    listEditor({
      key: 'allow', title: '마스킹 예외',
      help: '잘못 마스킹되는 값(오탐)을 넣으면 그 값은 그대로 보냅니다. 값 전체가 같을 때만 적용됩니다. 정규식을 켜면 패턴에 값 전체가 맞을 때 적용됩니다.',
      placeholder: '예) test-build-01', regex: true,
      check: (t, r) => patternFrom(t, r, 1),
      confirmAdd: (e) => `"${entryText(e)}"${eul(entryText(e))} 마스킹 예외에 넣을까요?\n\n- 앞으로 이 값은 마스킹하지 않고 그대로 보냅니다.\n- 이미 기억한 값이면 그 값도 잊습니다.`,
    }),
  );

  if (conf.team.length) {
    const shared = el('div', { class: 'setting' }, el('h3', { text: '공용 설정 파일(읽기 전용)' }),
      el('p', { class: 'muted small help' }, '설정 파일의 ', code('include'), '에 적은 팀 공용 파일입니다. 여기 항목도 위 목록과 함께 적용됩니다. 고치려면 그 파일을 고친 뒤 이 탭 맨 위의 "파일 내용 적용"을 누르세요.'));
    for (const t of conf.team) {
      const lists = [['마스킹할 단어', t.dictionary, 'dictionary'], ['마스킹할 도메인', t.domains, 'domains'], ['마스킹 예외', t.allow]].filter(([, v]) => v.length);
      shared.append(el('p', { class: 'muted small path-note' }, code(t.path)));
      for (const [name, v, key] of lists) {
        shared.append(el('p', { class: 'small' }, `${name} ${v.length}개: `, ...v.flatMap((e, i) => [i ? ', ' : '',
          el('span', key ? { 'data-unused': unusedId(key, e) } : {}, el('code', { class: 'entry', text: entryText(e) }))])));
      }
      if (!lists.length) shared.append(el('p', { class: 'muted small', text: '마스킹할 단어·도메인·예외가 없습니다.' }));
    }
    body.append(shared);
  }

  fillSection('protect', ...protectRows(s));
  renderFeatures();

  const cred = el('input', { type: 'checkbox', role: 'switch' });
  cred.checked = !!s.learnCredentials;
  cred.addEventListener('change', () => saveSettings(withSetting('learnCredentials', cred.checked), cred.checked ? '자격증명 파일 가져오기를 켰고' : '자격증명 파일 가져오기를 껐고'));
  const proj = el('input', { type: 'checkbox', role: 'switch' });
  proj.checked = !!s.learnProjects;
  proj.addEventListener('change', () => {
    // Asked once here, not on every press of the button: from now on start and every save read them.
    if (proj.checked && !confirm('Claude Code가 작업한 프로젝트마다 비밀 파일을 읽을까요?\n\n- 프로젝트 폴더의 .env · .env.local · .env.production 같은 .env 파일, .envrc · .dev.vars · terraform.tfvars · *.auto.tfvars, Rails 키(config/master.key · config/credentials/*.key)를 읽습니다.\n- .env.example · .env.test 같은 예시 파일과, Rails 키 말고는 하위 폴더를 읽지 않습니다.\n- 지금, 그리고 TrustButMask를 시작할 때와 설정을 저장할 때마다 읽습니다.\n- 이름이 비밀번호·토큰 같은 말로 끝나는 항목의 값과 Rails 키 중 짧지도 흔하지도 않은 것만 가져와 기억합니다.\n- 파일 내용은 밖으로 보내지 않습니다.\n- 비밀이 아닌 값이 잘못 기억되면 설정 탭의 "마스킹 예외"에 넣으세요.')) return renderSettings();
    saveSettings(withSetting('learnProjects', proj.checked), proj.checked ? '프로젝트 비밀 파일 가져오기를 켰고' : '프로젝트 비밀 파일 가져오기를 껐고');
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
  const since = conf?.unusedSince ? `${when(conf.unusedSince)}부터` : '통계를 센 뒤로';
  for (const node of body.querySelectorAll('[data-unused]')) {
    const on = cold.has(node.dataset.unused);
    node.classList.toggle('cold', on);
    let note = node.querySelector('.unseen');
    // No legend under the list: what the marks mean is on hover (and in docs/operations.md).
    if (on && !note) node.querySelector('.entry').after(note = el('span', { class: 'unseen', text: '아직 안 나옴' }));
    if (on) note.title = `${since} 마스킹한 적이 없습니다. 철자가 틀렸을 수도 있습니다.`;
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
  const text = el('textarea', { rows: '8', placeholder: '보낼 문장을 넣으면 바로 마스킹 결과를 보여 줍니다.\n예) Project Falcon 일정은 010-1234-5678로 연락 주세요', id: 'preview-text' });
  const clear = el('button', { type: 'button', class: 'small', text: '비우기' });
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
    out.append(el('p', { class: 'preview-label', text: '마스킹해서 보낼 문장' }),
      el('pre', {}, ...result.masked.split(PLACEHOLDER_SPLIT).map((t, i) => (i % 2 ? el('span', { class: 'mono', text: t }) : t))),
      el('p', { class: 'muted small', text: found.length ? `처음 보는 값: ${found.join(', ')} · 마스킹 미리보기라 기억하지 않습니다` : '처음 보는 값이 없습니다. 이미 기억한 값은 같은 자리표시자로 마스킹합니다.' }));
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
    if (t.length > PREVIEW_MAX) return settle(null, `${n(PREVIEW_MAX)}자까지 미리 볼 수 있습니다. 지금 ${n(t.length)}자입니다.`);
    let got = null;
    let why = '';
    let lost = false;
    try {
      const res = await api('api/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: t }) });
      if (!res.ok) {
        const detail = res.status === 400 ? `(${(await res.text()).slice(0, 200)})` : '';
        why = `마스킹 결과를 보여 주지 못했습니다. ${failure(res.status)}${detail}`;
      } else got = await res.json();
    } catch {
      lost = true;
      why = `마스킹 결과를 보여 주지 못했습니다. ${failure(0)}`;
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
      box.append(el('div', { class: 'preview' }, el('label', { for: 'preview-text', class: 'preview-label', text: '원문' }), text, out, clear));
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
  const [text, why = [], tone = 'down'] = stale ? [stale]
    : sw?.state === 'off' ? ['보호 안 됨 · 연결 끊김', ['새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 보냅니다.', '개요 탭의 경고를 보세요.']]
    : sw?.state === 'none' && sw.installed ? ['보호 안 됨 · 연결된 프로필 없음', ['설치한 프로필의 settings 파일이 이 주소를 가리키지 않습니다.', '개요 탭의 경고를 보세요.']]
    : sw?.state === 'mixed' || looseProfiles(sw).length ? ['일부 프로필 보호 안 됨', ['일부 프로필에서 새로 여는 Claude Code 세션은 프록시를 거치지 않습니다.', '개요 탭의 경고를 보세요.']]
    : sw?.installed ? [last.skipKinds?.length ? '보호 중 · 일부 유형 제외' : '보호 중', ['설치한 프로필의 settings 파일이 이 주소를 가리킵니다.', ...(last.skipKinds?.length ? [`보호하지 않는 유형(${last.skipKinds.map(skipName).join(', ')})의 값은 실제 값으로 보냅니다. 설정 탭의 보호할 유형에서 바꿉니다.`] : []), 'Claude 데스크톱 앱의 Code 탭, 프로젝트 폴더의 설정이 바꾼 주소, 클라우드 제공자로 보내는 세션 등은 여기서 확인하지 못합니다.'], 'ok']
    : sw ? ['작동 중', ['설치 기록이 없어 Claude Code가 이 주소를 거치는지 확인하지 못합니다.'], 'ok']
    : ['작동 중', ['프록시 연결 상태를 읽지 못했습니다.'], ''];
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
    report && [report.since, report.distinct, report.valuesByKind, report.binary, report.files, report.exposed], p.heldFiles?.map((f) => [f.failed, f.sent, f.acked?.length, ...fileHits(f).map((h) => [h.kind, hitKey(h)])]), p.fileSecrets?.map(hitKey), last.shadow && [last.shadow.candidates.map((c) => c.kind), last.shadow.problem], last.inspectMode, reveal, last.upstream, last.weakened, last.pendingFile, last.learned, last.settingsRev, last.inspector, last.restart, last.keyStore, last.onOff], () => {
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
    const counted = !failsDay ? '' : statsDay && statsDay !== failsDay
      ? ` 마스킹한 값·제외한 파일은 ${statsDay}부터, 차단·오류는 ${failsDay}부터 센 기록입니다.`
      : ` ${failsDay}부터 센 기록입니다.`;
    $('reset-help').textContent = `${report ? '마스킹한 값·제외한 파일과 차단·오류 기록을 처음부터 다시 셉니다.' : '차단·오류 기록을 처음부터 다시 셉니다.'}${counted}`;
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
  part('files', [today(), ...scoped, report?.files, p.heldFiles, p.keptFiles, last.inspectMode, last.sendsUnchecked, reveal, searches.files, srcPick.files, openRows.files, [...openGroups], [...moreGroups]], () => renderFiles(p, sessions));
  part('shadow', [today(), ...scoped, last.shadow, reveal, searches.shadow, srcPick.shadow, openRows.shadow, [...openGroups], [...moreGroups]], () => renderShadow(sessions));
  part('kept', [p.started, p.keptFiles], () => {
    if (fileRun !== p.started) dropFiles(); // a restart: the same ids now name other files
    fileRun = p.started;
    dropFiles(new Set(p.keptFiles ?? []));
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
  stale = last && !locked ? `${text} · ${when(last.now, { seconds: true })} 기준 화면` : ''; // locked: that screen is hidden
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
    showError('토큰 없음');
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
    showError(err.message === 'HTTP 403' ? '토큰이 맞지 않음' : err.message.startsWith('HTTP ') ? `TrustButMask 응답 오류(${err.message})` : 'TrustButMask가 응답하지 않음(꺼져 있거나 다시 시작하는 중)');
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

/** Why an action failed, in words; the server's own message (English) stays as a detail. */
function failure(status, detail) {
  const why = {
    403: '토큰이 맞지 않습니다. 터미널에서 trustbutmask dashboard --open으로 다시 여세요(그 명령이 없으면 TrustButMask 폴더에서 npm run dashboard -- --open).',
    409: '지금 실행 방식에서는 쓸 수 없는 기능입니다.',
    500: 'TrustButMask가 파일을 읽거나 쓰지 못했거나 내부 오류가 났습니다. TrustButMask 로그를 확인하세요.',
    503: '그사이 다른 프로그램이 파일을 계속 고치고 있었습니다. 잠시 뒤 다시 하세요.',
  }[status] ?? (status ? `HTTP ${status}` : 'TrustButMask가 응답하지 않습니다.');
  return detail ? `${why}\n\n(${detail})` : why;
}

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
    else if (res.status === 409 && conflict) notify(`${failed}. ${conflict}`, true);
    else notify(`${failed}. ${failure(res.status, (await res.text()).slice(0, 300))}`, true);
  } catch {
    notify(`${failed}. ${failure(0)}`, true);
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

const CACHE_COST = '다음 요청 한 번은 프롬프트 캐시를 다시 만들어서 조금 느리고 비용이 더 듭니다.';
const CACHE_NOTE = `- 진행 중인 대화에 그 값이 남아 있으면 다음 요청에서 새 자리표시자로 다시 마스킹합니다.\n- ${CACHE_COST}`;

const stats = () => Boolean(last?.report);

// From the 관리 tab's list, whose count is the whole value memory of that kind: the same number here.
const forget = (kind, count) =>
  act(`${kindName(kind)} ${n(count)}개를 모두 잊을까요?\n\n${CONTEXT_NOTE(kind)}${MACHINE_NOTE(kind)}${CACHE_NOTE}`,
    'api/forget', { kind }, '잊지 못했습니다', (reply) => {
      closeKinds([kind]);
      preview.rerun();
      notify(reply?.removed === 0 ? `${kindName(kind)} 값은 이미 잊었습니다.` : `${kindName(kind)} ${n(reply?.removed ?? count)}개를 잊었습니다.`);
    });

// Values seen only with context (DB_PASSWORD=…, an ARN): once forgotten, one without it goes out.
const CONTEXT_NOTE = (kind) => ['SECRET', 'AWS_ACCOUNT'].includes(kind)
  ? '- 주의: 비밀번호·계정 ID처럼 앞뒤 문맥이 있어야 알아보는 값은 잊은 뒤 문맥 없이 나오면 마스킹되지 않은 채 나갑니다. 실제 비밀이면 취소하세요. 프로젝트 비밀 파일의 값이면 잊어도 설정 탭의 파일에서 가져오기에서 "지금 가져오기"를 누르면 다시 기억합니다.\n' : '';

// This computer's names are known ahead, not detected (src/machine.ts): once forgotten they go out
// as written until the next start or settings save learns them again.
const MACHINE_KINDS = ['USERNAME', 'HOSTNAME'];
// A person's name (NAME) is one the user chose in shadow mode or the git config's: only the latter comes back.
const MACHINE_NOTE = (kind) => MACHINE_KINDS.includes(kind)
  ? '- 사용자명·PC 이름은 탐지하는 값이 아니라 미리 기억하는 값이라, 잊으면 다음에 TrustButMask가 시작하거나 설정을 저장할 때까지 마스킹되지 않은 채 나갑니다. 그때 다시 기억합니다. 앞으로 마스킹하지 않으려면 설정 탭의 "마스킹 예외"에 넣으세요.\n'
  : kind === 'NAME' ? '- git 설정에 적힌 이름은 다음에 TrustButMask가 시작하거나 설정을 저장할 때 다시 기억합니다. 앞으로 마스킹하지 않으려면 설정 탭의 "마스킹 예외"에 넣으세요.\n' : '';

/** The question before 마스킹하지 않기, by how the kind is found. shown: the whole value is on screen. */
function unmaskQuestion(r, kind) {
  const shown = r.value !== undefined;
  const what = shown ? `"${r.value}"` : `${bare(r.label)}의 값`;
  // A name's forms are held together (src/machine.ts): allowing one lets them all go out.
  const machine = MACHINE_KINDS.includes(kind) ? `- 이 컴퓨터의 ${kindName(kind)}${eun(kindName(kind))} 여러 모양(전체 이름, 줄인 이름, 소문자)을 한 묶음으로 마스킹합니다. 하나를 넣으면 묶음 전체를 마스킹하지 않습니다.\n` : '';
  const how = {
    DICT: '- 이 값을 찾은 마스킹할 단어 항목을 설정 탭에서 뺍니다. 그 항목으로 찾던 다른 모양(대소문자가 다른 것 등)도 함께 마스킹하지 않습니다.\n- 정규식이나 공용 설정의 항목으로 찾은 값이면 이 값만 마스킹 예외에 넣습니다.\n',
    DOMAIN: '- 이 도메인을 마스킹할 도메인에서 뺍니다. 하위 도메인과 대소문자가 다른 모양도 함께 마스킹하지 않습니다.\n- 하위 도메인이 붙은 호스트면 이 호스트만 마스킹 예외에 넣습니다. 하위 도메인 이름만 그대로 보내고 도메인 부분은 계속 마스킹합니다.\n- 공용 설정의 도메인이면 이 값만 마스킹 예외에 넣습니다.\n',
  }[kind] ?? `- 마스킹 예외에 넣습니다. 앞으로 이 값은 마스킹하지 않고 그대로 보냅니다.\n${machine}`;
  // A key or password found by its context: say what a mistake costs.
  const blind = kind === 'SECRET' ? '- 비밀번호·키로 찾은 값입니다. 실제 비밀이면 누르지 마세요. 앞으로 마스킹하지 않고 그대로 보냅니다.\n' : '';
  return `${what}${eul(shown ? r.value : '값')} 마스킹하지 않을까요?\n\n${how}${blind}- 기억한 값도 잊습니다.\n- ${CACHE_COST}`;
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
      notify(`적용하지 않았습니다. ${confError || '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.'}`, true);
      return;
    }
    if (conf.teamError) {
      notify(`적용하지 않았습니다. 공용 설정 파일을 읽지 못했습니다. ${conf.teamError}`, true);
      return;
    }
    if (conf.applied) return; // applied meanwhile (a restart, another tab)
    const own = handEdited(conf);
    const list = own ? changes(conf.running, conf.settings) : [];
    if (!conf.teamApplied) list.push('공용 설정 파일');
    if (!list.length) list.push(...changes(conf.running, conf.settings));
    const less = weaker(conf.running, conf.settings);
    // weaker() weighs one's own lists; a shared entry not to mask is weighed by the proxy (pendingChange).
    if (!less.length && last?.pendingFile?.weaker) less.push('공용 설정 파일의 변경으로 일부 내용이 마스킹되지 않은 채 나갈 수 있음');
    const sharedOnly = !own && !conf.teamApplied;
    if (!confirm(`${sharedOnly ? '공용 설정 파일의 바뀐 내용을 적용할까요?' : '설정 파일에 직접 고친 내용을 적용할까요?'}\n\n바뀐 것:\n- ${list.join('\n- ')}${less.length ? `\n\n덜 마스킹하게 되는 것:\n- ${less.join('\n- ')}` : ''}`)) return;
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
    notify(`바꾸지 않았습니다. ${confError || '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.'}`, true);
    return;
  }
  if (!handEditsOk(false)) return;
  // Worded when the save answers: values hidden meanwhile (hideValues) must not come back in the notice.
  await postSave('api/unmask', { label: r.label, numbering: last?.proxy.numbering, version: conf.version }, (res) => [
    ...res.removed.map((x) => `${x.key === 'domains' ? '마스킹할 도메인' : '마스킹할 단어'}에서 ${reveal ? `"${entryText(x.entry)}"${eul(entryText(x.entry))}` : '항목 하나를'} 뺐고`),
    ...(res.allowed ? [res.added ? `마스킹 예외에 ${reveal && r.value !== undefined ? `"${r.value}"${eul(r.value)}` : `${bare(r.label)}의 값을`} 넣었고` : '이미 마스킹 예외에 있는 값이라 기억만 잊었고'] : []),
    ...(res.dropped ? ['더는 찾는 항목이 없는 값이라 기억만 잊었고'] : []),
  ].join(', '), (status, text) => {
    if (status === 404) return notify('이미 기억에 없는 값입니다.'), true;
    if (status === 409 && text.startsWith('labels were numbered')) {
      return notify('이 화면을 연 뒤 다른 곳에서 값을 유형째 잊었거나 TrustButMask가 다시 시작해서, 같은 자리표시자가 지금은 다른 값일 수 있습니다. 바꾸지 않았습니다. 새로 고친 목록에서 다시 고르세요.', true), true;
    }
    return false;
  });
}

/** Shadow mode holds candidates or judgment counts: 모두 잊기 forgets them too. */
const shadowHeld = () => Boolean(last?.shadow && (last.shadow.candidates.length || Object.values(last.shadow.tally ?? {}).some((t) => Object.keys(t ?? {}).length)));
const SHADOW_NOTE = () => (shadowHeld() ? '\n- AI 관찰 모드의 후보와 판정 기록도 잊습니다.' : '');

// The count, as forget() above: the 관리 list right above shows every remembered value.
const forgetAll = () => {
  const values = Boolean(last?.proxy.vaultSize); // the question asked decides what to say after
  const slots = Boolean(last?.proxy.vaultSlots);
  // The files left out go too (dashboard.ts forget-all), with the values read from them.
  const held = last?.proxy?.heldFiles?.length ? '\n- 보관한 이미지·PDF도 비웁니다.' : '';
  return act(values
    ? `기억한 값 ${n(last.proxy.vaultKinds.reduce((t, k) => t + k.count, 0))}개를 모두 잊을까요?\n\n${stats() ? '- 마스킹한 값·제외한 파일 통계도 처음부터 셉니다.\n' : ''}${held ? `${held.slice(1)}\n` : ''}${SHADOW_NOTE().slice(1)}${shadowHeld() ? '\n' : ''}${last.proxy.vaultKinds.some((k) => CONTEXT_NOTE(k.kind)) ? CONTEXT_NOTE('SECRET') : ''}${last.proxy.vaultKinds.some((k) => MACHINE_NOTE(k.kind)) ? MACHINE_NOTE('USERNAME') : ''}${CACHE_NOTE}`
    // No values: nothing in a conversation to mask again, only the numbers kept free.
    : !last?.proxy.vaultSlots
      ? `AI 관찰 모드의 후보와 판정 기록을 잊을까요?\n\n- 기억한 값은 없습니다.${stats() ? '\n- 마스킹한 값·제외한 파일 통계도 처음부터 셉니다.' : ''}${held}`
      : `남겨 둔 번호 기록을 비울까요?\n\n- 기억한 값은 없지만 하나씩 잊은 값의 번호를 다시 쓰지 않으려고 남겨 둔 기록이 있습니다.${stats() ? '\n- 마스킹한 값·제외한 파일 통계도 처음부터 셉니다.' : ''}${held}${SHADOW_NOTE()}`,
    'api/forget-all', null, '잊지 못했습니다', () => {
      openGroups.clear();
      moreGroups.clear();
      preview.rerun();
      notify(`${values ? '기억한 값을 모두 잊었습니다.' : slots ? '남겨 둔 번호 기록을 비웠습니다.' : 'AI 관찰 모드의 후보와 판정 기록을 잊었습니다.'}${stats() ? ' 마스킹한 값·제외한 파일 통계도 처음부터 다시 셉니다.' : ''}`);
    });
};

// What the button reads was agreed to when it was turned on: no question here.
const learnNow = () => {
  const s = conf?.running; // what the proxy reads now, not a hand edit of the file not yet applied
  if (s && !s.learnCredentials && !s.learnProjects && !conf.learnPaths) return notify('읽을 파일이 없습니다. 위에서 읽을 것을 먼저 켜세요.', true);
  return act(null, 'api/learn', null, '가져오지 못했습니다', (r) => {
    if (!r) return;
    preview.rerun(); // learned values change how the sentence is masked
    if (!r.files) return notify('읽은 파일이 없습니다. 자세한 내용은 설정 탭의 파일에서 가져오기에 있습니다.');
    const added = addedText(r.added);
    notify(`파일 ${n(r.files)}개를 읽었습니다. ${added ? `${added}를 새로 기억했습니다.` : '새로 기억한 값은 없습니다.'} 자세한 결과는 설정 탭의 파일에서 가져오기에 있습니다.`);
  }, '읽을 파일이 없습니다. 설정 탭의 파일에서 가져오기에서 읽을 것을 먼저 켜세요.', learnBusy);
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

/** The overview's alert for a profile the switch left alone (src/switch.ts ProfileState): why, and
 * what to do (install leaves another URL and a broken file as they are). */
const LOOSE = {
  other: { why: '다른 API 주소가 있음', fix: ['다른 주소는 설치 스크립트가 그대로 둡니다. 이 settings 파일에서 ', code('ANTHROPIC_BASE_URL'), '을 뺀 뒤 설치 스크립트를 다시 실행하세요. 그 주소로 계속 보내려면 먼저 TrustButMask 설정 파일의 ', code('upstream'), '에 옮겨 적고 TrustButMask를 다시 시작하세요(모든 프로필의 요청이 그 주소로 갑니다).'] },
  nohooks: { why: 'API 주소와 훅이 없음', fix: ['설치 스크립트를 다시 실행하세요.'] },
  unreadable: { why: '올바른 settings 파일이 아님', fix: ['이 settings 파일을 고친 뒤 설치 스크립트를 다시 실행하세요.'] },
  gone: { why: '파일이 없음', fix: ['이 프로필을 쓰려면 설치 스크립트를 다시 실행하세요.'] },
};

/** Why the switch left a settings file alone (src/switch.ts ProfileState). */
const SKIP_WHY = {
  other: '다른 API 주소가 있음',
  nohooks: 'API 주소와 훅이 없어 설치 스크립트를 다시 실행해야 함',
  gone: '파일이 없음',
  unreadable: '올바른 settings 파일이 아님',
};

/** The 관리 tab's row: what the switch does from here, and the settings files it leaves alone. */
function renderSwitch(sw) {
  // Hidden only with nothing installed: every profile left alone still says why.
  $('switch-row').hidden = !sw?.installed;
  if (!sw?.installed) return;
  const on = sw.state === 'on';
  const b = $('switch');
  b.hidden = sw.state === 'none';
  b.textContent = on ? '연결 끊기' : '연결하기';
  b.className = on ? 'danger small' : 'small';
  b.setAttribute('aria-label', on ? '프록시 연결 끊기' : '프록시 연결하기');
  // The state on its own line, as the port's below; what it means in the help.
  $('switch-value').hidden = sw.state === 'none';
  $('switch-value').className = `setting-value state ${on ? 'ok' : 'down'}`;
  $('switch-value').textContent = on ? '연결됨' : `${sw.state === 'off' ? '연결 끊김' : '일부 프로필만 연결 끊김'}${sw.since ? ` · ${when(sw.since)}부터` : ''}`;
  const skipped = sw.skipped.length ? ` 바꾸지 않은 파일이 있습니다. ${sw.skipped.map((p) => `${p.settings}(${SKIP_WHY[p.state] ?? p.state})`).join(', ')}` : '';
  $('switch-help').textContent = sw.state === 'none'
    ? `연결하거나 끊을 수 있는 프로필이 없습니다.${skipped}`
    : on
    ? `끊으면 새로 여는 Claude Code 세션이 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다. 대시보드는 계속 열립니다.${skipped}`
    : `새로 여는 세션은 프록시를 거치지 않고 보호 없이 보냅니다. 연결하면 열려 있는 세션도 다음 메시지부터 마스킹합니다.${skipped}`;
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
  $('port-value').replaceChildren(port ? code(`http://127.0.0.1:${port}`) : '–', pendNote);
  // Copied as ANTHROPIC_BASE_URL takes it (the install script writes the same).
  copyable('copy-port', port && `http://127.0.0.1:${port}`);
  $('port-help').replaceChildren(...(c?.portFromEnv
    ? ['환경변수 ', code('TRUSTBUTMASK_PORT'), '로 정한 포트라 설정 파일의 ', code('port'), '는 쓰지 않습니다. ',
      installed ? '바꾸려면 그 값을 바꿔 설치 스크립트를 다시 실행하고 열려 있는 Claude Code 세션을 다시 시작하세요.' : ['바꾸려면 그 값을 바꿔 TrustButMask를 다시 시작하고 Claude Code의 ', code('ANTHROPIC_BASE_URL'), '도 새 포트로 바꾸세요.']].flat()
    : installed
    ? ['Claude Code가 요청을 보내는 곳입니다. 바꾸려면 설정 파일의 ', code('port'), '를 고치고 설치 스크립트를 다시 실행한 뒤 열려 있는 Claude Code 세션을 다시 시작하세요. TrustButMask만 다시 시작하면 Claude Code가 옛 포트로 보내 요청이 모두 실패합니다.']
    : ['Claude Code가 요청을 보내는 곳입니다. 바꾸려면 설정 파일의 ', code('port'), '를 고치고 TrustButMask를 다시 시작한 뒤 Claude Code의 ', code('ANTHROPIC_BASE_URL'), '도 새 포트로 바꾸세요.']));
  const upNote = pend?.upstream ? `(설정 파일은 ${pend.upstream}, 다음 시작부터)` : '';
  $('upstream-value').replaceChildren(upstream ? code(upstream) : '–', upNote);
  copyable('copy-upstream', upstream);
  // Under 정보, in the same form as the port and API rows: the file they are changed in. None without a config file (tests).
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
      notify(`${what} 복사하지 못했습니다. 선택한 글을 직접 복사하세요.${byHand}`, true);
    },
  );
}

/**
 * Cuts or makes Claude Code's connection to the proxy (src/switch.ts): its settings, not the proxy.
 * Cutting asks first: open sessions keep masking until restarted, and a conversation resumed while
 * cut goes out whole.
 */
const flipSwitch = (on) =>
  act(on ? null : '프록시 연결을 끊을까요?\n\n- 새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다.\n- 열려 있는 세션은 계속 거쳐 가며 마스킹합니다. 끊긴 상태로 쓰려면 그 세션을 닫고 다시 여세요.\n- 끊긴 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 보호 없이 나갑니다.\n- 그동안 보낸 것은 통계·요청 기록에 남지 않습니다.',
    'api/switch', { on }, on ? '연결하지 못했습니다' : '끊지 못했습니다', (r) => {
      if (r?.state === (on ? 'on' : 'off')) notify(on ? '프록시에 연결했습니다. 열려 있는 세션도 다음 메시지부터 마스킹합니다.' : '프록시 연결을 끊었습니다. 새로 여는 세션부터 보호 없이 보냅니다.');
      else notify('일부 settings 파일은 바꾸지 못했습니다. 관리 탭의 프록시 연결 설명을 확인하세요.', true);
    }, '이 실행 방식에서는 연결하거나 끊을 수 없습니다.');

/** The stats and the refused and failed requests together (memory-only: no stats, the requests only). */
const resetRecords = () =>
  act(`기록을 초기화할까요?\n\n- ${stats() ? '마스킹한 값·제외한 파일과 ' : ''}차단·오류 기록을 처음부터 다시 셉니다.${last?.proxy?.keptFiles?.length || last?.proxy?.heldFiles?.length ? '\n- 보관한 이미지·PDF를 비웁니다.' : ''}\n- 기억한 값과 자리표시자는 그대로입니다.${last?.report?.exposed?.length ? '\n- 노출된 비밀 목록도 그대로입니다.' : ''}${last?.proxy && secretsInFiles(last.proxy).length ? '\n- 이미지·PDF로 나간 비밀은 제외한 파일 기록과 함께 노출된 비밀 목록에서 빠집니다. 키를 아직 교체하지 않았다면 먼저 교체하세요.' : ''}`, 'api/reset', null, '초기화하지 못했습니다',
    () => notify('기록을 초기화했습니다. 지금부터 다시 셉니다.'));

const clearExposed = () =>
  act('노출된 비밀 목록을 초기화할까요?\n\n- 목록만 비웁니다. 기억한 값은 그대로 두고 계속 마스킹합니다.\n- 지금 목록의 비밀은 진행 중인 대화가 다시 보내도 목록에 다시 올리지 않습니다.\n- 키를 아직 교체하지 않았다면 그대로 두세요.', 'api/clear-exposed', null, '초기화하지 못했습니다',
    () => notify('노출된 비밀 목록을 초기화했습니다.'), '메모리 전용으로 실행 중이라 기록하지 않습니다.');

/**
 * Closes the weakened-settings warning for the settings the page showed (digest). Changed since
 * (409): not closed, the fresh state is drawn instead. No question: nothing is lost by closing.
 */
async function ackWeakened(digest) {
  try {
    const res = await api('api/ack-weakened', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ digest }) });
    if (!res.ok && res.status !== 409) notify(`닫지 못했습니다. ${failure(res.status, (await res.text()).slice(0, 300))}`, true);
  } catch {
    notify(`닫지 못했습니다. ${failure(0)}`, true);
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
    () => text.then(show, (err) => notify(`진단 요약을 만들지 못했습니다. ${err instanceof Error && err.message ? err.message : failure(0)}`, true)),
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
  for (const t of TABS) {
    const b = $(`tab-${t}`);
    b.setAttribute('aria-selected', String(t === name));
    b.tabIndex = t === name ? 0 : -1;
    $(`panel-${t}`).hidden = t !== name;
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
  learnButton.addEventListener('click', learnNow);
  $('copy-diagnostics').addEventListener('click', copyDiagnostics);
  $('copy-version').addEventListener('click', () => copyValue('copy-version', '버전을'));
  $('copy-port').addEventListener('click', () => copyValue('copy-port', '프록시 주소를'));
  $('copy-upstream').addEventListener('click', () => copyValue('copy-upstream', 'API 주소를'));
  $('copy-config').addEventListener('click', () => copyValue('copy-config', '설정 파일 경로를'));
  $('copy-uninstall').addEventListener('click', () => copyValue('copy-uninstall', '기억한 값 남기고 제거 명령을'));
  $('copy-purge').addEventListener('click', () => copyValue('copy-purge', '모두 지우고 제거 명령을'));
  $('notice-close').addEventListener('click', clearNotice);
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
