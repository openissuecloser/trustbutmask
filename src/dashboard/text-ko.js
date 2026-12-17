// The dashboard's Korean text (docs/i18n.md "문구 표"): app.js reads it through t(key, ...args).
// A plain script before app.js (app.js is not a module, so it cannot import hooks/text-ko.mjs, the
// server's table). Only TEXT is global; the helpers stay inside. A value is text, or a function
// making it from what app.js passes (the Korean particles are picked here, never in app.js).
'use strict';

// eslint-disable-next-line no-unused-vars
const TEXT = (() => {
  /** Type names (src/detect.ts Kind), as every tab shows them. */
  const KIND_NAMES = {
    SECRET: '비밀번호·키', RRN: '주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '건강보험증번호', BANK_ACCOUNT: '계좌번호', BRN: '사업자번호', PHONE: '전화번호', EMAIL: '이메일', CARD: '카드번호',
    DICT: '단어', DOMAIN: '도메인', IP: 'IP(옛 버전)', PRIVATE_IP: '사설 IP', PUBLIC_IP: '공인 IP', ECOM_REG: '통신판매업 신고번호',
    WALLET: '지갑 주소', AWS_ACCOUNT: 'AWS 계정', MAC: 'MAC 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID', USERNAME: '사용자명', HOSTNAME: 'PC 이름', ADDRESS: '주소', NAME: '사람 이름', ORG: '조직 이름', PLATE: '차량 번호', INTERNAL_ID: '내부 번호', LITERAL: '자리표시자처럼 쓴 글자',
  };
  const RETRY = '잠시 뒤 다시 시도하세요';
  /** The install rerun as the refusals name it (src/proxy.ts installHint, hooks/text-ko.mjs installAt): no npm script runs install. */
  const installAt = (cli) => (cli ? 'trustbutmask install' : 'TrustButMask 폴더에서 node scripts/install.mjs');
  /** How to turn images and PDFs on (reason.binaryOffFix). */
  const binaryOn = (state, send, command) => {
    if (state === 'ready') return `설정 탭의 이미지·PDF에서 "${send}"을 고르세요`;
    if (state === 'off') return '설정 파일에서 "allowBinary"를 true로 바꾸세요';
    if (state === 'checking') return '잠시 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요';
    if (state === 'failed') return 'TrustButMask 로그의 [inspector] 줄을 확인한 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요';
    return `${command}으로 OCR 검사기를 설치한 뒤 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요`;
  };
  const REWIND = '(/rewind, /clear)';
  /** Why the API refused, and what to do, by HTTP status. */
  const HTTP_WHY = {
    400: ['요청이 거부됨'], 401: ['인증 실패', 'Claude Code에서 다시 로그인하세요(/login)'], 403: ['권한 없음'], 404: ['없는 주소', '관리 탭의 API 주소를 확인하세요'],
    413: ['요청이 너무 큼', `큰 파일·출력을 대화에서 빼세요${REWIND}`], 429: ['사용 한도 초과', '한도가 풀릴 때까지 기다리세요'],
    500: ['서버 문제', RETRY], 502: ['서버 문제', RETRY], 503: ['서버 일시 중단', RETRY], 504: ['서버 응답 없음', RETRY], 529: ['서버 과부하', RETRY],
  };
  /** Why a file could not be cleaned (src/binmeta.ts UncleanReason), as hooks/text-ko.mjs UNCLEAN says it. */
  const UNCLEAN = {
    'unknown-format': '정리할 수 없는 형식', malformed: '파일 구조를 해석하지 못함', encrypted: '암호화된 PDF',
    packed: 'PDF의 메타데이터가 압축된 객체 안에 있음', unsupported: 'PDF 메타데이터의 인코딩을 덮어쓸 수 없음',
  };
  /** Why the upstream could not be reached, by the cause app.js finds in the system error code. */
  const CONNECT_WHY = {
    dns: 'DNS에서 주소를 찾지 못함', timeout: '연결 시간 초과', refused: '연결 거부됨', reset: '연결이 끊김',
    network: '네트워크에 닿지 않음', blocked: '이 컴퓨터에서 연결이 막힘', cert: 'HTTPS 인증서를 확인하지 못함',
  };

  /** Numbers as the page writes them (app.js n). */
  const fmt = new Intl.NumberFormat('ko-KR');
  const n = (v) => fmt.format(v);
  const kindName = (kind) => KIND_NAMES[kind] ?? kind;
  /** What app.js metricCard counts (its unit code), after a number. */
  const UNITS = { value: '개', request: '건' };
  /** What the rows of a card are (metricCard rest), in the line summing those past its bars. */
  const RESTS = { kind: '유형' };
  const SEE_VALUES = '실제 값 보기를 켜면';
  /** Why a file was not read for values (src/learn.ts LearnedFile skipped). */
  const SKIPPED = { big: '1MB 넘음', binary: '바이너리', unreadable: '읽지 못함', limit: '파일 500개 한도 넘음', project: '프로젝트당 20개 한도 넘음', slow: '값을 찾는 데 너무 오래 걸림' };
  /** What a scan did with each value it found (app.js LEARN_TILES): its name, and why. A one-item array is code. */
  const LEARN_TILES = {
    added: ['새로 기억', '처음 보는 비밀이라 기억했습니다. 이제부터 어디에 나와도 마스킹합니다.'],
    known: ['이미 기억', '대화에 나와서 이미 기억하고 있던 값입니다.'],
    onSight: ['모양으로 알아봄', [['sk-ant-…'], ' 같은 키처럼 값만 봐도 알아보는 값입니다. 파일에서 가져올 필요가 없습니다.']],
    weak: ['기억하지 않음', ['짧거나 흔하거나 설정처럼 생긴 값, 또는 이름이 ', ['PASSWORD'], '·', ['TOKEN'], '·', ['SECRET'], ' 같은 말로 끝나지 않는 항목의 값입니다. 파일에서 가져오면 어디서나 마스킹되므로 이런 값은 대화에 문맥과 함께 나올 때만 마스킹합니다.']],
  };
  /** The values a scan newly remembered, by type ({ EMAIL: 2 }): "이메일 2개, …". */
  const addedList = (added) => Object.entries(added).map(([k, c]) => `${kindName(k)} ${n(c)}개`).join(', ');
  const learnSkipped = (count) => (count ? ` 파일 ${n(count)}개는 건너뛰었습니다.` : '');
  /** What masks less than a fresh install (src/dashboard.ts weakenedSettings), by key: in one line, and a sentence each. */
  const WEAK_TEXT = {
    allow: (c) => `마스킹 예외 ${n(c)}개`,
    skipKinds: (c) => `보호하지 않는 유형 ${n(c)}개`,
    inspectBinary: () => '이미지·PDF를 OCR 검사 없이 보냄',
    inspectFail: () => '검사하지 못한 이미지·PDF도 보냄',
  };
  const WEAK_LINE = {
    allow: (c) => `마스킹 예외가 ${n(c)}개 있습니다.`,
    skipKinds: (c) => `보호하지 않는 유형이 ${n(c)}개 있습니다.`,
    inspectBinary: () => '이미지·PDF를 OCR 검사 없이 보냅니다.',
    inspectFail: () => '검사하지 못한 이미지·PDF도 그대로 보냅니다.',
  };
  /** src/dashboard.ts PendingKey, by name only: the overview carries no entry. */
  const PENDING_TEXT = {
    dictionary: '마스킹할 단어', domains: '마스킹할 도메인', allow: '마스킹 예외', allowBinary: '이미지·PDF 보내기',
    binaryCleanFail: '메타데이터를 빼지 못한 파일', learnCredentials: '자격증명 파일 가져오기', learnProjects: '프로젝트 비밀 파일 가져오기',
    shadowMode: 'AI 관찰 모드', skipKinds: '보호할 유형', team: '공용 설정 파일',
  };
  /** What happens to images and PDFs while the OCR inspector is not set up (config "inspectFail"), as hooks/text-ko.mjs FILES. */
  const FILES = { strip: '빼고 보냅니다', block: '담은 요청을 차단합니다', send: '검사 없이 보냅니다' };
  const EXPOSED_WHY = '처음 나갈 때는 비밀로 찾지 못했다가 나중에 기억한 값입니다.';
  /** What app.js toManage leads to, for a screen reader. */
  const MANAGE_AREAS = { switch: '프록시 연결', upstream: 'API 주소', port: '프록시 주소' };

  /** Why a value was masked when first remembered (report TopRow.basis, detect.ts BASES): one sentence
   * on an opened value, no heading, with the type's name in it (k) where it says what was looked at.
   * Facts only: what was seen, never what the value is or how likely. A wallet, and a seed phrase or
   * wallet key (SECRET), check a 체크섬; the rest a 검증 숫자 (detection.md's words). A placeholder-like
   * text never shows (stats leave LITERAL out), its sentence kept so that every basis has one. */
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
  /** After a sentence about a secret seen gone: what to do. */
  const keyTip = (kind) => (kind === 'SECRET' ? ' 키를 교체하세요.' : '');
  /** Where in the requests something came up (src/sources.ts; app.js SOURCES): a name, and a tip for some. */
  const SOURCES = {
    user: ['사용자 메시지', '사용자 메시지의 글과 붙인 이미지·PDF입니다. Claude Code가 끼워 넣는 CLAUDE.md·메모리 내용도 여기에 듭니다.'],
    system: ['시스템 프롬프트', 'Claude Code가 요청마다 앞에 붙이는 지시문입니다.'],
    Read: ['Read 결과'],
    Bash: ['Bash 결과'],
    Grep: ['Grep 결과'],
    tool: ['다른 도구 결과', 'WebFetch·MCP·Agent 등 위에 없는 도구의 결과입니다.'],
    out: ['이전 답·도구 입력', 'Claude가 앞서 쓴 답과 도구 입력(Write·Edit 내용 등)을 다음 요청에 다시 보낸 것입니다. 대개 다른 곳에서 읽은 값이 옮겨 온 것입니다.'],
    other: ['그 밖', '질문 답 등 위에 없는 자리입니다.'],
    unknown: ['출처 모름'],
  };
  /** A part of the 통계 tab as its empty line names it (app.js searchEmpty, listEmpty). */
  const LISTS = { values: '마스킹한 값이', files: '제외한 파일이', shadow: '놓친 값 후보가', fails: '차단한 요청이나 오류가' };
  const LIST_WHERE = { source: '이 출처에서 ', scope: '이 범위에서 ', unlisted: '기록이 남은 ' };

  /** A value seen in a file sent whole: 노출됨 for a secret (the 개요 warning lists it), 이미 나감 for the rest. */
  const goneWord = (kind) => (kind === 'SECRET' ? '노출됨' : '이미 나감');
  /** Why a file's text could not be read (inspect.ts InspectFailure): its name, what it means, what to do
   * (a function of the inspector-setup command where it names it: parts, a one-item array is code). */
  const NOTHING_TO_DO = '따로 할 일은 없습니다.';
  const AGAIN = `다음 요청에서 다시 검사합니다. ${NOTHING_TO_DO}`;
  const FILE_FAILURES = {
    unavailable: ['OCR 검사기 없음', '글자를 읽는 OCR 검사기가 설치되어 있지 않습니다.', (command) => ['터미널에서 ', [command], '을 실행하세요.']],
    'models-missing': ['OCR 모델 없음', '글자를 읽는 OCR 모델 파일이 없습니다.', (command) => ['터미널에서 ', [command], '을 다시 실행하세요.']],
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
  const failureOf = (reason) => (Object.hasOwn(FILE_FAILURES, reason) ? FILE_FAILURES[reason] : ['그 밖의 이유', '글자를 읽지 못했습니다.', NOTHING_TO_DO]);
  /** 이 after a final consonant (사람 이름, 조직 이름), 가 after a vowel (주소, 내부 번호, 비밀번호·키). */
  const subj = (word) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? '이' : '가');
  /** A candidate's verdict (shadow-watch.ts Verdict): the button's word. "name" is 맞음 for an address and an organization too. */
  const VERDICTS = { name: '맞음', not: '아님', unsure: '모르겠음' };
  /** The two models as the settings row and shadow-setup call them. */
  const MODEL_NAMES = ['첫 번째 탐지 모델', '두 번째 탐지 모델'];
  /** models-missing is mended by the setup; unavailable may also be no sandbox, a folder too wide or a
   * process that quit (shadow.ts), which the setup does not mend: the log says which. */
  const shadowFix = (problem, command) => (problem === 'models-missing'
    ? ['터미널에서 ', [command], '을 다시 실행하세요.']
    : ['터미널에서 ', [command], '을 실행하세요. 설치했는데도 그대로면 TrustButMask 로그의 [shadow] 줄을 확인하세요.']);
  const CACHE_COST = '다음 요청 한 번은 프롬프트 캐시를 다시 만들어서 조금 느리고 비용이 더 듭니다.';
  /** The groups of the refused requests and errors (app.js FAIL_GROUPS), as the 통계 tab names them. */
  const FAIL_GROUPS = { blocked: '차단한 요청', upstream_error: 'API 오류', restore_error: '응답 복원 오류', cancelled: '취소됨' };

  /** '' (no final consonant), 'ㄹ' or 'o' (another one): picks 을/를, 은/는, (으)로 for a word. */
  const finalOf = (word) => {
    const c = [...String(word).trim()].at(-1) ?? '';
    const h = c.charCodeAt(0) - 0xac00;
    if (h >= 0 && h < 11172) return h % 28 === 0 ? '' : h % 28 === 8 ? 'ㄹ' : 'o';
    if (/[178]/.test(c)) return 'ㄹ'; // 일 칠 팔
    if (/[036]/.test(c)) return 'o'; // 영 삼 육
    if (/[lL]/.test(c)) return 'ㄹ';
    if (/[mnMN]/.test(c)) return 'o';
    return '';
  };
  const eul = (word) => (finalOf(word) ? '을' : '를');
  /** The 설정 tab's lists (config keys). */
  const ENTRY_LISTS = { dictionary: '마스킹할 단어', domains: '마스킹할 도메인', allow: '마스킹 예외' };
  /** The settings that are on or off, as a change names them. */
  const SWITCHES = { allowBinary: '이미지·PDF', learnCredentials: '자격증명 파일 가져오기', learnProjects: '프로젝트 비밀 파일 가져오기', shadowMode: 'AI 관찰 모드' };
  /** A kind on 보호할 유형: IP stands for its three kinds there. */
  const skipName = (kind) => (kind === 'IP' ? 'IP 주소' : kindName(kind));
  /** What a kind covers, where its name alone does not say. */
  const SKIP_WHAT = {
    SECRET: '비밀번호, API 키·토큰, 쿠키, 개인 키, 시드 문구, 접속 문자열의 비밀번호',
    IP: '사설·공인 IP 함께',
    WALLET: '주소만. 지갑의 개인 키·시드 문구는 비밀번호·키',
  };
  /** Entries in a list of changes, a regex one marked ([text, regex] each, app.js changes). */
  const entryWords = (entries) => entries.map(([text, regex]) => (regex ? `${text} (정규식)` : text)).join(', ');
  /** What a save did (app.js postSave said: [code, ...args] each), joined before 바로 적용했습니다. */
  const SAVED = {
    switch: (key, on) => `${SWITCHES[key]}${eul(SWITCHES[key])} ${on ? '켰고' : '껐고'}`,
    skip: (kind, on) => `${skipName(kind)}의 보호를 ${on ? '켰고' : '껐고'}`,
    binary: (on) => (on ? '이미지·PDF를 보내기로 했고' : '이미지·PDF를 보내지 않기로 했고'),
    binaryStop: () => '이미지·PDF가 든 요청은 보내지 않기로 했고',
    add: (key, text) => `${ENTRY_LISTS[key]}에 "${text}"${eul(text)} 넣었고`,
    // text: undefined when values are hidden
    remove: (key, text) => `${ENTRY_LISTS[key]}에서 ${text === undefined ? '항목 하나를' : `"${text}"${eul(text)}`} 뺐고`,
    // A value put into 마스킹 예외 while values are hidden, by its label without brackets
    addHidden: (label) => `마스킹 예외에 ${label}의 값을 넣었고`,
    allowedAlready: () => '이미 마스킹 예외에 있는 값이라 기억만 잊었고',
    dropped: () => '더는 찾는 항목이 없는 값이라 기억만 잊었고',
    fileEdits: () => '설정 파일 내용을',
  };
  const MOVED = '설정을 불러오는 중에 화면이 바뀌었습니다. 다시 누르세요.';
  const LESS = '덜 마스킹하게 되는 것';

  return {
    // A type's name (src/detect.ts Kind); undefined for one this version does not know
    'kind.name': (kind) => KIND_NAMES[kind],
    // A request's outcome (src/stats.ts); undefined for another
    'outcome.name': (outcome) => ({ ok: '전달', blocked: '차단', upstream_error: 'API 오류', restore_error: '응답 복원 오류', cancelled: '취소됨' })[outcome],

    // The upstream not reached. cause: a CONNECT_WHY key, or undefined; code: the system error code
    'connect.what': (cause, code) => (cause ? `${CONNECT_WHY[cause]}(${code})` : `API 서버에 연결하지 못함${code ? `(${code})` : ''}`),
    'connect.fix': (cause) =>
      cause === 'cert'
        ? '회사 보안 프로그램이나 회사 프록시가 HTTPS를 가로채는지, 관리 탭의 API 주소가 맞는지 확인하세요'
        : '계속되면 인터넷 연결·VPN과 관리 탭의 API 주소를 확인하세요(한 번뿐이면 Claude Code가 다시 보내 할 일 없음)',

    // A request the API refused (status: its HTTP status), and what to do for the common ones
    'http.why': (status) => (HTTP_WHY[status] ? `${HTTP_WHY[status][0]}(HTTP ${status})` : `HTTP ${status}`),
    'http.fix': (status) => HTTP_WHY[status]?.[1],

    // Why the proxy refused or failed a request (app.js REASONS: the recorded English reason's
    // prefix), and what to do. cli: the trustbutmask command runs this TrustButMask (app.js cmd)
    'reason.browser': '브라우저에서 온 요청',
    'reason.endpoint': (path) => `받지 않는 요청(${path})`,
    'reason.tokenMissing': '요청 토큰이 없음',
    'reason.tokenMissingFix': (cli) => `Claude Code면 설치를 다시 실행하고(${installAt(cli)}), 프록시 연결을 끊어 두었다면 다시 연결하세요. Claude 데스크톱 앱이면 연결 설정의 사용자 지정 추론 헤더에 요청 토큰을 넣으세요`,
    'reason.tokenWrong': '요청 토큰이 맞지 않음',
    'reason.tokenWrongFix': (cli) => `설치를 다시 실행하세요(${installAt(cli)}). TrustButMask를 직접 띄웠다면 다시 시작하고, 셸이나 직접 넣은 토큰 줄·Claude 데스크톱 앱의 연결 설정 헤더 값은 지금 토큰으로 바꾸세요`,
    'reason.tokenUnavailable': '요청 토큰 파일을 만들지 못함',
    'reason.tokenUnavailableFix': 'TrustButMask 로그의 [warn] 줄에서 원인을 확인해 고친 뒤 TrustButMask를 다시 시작하세요(토큰은 시작할 때 읽습니다)',
    'reason.notJson': '본문이 JSON이 아님',
    'reason.badSystem': '본문의 system 형식이 틀림',
    'reason.binaryOff': '이미지·PDF 보내기가 꺼져 있음',
    // How to turn images and PDFs on, as the 설정 tab offers it now (app.js binaryRow: its choice only
    // once the inspector reads files). state: features.inspector; send: the sending choice's name; command: inspector-setup's
    'reason.binaryOffFix': (state, send, command) => `대화에서 빼거나${REWIND} ${binaryOn(state, send, command)}`,
    // unclean: why the file could not be cleaned (an UNCLEAN key), when the reason says
    'reason.unclean': (unclean) => `이미지·PDF 메타데이터를 정리하지 못함${UNCLEAN[unclean] ? `(${UNCLEAN[unclean]})` : ''}`,
    'reason.uncleanFix': `대화에서 빼거나${REWIND} 설정 파일의 "binaryCleanFail"을 "send"로 바꾸세요`,
    // kinds: the types seen in the file, when the reason lists them
    'reason.valuesSeen': (kinds) => `이미지·PDF에 마스킹할 값이 보임${kinds?.length ? `(${kinds.map((k) => KIND_NAMES[k] ?? k).join(', ')})` : ''}`,
    'reason.valuesSeenFix': `대화에서 빼거나${REWIND} 값이 보이지 않게 다시 찍어 보내세요`,
    'reason.stillReading': '이미지·PDF OCR 검사가 끝나지 않음',
    'reason.stillReadingFix': '잠시 뒤 다시 보내면 검사 결과로 판단합니다',
    'reason.noInspector': 'OCR 검사기가 설치되지 않음',
    // command: inspector-setup's
    'reason.noInspectorFix': (command) => `${command}으로 설치하거나, 검사 없이 보내려면 설정 파일에 "inspectBinary": "off"와 "allowBinary": true를 넣으세요`,
    'reason.inspectFailed': '이미지·PDF 글자를 검사하지 못함',
    'reason.inspectFailedFix': `대화에서 빼거나${REWIND} 설정의 "inspectFail"을 "send"로 바꾸세요`,
    'reason.egress': '최종 검사에서 실제 값이 남음(TrustButMask 버그)',
    'reason.egressFix': '보내기 직전 검사에서 마스킹되지 않은 값이 나왔으니 관리 탭의 진단 요약을 복사해 TrustButMask 저장소의 버그 이슈에 붙여 주세요(최근 차단한 요청의 최종 검사 진단이 들어 있고 값은 없음)',
    'reason.escapes': '인코딩된 조각이 너무 많음',
    'reason.bigInput': `큰 파일·출력을 대화에서 빼세요${REWIND}`,
    'reason.valueLong': '마스킹할 값이 너무 김',
    'reason.valueLongFix': `그 글을 대화에서 빼세요${REWIND}`,
    'reason.valuesMany': '마스킹할 값이 너무 많음',
    'reason.valuesManyFix': `값이 아주 많이 든 글이면 대화에서 빼거나${REWIND} 기억한 값을 잊으세요(관리 탭의 기억한 값에서 유형별로 또는 모두)`,
    'reason.slowDictionary': '마스킹할 단어 정규식이 느림',
    'reason.slowDictionaryFix': 'TrustButMask 로그에서 몇 번째 항목인지 확인해 설정 탭이나 공용 설정 파일에서 고치거나 빼세요',
    'reason.slowAllow': '마스킹 예외 정규식이 느림',
    'reason.slowAllowFix': '다시 보내고(그 항목은 이제 건너뜀) TrustButMask 로그에서 몇 번째 항목인지 확인해 설정 탭이나 공용 설정 파일에서 고치세요',
    'reason.slowRule': '기본 탐지 규칙이 느림',
    'reason.slowRuleFix': `그 글을 대화에서 빼고${REWIND} 글 내용 없이 TrustButMask 저장소의 이슈로 알려 주세요`,
    'reason.tooLong': '글이 많아 값 찾기 시간 초과',
    'reason.internal': '마스킹 중 내부 오류',
    'reason.vaultSave': '값 기억 파일을 저장하지 못함',
    'reason.vaultSaveFix': '디스크 공간과 폴더 권한을 확인하세요',
    'reason.cancelledInspecting': 'OCR 검사 중에 중단함(Esc 등)',
    'reason.cancelledInspectingFix': '검사는 계속해서, 다시 보내면 그 결과로 판단합니다',
    'reason.cancelled': 'Claude Code에서 중단함(Esc 등)',
    'reason.restore': '응답을 원래 값으로 되돌리지 못함',
    'reason.restoreFix': '계속되면 TrustButMask 로그에서 이 시각의 줄을 찾아 TrustButMask 저장소의 이슈로 알려 주세요',
    'reason.contentType': 'API 응답 형식이 예상과 다름',

    // Shared: a time today or yesterday (app.js when), a count, more and fewer of a list
    'when.today': (time) => `오늘 ${time}`,
    'when.yesterday': (time) => `어제 ${time}`,
    'common.count': (count) => `${n(count)}개`,
    'common.loading': '불러오는 중…',
    'common.more': (count) => `${n(count)}개 더 보기`,
    'common.fold': '접기',
    'common.detail': '자세히',

    // Links to another tab. label: the card's name; area: a MANAGE_AREAS key
    'go.stats': '통계 탭에서 보기 →',
    'go.statsLabel': (label) => `${label} 통계 탭에서 보기`,
    'go.manage': '관리 탭에서 보기 →',
    'go.manageLabel': (area) => `${MANAGE_AREAS[area]} 관리 탭에서 보기`,
    'go.keptLabel': '기억한 값 관리 탭에서 보기',
    'go.settings': '설정 탭에서 보기 →',
    'go.learnLabel': '파일에서 가져오기 설정 탭에서 보기',

    // The 개요 tab's cards (app.js metricCard). unit: a UNITS key or ''; rest: a RESTS key or ''
    'card.unit': (unit) => UNITS[unit],
    'card.amount': (count, unit) => `${n(count)}${unit ? UNITS[unit] : ''}`,
    'card.share': (total, unit, pct) => `전체 ${n(total)}${unit ? UNITS[unit] : ''} 중 ${pct}`,
    'card.underOnePct': '1% 미만',
    'card.rest': (rest, count) => `그 밖 ${rest ? `${RESTS[rest]} ` : ''}${n(count)}개`,
    'card.memoryOnly': '메모리 전용으로 실행 중이라 세지 않습니다.',
    'card.byKind': '유형별 개수',
    'card.kinds': '마스킹한 값',
    'card.kindsNone': '마스킹한 값이 없습니다.',
    'card.files': '제외한 파일에서 보인 값',
    'card.filesNone': '제외한 파일이 없습니다.',
    'card.filesOffBlocked': 'OCR 검사가 꺼져 있고, 이미지·PDF가 든 요청은 보내지 않습니다.',
    'card.filesOffSent': 'OCR 검사가 꺼져 있어 이미지·PDF를 검사하지 않고 보냅니다.',
    'card.unread': (count) => `읽지 못해 빼거나 요청째 차단한 파일 ${n(count)}개`,
    'card.unreadTip': '글자를 읽지 못해 값을 셀 수 없는 파일입니다. 통계 탭에서 이유를 볼 수 있습니다.',
    'card.unlisted': (count) => `기록이 남지 않은 파일 ${n(count)}개`,
    'card.unlistedTip': '값이 보여 빼거나 차단했지만 기록이 남지 않아 개수만 있는 파일입니다(예전 버전에서 뺐거나 최근 200개 밖).',
    'card.failedSentTip': '검사하지 못한 파일도 그대로 보내도록 설정되어 있습니다(설정 파일의 inspectFail).',
    'card.olderSentTip': 'OCR 검사가 꺼져 있었거나, 검사하지 못한 파일도 그대로 보내도록 설정되어 있었습니다.',
    'card.shadow': '놓친 값 후보',
    'card.shadowNone': '놓친 값 후보가 없습니다.',
    'card.shadowSub': '유형별 개수 · 초기화해도 남음',
    // problem, command: as shadow.fix
    'card.shadowFailed': (problem, command) => ['탐지 모델을 띄우지 못했습니다. ', ...shadowFix(problem, command)],
    'card.fails': '차단·오류',
    'card.failsNone': '차단한 요청이나 오류가 없습니다.',
    // since: the day counting started (app.js sinceDay), when it differs from the header's; or ''
    'card.failsSub': (since) => `종류별 건수${since ? ` · ${since}부터` : ''}`,

    // Files sent unread, in the same words on the card and over the 통계 tab's part
    'files.failedSent': (count) => `검사하지 못하고 그대로 보낸 이미지·PDF ${n(count)}개`,
    'files.olderSent': (count) => `예전 버전에서 검사했는지 모른 채 보낸 이미지·PDF ${n(count)}개`,

    // 파일에서 가져오기's last scan (app.js renderLearned). at: when it read (app.js when)
    'learn.now': '지금 가져오기',
    'learn.readAt': (at) => `${at}에 읽음`,
    'learn.tileWhy': (tile) => LEARN_TILES[tile][1],
    'learn.tileCount': (tile, count) => `${LEARN_TILES[tile][0]} ${n(count)}개`,
    'learn.skipped': (why) => `건너뜀 · ${SKIPPED[why] ?? why}`,
    'learn.noSecret': '비밀 없음',
    // Nothing read: a sentence for each source that was asked for, so none is left unexplained
    'learn.noneRead': (projects, credentials, patterns) => [
      '읽은 파일이 없습니다.',
      ...(projects ? [' 프로젝트에 ', ['.env'], ' 같은 비밀 파일이 없거나, 프로젝트 목록(', ['~/.claude.json'], ')을 찾지 못했습니다.'] : []),
      ...(credentials ? [' 자격증명 파일을 찾지 못했습니다.'] : []),
      ...(patterns ? [' 설정의 ', ['learn'], ' 경로에 맞는 파일이 없습니다.'] : []),
    ],
    // added: the node showing learn.addedText; skipped: files skipped, or 0
    'learn.lineAdded': (at, files, added, skipped) => [`${at}에 파일 ${n(files)}개를 읽어 `, added, `를 새로 기억했습니다.${learnSkipped(skipped)}`],
    'learn.lineRead': (at, files, skipped) => `${at}에 파일 ${n(files)}개를 읽었습니다. 새로 기억한 값은 없습니다.${learnSkipped(skipped)}`,
    'learn.lineNone': (at, skipped) => `${at}에 읽은 파일이 없습니다.${learnSkipped(skipped)}`,
    // added: the values newly remembered, by type ({ EMAIL: 2 })
    'learn.addedText': (added) => addedList(added),
    // The sources read (undefined: not asked for); '' for none
    'learn.sources': (projects, credentials) => {
      const sources = [projects !== undefined && `프로젝트 ${n(projects)}개`, credentials !== undefined && `자격증명 파일 ${n(credentials)}개`].filter(Boolean);
      return sources.length ? `읽은 곳: ${sources.join(' · ')}` : '';
    },
    'learn.seeFiles': `${SEE_VALUES} 읽은 파일과 파일별 결과가 보입니다.`,
    // The notice after 지금 가져오기 (app.js learnNow). added: as learn.addedText
    'learn.done': (files, added) => {
      const text = addedList(added);
      return `파일 ${n(files)}개를 읽었습니다. ${text ? `${text}를 새로 기억했습니다.` : '새로 기억한 값은 없습니다.'} 자세한 결과는 설정 탭의 파일에서 가져오기에 있습니다.`;
    },
    'learn.noneReadNotice': '읽은 파일이 없습니다. 자세한 내용은 설정 탭의 파일에서 가져오기에 있습니다.',
    'learn.failed': '가져오지 못했습니다',
    // Nothing turned on to read: from the 설정 tab (above the button), and from elsewhere
    'learn.nothingOn': '읽을 파일이 없습니다. 위에서 읽을 것을 먼저 켜세요.',
    'learn.nothingOnSettings': '읽을 파일이 없습니다. 설정 탭의 파일에서 가져오기에서 읽을 것을 먼저 켜세요.',

    // The 관리 tab's remembered values (app.js renderKept). name: a type's name
    'kept.help': (total) => `${n(total)}개를 기억하고 있습니다. 유형마다 잊거나 모두 잊을 수 있습니다.`,
    'kept.noneShadow': '기억한 값은 없습니다. 모두 잊기는 AI 관찰 모드의 후보와 판정 기록을 잊습니다.',
    'kept.none': '기억한 값이 없습니다.',
    'kept.forget': '잊기',
    'kept.forgetLabel': (name) => `${name} 모두 잊기`,

    // Settings masking less than a fresh install (app.js weakTextOf, the warning on 개요). items: [{ key, count }]
    'weak.list': (items) => items.map((w) => WEAK_TEXT[w.key]?.(w.count) ?? w.key).join(', '),
    'weak.line': (item) => WEAK_LINE[item.key]?.(item.count) ?? item.key,
    'weak.head': '일부 내용이 마스킹되지 않은 채 Anthropic으로 나갈 수 있습니다.',
    'weak.fix': '직접 바꾸지 않았다면 설정 탭이나 설정 파일(config.json)에서 되돌리세요.',
    'weak.closeTip': '설정 파일을 직접 고쳐 이 설정이 바뀌면 다시 보입니다.',

    // The config file edited by hand and not applied yet (app.js pendingAlert). shared: only a shared file changed
    'pending.head': (shared) => (shared ? '공용 설정 파일이 바뀌었고 아직 적용되지 않았습니다.' : '설정 파일이 직접 수정되었고 아직 적용되지 않았습니다.'),
    // keys: src/dashboard.ts PendingKey
    'pending.changed': (keys) => `바뀐 것: ${keys.map((k) => PENDING_TEXT[k] ?? k).join(', ')}`,
    'pending.weaker': '적용하면 일부 내용이 마스킹되지 않은 채 Anthropic으로 나갈 수 있습니다.',
    // weak: weak.list
    'pending.weakNow': (weak) => `지금도 일부 내용이 마스킹되지 않은 채 나갈 수 있습니다(${weak}).`,
    'pending.checkFile': '직접 바꾸지 않았다면 설정 파일(config.json)을 확인하세요.',
    'pending.apply': '파일 내용 적용',

    // OCR 검사를 켜는 방법 (app.js inspectHow). command: inspector-setup's
    'inspect.howButton': 'OCR 검사를 켜는 방법',
    'inspect.how': (command) => ['설정 파일에서 ', ['"inspectBinary": "off"'], '를 빼고 TrustButMask를 다시 시작하세요. OCR 검사기가 없으면 먼저 터미널에서 ', [command], '을 실행하세요.'],

    // Secrets gone to Anthropic (the 개요 warning, and the 통계 tab's rows)
    'exposed.why': EXPOSED_WHY,
    'exposed.head': (count) => `Anthropic에 노출된 비밀 ${n(count)}개. 키를 교체하세요.`,
    'exposed.whyFold': '노출된 까닭',
    // files: some went in images or PDFs too, so this one names the text
    'exposed.whyText': (files) => `${files ? '글로 나간 것: ' : ''}${EXPOSED_WHY} 이렇게 나간 것 중 일부만 여기 보입니다.`,
    // text: some went as text too, so this one names the files
    'exposed.whyFiles': (text) => `${text ? '이미지·PDF로 나간 것: ' : ''}그때는 마스킹할 값을 몰라 이 값이 보이는 이미지·PDF를 빼지 않고 보냈습니다. 지금은 그 파일을 빼고 보냅니다.`,
    'exposed.seeValues': `${SEE_VALUES} 전체 값이 보입니다.`,
    'exposed.missing': '잊은 값(기억에 없음)',
    // part: the value's ends (app.js hiddenPart); length: its length
    'exposed.hidden': (part, length) => `${part} · ${length}자`,
    'exposed.noticedAt': (at) => `${at}에 나간 것을 알아챔`,
    'exposed.fileTip': '앞선 요청에서 이 값이 보이는 이미지·PDF를 빼지 않고 보냈습니다.',
    'exposed.fileTag': '이미지·PDF',
    'exposed.clear': '목록 초기화',
    'exposed.toFiles': '제외한 파일에서 보기 →',
    'exposed.toFilesLabel': '이미지·PDF로 나간 비밀 통계 탭에서 보기',

    // The 개요 tab's warnings (app.js paintAlerts)
    'alert.close': '경고 닫기',
    'alert.connect': '연결하기',
    // mixed: some profiles disconnected, not all
    'alert.offHead': (mixed) => (mixed ? '일부 프로필에서 프록시 연결이 끊겨 있습니다.' : '프록시 연결이 끊겨 있습니다.'),
    // since: when it was disconnected (app.js when), or ''
    'alert.offDetail': (since, mixed) => `${since ? `${since}부터 ` : ''}${mixed ? '끊어 둔 프로필에서 ' : ''}새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다.`,
    // skipped: some settings files could not be connected
    'alert.offUnlogged': (skipped) => `그동안 보낸 것은 여기 기록되지 않습니다.${skipped ? ' 연결하지 못하는 파일은 관리 탭에 있습니다.' : ''}`,
    // none: no profile connected at all
    'alert.looseHead': (none) => (none ? '프록시에 연결된 프로필이 없습니다.' : '프록시에 연결되지 않은 프로필이 있습니다.'),
    'alert.looseDetail': '이런 프로필에서 새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 보낼 수 있습니다.',
    'alert.looseFix': ['설치 스크립트를 그 프로필을 설치할 때와 같은 옵션·환경변수(기본 폴더가 아니면 ', ['CLAUDE_CONFIG_DIR'], ')로 실행하고, 상시 실행을 다른 프로필로 설치했으면 ', ['--no-service'], '도 붙이세요. 더 쓰지 않거나 일부러 다른 주소로 쓰는 프로필이면 같은 방법으로 ', ['uninstall --no-service'], '를 실행해 그 프로필만 제거하세요.'],
    'alert.upstreamHead': '기본이 아닌 API 주소로 보내고 있습니다.',
    'alert.upstreamWhere': (url) => [[url], ' · Claude 로그인 정보도 이 주소로 갑니다'],
    'alert.upstreamFix': ['직접 바꾼 게 아니면 설정 파일(config.json)의 ', ['upstream'], '을 빼고 TrustButMask를 다시 시작하세요.'],
    'alert.pendUpstreamHead': '설정 파일의 API 주소가 바뀌었습니다. TrustButMask를 다시 시작하면 적용됩니다.',
    'alert.pendUpstreamWhere': (url) => [[url], ' · 다시 시작하면 요청과 Claude 로그인 정보가 이 주소로 갑니다'],
    'alert.pendUpstreamFix': '직접 바꾸지 않았다면 다시 시작하기 전에 설정 파일(config.json)을 되돌리세요.',
    // installed: the install script set the old port in Claude Code's settings
    'alert.portHead': (installed) => (installed ? '설정 파일의 포트가 바뀌었습니다. 설치 스크립트를 다시 실행해야 적용됩니다.' : '설정 파일의 포트가 바뀌었습니다. TrustButMask를 다시 시작하면 적용됩니다.'),
    'alert.portWhere': (url, installed) => (installed
      ? [[url], ' · 그 전에 TrustButMask만 다시 시작되면(상시 실행이면 컴퓨터를 다시 켤 때도) Claude Code가 옛 포트로 보내 요청이 모두 실패합니다']
      : [[url], ' · 다시 시작한 뒤 Claude Code의 ', ['ANTHROPIC_BASE_URL'], '도 이 포트로 바꾸세요']),
    'alert.portFix': '직접 바꾸지 않았다면 설정 파일(config.json)을 되돌리세요.',
    // A refusal or a restore error: the title's tip (at: when counting started), the latest one, and closing it
    'alert.since': (at) => `${at}부터`,
    'alert.failLatest': (time, why) => `마지막: ${time} · ${why}`,
    'alert.failCloseTip': '새로 생기면 다시 보입니다. 기록은 그대로 둡니다.',
    'alert.restoreHead': (count) => `응답 ${n(count)}건을 원래 값으로 되돌리지 못했습니다.`,
    'alert.restoreDetail': 'Claude Code에서 그 응답이 중간에 끊겼습니다. 되풀이되면 관리 탭의 진단 요약을 이슈에 붙여 알려 주세요.',
    'alert.blockedHead': (count) => `요청 ${n(count)}건을 보내지 않고 차단했습니다.`,
    'alert.blockedDetail': '값은 나가지 않았고, 요청을 보낸 쪽(Claude Code 등)에서는 그 요청이 오류로 끝났습니다.',
    // pct: the share of the masking room in use
    'alert.roomHead': (pct) => `기억한 값이 많아 마스킹 한도의 ${pct}%를 쓰고 있습니다.`,
    'alert.roomDetail': '남은 만큼보다 새 값이 많이 든 요청은 차단합니다. 관리 탭의 기억한 값에서 쓰지 않는 유형을 잊거나 모두 잊으면 다시 넉넉해집니다.',
    'alert.learnMissing': ['설정 파일의 ', ['learn'], ' 경로 중 파일이 없는 것이 있습니다.'],
    // reveal: values on (the paths are loading)
    'alert.learnMissingCount': (count, reveal) => `${n(count)}개 · ${reveal ? '불러오는 중…' : `${SEE_VALUES} 경로가 보입니다`}`,
    'alert.learnWide': ['설정 파일의 ', ['learn'], ' 패턴이 너무 넓어 끝까지 훑지 못했습니다.'],
    'alert.learnWideFix': [['~/**'], ' 대신 비밀이 모인 파일이나 폴더를 직접 적으세요.'],
    'alert.restartHead': '업데이트한 코드가 아직 적용되지 않았습니다.',
    // running, disk: the versions
    'alert.restartDetail': (running, disk) => `실행 중 ${running} · 디스크 ${disk} · 운영 문서의 "TrustButMask 다시 시작·멈추기"대로 다시 시작하세요`,
    // models: the inspector is there but its models are not; files: config "inspectFail" (a FILES key)
    'alert.inspectorHead': (models, files) => `${models ? 'OCR 모델이' : 'OCR 검사기가'} 없어 이미지·PDF를 ${FILES[files] ?? FILES.strip}.`,
    // command: inspector-setup's
    'alert.inspectorFix': (command, models) => ['터미널에서 ', [command], `을 ${models ? '다시 ' : ''}실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.`],
    'alert.inspectorOff': '검사 없이 보내려면',
    'alert.inspectorOffHow': ['설정 파일에 ', ['"inspectBinary": "off"'], '와 ', ['"allowBinary": true'], '를 넣으세요.'],
    // secretTool: Linux without the secret-tool command (else no key store at all)
    'alert.keyStoreHead': (secretTool) => (secretTool ? '키 저장소 명령(secret-tool)이 없어 기억한 값을 메모리에만 둡니다.' : '키 저장소가 없어 기억한 값을 메모리에만 둡니다.'),
    'alert.keyStoreDetail': 'TrustButMask를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다.',
    'alert.keyStoreFix': (secretTool) => (secretTool
      ? ['데스크톱에 로그인해 쓰면 ', ['libsecret-tools'], ' 패키지와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 운영 문서의 "TrustButMask 다시 시작·멈추기"대로 다시 시작하세요. 서버·SSH면 운영 문서의 "키 보관 위치"대로 키를 파일에 두세요.']
      : '키를 파일에 두거나 이 알림을 끄는 법은 운영 문서의 "키 보관 위치"에 있습니다.'),

    // Why a value was masked (app.js basisLine). basis: report TopRow.basis; null for one this version
    // does not know. kind: the value's type; variantOf: the type an encoded form holds
    'basis.text': (basis, kind, variantOf) => {
      if (typeof basis !== 'string' || !Object.hasOwn(BASIS_TEXT, basis)) return null;
      if (Object.hasOwn(CHECKSUM_TEXT, basis) && Object.hasOwn(CHECKSUM_TEXT[basis], kind)) return CHECKSUM_TEXT[basis][kind];
      return BASIS_TEXT[basis](kindName(kind), kind, variantOf);
    },
    'basis.none': '마스킹한 까닭은 남아 있지 않습니다.',

    // A value's row on the 통계 tab. label: its placeholder without brackets; length: its length
    'value.labelTip': (label) => `${label}\n이 값 대신 보내는 자리표시자입니다. 훅이 막은 도구 입력이나 보낸 본문에서 본 자리표시자를 찾을 때 씁니다.`,
    'value.length': (length) => ` · ${length}자`,
    'value.hidden': '숨김',
    // hint: part of it shows (else only its length)
    'value.hiddenTip': (hint) => `${hint ? '일부만' : '글자 수만'} 보입니다. ${SEE_VALUES} 전체 값이 보입니다.`,
    'value.pastTip': '파일에서 읽은 값은 다시 시작하거나 이미지·PDF를 끄면 버리므로, 기억한 값이 아니면 글자 수만 남습니다.',
    'value.replaceKey': '키를 교체하세요.',
    'value.unmask': '마스킹하지 않기',
    // kind: a value from the settings' own lists (DICT, DOMAIN) is taken out of them (src/proxy.ts unmask)
    'value.unmaskTip': (kind) => ({ DICT: '이 값을 찾은 마스킹할 단어 항목을 설정 탭에서 뺍니다.', DOMAIN: '이 도메인을 마스킹할 도메인에서 뺍니다.' })[kind] ?? '마스킹 예외에 넣습니다. 앞으로 이 값은 그대로 보냅니다.',

    // The 통계 tab's 마스킹한 값 (app.js renderValues)
    'values.memoryOnly': '메모리 전용으로 실행 중이라 마스킹한 값을 세지 않습니다.',
    'values.sourceLabel': '마스킹한 값 출처로 거르기',
    'values.unknownTip': '출처를 세기 전에 마스킹한 값입니다.',
    // link: the button to the 관리 tab
    'values.keptNote': (link) => ['기억한 값을 유형마다 잊는 곳은 관리 탭입니다. ', link],
    'values.gone': '노출됨',
    'values.goneBadge': (count) => `노출됨 ${n(count)}개`,
    'values.goneTip': (count, kind) => `Anthropic에 노출된 값이 ${n(count)}개 있습니다.${keyTip(kind)}`,
    'values.goneRowTip': (kind) => `${EXPOSED_WHY}${keyTip(kind)}`,
    'values.unknownNote': (count) => `출처 모름 ${n(count)}개는 출처를 세기 전에 마스킹한 값입니다. 이 표시는 기록을 초기화하면 없어지고, 값은 계속 마스킹합니다.`,
    // all: the values counted; shown: the ones listed (report.ts TOP_ALL)
    'values.topNote': (all, shown) => `자리표시자가 많아 전체 ${n(all)}개 중 자주 마스킹한 ${n(shown)}개만 보입니다.`,
    'values.unmaskNote': '잘못 마스킹한 값이 있으면 실제 값 보기를 켜고 마스킹하지 않기를 누르세요.',

    // A part with no rows. part: a LISTS key; where: a LIST_WHERE key, or ''
    'list.searchEmpty': (part, reveal) => `찾는 ${part === 'files' ? '값이 든 제외한 파일이' : LISTS[part]} 없습니다.${reveal ? '' : ` ${SEE_VALUES} 전체 값으로 찾습니다.`}`,
    'list.empty': (part, where) => `${LIST_WHERE[where] ?? ''}${LISTS[part]} 없습니다.`,

    // Where something came up (app.js sourceChips, sourceColumn). source: a SOURCES key
    // An id this version does not know is of unknown source
    'source.name': (source) => (Object.hasOwn(SOURCES, source) ? SOURCES[source] : SOURCES.unknown)[0],
    'source.tip': (source) => SOURCES[source][1],
    'source.all': '전체',
    'source.head': '출처',
    'source.pickTip': (source) => `${(Object.hasOwn(SOURCES, source) ? SOURCES[source] : SOURCES.unknown)[0]}만 봅니다.`,
    // unsure: part of the session's share is of unknown source (else it came up only outside the session)
    'source.outTip': (unsure) => (unsure ? '이 세션에서 이 출처로 나왔는지 알 수 없습니다.' : '이 세션 밖에서만 나왔습니다.'),
    'source.outHidden': (unsure) => (unsure ? ' (이 세션에서 이 출처로 나왔는지 모름)' : ' (이 세션 밖)'),

    // The scope list on the left of the 통계 tab (app.js renderScopeList). id: the start of a session id
    'scope.all': '모든 폴더',
    'scope.session': (id) => `세션 ${id}`,
    'scope.sessions': (count) => `세션 ${n(count)}개`,
    'scope.noFolder': '폴더 모름',
    'scope.noFolderSub': (count) => `대화 기록 파일이 지워진 세션 · 세션 ${n(count)}개`,
    'scope.loose': '어느 세션인지 모름',
    'scope.looseSub': '세션 ID 없는 요청 · 오래된 세션',
    'scope.looseTip': 'Claude Code가 아닌 프로그램처럼 세션 ID 없이 온 요청, 최근 200개보다 오래된 세션의 몫, 세션별로 세기 전의 몫입니다.',
    // name: the folder; open: its sessions show
    'scope.caret': (name, open) => `${name} 세션 ${open ? '접기' : '펼치기'}`,
    // worktree: its name, or undefined; last: when it last came (app.js when), or ''
    'scope.sessionSub': (worktree, last) => [worktree ? `워크트리 ${worktree}` : '', last].filter(Boolean).join(' · '),
    'scope.sessionTip': (folder, title, id) => `${folder ? `${folder}\n` : ''}${title ? `${title}\n` : ''}세션 ID ${id}`,

    // Where an opened row came up (app.js places, whereLine)
    'places.folders': '폴더',
    'places.sessions': '세션',
    'places.none': '없음',
    'places.folderTip': (folder) => `${folder} 폴더만 봅니다.`,
    'places.noFolderTip': '폴더를 모르는 세션만 봅니다.',
    'places.loose': '어느 세션인지 모르는 요청에서도 나옴',
    // about: what is known of the session (title, folder, when), maybe nothing
    'places.sessionTip': (about) => (about.length ? [...about, '이 세션만 봅니다'].join(' · ') : '이 세션만 봅니다.'),
    'places.moreSessions': (count) => `외 세션 ${n(count)}개`,
    // The line under a file or request (app.js whereLine): its folder (a node, or null), its latest
    // session (a node), how many other sessions; and the whole line as a tooltip, in words
    'places.where': (folder, session, more) => [folder, folder ? ' · ' : null, session, more ? ` 외 세션 ${n(more)}개` : null],
    'places.whereTip': (folder, session, more) => `${folder ? `${folder} · ` : ''}${session}${more ? ` 외 세션 ${n(more)}개` : ''}`,
    'places.gone': '어디에서 나왔는지는 남아 있지 않습니다. 세션은 최근 200개까지 남습니다.',

    // When counting started, in the header (app.js renderSince): the day, "12월 1일", the year when not this one's
    'since.day': (iso) => {
      const d = new Date(iso);
      return `${d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `}${d.getMonth() + 1}월 ${d.getDate()}일`;
    },
    'since.head': (day) => `${day}부터`,
    // at: the stats' start; fails: the refusals' start when it differs, or ''
    'since.tip': (at, fails) => `${at}부터 프록시를 거친 요청에서 셉니다.${fails ? ` 차단·오류는 ${fails}부터 셉니다.` : ''} 연결을 끊었거나 TrustButMask가 멈춘 동안의 요청은 세지 않습니다. 관리 탭에서 기록을 초기화하면 그때부터 다시 셉니다.`,

    // The 통계 tab's 제외한 파일 (app.js renderFiles)
    'files.sourceLabel': '제외한 파일 출처로 거르기',
    'files.unknownTip': '출처를 남기기 전에 보관한 파일입니다.',
    // values: the values the files showed; unread: the files not read; '' for none of either
    'files.count': (values, unread) => [values ? `값 ${n(values)}개` : '', unread ? `읽지 못한 파일 ${n(unread)}개` : ''].filter(Boolean).join(' · '),
    'files.uncheckedElsewhere': (count) => `마스킹할 값이 있었는지 모른 채 보낸 이미지·PDF ${n(count)}개는 세션·출처별로 세지 않아 모든 폴더·전체 출처에서만 셉니다.`,
    'files.offBefore': (count) => `OCR 검사를 켜기 전에 검사하지 않고 보낸 이미지·PDF가 ${n(count)}개 있습니다. 지금은 새 파일을 검사합니다.`,
    'files.failedSentWhy': '검사하지 못한 파일도 그대로 보내도록 설정되어 있어(설정 파일의 inspectFail), 이 파일들에 마스킹할 값이 있었는지 알 수 없습니다.',
    'files.olderSentWhy': 'OCR 검사가 꺼져 있었거나 검사하지 못한 파일도 그대로 보내도록 설정되어 있던 때에 보낸 파일이라, 마스킹할 값이 있었는지 알 수 없습니다.',
    'files.earlierNote': (count) => `예전 버전에서 보낸 ${n(count)}개는 검사 결과를 몰라 넣지 않았습니다. 기록을 초기화하면 사라집니다.`,
    'files.unlistedNote': (count) => `이미지·PDF ${n(count)}개는 기록이 남지 않아 개수만 있고 값을 볼 수 없습니다.`,
    'files.countedElsewhere': '기록 없이 개수만 남은 이미지·PDF는 모든 폴더·전체 출처에서만 셉니다.',
    'files.pastNote': (count) => `값 ${n(count)}개는 글자 수만 남아 있습니다. 파일에서 읽은 값은 다시 시작하거나 이미지·PDF를 끄면 버리고, 기억한 값만 다시 보입니다.`,
    'files.seeValues': `${SEE_VALUES} 전체 값과 파일이 보입니다.`,
    // A value seen in a file sent whole (kind: its type; a secret is 노출됨, a key to replace)
    'files.gone': (kind) => goneWord(kind),
    'files.goneBadge': (kind, count) => `${goneWord(kind)} ${n(count)}개`,
    'files.goneTip': (count, kind) => `빼지 않고 보낸 적 있는 파일에서 보인 값이 ${n(count)}개 있습니다.${keyTip(kind)}`,
    'files.goneRowTip': (kind) => `앞선 요청에서 이 값이 보이는 파일을 빼지 않고 보냈습니다(그때는 마스킹할 값을 몰랐습니다).${keyTip(kind)}`,
    // A value with no placeholder: unknown, found in the file's text and not remembered (else by a settings entry)
    'files.hitFrom': (unknown) => (unknown ? '파일에서만 보임' : '설정 항목으로 찾음'),
    'files.hitFromTip': (unknown) => (unknown ? '파일 글자에서 찾았고 기억하지 않은 값입니다. 파일을 읽은 글자 그대로라 잘못 읽은 글자일 수 있습니다.' : '마스킹할 단어·도메인이 찾은 값입니다. 잘못 찾았으면 설정 탭에서 그 항목을 고치세요.'),
    'files.unread': '글자를 읽지 못함',
    'files.fileCount': (count) => `파일 ${n(count)}개`,
    // reason: inspect.ts InspectFailure; command: inspector-setup's
    'files.failName': (reason) => failureOf(reason)[0],
    'files.failMeans': (reason) => failureOf(reason)[1],
    'files.failTodo': (reason, command) => {
      const todo = failureOf(reason)[2];
      return typeof todo === 'function' ? todo(command) : todo;
    },
    'files.noRecord': '파일 기록이 남지 않아 개수만 있습니다.',
    // Files sent with inspection off (app.js uncheckedBox)
    'files.uncheckedHead': (count) => `검사하지 않고 보낸 이미지·PDF ${n(count)}개`,
    'files.uncheckedDetail': 'OCR 검사가 꺼져 있어, 이 파일들에 마스킹할 값이 있었는지 알 수 없습니다.',
    'files.stoppedNow': '지금은 이미지·PDF가 든 요청을 보내지 않습니다.',
    'files.stop': '이미지·PDF 보내지 않기',
    'files.stopTip': '설정 탭의 이미지·PDF를 "요청을 보내지 않음"으로 바꿉니다. 이미지·PDF가 든 요청은 보내지 않습니다.',
    'files.alreadyStopped': '이미 이미지·PDF가 든 요청은 보내지 않도록 되어 있습니다.',

    // A file kept from going (app.js fileLine, fileButtons, openFile). label: its type and size
    'file.generic': '파일',
    'file.notKept': '더는 보관하지 않음',
    'file.notKeptTip': 'TrustButMask를 다시 시작했거나, 보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 꺼서 파일은 더는 보관하지 않습니다. 파일 기록은 남습니다.',
    'file.sent': '이미 보냄',
    'file.sentTip': '앞선 요청에서 이 파일을 빼지 않고 보냈거나(그때는 마스킹할 값을 몰랐습니다) 뺀 뒤에 다시 보냈습니다.',
    'file.blocked': '요청을 차단함',
    'file.blockedTip': '이 파일이 든 요청을 보내지 않았습니다.',
    // restarted: a request from before the restart (its file was in memory only)
    'file.goneTip': (restarted) => (restarted ? '파일은 메모리에만 보관해서 TrustButMask를 다시 시작하면 볼 수 없습니다.' : '보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 껐거나, 모두 잊기를 해서 더는 보관하지 않습니다.'),
    'file.view': (label) => `${label} 보기`,
    // sent: an earlier request sent it
    'file.viewTip': (sent) => `${sent ? '이 요청에서 제외한 파일(앞선 요청에서 보낸 적 있음)' : '제외한 파일'}(메타데이터를 뺀 것)`,
    'file.notFound': '보관 용량(100MB)을 넘었거나, 이미지·PDF 보내기를 껐거나, 기록을 초기화했거나, TrustButMask가 다시 시작해 더는 보관하지 않습니다.',
    'file.restarted': 'TrustButMask가 다시 시작해 그 파일은 더는 없습니다.',
    // why: what went wrong
    'file.openFailed': (why) => `열지 못했습니다. ${why}`,
    'file.noPreview': '이 형식은 화면에 띄우지 않습니다. 다운로드해서 확인하세요.',

    // The 통계 tab's 놓친 값 후보 (app.js renderShadow, candidateDetail). name: the type the model read it as
    'shadow.sourceLabel': '놓친 값 후보 출처로 거르기',
    'shadow.unknownTip': '출처를 남기기 전에 찾은 후보입니다.',
    // left: the ones not judged
    'shadow.count': (count, left) => `${n(count)}개${left ? ` · 미판정 ${n(left)}개` : ''} · 초기화해도 남음`,
    'shadow.unjudged': '미판정',
    'shadow.verdict': (verdict) => VERDICTS[verdict],
    'shadow.verdictTip': (name, verdict) => ({
      name: `${name}${subj(name)} 맞습니다. 모델이 맞혔는지 세는 데만 씁니다. 마스킹하려면 마스킹하기를 누르세요.`,
      not: `${name}${subj(name)} 아닙니다. 목록에서 빼고 다시 후보로 올리지 않습니다(값은 남기지 않습니다).`,
      unsure: '판단하기 어렵습니다. 목록에 남깁니다.',
    })[verdict],
    'shadow.judge': '판정',
    'shadow.judgeFailed': '판정하지 못했습니다',
    'shadow.judged': (name, verdict) => (verdict === 'not' ? `${name}${subj(name)} 아니라고 판정해 목록에서 뺐습니다.` : `${name} 후보를 ${VERDICTS[verdict]}으로 판정했습니다.`),
    'shadow.sentText': '보낸 글',
    'shadow.seeValues': `${SEE_VALUES} 보낸 글을 보고 판정하거나 마스킹할 수 있습니다.`,
    'shadow.gone': '이미 목록에 없는 후보입니다. 목록을 새로 불러왔습니다.',
    'shadow.mask': '마스킹하기',
    'shadow.maskTip': (name) => `기억한 값(${name})으로 옮겨 앞으로 마스킹합니다.`,
    // kind: the candidate's (shadow-watch.ts: id is an internal number, secret a key); stats: the counts are kept (the exposed list)
    'shadow.maskQuestion': (name, kind, stats) => `이 값을 기억한 값(${name})으로 옮겨 마스킹할까요?\n\n- 이미 보낸 요청에 들어간 값은 되돌릴 수 없습니다. 다음 요청부터 마스킹합니다.\n- 진행 중인 대화에 남아 있는 이 값도 다음 요청에서 자리표시자로 다시 마스킹합니다.\n- ${kind === 'id' ? '앞뒤에 숫자가 이어진 더 긴 숫자 안에서는 마스킹하지 않지만, 글자 사이에 있으면 마스킹합니다.' : '더 긴 낱말 안에 들어 있어도 마스킹합니다.'}\n- ${CACHE_COST}${kind === 'secret' ? `\n- ${stats ? '노출된 비밀 목록에 올립니다. 키나 비밀번호를 교체하세요.' : 'Anthropic에 노출된 비밀이니 키나 비밀번호를 교체하세요.'}` : ''}`,
    'shadow.maskFailed': '마스킹하지 못했습니다',
    'shadow.masked': '기억한 값으로 옮겼습니다. 다음 요청부터 마스킹합니다.',
    'shadow.maskConflict': '마스킹 예외에 들어 있거나, 보호하지 않는 유형이거나, 기억한 값이 너무 많습니다. 설정 탭의 마스킹 예외와 보호할 유형을 확인하거나 기억한 값을 잊으세요.',
    'shadow.tallyHead': '모델이 맞혔는지',
    'shadow.tallyHelp': '괄호 안은 판정한 후보 중 비율입니다. 초기화해도 남습니다.',
    'shadow.tallyKind': '유형',
    'shadow.tallyMasked': '마스킹한 후보',
    // pct: a share of the judged (app.js percentOf)
    'shadow.share': (pct) => ` (${pct})`,
    'shadow.tallyElsewhere': '모델이 맞혔는지는 모든 폴더·전체 출처에서만 셉니다.',
    'shadow.failedHead': '탐지 모델을 띄우지 못했습니다.',
    // problem: the model's (shadow-slot.ts); command: shadow-setup's
    'shadow.fix': (problem, command) => shadowFix(problem, command),
    'shadow.unknownNote': (count) => `출처 모름 ${n(count)}개는 출처를 남기기 전에 찾은 후보입니다.`,
    // The texts read since it was turned on: by the first model, and the second when it runs (secondRead)
    'shadow.read': (read, secondRead) => `켠 뒤 읽은 글: ${secondRead ? `${MODEL_NAMES[0]} ${n(read)}개 · ${MODEL_NAMES[1]} ${n(secondRead)}개` : `${n(read)}개`}`,

    // The 통계 tab's 차단·오류 (app.js renderFails). group: a FAIL_GROUPS key; undefined for another
    'fails.group': (group) => (Object.hasOwn(FAIL_GROUPS, group) ? FAIL_GROUPS[group] : undefined),
    // Past the reasons kept, the proxy counts new ones under the outcome alone
    'fails.otherReason': '그 밖의 이유',
    'fails.filesBlocked': (count) => `이미지·PDF ${n(count)}개 때문에 차단함`,
    // The same thing happening times times in a row
    'fails.times': (times) => `×${n(times)}`,
    'fails.timesTip': (times) => `같은 일이 ${n(times)}번 이어졌습니다(사이에 보낸 요청은 세지 않음).`,
    'fails.more': (count) => `외 ${n(count)}건`,
    'fails.recent': '최근',
    'fails.noRecent': '최근 기록이 남아 있지 않습니다. 최근 100건만 남깁니다.',

    // The one-time cost of a change that masks something new or stops masking it
    'cache.cost': CACHE_COST,

    // The 설정 tab (app.js renderSettings). readOnly: this way of running cannot change them (409); why: failure text
    'settings.readOnly': '지금 실행 방식에서는 대시보드로 설정을 바꿀 수 없습니다.',
    'settings.readFailed': (why) => `설정을 읽지 못했습니다. ${why}`,
    'settings.loading': '불러오는 중…',
    // A change from another tab not made, as the settings did not load (error: why, '' when the page moved on meanwhile)
    'settings.notChanged': (error) => `바꾸지 않았습니다. ${error || MOVED}`,
    'settings.notApplied': (error) => `적용하지 않았습니다. ${error || MOVED}`,
    'settings.notAppliedShared': (error) => `적용하지 않았습니다. 공용 설정 파일을 읽지 못했습니다. ${error}`,
    'settings.apply': '파일 내용 적용',
    // A hand edit not applied yet: one's own file (own), else the shared one
    'settings.pending': (own) => (own
      ? '설정 파일을 직접 고친 내용이 아직 적용되지 않았습니다. 아래는 파일 내용이고, 여기서 무엇이든 저장하면 함께 적용됩니다.'
      : '공용 설정 파일이 바뀌었고 아직 적용되지 않았습니다. 여기서 무엇이든 저장하면 함께 적용됩니다.'),
    'settings.teamErrorHead': '공용 설정 파일을 읽지 못했습니다.',
    'settings.teamErrorNote': '고치기 전에는 설정을 저장할 수 없습니다. 지금은 마지막으로 읽은 내용으로 마스킹합니다.',
    // Hand edits that mask less ride along with any save (app.js handEditsOk). fileOnly: the save is only the
    // file's; less: weaker.* lines
    'settings.handEditsQuestion': (fileOnly, less) => `${fileOnly ? '설정 파일에 직접 고친 내용을 적용할까요?' : '이번 변경과 함께 설정 파일에 직접 고친 내용도 적용할까요?\n\n- 취소하면 이번 변경도 저장하지 않습니다.'}\n\n${LESS}:\n- ${less.join('\n- ')}`,
    // 파일 내용 적용 (app.js applyFileEdits). sharedOnly: only the shared file changed; changed: change.* lines; less: weaker.* lines
    'settings.applyQuestion': (sharedOnly, changed, less) => `${sharedOnly ? '공용 설정 파일의 바뀐 내용을 적용할까요?' : '설정 파일에 직접 고친 내용을 적용할까요?'}\n\n바뀐 것:\n- ${changed.join('\n- ')}${less.length ? `\n\n${LESS}:\n- ${less.join('\n- ')}` : ''}`,

    // What masks less in the file than what runs (app.js weaker). key: dictionary or domains
    'weaker.removed': (key, text) => `${ENTRY_LISTS[key]}에서 "${text}" 빠짐(새 설정이 더는 찾지 않는 값은 잊음)`,
    'weaker.allowed': (text) => `마스킹 예외에 "${text}" 들어감`,
    // inspecting: the proxy reads the text in files
    'weaker.binary': (inspecting) => (inspecting ? '이미지·PDF를 보냄(OCR 검사 뒤, 파일 안의 값은 그대로)' : '이미지·PDF를 내용 검사 없이 보냄'),
    'weaker.cleanFail': '메타데이터를 정리하지 못한 이미지·PDF도 그대로 보냄(binaryCleanFail)',
    'weaker.skipped': (kind) => `보호할 유형에서 ${skipName(kind)} 꺼짐(그 유형의 값을 실제 값으로 보냄)`,
    // The shared file's change lets something go (the proxy weighs it: dashboard.ts pendingChange)
    'weaker.shared': '공용 설정 파일의 변경으로 일부 내용이 마스킹되지 않은 채 나갈 수 있음',
    // Every difference (app.js changes). key: a list (ENTRY_LISTS) or a switch (SWITCHES); entries: [text, regex] each
    'change.added': (key, entries) => `${ENTRY_LISTS[key]}에 추가: ${entryWords(entries)}`,
    'change.removed': (key, entries) => `${ENTRY_LISTS[key]}에서 빠짐: ${entryWords(entries)}`,
    'change.switch': (key, on) => `${SWITCHES[key]} ${on ? '켜짐' : '꺼짐'}`,
    // block: a file whose metadata cannot be cleaned is not sent
    'change.cleanFail': (block) => `메타데이터를 빼지 못한 파일 ${block ? '보내지 않음' : '그대로 보냄'}(binaryCleanFail)`,
    'change.skipOff': (kinds) => `보호할 유형에서 꺼짐: ${kinds.map(skipName).join(', ')}`,
    'change.skipOn': (kinds) => `보호할 유형에서 켜짐: ${kinds.map(skipName).join(', ')}`,
    'change.none': '순서나 중복, 표기만 바뀜(마스킹하는 대상은 같음)',
    'change.shared': '공용 설정 파일',

    // A save's notice (app.js postSave). done: what it did (SAVED codes); forgotten, unlisted: values
    // forgotten for an allow entry and for an entry taken out; warnings: the server's, in this language
    'save.done': (done, forgotten, unlisted, warnings) => `${done.map(([code, ...args]) => SAVED[code](...args)).join(', ')} 바로 적용했습니다.${forgotten ? ` 마스킹 예외에 해당하는 기억한 값 ${n(forgotten)}개를 잊었습니다.` : ''}${unlisted ? ` 뺀 항목으로 기억한 값 ${n(unlisted)}개를 잊었습니다.` : ''}${warnings.length ? ` 주의: ${warnings.join(' ')}` : ''}`,
    'save.conflict': '설정 파일이 그사이 바뀌어 저장하지 않았습니다. 최신 내용을 다시 불러옵니다. 확인한 뒤 다시 바꾸세요.',
    'save.failed': (why) => `저장하지 않았습니다. ${why}`,
    // A 400: the proxy's own checks say why in this language; anything else is kept as a detail
    'save.refused': (text) => (/[가-힣]/.test(text) ? text : `설정 값이 올바르지 않습니다.\n\n(${text.slice(0, 300)})`),
    // 마스킹하지 않기 refused: the value is forgotten already; the labels were numbered again meanwhile
    'unmask.gone': '이미 기억에 없는 값입니다.',
    'unmask.renumbered': '이 화면을 연 뒤 다른 곳에서 값을 유형째 잊었거나 TrustButMask가 다시 시작해서, 같은 자리표시자가 지금은 다른 값일 수 있습니다. 바꾸지 않았습니다. 새로 고친 목록에서 다시 고르세요.',

    // 보호할 유형 (app.js protectRows)
    'skip.name': (kind) => skipName(kind),
    'skip.what': (kind) => (Object.hasOwn(SKIP_WHAT, kind) ? SKIP_WHAT[kind] : undefined),
    'skip.help': '켠 유형의 값은 마스킹하고, 그 값이 보이는 이미지·PDF는 빼거나 요청을 차단해 보호합니다. 끈 유형의 값은 보호하지 않고 실제 값으로 보냅니다. Claude가 그 값을 직접 읽어야 하는 작업에만 끄고, 끝나면 다시 켜세요. 마스킹할 단어·도메인에 넣은 값은 꺼도 마스킹합니다. 끈 동안 보낸 값은 기억하지 않아, 다시 켜면 탐지 규칙이 다시 찾는 자리에서만 마스킹합니다.',
    // identity: a kind that tells who someone is or leads to money lost (app.js IDENTITY)
    'skip.question': (kind, identity) => {
      const more = kind === 'SECRET'
        ? '\n- API 키·토큰·쿠키·개인 키·시드 문구도 함께 나갑니다. 자리표시자가 없으니 Claude가 그 값을 명령에 그대로 쓸 수 있습니다.\n- 진짜 키였다면 작업이 끝난 뒤 교체하는 편이 안전합니다.'
        : identity ? '\n- 개인을 알아보거나 금융 피해로 이어질 수 있는 정보입니다. 작업이 끝나면 다시 켜세요.' : '';
      return `${skipName(kind)}의 보호를 끌까요?\n\n- 이 유형의 값을 실제 값으로 Anthropic에 보냅니다. 그 값이 보이는 이미지·PDF도 빼지 않고, 그 값 때문에 요청을 차단하지도 않습니다.\n- 진행 중인 대화에서 앞서 마스킹한 이 유형의 값도 다음 요청부터 실제 값으로 다시 나갑니다.\n- 마스킹할 단어·도메인에 넣은 값은 계속 마스킹합니다.${more}\n- ${CACHE_COST}`;
    },

    // The lists (app.js listEditor). key: dictionary, domains or allow
    'entries.title': (key) => ENTRY_LISTS[key],
    'entries.help': (key) => ({
      dictionary: '코드명·고객사명·사람 이름처럼 자동으로는 못 찾지만 밖으로 나가면 안 되는 말을 넣습니다. 대소문자와 상관없이 마스킹합니다. 정규식을 켜면 패턴으로 찾습니다(예: CUST-\\d{6}).',
      domains: '이 도메인과 하위 도메인을 마스킹합니다. 이 도메인에만 접속하는 ssh·curl은 원래 주소로 실행하고 gh·git push 등은 막습니다.',
      allow: '잘못 마스킹되는 값(오탐)을 넣으면 그 값은 그대로 보냅니다. 값 전체가 같을 때만 적용됩니다. 정규식을 켜면 패턴에 값 전체가 맞을 때 적용됩니다.',
    })[key],
    'entries.placeholder': (key) => ({ dictionary: '예) Project Falcon, 홍길동, Acme', domains: '예) example.com', allow: '예) test-build-01' })[key],
    'entries.none': (key) => `${ENTRY_LISTS[key]}${subj(ENTRY_LISTS[key])} 없습니다.`,
    'entries.remove': '빼기',
    'entries.removeLabel': (text) => `${text} 빼기`,
    'entries.addLabel': (key) => `${ENTRY_LISTS[key]} 추가`,
    'entries.add': '추가',
    'entries.regex': '정규식',
    'entries.duplicate': '이미 목록에 있습니다.',
    'entries.empty': '내용을 입력하세요.',
    'entries.tooShort': (min) => `${n(min)}글자 이상이어야 합니다.`,
    // message: the browser's, about the pattern
    'entries.badRegex': (message) => `정규식이 올바르지 않습니다: ${message}`,
    'entries.noDomain': '도메인을 입력하세요.',
    'entries.notDomain': (domain) => `도메인 모양이 아닙니다: ${domain}`,
    // key: dictionary or domains; regex: a regex entry, which may not know the values it found
    'entries.removeQuestion': (key, text, regex) => `"${text}"${eul(text)} ${ENTRY_LISTS[key]}에서 뺄까요?\n\n- ${key === 'domains' ? '이 도메인으로' : '이 단어로'} 기억한 값은 남은 설정이 더는 찾지 않으면 잊습니다. 잊은 값은 앞으로 그대로 보냅니다.${regex ? '\n- 앞뒤 문맥을 보는 정규식이면 기억한 값을 알아보지 못해 잊지 않을 수 있습니다. 그때는 통계 탭의 마스킹한 값에서 그 값의 마스킹하지 않기를 누르세요.' : ''}\n- ${CACHE_COST}`,
    'entries.allowQuestion': (text) => `"${text}"${eul(text)} 마스킹 예외에 넣을까요?\n\n- 앞으로 이 값은 마스킹하지 않고 그대로 보냅니다.\n- 이미 기억한 값이면 그 값도 잊습니다.`,
    // The shared files of the config's "include" (read only)
    'team.title': '공용 설정 파일(읽기 전용)',
    'team.help': ['설정 파일의 ', ['include'], '에 적은 팀 공용 파일입니다. 여기 항목도 위 목록과 함께 적용됩니다. 고치려면 그 파일을 고친 뒤 이 탭 맨 위의 "파일 내용 적용"을 누르세요.'],
    'team.list': (key, count) => `${ENTRY_LISTS[key]} ${n(count)}개: `,
    'team.none': '마스킹할 단어·도메인·예외가 없습니다.',
    // An entry nothing was masked by (app.js markUnused). at: since when it is counted (app.js when), undefined when not known
    'unused.mark': '아직 안 나옴',
    'unused.tip': (at) => `${at ? `${at}부터` : '통계를 센 뒤로'} 마스킹한 적이 없습니다. 철자가 틀렸을 수도 있습니다.`,

    // 파일에서 가져오기 (app.js learnRows). credWhere: where learnCredentials reads (src/learn.ts CREDENTIAL_FILES), on one line
    'learn.credName': '자격증명 파일',
    'learn.credWhere': '~/.aws · ~/.config/gh · ~/.npmrc · ~/.docker · ~/.netrc · ~/.pgpass · Git 자격증명 · Composer · ~/.ncloud · ~/.kube · Podman · ~/.s3cfg · ~/.my.cnf · ~/.pypirc · ~/.cargo · gcloud',
    'learn.projName': '프로젝트 비밀 파일',
    'learn.projWhere': 'Claude Code로 작업한 프로젝트마다 .env · .env.production · .envrc · .dev.vars · terraform.tfvars 같은 파일과 Rails 키(.env.example 같은 예시 제외)',
    'learn.nowHelp': '켜 둔 파일에서 비밀번호처럼 문맥이 있어야 알아보는 값을 가져와 기억해 두고 처음부터 마스킹합니다. TrustButMask를 시작할 때와 설정을 저장할 때 읽고, 파일 내용은 보내지 않습니다. 꺼도 이미 기억한 값은 잊지 않습니다.',
    'learn.projQuestion': 'Claude Code가 작업한 프로젝트마다 비밀 파일을 읽을까요?\n\n- 프로젝트 폴더의 .env · .env.local · .env.production 같은 .env 파일, .envrc · .dev.vars · terraform.tfvars · *.auto.tfvars, Rails 키(config/master.key · config/credentials/*.key)를 읽습니다.\n- .env.example · .env.test 같은 예시 파일과, Rails 키 말고는 하위 폴더를 읽지 않습니다.\n- 지금, 그리고 TrustButMask를 시작할 때와 설정을 저장할 때마다 읽습니다.\n- 이름이 비밀번호·토큰 같은 말로 끝나는 항목의 값과 Rails 키 중 짧지도 흔하지도 않은 것만 가져와 기억합니다.\n- 파일 내용은 밖으로 보내지 않습니다.\n- 비밀이 아닌 값이 잘못 기억되면 설정 탭의 "마스킹 예외"에 넣으세요.',

    // 이미지·PDF (app.js binaryRow). inspecting: how the proxy reads the text in files (strip, block), else not
    'binary.send': (inspecting) => (inspecting === 'strip' ? '값이 보이는 파일만 빼고 요청을 보냄' : inspecting === 'block' ? '값이 안 보일 때만 요청을 보냄' : '요청을 그대로 보냄'),
    'binary.block': '요청을 보내지 않음',
    'binary.title': '요청 처리',
    'binary.question': (inspecting) => `이미지·PDF를 보낼까요?\n\n- 안의 글자를 읽어 마스킹할 값이 보이면 ${inspecting === 'strip' ? '그 파일만 빼고 보내지만' : '요청을 차단하지만'}, 글자 인식이 완전하지 않아 놓치는 값이 있습니다.\n- 파일 안의 값은 바꾸지 않고 그대로 보냅니다.`,
    'binary.help': (inspecting) => (inspecting
      ? '글자 인식이 놓치는 값은 나갑니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.'
      : '안의 글자는 검사하지 않습니다. 위치·기기 같은 메타데이터는 빼고 보냅니다.'),
    // While the file's choice to send is not in effect, what happens to files meanwhile (snapshot inspector.files)
    'binary.now': (files) => ({ strip: ' 지금은 이미지·PDF를 빼고 보냅니다.', block: ' 지금은 이미지·PDF가 든 요청을 차단합니다.', send: ' 지금은 이미지·PDF를 검사 없이 보냅니다.' })[files] ?? '',
    // Why sending cannot be chosen, by the inspector's state (features.inspector); undefined when it can.
    // now: binary.now; command: inspector-setup's
    'binary.note': (state, now, command) => {
      if (state === 'checking') return 'OCR 검사기를 확인하는 중입니다. 확인이 끝나면 보내는 쪽을 고를 수 있습니다.';
      if (state === 'unavailable') return [`OCR 검사기가 설치되지 않아 보내는 쪽을 고를 수 없습니다.${now}`, ' 터미널에서 ', [command], '을 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.'];
      if (state === 'models-missing') return [`글자를 읽는 OCR 모델이 없어 보내는 쪽을 고를 수 없습니다.${now}`, ' 터미널에서 ', [command], '을 다시 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.'];
      if (state === 'failed') return `OCR 검사기를 띄우지 못해 보내는 쪽을 고를 수 없습니다.${now} TrustButMask 로그의 [inspector] 줄을 확인하세요. 30초마다 다시 확인합니다.`;
      if (state === 'off') return ['설정 파일에서 OCR 검사를 꺼 두어(', ['"inspectBinary": "off"'], ') 여기서는 보내는 쪽으로 바꿀 수 없습니다. 검사하려면 터미널에서 ', [command], '을 실행하고, 설정 파일에서 이 줄을 뺀 뒤 TrustButMask를 다시 시작하세요.'];
      return undefined;
    },

    // AI 관찰 모드's switch (app.js shadowModeRow). secondUsed: the second model reads too; keeps: candidates outlive turning it off
    'shadowMode.name': '놓친 값 찾기',
    'shadowMode.help': (secondUsed, keeps) => `요청을 보낸 뒤 이 컴퓨터에서 도는 탐지 모델이 그 글을 바깥으로 보내지 않고 읽어, 마스킹되지 않은 채 나간 것 같은 ${secondUsed ? '사람 이름·주소·조직 이름·비밀번호·키·내부 번호를' : '사람 이름·주소·조직 이름을'} 놓친 값 후보로 통계 탭에 보입니다. 이미 보낸 요청에 들어간 값은 되돌릴 수 없고, 마스킹하기를 누르면 다음 요청부터 마스킹합니다. ${keeps ? '꺼도 후보는 남아 있어 다시 켜면 이어서 보입니다.' : '값 기억이 메모리 전용이라 끄면 후보와 판정도 버립니다.'}`,
    // On by a developer's environment variable. restart: the second model needs a restart
    'shadowMode.pinned': (restart) => `개발용 환경변수(TRUSTBUTMASK_SHADOW_MODEL)로 켜 두어 여기서는 끌 수 없습니다.${restart ? ' 두 번째 탐지 모델은 TrustButMask를 다시 시작해야 씁니다.' : ''}`,
    // command: shadow-setup's; first: it fetching the first model alone
    'shadowMode.notInstalled': (command, first) => ['탐지 모델이 설치되지 않아 켤 수 없습니다. 터미널에서 ', [command], `을 실행하세요. 사람 이름·주소·조직 이름을 찾는 ${MODEL_NAMES[0]}(약 32MB)과 비밀번호·키·내부 번호를 찾는 ${MODEL_NAMES[1]}(약 300MB)을 함께 받고, 쓰면 메모리가 각각 200MB, 950MB 안팎 더 듭니다. 첫 번째 모델만 받으려면 `, [first], '을 실행하세요. TrustButMask는 다시 시작하지 않아도 됩니다.'],
    // problem: the model's (shadow-slot.ts); command: shadow-setup's
    'shadowMode.failed': (problem, command) => ['탐지 모델을 띄우지 못했습니다. ', ...shadowFix(problem, command), ' 끄려면 스위치를 끄세요.'],
    'shadowMode.notRunning': '설정 파일에는 켜져 있지만 지금은 돌고 있지 않습니다. 이 탭 맨 위에 "파일 내용 적용"이나 공용 설정 파일 경고가 있으면 그것부터 처리하고, 없으면 TrustButMask 로그의 [shadow] 줄을 확인하세요.',
    // on: the switch is on, so it is turned off and on again after
    'shadowMode.secondMissing': (command, on) => [`비밀번호·키·내부 번호까지 찾으려면 ${MODEL_NAMES[1]}(약 300MB)을 설치하세요. 쓰면 메모리가 950MB 안팎 더 듭니다.`, ' 터미널에서 ', [command], on ? '을 실행한 뒤 스위치를 껐다 켜세요.' : '을 실행하세요.'],
    'shadowMode.secondReady': `${MODEL_NAMES[1]}이 설치되었습니다. 비밀번호·키·내부 번호까지 찾으려면 스위치를 껐다 켜세요.`,
  };
})();
