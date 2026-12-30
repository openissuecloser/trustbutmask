// @ts-check
// Korean screen text for the hooks, the commands and the server (hooks/i18n.mjs t()). A key names the
// place it is shown (`notice.exposedAtStart`); a value is the text or a function making it from values,
// particles (을/를) and plurals decided inside the function. Keys are not joined into sentences: word
// order differs between languages. Wording follows CONTRIBUTING "문서 문구"·"화면 문구 말투".

/**
 * A command and where to run it (hooks/notice.mjs runOf): "터미널에서 trustbutmask …".
 * @param {{ cmd: string, inRepo: boolean }} run
 */
const place = (run) => `${run.inRepo ? 'TrustButMask 폴더에서' : '터미널에서'} ${run.cmd}`;

/**
 * The kinds' names (src/detect.ts Kind) as the dashboard names them (src/dashboard/text-ko.js
 * KIND_NAMES: test/i18n.test.ts checks they are the same). IP is not here: the old kind's name differs
 * by place (IP_NAME).
 * @type {Record<Exclude<import('../src/detect.ts').Kind, 'IP'>, string>}
 */
export const KIND_NAMES = {
  SECRET: '비밀번호·키', RRN: '한국 주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '한국 건강보험증번호', BANK_ACCOUNT: '계좌번호', BRN: '한국 사업자번호', PHONE: '전화번호', EMAIL: '이메일', CARD: '카드번호',
  DICT: '단어', DOMAIN: '도메인', PRIVATE_IP: '사설 IP', PUBLIC_IP: '공인 IP', ECOM_REG: '한국 통신판매업 신고번호', SSN: '미국 사회보장번호', ITIN: '미국 개인납세자번호', EIN: '미국 사업자번호', MBI: '미국 Medicare 번호', AADHAAR: '인도 Aadhaar 번호', PAN: '인도 PAN', GSTIN: '인도 GSTIN', EPIC: '인도 선거인증 번호', UPI: '인도 UPI 주소', NINO: '영국 국민보험번호', NHS: '영국 NHS 번호', VAT: 'VAT 번호', UTR: '영국 납세자 번호(UTR)', TFN: '호주 납세자 번호(TFN)', ABN: '호주 사업자번호(ABN)', MEDICARE: '호주 Medicare 번호', IHI: '호주 개인 의료 식별번호(IHI)', SIN: '캐나다 사회보험번호(SIN)', BN: '캐나다 사업자번호(BN)', HCN: '캐나다 건강카드 번호',
  WALLET: '지갑 주소', AWS_ACCOUNT: 'AWS 계정', MAC: 'MAC 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID', USERNAME: '사용자명', HOSTNAME: 'PC 이름', ADDRESS: '주소', NAME: '사람 이름', ORG: '조직 이름', PLATE: '차량 번호', INTERNAL_ID: '내부 번호', LITERAL: '자리표시자처럼 쓴 글자',
};

/** IP where it stands for its three kinds: the 보호할 유형 switch and the allow refusals (src/dashboard/text-ko.js skipName). */
const IP_NAME = 'IP 주소';

/**
 * A kind's name; IP as IP_NAME, one this version does not know as its code.
 * @param {string} kind
 */
const kindName = (kind) => (kind === 'IP' ? IP_NAME : Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[/** @type {keyof typeof KIND_NAMES} */ (kind)] : kind);

/**
 * What the shadow-mode models look for (src/shadow-watch.ts SHADOW_MASK_KIND): the first model's kinds, the second's.
 * The sentences using them pick the particle for the last name (조직 이름: 과·으로, 내부 번호: 로·를): renaming ORG
 * or INTERNAL_ID means checking server.shadow.on, server.shadow.noSecond and modelSetup.turnOn.
 */
const FIRST_MODEL = [KIND_NAMES.NAME, KIND_NAMES.ADDRESS, KIND_NAMES.ORG].join('·');
const SECOND_MODEL = [KIND_NAMES.SECRET, KIND_NAMES.INTERNAL_ID].join('·');

/**
 * What happens to images and PDFs while the OCR inspector is not set up (config "inspectFail").
 * @type {Record<string, string>}
 */
// imageBlock, pdfBlock: one kind of file refused, the other left out (inspectBinary and inspectPdf differ)
const FILES = { strip: '이미지·PDF를 빼고 보냅니다', block: '이미지·PDF를 담은 요청을 차단합니다', send: '이미지·PDF를 검사 없이 보냅니다', imageBlock: '이미지가 든 요청은 차단하고 PDF는 빼고 보냅니다', pdfBlock: 'PDF가 든 요청은 차단하고 이미지는 빼고 보냅니다' };

const MEMORY_ONLY = '기억한 값을 메모리에만 둡니다. TrustButMask를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다';

const REMOVE = '대화에서 빼거나(/rewind 또는 /clear)';
const STAYS = '설정을 그대로 두면 그 파일이 대화에 남아 있는 동안은 다음 요청도 차단됩니다.';
/**
 * The files a refusal is for (src/mask.ts RefusedWhat), and below the 설정 tab row that lets them be left out instead.
 * @type {Record<string, string>}
 */
const WHAT_FILE = { image: '이미지', pdf: 'PDF', both: '이미지·PDF' };
/** @type {Record<string, string>} */
const WHAT_ROW = { image: '값이 보이는 이미지', pdf: '값이 보이는 PDF', both: '값이 보이는 이미지와 값이 보이는 PDF' };
const leaveOut = (/** @type {string} */ what, /** @type {string} */ dashboard) => `대시보드(${dashboard}) 설정 탭의 ${WHAT_ROW[what] ?? WHAT_ROW.both}에서 "빼고 보냄"을 고르세요`;

/**
 * Why an image's or PDF's metadata could not be cleaned. The dashboard has its own copy (src/dashboard/text-ko.js
 * UNCLEAN: test/i18n.test.ts checks they are the same).
 * @type {Record<import('../src/binmeta.ts').UncleanReason, string>}
 */
export const UNCLEAN = {
  'unknown-format': '정리할 수 없는 형식',
  malformed: '파일 구조를 해석하지 못함',
  encrypted: '암호화된 PDF',
  packed: 'PDF의 메타데이터가 압축된 객체 안에 있음',
  unsupported: 'PDF 메타데이터의 인코딩을 덮어쓸 수 없음',
};

/**
 * Why an image's or PDF's text could not be read.
 * @type {Record<import('../src/inspect.ts').InspectFailure, string>}
 */
const FAILED = {
  unavailable: 'OCR 검사기가 설치되지 않음',
  pending: '아직 검사 중',
  timeout: '시간 안에 끝나지 않음',
  'too-slow': '두 번 모두 시간 안에 끝나지 않음',
  crashed: 'OCR 검사기가 멈춤',
  'bad-request': '파일을 받지 못함',
  'unsupported-type': '읽을 수 없는 형식',
  unreadable: '파일을 열지 못함',
  'too-large': '너무 큰 이미지나 PDF',
  animated: '움직이는 이미지',
  encrypted: '암호화된 PDF',
  'too-many-pages': '쪽수가 너무 많은 PDF',
  attachment: '읽을 수 없는 첨부 파일이 든 PDF',
  'models-missing': 'OCR 모델이 없음',
  internal: 'OCR 검사기 오류',
};

/**
 * What happens next to a file that could not be read (src/mask.ts checkInspections): still being
 * read, read again with the next request, or blocking while it stays in the conversation.
 * @type {Record<'pending' | 'again' | 'stays', string>}
 */
const FAILED_NEXT = {
  pending: '검사는 계속하고 있어서, 잠시 뒤 다시 보내면 그 결과로 판단합니다.',
  again: '다음 요청에서 다시 검사합니다.',
  stays: STAYS,
};

/**
 * A config key as the topic of a sentence, with its particle (은 after a final consonant as read).
 * @param {string} key
 */
const topic = (key) => `"${key}"${['binaryCleanFail', 'inspectFail', 'requireRequestToken'].includes(key) ? '은' : '는'}`;

/**
 * An entry of the user's lists by its place (src/proxy.ts placeOf): in a shared file, or the n-th of
 * the user's own 마스킹할 단어 (dictionary) or 마스킹 예외 (allow), as the settings page counts.
 * @param {{ list: string, n: number, file?: string }} at
 */
const entry = (at) => (at.file ? `공용 파일 ${at.file}의 ${at.list} ${at.n}번째 항목` : `${at.list === 'dictionary' ? '마스킹할 단어' : '마스킹 예외'}의 ${at.n}번째 항목`);

/**
 * Where to fix a slow entry: the shared file, or the dashboard's 설정 tab.
 * @param {{ file?: string }} at
 * @param {string} dashboard the dashboard's command
 */
const fixEntry = (at, dashboard) => (at.file ? '그 파일을 고치세요' : `대시보드(${dashboard}) 설정 탭에서 그 항목을 고치거나 빼세요`);

/**
 * The install command, with where to run it when that is the TrustButMask folder.
 * @param {{ cmd: string, inRepo: boolean }} run
 */
export const installAt = (run) => (run.inRepo ? `TrustButMask 폴더에서 ${run.cmd}` : run.cmd);

const NOT_REQUIRED = '설정 파일에 "requireRequestToken": false를 넣고 TrustButMask를 다시 시작하면 토큰 없이도 받습니다';

/**
 * The upstream could not be reached, with the error's code when there is one.
 * @param {string | undefined} code
 */
const unreachable = (code) => `API 서버에 연결하지 못했습니다(${code ?? '원인 코드 없음'})`;

/**
 * Why values were forgotten one by one (src/proxy.ts apply), when not a kind forgotten whole (shown as its code).
 * @type {Record<string, string>}
 */
const FORGET_WHAT = { allowed: '마스킹 예외', unlisted: '뺀 항목', zero: '0만 있는 번호', unmask: '마스킹하지 않기' };

/**
 * A change a dashboard save made (src/settings.ts SettingChange), for the log.
 * @param {[string, any, any?]} c
 */
const changeOf = ([key, v, to]) => {
  if (key === 'dictionary' || key === 'domains' || key === 'allow') return `${key} ${v}→${to}`;
  if (key === 'binaryCleanFail' || key === 'inspectBinary' || key === 'inspectPdf') return `${key} ${v}`;
  if (key === 'skipKinds') return `skipKinds ${v.join(',') || '없음'}`;
  if (key === 'upstream') return v ? 'upstream 기본값으로' : 'upstream 바뀜';
  return `${key} ${v ? '켬' : '끔'}`;
};

/**
 * What a save changed, for the log: none when nothing did.
 * @param {[string, any, any?][]} changes
 */
const changesOf = (changes) => changes.map(changeOf).join(', ') || '바뀐 것 없음';

// A JudgeProblem's code (src/sandbox.ts) in words: the judge server's log and its setup.
/** @param {string} why */
const judgeWhy = (why, folder = '') => (why === 'sandbox' ? '샌드박스 도구가 없습니다' : why === 'platform' ? '샌드박스가 없는 시스템입니다' : why === 'socket' ? '소켓 경로가 너무 깁니다' : why === 'missing' ? '받은 파일이 없습니다' : why === 'wide' ? `판정 서버의 폴더(${folder})가 홈 폴더나 비밀이 든 폴더를 감쌉니다` : why);
/**
 * Why the OCR inspector (or the shadow-mode model, which runs the same way) cannot start
 * (src/sandbox.ts LaunchProblem). wide: the setup command naming another Python.
 * @param {{ why: string, platform?: string, folder?: string, tool?: string }} p
 * @param {string} wide
 */
const launchProblem = (p, wide) => {
  if (p.why === 'python') return 'OCR 검사기가 설치되지 않았습니다';
  if (p.why === 'platform') return `이 운영체제(${p.platform})에서는 OCR 검사기를 가둘 샌드박스가 없어 띄우지 않습니다`;
  if (p.why === 'wide') return `OCR 검사기의 Python이 있는 폴더(${p.folder})가 홈 폴더나 값 기억 파일·설정·키가 있는 폴더를 감싸, 샌드박스로 막을 수 없어 띄우지 않습니다. 다른 곳에 설치된 Python으로 다시 설치하세요(예: ${wide}, uv가 있으면 uv가 받아 옵니다)`;
  return p.tool === 'bwrap'
    ? 'OCR 검사기를 가둘 샌드박스(bubblewrap)가 없어 띄우지 않습니다. 배포판 패키지로 설치하세요(예: sudo apt install bubblewrap, sudo dnf install bubblewrap)'
    : `OCR 검사기를 가둘 샌드박스(${p.tool})가 없어 띄우지 않습니다`;
};

/**
 * The lists by the names the settings page shows them under.
 * @type {Record<string, string>}
 */
const LIST_NAMES = { dictionary: '마스킹할 단어', allow: '마스킹 예외', domains: '마스킹할 도메인' };

/**
 * A tally for the diagnostics summary, as it is given (the largest first, where that matters): none when empty.
 * @param {[string, number][]} pairs
 */
const tally = (pairs) => pairs.map(([k, n]) => `${k} ${n}`).join(', ') || '없음';

/** @type {Record<string, string>} */
const DIAG_INSPECT = { off: 'OCR 검사 안 함', strip: '값이 보이는 이미지는 빼고 보냄', block: '값이 보이는 이미지가 든 요청은 차단', redact: '값이 보이는 이미지는 그 자리만 덮어 보냄' };
/** @type {Record<string, string>} */
const IMAGE_DONE = { strip: '마스킹할 값이 보이는 이미지는 빼고 보내고', block: '마스킹할 값이 보이는 이미지가 든 요청은 차단하고', redact: '마스킹할 값이 보이는 이미지는 그 자리를 검게 덮어 보내고(덮을 수 없으면 빼고)' };
/** @type {Record<string, string>} */
const PDF_DONE = { strip: '그런 PDF는 빼고 보냅니다.', block: '그런 PDF가 든 요청은 차단합니다.' };
/** @type {Record<string, string>} */
const DIAG_PDF = { strip: '그런 PDF는 빼고 보냄', block: '그런 PDF가 든 요청은 차단' };
/** @type {Record<string, string>} */
const DIAG_INSPECT_FAIL = { send: '검사 못 하면 보냄', block: '검사 못 하면 차단' };
/** @type {Record<string, string>} */
const DIAG_FILES = { strip: '이미지·PDF 빼고 보냄', block: '이미지·PDF가 든 요청은 차단', send: '이미지·PDF 검사 없이 보냄', imageBlock: '이미지가 든 요청은 차단, PDF는 빼고 보냄', pdfBlock: 'PDF가 든 요청은 차단, 이미지는 빼고 보냄' };

/**
 * How images and PDFs go when allowed, for the diagnostics summary: the text check and its failure
 * rule (only when it runs), then the metadata cleanup's.
 * @param {{ inspectBinary?: string, inspectPdf?: string, inspectFail?: string, binaryCleanFail?: string }} s
 */
const binaryWay = (s) => {
  const mode = s.inspectBinary ?? 'off';
  const parts = [DIAG_INSPECT[mode] ?? mode];
  if (mode !== 'off') parts.push(DIAG_PDF[s.inspectPdf ?? 'strip'] ?? String(s.inspectPdf), DIAG_INSPECT_FAIL[s.inspectFail ?? 'block'] ?? String(s.inspectFail));
  parts.push(`정리 못 하면 ${s.binaryCleanFail ?? 'send'}`);
  return parts.join(', ');
};

/**
 * What an allow regex would let through, by the refusal's names (src/broad-allow.ts PROBES name)
 * that are key formats; the others are kinds (kindName).
 * @type {Record<string, string>}
 */
const KEY_FORMATS = { PASSWORD: '비밀번호', AWS_KEY: 'AWS 키', GITHUB_TOKEN: 'GitHub 토큰', SLACK_TOKEN: 'Slack 토큰', GOOGLE_KEY: 'Google API 키', JWT: 'JWT', HEX_KEY: '16진 API 키' };
const ALLOW_AFTER = '이대로면 그런 값을 마스킹하지 않고, 이미 기억한 값도 시작하거나 저장할 때 잊습니다(항목을 빼도 돌아오지 않습니다).';
const ALLOW_FIX = '마스킹하지 않을 값의 모양에만 맞게 좁히세요(앞에 고정 글자를 두거나 글자 수를 정하는 식으로). 값 하나는 정규식이 아닌 문자열 항목으로 넣으면 됩니다.';

const SLOW_REGEX = '정규식이 어떤 글에서는 아주 느려집니다(글이 길어질수록 시간이 길이보다 훨씬 빨리 늘어남). 이대로면 긴 글 하나에 TrustButMask가 오래 멈춥니다.';
/** @type {Record<string, string>} */
const SLOW_FIX = {
  dictionary:
    '반복(+·*) 안에 다시 반복을 두지 마세요. 앞에 고정 글자가 없는 \\w+·.*·[…]+는 모든 자리에서 끝까지 읽으므로 {1,64}처럼 길이 상한을 두거나, 고정 글자나 \\b·(?<![…]) 같은 시작 경계를 앞에 두세요. 이메일·호스트 이름은 마스킹할 도메인(domains)에 넣어도 됩니다.',
  allow: '반복(+·*) 안에 다시 반복을 두지 마세요.',
};

/**
 * Where the vault key is kept (src/keystore.ts), by kind; the path or item follows.
 * @type {Record<string, string>}
 */
const KEY_PLACES = { file: '키 파일', keychain: '키체인 항목', secret: 'Secret Service 항목', dpapi: 'DPAPI 키 파일' };

const KEEP_OPEN = '데스크톱 앱만 켜 두면 WSL이 꺼질 수 있으니 WSL 터미널을 하나 열어 두세요';
const SERVICE_NONE = '등록된 것 없음';

/**
 * What happens when the folder or the Node an install named is gone (scripts/launcher.mjs goneLines).
 * @param {string} what
 */
const goneEffect = (what) => `${what}를 쓰는 훅(자리표시자 잔존 검사 포함)이 돌지 않고, 상시 실행도 ${what}를 썼다면 TrustButMask가 꺼졌거나 다음에 시작할 때 시작하지 못해 요청이 실패합니다.`;
/** @param {string} records */
const goneAgain = (records) => `설치할 때 붙인 옵션·환경변수는 ${records}에 있습니다.`;

/** install.mjs: what the proxy does to a request without the request token (src/request-token.ts). */
const REFUSED = ' 이대로는 TrustButMask가 Claude Code의 요청을 차단합니다.';
/**
 * install.mjs readSettings: what each settings key it edits must be.
 * @type {Record<string, string>}
 */
const SETTINGS_SHAPES = {
  hooks: 'hooks는 객체여야 합니다',
  'hooks.PreToolUse': 'hooks.PreToolUse는 배열이어야 합니다',
  'hooks.SessionStart': 'hooks.SessionStart는 배열이어야 합니다',
  'hooks.UserPromptSubmit': 'hooks.UserPromptSubmit는 배열이어야 합니다',
  env: 'env는 객체여야 합니다',
  'env.ANTHROPIC_BASE_URL': 'env.ANTHROPIC_BASE_URL은 문자열이어야 합니다',
  'env.ANTHROPIC_CUSTOM_HEADERS': 'env.ANTHROPIC_CUSTOM_HEADERS는 문자열(한 줄에 헤더 하나)이어야 합니다',
  permissions: 'permissions는 객체여야 합니다',
  'permissions.deny': 'permissions.deny는 배열이어야 합니다',
};
/**
 * install.mjs: Linux with no secret-tool where the proxy looks for it (shellOnly: in this shell, not
 * on the service's PATH), and what to do (doc: docs/operations.md under ~).
 * @param {boolean} shellOnly
 */
const keyToolWhere = (shellOnly) => (shellOnly ? 'secret-tool이 이 셸에는 있지만 서비스가 찾는 곳(/usr/bin 등)에는 없어' : 'secret-tool 명령이 없어');
/** @param {string} doc */
const keyToolFix = (doc) =>
  `데스크톱에 로그인해 쓰는 컴퓨터면 libsecret-tools 패키지(Debian·Ubuntu는 sudo apt install libsecret-tools)와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 TrustButMask를 다시 시작하세요. 서버나 SSH로만 쓰는 컴퓨터면 키링을 쓸 수 없으니 ${doc} "키 보관 위치"대로 키를 파일에 두세요.`;
/** install.mjs: claude.ai connectors left on, said before what to do about it. */
const CONNECTORS_ON = 'claude.ai 커넥터(Google Drive 등)가 켜져 있습니다. 커넥터 결과는 TrustButMask가 마스킹하기 전에 원문 그대로 Anthropic의 중계를 지납니다.';

/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // a kind that can be left unprotected, by its switch's name; one not known here as its code
  'kind.skipName': (kind) => kindName(kind),

  // hooks/session-status.mjs: the line at session start (doc: docs/operations.md's full path)
  'status.provider': (name, envVar, doc) => `🔴 TrustButMask: 이 세션은 프록시를 거치지 않고 ${name}에 바로 보냅니다(${envVar} 켜짐). TrustButMask는 Anthropic API로 직접 보내는 설정만 지원합니다(${doc})`,
  'status.noBaseUrl': '🔴 TrustButMask: ANTHROPIC_BASE_URL이 없어 이 세션은 프록시를 거치지 않습니다',
  'status.notLocal': '🔴 TrustButMask: ANTHROPIC_BASE_URL이 이 컴퓨터의 프록시가 아니어서 이 세션은 프록시를 거치지 않습니다',
  'status.proxyVar': (via, host, doc) => `🔴 TrustButMask: 환경변수 ${via} 때문에 Claude Code가 마스킹하기 전 요청과 로그인 정보를 그 프록시로 평문으로 보냅니다. NO_PROXY에 ${host} 항목을 더하고(settings.json의 env에 NO_PROXY가 있으면 그 값에) Claude Code를 다시 시작하세요(${doc} "세션 시작 상태 훅")`,
  'status.down': (host) => `🟡 TrustButMask: 응답하지 않습니다 (${host}). 이대로는 요청이 모두 실패합니다. 서비스 상태를 확인하세요(docs/guide.md "막혔을 때")`,
  'status.unexpected': (host, status) => `🔴 TrustButMask: ${host}의 응답이 예상과 다릅니다(HTTP ${status}). TrustButMask가 아닌 프로그램이면 요청이 보호 없이 나갈 수 있습니다. TrustButMask를 업데이트했다면 다시 시작하세요(docs/operations.md)`,
  'status.moved': (port, doc) => `\n⚠️ TrustButMask는 127.0.0.1:${port}에서 응답합니다. 기본 포트가 바뀐 업데이트 뒤라면 TrustButMask 폴더에서 설치 스크립트를 설치할 때 붙인 옵션·환경변수 그대로 다시 실행하세요(${doc} "업데이트")`,
  'status.protected': (host) => `🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (${host})`,
  'status.restart': (doc) => `\n⚠️ 업데이트한 코드가 아직 적용되지 않았습니다. TrustButMask를 다시 시작하세요(${doc} "TrustButMask 다시 시작·멈추기")`,
  'status.inspector.unavailable': (files, run) => `\n⚠️ OCR 검사기가 설치되지 않아 ${FILES[files]}. ${place(run)}을 실행하세요`,
  'status.inspector.modelsMissing': (files, run) => `\n⚠️ OCR 모델이 없어 ${FILES[files]}. ${place(run)}을 다시 실행하세요`,
  'status.keystore.secretTool': (doc) => `\n⚠️ 키 저장소 명령(secret-tool)이 없어 ${MEMORY_ONLY}. 데스크톱에 로그인해 쓰면 libsecret-tools 패키지와 키링(GNOME Keyring·KWallet)을 갖춘 뒤 TrustButMask를 다시 시작하세요. 서버·SSH면 키를 파일에 두세요: ${doc} "키 보관 위치"`,
  'status.keystore.none': (doc) => `\n⚠️ 키 저장소가 없어 ${MEMORY_ONLY}. 키를 파일에 두거나 이 알림을 끄는 법: ${doc} "키 보관 위치"`,
  'status.skip': (names) => `\n⚠️ 보호하지 않는 유형: ${names.join(', ')}. 이 유형의 값은 실제 값으로 보냅니다. 다시 보호하려면 대시보드 설정 탭의 보호할 유형에서 켜세요`,
  'status.off': (run) => `⚪ TrustButMask 연결 끊김: 이 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다. 다시 연결하려면 대시보드의 관리 탭이나 ${place(run)}`,
  'status.offResumed': '\n⚠️ 이어 연 대화라 지난 내용도 보호 없이 나갑니다. TrustButMask를 거쳐 이어 가려면 메시지를 보내기 전에 다시 연결하세요. 연결하면 이 세션에도 바로 적용됩니다',

  // hooks/notice.mjs: secrets that went out before they were remembered
  'notice.exposedAtStart': (count, run) => `\n⚠️ Anthropic에 노출된 비밀이 ${count}개 있습니다. 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,
  'notice.exposedListed': (count, run) => `⚠️ TrustButMask: Anthropic에 노출된 비밀이 ${count}개 있습니다. 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,
  'notice.exposedSince': (count, run) => `⚠️ TrustButMask: Anthropic에 노출된 비밀을 새로 찾았습니다(모두 ${count}개). 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,

  // src/mask.ts: why a request was blocked, shown in Claude Code (dashboard: the dashboard's command)
  'block.systemShape': '요청의 system이 문자열도 배열도 아니어서 차단했습니다. 요청을 보낸 프로그램(클라이언트)의 문제입니다.',
  'block.binaryOff': (dashboard) => `이미지·PDF를 보내지 않도록 설정되어 있어 요청을 차단했습니다. ${REMOVE}, 대시보드(${dashboard}) 설정 탭의 이미지·PDF에서 보내는 쪽을 고르세요. 이미지가 대화에 남아 있는 동안은 다음 요청도 차단됩니다.`,
  'block.valueTooLong': '마스킹할 값 하나가 너무 깁니다. 마스킹할 수 없어 요청을 차단했습니다. 그 글을 대화에서 빼세요(/rewind 또는 /clear).',
  'block.tooManyValues': (dashboard) => `마스킹할 값이 기억한 값과 합쳐 너무 많습니다. 마스킹할 수 없어 요청을 차단했습니다. 값이 아주 많이 든 글을 읽었다면 대화에서 빼세요(/rewind 또는 /clear). 아니면 대시보드(${dashboard})에서 기억한 값을 잊으세요(관리 탭의 기억한 값에서 유형별로 또는 모두).`,
  'block.tooManyEscapes': '한 문자열에 따로 떨어진 인코딩(%XX, &…;, 전각 글자, 보이지 않는 글자, 터미널 색 코드 등)이 너무 많습니다. 다 검사할 수 없어 요청을 차단했습니다. 그런 큰 파일·출력을 대화에서 빼세요(/rewind 또는 /clear).',
  'block.egress': '보내기 직전 최종 검사에서 마스킹되지 않은 값이 나와 요청을 차단했습니다. TrustButMask 버그이니 대시보드 관리 탭의 진단 요약을 복사해 알려 주세요(값은 남지 않습니다). 요약에 최종 검사 진단이 없거나 대시보드를 열 수 없으면 TrustButMask 로그에서 이 시각의 [block] 줄을 [diag: …]까지 알려 주세요.',
  'block.unclean': (/** @type {import('../src/binmeta.ts').UncleanReason} */ reason) => `이미지·PDF의 메타데이터를 정리하지 못해 요청을 차단했습니다(${UNCLEAN[reason]}). ${REMOVE}, 설정 파일의 "binaryCleanFail"을 "send"로 바꾸세요. ${STAYS}`,
  // kinds: the kinds found, as codes (named here as the dashboard names them); what: the files refused
  // (src/mask.ts RefusedWhat); dashboard: its command.
  // Refused only under "요청을 차단함": the row's "빼고 보냄" lets out nothing more.
  'block.fileValues': (/** @type {string[]} */ kinds, /** @type {string} */ what, /** @type {string} */ dashboard) => {
    const file = WHAT_FILE[what] ?? WHAT_FILE.both;
    // Only images are taken again: not offered once a PDF is among the refused.
    const retake = what === 'image' ? ', 값이 보이지 않게 다시 찍어 보내거나' : '';
    return `${file} 속 글자에서 마스킹할 값(${kinds.map(kindName).join(', ')})이 보여 요청을 차단했습니다. ${file} 안의 글자는 자리표시자로 바꿀 수 없습니다. ${REMOVE}${retake}, ${leaveOut(what, dashboard)}. ${STAYS}`;
  },
  // failed: why (FAILED), next: FAILED_NEXT, setup: the OCR inspector's setup command, what and dashboard
  // as block.fileValues. Not set up: on by default, so this is what a user who never set it up meets first.
  'block.inspectFailed': (/** @type {import('../src/inspect.ts').InspectFailure} */ failed, /** @type {keyof typeof FAILED_NEXT} */ next, /** @type {string} */ setup, /** @type {string} */ what, /** @type {string} */ dashboard) => {
    const why = failed === 'models-missing' ? `${FAILED[failed]}. ${setup}을 다시 실행하세요` : FAILED[failed];
    // Leaving out first: it lets out nothing more; sending unchecked last. Still being read: waiting is
    // the fix (as the dashboard's reason.stillReadingFix), no setting to change.
    const fix = next === 'pending' ? ''
      : failed === 'unavailable'
        // Both keys, as server.inspector.unavailable and the dashboard's reason.noInspectorFix: "off"
        // alone turns allowBinary's default off too, and every image and PDF is refused then.
        ? `${setup}으로 OCR 검사기를 설치하거나, 검사 없이 보내려면 설정 파일에 "inspectBinary": "off"와 "allowBinary": true를 넣으세요. `
        : `${REMOVE}, ${leaveOut(what, dashboard)}(검사 없이 보내려면 설정 파일의 "inspectFail"을 "send"로 바꾸세요). `;
    return `${WHAT_FILE[what] ?? WHAT_FILE.both} 속 글자를 검사하지 못해 요청을 차단했습니다(${why}). ${fix}${FAILED_NEXT[next]}`;
  },
  'block.withheldPlace': '빼고 보내야 할 이미지·PDF가 바꿀 수 없는 자리에 있어 요청을 차단했습니다. 대화에서 빼세요(/rewind 또는 /clear).',

  // src/config.ts: what is wrong in the config file, after "<file>: " (a shared file's: "include <path>: "),
  // or in TRUSTBUTMASK_PORT (alone). On the dashboard it comes without the file, and a text that starts
  // with "dictionary", "allow" or "domains" (quoted or not) gets the list's screen name in its place
  // (src/settings.ts onScreen): keep those keys first. key: a key's name, quoted here; keys, kind,
  // value: as written in JSON, quoted already; allowed: names, unquoted
  'config.notObject': 'JSON 객체여야 합니다.',
  'config.unknownKeys': (keys, allowed) => `모르는 키입니다: ${keys.join(', ')}(쓸 수 있는 키: ${allowed.join(', ')}).`,
  'config.port': '"port"는 1~65535 사이의 정수여야 합니다.',
  'config.upstream': '"upstream"은 문자열이어야 합니다.',
  'config.boolean': (key) => `${topic(key)} true나 false여야 합니다.`,
  'config.sendOrBlock': (key) => `${topic(key)} "send"나 "block"이어야 합니다.`,
  'config.inspectBinary': '"inspectBinary"는 "off", "strip", "block", "redact" 중 하나여야 합니다.',
  'config.inspectPdf': '"inspectPdf"는 "strip"이나 "block"이어야 합니다.',
  'config.notArray': (key) => `"${key}"에는 배열을 써야 합니다.`,
  'config.skipKinds': (kind, allowed) => `"skipKinds"에 넣을 수 없는 유형입니다: ${kind}(넣을 수 있는 유형: ${allowed.join(', ')}).`,
  'config.domainsItems': '"domains"의 항목은 문자열이어야 합니다.',
  'config.notPath': (key, value) => `"${key}"의 항목은 / 또는 ~/로 시작하는 경로여야 합니다: ${value}.`,
  'config.teamKeys': (keys) => `공용 파일에는 dictionary·domains·allow만 둘 수 있습니다: ${keys.join(', ')}.`,
  'config.envPort': (value) => `TRUSTBUTMASK_PORT가 잘못됐습니다(${value}). 1~65535 사이의 정수여야 합니다.`,

  // src/server.ts: the server's log, after its tag ([fatal], [warn], …), and the error a request gets.
  // server.renumber is src/proxy.ts's too. reason: an error's message (Node's, in English, or src/keystore.ts's)
  'server.noArgs': 'npm start는 옵션을 받지 않습니다. 포트 등은 설정 파일이나 환경변수로 정하세요(docs/configuration.md).',
  // where: the key's place (src/keystore.ts keyLocation). The files to delete follow, one per line
  'server.keyOpen': (reason, where) => `값 기억 파일의 키를 열지 못했습니다: ${reason}\n키를 되살리세요: ${where}\n처음부터 다시 시작하려면 아래 파일을 지우세요(기억한 값은 잊힙니다).`,
  'server.keyRead': (reason) => `키 저장소에서 키를 읽지 못했습니다: ${reason}\n잠금을 풀고 다시 시작하세요.\n값을 기억하지 않고 돌리려면 설정하세요: TRUSTBUTMASK_VAULT=memory`,
  'server.noKeyStore': (reason) => `키 저장소가 없습니다(${reason}). 기억한 값은 다시 시작하면 사라집니다.\n키를 값 기억 파일 옆의 파일에 두려면(보호가 약함): TRUSTBUTMASK_VAULT=file\n이 경고를 끄려면: TRUSTBUTMASK_VAULT=memory`,
  'server.keyInFile': (where) => `값 기억 파일의 키가 파일에 있습니다. 그 폴더를 읽을 수 있는 사람은 누구나 값 기억 파일을 풀 수 있습니다.\n위치: ${where}`,
  'server.vaultOpen': (path) => `값 기억 파일을 풀지 못했습니다: ${path}\n처음부터 다시 시작하려면 이 파일을 지우세요(기억한 값은 잊힙니다).`,
  'server.dashboardToken': (reason) => `대시보드 토큰을 쓰지 못해 대시보드를 끕니다: ${reason}`,
  // required: the token is required (config "requireRequestToken"), so every request is refused
  'server.requestToken': (reason, required) => `요청 토큰 파일을 쓰지 못했습니다: ${reason}${required ? '\n토큰을 요구하므로 Claude Code의 요청을 모두 차단합니다. 폴더 권한·디스크 공간을 확인하고 TrustButMask를 다시 시작하세요.' : ''}`,
  'server.ipRanges': '설정의 ipRanges는 더 이상 쓰지 않습니다. 특정 기기를 가리키지 않는 주소(0.0.0.0, 루프백, 브로드캐스트 등)를 빼고 모든 IP를 마스킹합니다. 설정에서 빼세요.',
  'server.allowLookaround': (pattern) => `allow 정규식 ${pattern}이(가) 값 바깥을 봅니다(맨 앞의 lookbehind나 맨 끝의 lookahead). 값 자체만 검사하므로 그 부분은 쓸모가 없습니다.`,
  'server.renumber': (reason) => `번호 세대를 저장하지 못했습니다: ${reason}`,
  'server.activityRemove': (reason) => `요청 기록을 지우지 못했습니다: ${reason}`,
  'server.inspector.ready': 'OCR 검사 준비됨',
  'server.inspector.modelsMissing': (setup) => `OCR 모델이 없습니다.\n다시 실행하세요(TrustButMask는 다시 시작하지 않아도 됩니다): ${setup}`,
  // files: what happens to images and PDFs meanwhile (FILES)
  'server.inspector.unavailable': (files, setup) => `OCR 검사기가 설치되지 않아 ${FILES[files]}.\n설치하려면(TrustButMask는 다시 시작하지 않아도 됩니다): ${setup}\n검사 없이 보내려면 설정에 넣으세요: "inspectBinary": "off", "allowBinary": true`,
  // reason: the inspector's state as a code (crashed, timeout, …), not a sentence
  'server.inspector.notReady': (reason) => `OCR 검사기가 준비되지 않았습니다(${reason}).\n위의 [inspector] 줄을 확인하세요. 다음 파일이 오면 다시 시작합니다.`,
  'server.shadow.fileRemove': (code) => `AI 관찰 모드 후보 파일을 지우지 못했습니다: ${code}`,
  'server.shadow.noModel': (setup) => `AI 관찰 모드를 켰지만 탐지 모델이 설치되지 않았습니다. 설치하세요(그다음 TrustButMask를 다시 시작하지 않아도 됩니다): ${setup}`,
  // second: the second model (secrets, internal numbers) is set up. kept: candidates are saved encrypted
  'server.shadow.on': (second, kept) => `AI 관찰 모드를 켭니다. 보낸 글에서 ${second ? `${FIRST_MODEL}과 ${SECOND_MODEL}로` : `${FIRST_MODEL}으로`} 보이는 값을 찾아 대시보드 통계 탭에 보입니다. 후보는 ${kept ? '암호화해 값 기억 파일 옆에 둡니다' : '메모리에만 있습니다'}.`,
  'server.shadow.noSecond': (setup) => `${SECOND_MODEL}를 찾는 두 번째 탐지 모델은 설치되지 않아 쓰지 않습니다. 쓰려면 설치한 뒤 대시보드에서 AI 관찰 모드를 껐다 켜거나 TrustButMask를 다시 시작하세요: ${setup}`,
  'server.heldRemove': (code) => `제외한 파일 목록의 기록 파일을 지우지 못했습니다: ${code}`,
  'server.streamEnded': (code) => `응답 스트림이 중간에 끝났습니다(${code}).`,
  // the error Claude Code shows, after "[TrustButMask] "
  'server.internalError': '내부 오류가 났습니다. TrustButMask 로그의 [error] 줄을 확인하세요.',
  // fromEnv: the port came from TRUSTBUTMASK_PORT. recorded: the rerun command below carries the
  // install's options. The command follows on the next line.
  'server.portBusy': (port, fromEnv, recorded) => {
    const flags = recorded ? '' : ' 설치할 때 붙인 옵션이 있으면 그대로 붙이세요.';
    const change = fromEnv
      ? `그것을 멈추세요. 다른 포트를 쓰려면 아래 명령 앞에 TRUSTBUTMASK_PORT=<다른 포트>를 붙여 설치 스크립트를 다시 실행하세요.${flags}`
      : `그것을 멈추거나 설정의 "port"를 다른 값으로 바꾸세요.\n포트를 바꿨다면 Claude Code가 새 포트를 쓰도록 아래 명령으로 설치 스크립트를 다시 실행하세요.${flags}`;
    return `127.0.0.1의 ${port} 포트를 이미 쓰고 있습니다. 다른 TrustButMask(또는 다른 프로그램)가 돌고 있습니다.\n${change}`;
  },
  'server.listenFailed': (port, reason) => `127.0.0.1:${port}에서 연결을 받지 못했습니다: ${reason}`,
  'server.error': (reason) => `서버 오류: ${reason}`,
  // remembered: the count of remembered values, undefined when they are kept in memory only;
  // connect: the command line to connect without installing
  'server.started': (port, remembered, dashboard, connect) =>
    `TrustButMask 시작함: http://127.0.0.1:${port} (기억한 값: ${remembered === undefined ? '메모리에만 기억' : `${remembered}개`})\n` +
    `대시보드: ${dashboard}\n` +
    `설치하지 않고 연결할 때만: ${connect}`,
  // note: hooks/i18n.mjs languageNote (both languages)
  'server.language': (note) => `언어: ${note}`,

  // src/proxy.ts: what a request gets back when it failed, shown in Claude Code (clientGone: to a client
  // already gone, seen by no one). reason: the error's message (Node's, in English), code: its code
  // (ECONNRESET, …) or undefined
  'reply.unreachable': (reason, code) => `API 서버에 연결하지 못했습니다: ${reason}${code ? ` (${code})` : ''}. 잠깐 끊긴 것이면 Claude Code가 다시 보냅니다. 계속되면 인터넷 연결·VPN과 대시보드 관리 탭의 API 주소(upstream)를 확인하세요.`,
  'reply.clientGone': '클라이언트가 연결을 끊었습니다.',
  'reply.restoreFailed': (reason) => `응답의 자리표시자를 원래 값으로 되돌리지 못했습니다: ${reason}`,
  'reply.contentType': (type) => `API 응답 형식이 예상과 다릅니다(content-type: ${type}).`,

  // src/proxy.ts: why a request was refused, shown in Claude Code. at: the slow entry (entry),
  // dashboard: the dashboard's command
  'block.slowDictionary': (at, dashboard) => `${entry(at)}(정규식)이 이 요청의 글에서 너무 느려 요청을 차단했습니다. ${fixEntry(at, dashboard)}. 고치기 전에는 그 글이 대화에 남아 있는 동안 요청마다 차단됩니다.`,
  'block.slowAllow': (at, dashboard) => `${entry(at)}(정규식)이 너무 느려 이번 요청을 차단했습니다. 그 항목은 이제 건너뛰고 그 예외에 해당하는 값도 마스킹하니 다시 보내면 됩니다. ${fixEntry(at, dashboard)}.`,
  'block.slowRule': (rule) => `기본 탐지 규칙(${rule})이 이 요청의 글에서 너무 느려 요청을 차단했습니다. 그 글을 대화에서 빼세요(/rewind 또는 /clear). TrustButMask의 문제이니 글 내용은 빼고 저장소의 이슈로 알려 주세요.`,
  'block.slowText': '요청의 글이 많아 마스킹할 값을 찾는 데 너무 오래 걸려 요청을 차단했습니다. 큰 파일·출력을 대화에서 빼세요(/rewind 또는 /clear).',
  // header: the token's header name, install: the install command (installAt), connect: the connect command
  'block.tokenMissing': (header, install, connect) => `요청 토큰(${header} 헤더)이 없어 요청을 차단했습니다. Claude Code면 설치를 다시 실행하세요(${installAt(install)}, 설치할 때 붙인 옵션 그대로). 설치가 settings.json에 토큰을 넣으면 다음 요청부터 실립니다. 프록시 연결을 끊어 둔 상태라면 다시 연결하세요(${connect}). Claude 데스크톱 앱이면 연결 설정의 사용자 지정 추론 헤더에 요청 토큰을 넣으세요(사용 설명서의 Cowork 절). ${NOT_REQUIRED}.`,
  'block.tokenWrong': (header, install) => `요청 토큰(${header} 헤더)이 맞지 않아 요청을 차단했습니다. 설치를 다시 실행하세요(${installAt(install)}, 설치할 때 붙인 옵션 그대로). TrustButMask를 직접 띄웠다면 다시 시작하세요. 셸이나 직접 넣은 설정의 토큰 줄이면 그 값을, Claude 데스크톱 앱이면 연결 설정의 사용자 지정 추론 헤더 값을 지금 토큰으로 바꾸세요.`,
  'block.tokenUnavailable': `요청 토큰 파일을 만들지 못해 요청을 차단했습니다. TrustButMask 로그의 [warn] 줄에서 원인을 확인해 고친 뒤 TrustButMask를 다시 시작하세요(토큰은 시작할 때 읽습니다). ${NOT_REQUIRED}.`,
  'block.browser': '브라우저에서 온 요청은 받지 않습니다.',
  'block.notAccepted': (method, path) => `받지 않는 요청입니다(${method} ${path}).`,
  'block.notJson': '요청 본문이 JSON이 아닙니다. 요청을 보낸 프로그램(클라이언트)의 문제입니다.',
  'block.maskError': (reason) => `마스킹하는 중 내부 오류가 나서 요청을 차단했습니다(${reason}).`,
  'block.vaultSave': (code) => `값 기억 파일을 저장하지 못해 요청을 차단했습니다${code ? `(${code})` : ''}. 디스크 공간과 폴더 권한을 확인하세요. 저장되면 다음 요청부터 다시 보냅니다. 자세한 이유는 TrustButMask 로그에 있습니다.`,

  // src/proxy.ts: the dashboard's 설정 tab, when a save or 마스킹하지 않기 is refused or half done
  // at: the slow entry (entry) or undefined, rule: the slow built-in rule or undefined
  'settings.slow': (at, rule) => {
    const what = at ? `${entry(at)}(정규식)이 너무 느려` : rule !== undefined ? `기본 탐지 규칙(${rule})이 너무 느려` : '마스킹할 값을 찾는 데 너무 오래 걸려';
    return `${what} 적용하지 못했습니다. 마스킹할 단어·마스킹 예외의 정규식 항목 중 아주 느린 것이 있으면 고치거나 빼세요.`;
  },
  'settings.inspectOff': '설정 파일에서 OCR 검사를 꺼 두어("inspectBinary": "off") 대시보드에서는 이미지·PDF를 보내는 쪽으로 바꿀 수 없습니다.',
  // why: start (the OCR check was off at startup), off (turning it off), redact (no painter to cover with)
  'settings.inspectRestart': (why) => (why === 'start'
    ? 'TrustButMask가 OCR 검사를 끈 채("off") 시작해서 대시보드에서는 검사 방식을 바꿀 수 없습니다. 설정 파일에서 고치고 TrustButMask를 다시 시작하세요.'
    : why === 'off'
      ? 'OCR 검사 끄기("off")는 대시보드에서 할 수 없습니다. 설정 파일에서 고치고 TrustButMask를 다시 시작하세요.'
      : '덮어 보내기("redact")를 쓸 수 없는 상태로 시작해서 대시보드에서는 고를 수 없습니다. TrustButMask를 다시 시작하세요.'),
  'settings.inspectChecking': 'OCR 검사기를 아직 확인하는 중입니다. 잠시 뒤 다시 해 보세요.',
  'settings.inspectFailed': 'OCR 검사기를 띄우지 못해 이미지·PDF를 보낼 수 없습니다. TrustButMask 로그의 [inspector] 줄을 확인하세요.',
  'settings.inspectMissing': (modelsMissing, setup) => `OCR 검사기가 ${modelsMissing ? 'OCR 모델 없이 설치되어' : '설치되지 않아'} 이미지·PDF를 보낼 수 없습니다. 터미널에서 ${setup}을 실행하세요.`,
  'settings.shadowMissing': (setup) => `AI 관찰 모드의 탐지 모델이 설치되지 않아 켤 수 없습니다. 터미널에서 ${setup}을 실행하세요.`,
  'settings.twinsFailed': '인코딩한 채로 기억한 비밀번호의 푼 모양을 기억하지 못했습니다. 값 기억 파일에 쓰지 못했습니다(로그 참고). 다시 저장하면 다시 시도합니다.',
  'settings.allowedFailed': '마스킹 예외에 해당하는 기억한 값을 잊지 못해 계속 마스킹합니다. 값 기억 파일에 쓰지 못했습니다(로그 참고).',
  'settings.machineFailed': '이 컴퓨터의 사용자명·PC 이름·git 이름을 기억하지 못해 마스킹하지 않습니다. 값 기억 파일에 쓰지 못했습니다(로그 참고). 다시 저장하면 다시 시도합니다.',
  'settings.allowedUnsure': '마스킹 예외를 판정하는 데 너무 오래 걸려 일부 기억한 값은 잊지 않고 계속 마스킹합니다. 마스킹 예외의 정규식 항목 중 아주 느린 것이 있으면 고치세요(로그 참고).',
  'settings.unlistedUnsure': '뺀 단어·도메인으로 기억한 값 중 일부는 판정하는 데 너무 오래 걸려 잊지 않고 계속 마스킹합니다. 마스킹한 값에서 그 값의 마스킹하지 않기를 누르세요.',
  'settings.unlistedFailed': '뺀 단어·도메인으로 기억한 값을 잊지 못해 계속 마스킹합니다. 값 기억 파일에 쓰지 못했습니다(로그 참고). 다시 저장해도 다시 시도하지 않으니 마스킹한 값에서 그 값의 마스킹하지 않기를 누르세요.',
  'settings.literalAllow': '자리표시자 모양 글자는 마스킹 예외에 넣을 수 없습니다.',
  'settings.overlap': '두 값이 겹쳐 하나로 마스킹한 값이라 마스킹하지 않기를 바로 적용할 수 없습니다. 겹친 값을 먼저 하나씩 마스킹하지 않기로 고른 뒤 이 값을 다시 고르세요.',

  // src/proxy.ts: the server's log, after its tag ([warn], [forget], …)
  'proxy.dumpFailed': (reason) => `덤프를 쓰지 못했습니다: ${reason}`,
  'proxy.forgetStats': (reason) => `잊은 뒤 통계를 저장하지 못했습니다: ${reason}`,
  // what: a kind forgotten whole, or why values were (FORGET_WHAT)
  'proxy.forgot': (what, values, hits) => `${Object.hasOwn(FORGET_WHAT, what) ? FORGET_WHAT[what] : what}: 값 ${values}개, 통계 자리표시자 ${hits}개`,
  'proxy.forgotAll': (values) => `전부: 값 ${values}개`,
  'proxy.slowAllowSkipped': (at) => `${entry(at)}(정규식)이 너무 느려 건너뜁니다. 그 예외에 해당하는 값도 마스킹합니다. 설정에서 그 항목을 고치세요(설정을 저장하거나 다시 시작하면 다시 씁니다).`,
  'proxy.shadowPrune': (reason) => `AI 관찰 모드 후보를 정리하지 못했습니다: ${reason}`,
  'proxy.shadowForget': (reason) => `AI 관찰 모드 후보를 잊지 못했습니다: ${reason}`,
  'proxy.shadowMasked': (/** @type {(typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND)[keyof typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND]} */ kind) => `후보 하나를 기억한 값(${KIND_NAMES[kind]})으로 옮겼습니다.`,
  'proxy.shadowSet': (on, reason) => `AI 관찰 모드를 ${on ? '켜지' : '끄지'} 못했습니다: ${reason}`,
  'proxy.shadowFeed': (reason) => `보낸 글을 넘기지 못했습니다: ${reason}`,
  'proxy.promptsFeed': (reason) => `직접 쓴 프롬프트를 넘기지 못했습니다: ${reason}`,
  'proxy.forgetAllowedFailed': (reason) => `마스킹 예외에 해당하는 기억한 값을 잊지 못했습니다: ${reason}`,
  'proxy.forgetUnlistedFailed': (reason) => `뺀 항목으로 기억한 값을 잊지 못했습니다: ${reason}`,
  'proxy.statsSave': (reason) => `통계를 저장하지 못했습니다: ${reason}`,
  'proxy.learnNoRoom': (count) => `파일에서 가져올 값 ${count}개가 기억한 값과 합쳐 100만 자를 넘어 아무것도 기억하지 않았습니다. 파일에서 가져오기에서 읽을 파일을 줄이거나 대시보드에서 기억한 값을 잊으세요.`,
  'proxy.learnFailed': (reason) => `파일에서 가져오지 못해 아무것도 기억하지 않았습니다: ${reason}`,
  'proxy.learnedMachine': (count) => `이 컴퓨터: 이름 ${count}개`,
  'proxy.machineNoRoom': '기억한 값과 합쳐 100만 자를 넘어 이 컴퓨터의 이름을 마스킹할 수 없습니다. 그 이름이 든 요청은 차단하니 대시보드에서 기억한 값을 잊으세요.',
  'proxy.machineFailed': (reason) => `이 컴퓨터의 이름을 기억하지 못했습니다: ${reason}`,
  'proxy.twinsNoRoom': (count) => `인코딩을 푼 모양 ${count}개가 기억한 값과 합쳐 100만 자를 넘어 기억하지 않았습니다. 대시보드에서 기억한 값을 잊으세요.`,
  'proxy.learnedTwins': (count) => `인코딩을 푼 모양: ${count}개`,
  'proxy.twinsFailed': (reason) => `인코딩을 푼 모양을 기억하지 못했습니다: ${reason}`,
  'proxy.allowUnsure': '마스킹 예외를 판정하는 데 너무 오래 걸려 일부 기억한 값은 판정하지 못하고 계속 마스킹합니다.',
  'proxy.zeroFailed': (reason) => `0만 있는 번호를 잊지 못했습니다: ${reason}`,
  // state: missing, wrong or unavailable (no token file); message: the whole text the request got back
  // (block.token*), set after this one where the language puts the next sentence
  'proxy.tokenRefused': (state, message) => `요청 토큰이 ${state === 'missing' ? '없는' : state === 'wrong' ? '맞지 않는' : '확인할 수 없는'} 요청을 차단했습니다(이번 실행에서 처음 한 번만 적습니다). ${message}`,
  'proxy.tokenLetThrough': (state, cowork) => `요청 토큰이 ${state === 'missing' ? '없는' : '맞지 않는'} 요청(${cowork ? 'Cowork' : 'Cowork 아님'}): 설정의 "requireRequestToken"이 false라 받습니다. 이번 실행에서 처음 한 번만 적습니다.`,
  'proxy.newShapes': (shapes) => `처음 보는 요청 형식: ${shapes.join(', ')} (Claude Code나 API가 바뀌었을 수 있습니다. 마스킹은 그대로 합니다)`,
  // changes: what the save changed (src/settings.ts describeChange, worded by changesOf); team: the
  // shared files' counts before and after, when their entries changed
  'proxy.saved': (changes, team) => `대시보드에서 저장함: ${changesOf(changes)}${team ? `, 공용 파일 ${team[0]}→${team[1]}개(항목 바뀜)` : ''}`,
  'proxy.switched': (on, state) => `프록시 연결 ${on ? '연결' : '끊음'} (${state})`,
  'proxy.browser': (origin) => `브라우저에서 온 요청(origin ${origin})`,
  'proxy.notAccepted': '받지 않는 요청',
  // n: refused requests of one kind whose log lines were left out in the last minute
  'proxy.refusalsLeftOut': (n) => `같은 이유로 거부한 요청 ${n}건은 적지 않았습니다(1분에 20줄까지 적습니다).`,
  'proxy.forwardFailed': (method, code) => `${method} 전달: ${unreachable(code)}`,
  'proxy.upstreamFailed': (code) => unreachable(code),
  'proxy.vaultSaveFailed': (reason) => `값 기억 파일을 저장하지 못했습니다: ${reason}`,
  'proxy.apiError': (status, type) => `API 오류: HTTP ${status}${type ? ` (${type})` : ''}`,
  // counts: KIND=n pairs
  'proxy.unrestored': (counts) => `복원하지 못한 자리표시자: ${counts}`,

  // src/config.ts and the modules checking its lists (src/detect.ts, src/patterns.ts, src/slow-regex.ts,
  // src/broad-allow.ts): what is wrong in a list. key, where: the list's config key ('' for a regex
  // tried alone), n: the entry's place from 1. On the dashboard the key at the start gets the list's
  // screen name (src/settings.ts onScreen): keep it first
  'config.entryTooLarge': (key, n, length) => `${key}의 ${n}번째 항목(${length}자)이 너무 커서 정규식으로 돌릴 수 없습니다. 짧게 줄이거나 여러 항목으로 나누세요.`,
  'config.listsTooLarge': '마스킹할 단어·마스킹 예외·마스킹할 도메인을 합친 정규식이 너무 커서 돌릴 수 없습니다. 항목을 줄이세요.',
  'config.slowEntry': (where, n) => `${where}의 ${n}번째 항목 ${SLOW_REGEX} ${SLOW_FIX[where]}`,
  'patterns.notArray': (where) => `${where}에는 배열을 써야 합니다.`,
  // entry, pattern: as written in JSON (quoted)
  'patterns.badEntry': (where, entry) => `${where} 항목이 잘못됐습니다: ${entry}. 문자열이나 { "pattern": 문자열, "regex": true }여야 합니다.`,
  'patterns.badRegexEntry': (where, entry) => `${where} 정규식이 잘못됐습니다: ${entry}.`,
  // reason: the regex engine's own message (English)
  'patterns.badRegex': (where, pattern, reason) => `${where} 정규식 ${pattern}이(가) 잘못됐습니다: ${reason}`,
  // long: past what DNS allows, shown by its start and length
  'patterns.notDomain': (dn, long) => `domains 항목이 도메인 모양이 아닙니다: ${long ? `${dn.slice(0, 20)}…(${dn.length}자)` : dn}.`,
  // src/broad-allow.ts: an allow regex refused (n: its place); names: the probes' codes it lets through (KEY_FORMATS, or kinds)
  'allow.slowCheck': (n) => `allow의 ${n}번째 항목 정규식이 어떤 값에 맞는지 확인하는 데 너무 오래 걸립니다. ${ALLOW_FIX}`,
  'allow.empty': (n) => `allow의 ${n}번째 항목 정규식이 빈 값에도 맞습니다(모든 부분을 생략할 수 있음). 대개 뜻한 것보다 훨씬 많은 값에 맞습니다. ${ALLOW_AFTER} ${ALLOW_FIX}`,
  'allow.broad': (n, names) => {
    const words = names.map((/** @type {string} */ c) => (Object.hasOwn(KEY_FORMATS, c) ? KEY_FORMATS[c] : kindName(c)));
    const shown = words.length > 4 ? `${words.slice(0, 4).join('·')} 등 ${words.length}가지` : words.join('·');
    return `allow의 ${n}번째 항목 정규식이 너무 넓습니다: ${shown}에 모두 맞습니다. ${ALLOW_AFTER} ${ALLOW_FIX}`;
  },
  // src/ip.ts: a built-in range written wrong (a bug, at load)
  'ip.badRange': (range) => `IP 범위가 잘못됐습니다: ${range}.`,

  // src/error-text.ts: a config or shared file that is not JSON (line, column: from 1)
  'json.bom': 'JSON 문법이 틀렸습니다. 파일 맨 앞에 BOM이 있으니 BOM 없는 UTF-8로 저장하세요.',
  'json.empty': 'JSON 문법이 틀렸습니다. 파일이 비었습니다.',
  'json.at': (line, column) => `JSON 문법이 틀렸습니다(${line}번째 줄 ${column}번째 글자).`,
  'json.end': 'JSON 문법이 틀렸습니다. 파일이 중간에 끝났으니 닫는 괄호·따옴표를 확인하세요.',
  'json.other': 'JSON 문법이 틀렸습니다. 쉼표·따옴표·괄호를 확인하세요.',

  // src/settings.ts: the dashboard's 설정 tab, when a save is refused or warned about
  'settings.linkLoop': '심볼릭 링크가 너무 많이 이어집니다.',
  // key: dictionary, allow or domains
  'settings.listName': (key) => LIST_NAMES[key],
  'settings.notObject': '설정은 객체여야 합니다.',
  'settings.notEditable': (keys) => `대시보드에서 고칠 수 없는 항목입니다: ${keys.join(', ')}.`,
  // term, pattern: as written in JSON (quoted)
  'settings.termTooShort': (term) => `마스킹할 단어는 2글자 이상이어야 합니다: ${term}.`,
  'settings.emptyEntry': (key) => `${key === 'dictionary' ? '마스킹할 단어' : '마스킹 예외'}에 빈 항목이 있습니다.`,
  'settings.lookaround': (pattern) => `마스킹 예외의 정규식 ${pattern}: 값 자체만 검사하므로 값 바깥 앞뒤를 보는 부분은 쓰이지 않습니다.`,

  // src/sandbox.ts: why the OCR inspector cannot start (p: LaunchProblem; wide: the setup command
  // naming another Python, for why "wide")
  'sandbox.problem': (p, wide) => launchProblem(p, wide),
  // src/inspect.ts: the server's log, after [inspector]. setup: the inspector's setup command
  'inspector.timeout': '시간 안에 끝나지 않아 다시 시작합니다.',
  'inspector.launchFailed': (name) => `시작 명령을 만들지 못했습니다: ${name}`,
  'inspector.problem': (p, setup, wide) => `${launchProblem(p, wide)}. ${p.why === 'python' ? `${setup}으로 설치하세요` : `확인하려면 ${setup}을 실행하세요`}.`,
  // command: the inspector's Python
  'inspector.missing': (command, setup) => `${command}가 없습니다. ${setup}으로 설치하세요.`,
  'inspector.startFailed': (reason) => `시작하지 못했습니다: ${reason}`,
  'inspector.exited': (code, setup) => `OCR 검사기가 응답 없이 끝났습니다(종료 코드 ${code}). 위의 [inspector] 줄을 확인하고 ${setup}을 실행하세요.`,
  'inspector.tooLong': '답이 너무 길어 다시 시작합니다.',
  'inspector.otherLines': (setup) => `OCR 검사기가 다른 진단 줄을 남겼습니다(파일 내용이 섞일 수 있어 내용은 적지 않습니다). 설치 문제라면 ${setup}이 자세히 알려 줍니다.`,

  // src/shadow.ts, src/shadow-watch.ts, src/shadow-slot.ts: the server's log, after [shadow]
  'shadow.timeout': '시간 안에 끝나지 않아 다시 시작합니다.',
  'shadow.launchFailed': (name) => `시작 명령을 만들지 못했습니다: ${name}`,
  // why: a LaunchProblem's code (python, platform, wide, sandbox)
  'shadow.notLaunched': (why) => `탐지 모델을 띄우지 않습니다(${why}). docs/model-shadow.md를 확인하세요.`,
  'shadow.startFailed': '탐지 모델을 시작하지 못했습니다.',
  'shadow.unknownLine': '탐지 모델이 알 수 없는 진단 줄을 남겼습니다(보낸 글이 섞일 수 있어 내용은 적지 않습니다).',
  'shadow.startError': (code) => `탐지 모델을 시작하지 못했습니다: ${code}`,
  'shadow.exited': (code) => `탐지 모델이 응답 없이 끝났습니다(종료 코드 ${code}).`,
  'shadow.tooLong': '답이 너무 길어 다시 시작합니다.',
  'shadow.unusable': '탐지 모델을 쓸 수 없습니다(패키지가 없거나 샌드박스 확인 실패). 위의 [shadow] 줄을 확인하세요.',
  'shadow.candidatesRead': (name) => `후보 파일을 읽지 못해 비우고 시작합니다(${name}).`,
  'shadow.candidatesSave': (code) => `후보 파일을 저장하지 못했습니다(${code}). 다음에 다시 저장합니다.`,
  'shadow.sessionsSave': (name) => `세션 기록을 남기지 못했습니다(${name}).`,
  // kept: the candidates are kept (the vault is on file)
  'shadow.off': (kept) => (kept ? 'AI 관찰 모드를 껐습니다. 후보는 남겨 두고, 다시 켜면 이어서 보입니다.' : 'AI 관찰 모드를 껐습니다. 값 기억이 메모리 전용이라 후보와 판정도 버렸습니다.'),

  // src/judge-server.ts: the server's log, after [judge]. why: a JudgeProblem's code (src/sandbox.ts)
  'judge.timeout': '판정이 시간 안에 끝나지 않아 판정 서버를 닫습니다.',
  'judge.launchFailed': (name) => `판정 서버의 시작 명령을 만들지 못했습니다: ${name}`,
  'judge.notLaunched': (why, folder) => `판정 서버를 띄우지 않습니다(${judgeWhy(why, folder)}). ${why === 'missing' ? 'npm run judge-setup으로 설치하세요.' : 'docs/context-block.md를 확인하세요.'}`,
  'judge.startError': (code) => `판정 서버를 시작하지 못했습니다: ${code}`,
  'judge.exited': (code) => `판정 서버가 준비되기 전에 끝났습니다(종료 코드 ${code}).`,
  'judge.notReady': '판정 서버가 시간 안에 준비되지 않아 닫습니다.',

  // src/redact.ts: the server's log, after [redact]
  'redact.otherLines': '이미지를 덮는 프로세스가 다른 진단 줄을 남겼습니다(파일 내용이 섞일 수 있어 내용은 적지 않습니다).',

  // src/shadow-models.ts: why a shadow-mode model could not be fetched (after "<file>: " for one file)
  'models.noRepo': '받을 수 있는 저장소가 없습니다',
  'models.notFound': 'Hugging Face에서 모델을 찾지 못했습니다. 인터넷 연결을 확인하세요(프록시를 거친다면 HTTPS_PROXY와 NODE_USE_ENV_PROXY=1을 함께 설정하세요. Node는 NODE_USE_ENV_PROXY 없이는 HTTPS_PROXY를 쓰지 않습니다)',
  'models.gone': (name) => `Hugging Face에 고정해 둔 ${name} 모델이 없습니다. 내려갔거나 옮겨졌을 수 있습니다`,
  // why: an error code, or "HTTP <status>"
  'models.fetchFailed': (why) => `받지 못했습니다(${why})`,
  'models.size': '크기가 고정해 둔 것과 달라 받지 않았습니다',
  'models.cut': (name) => `받다가 끊겼습니다(${name})`,
  'models.hash': '해시가 고정해 둔 것과 달라 버렸습니다',
  // code: the system's error code (ENOSPC: the disk is full)
  'models.write': (code) => `받은 것을 파일에 쓰지 못했습니다(${code}). 디스크 공간을 확인하세요`,

  // src/sent-files.ts: the server's log, after [warn] (the records of the images/PDFs left out)
  // code: the read error's code, undefined when it was read but not understood (name: the error's)
  'held.loadFailed': (code, name) => `제외한 파일 목록의 기록 파일을 ${code ? `읽지 못했습니다. 이번 실행의 기록은 저장하지 않습니다` : `알아볼 수 없어 기록을 비우고 시작합니다. 다음에 바뀔 때 새로 씁니다`}: ${code ?? name}`,
  'held.cleared': '잊은 값이 남지 않게 제외한 파일 목록의 기록 파일을 지웠습니다(다음에 바뀔 때 이번 실행의 기록을 씁니다)',
  'held.hmacLeft': (code) => `잊은 값의 HMAC이 제외한 파일 목록의 기록 파일에 남아 있습니다(쓰지도 지우지도 못함): ${code}`,
  'held.saveFailed': (code) => `제외한 파일 목록의 기록을 저장하지 못했습니다(다음에 바뀔 때 다시 저장합니다): ${code}`,

  // src/stats.ts: the server's log, after [warn]. path: the stats file
  'stats.resetFailed': (reason) => `통계를 초기화하지 못했습니다: ${reason}`,
  'stats.ackDropped': '번호 세대 파일을 읽지 못해 노출된 비밀의 확인 기록을 버립니다(경고 목록은 남깁니다).',
  'stats.exposedDropped': (path) => `기억한 비밀의 번호가 다시 매겨져 ${path}의 노출된 비밀 목록을 버립니다.`,
  'stats.badShape': (path) => `${path}의 형식이 예상과 달라 통계를 처음부터 다시 셉니다.`,
  'stats.readFailed': (path) => `${path}을(를) 읽지 못해 통계를 처음부터 다시 셉니다.`,

  // src/learn.ts: the [learn] log line, counts only (r: LearnReport, its missing a count and its added
  // "KIND+n" pairs joined; max: where a pattern's walk stops)
  'learn.summary': (r, max) => {
    const skipped = [r.known && `이미 기억함 ${r.known}개`, r.onSight && `나올 때 어차피 잡힘 ${r.onSight}개`, r.weak && `너무 약함 ${r.weak}개`].filter(Boolean).join(', ');
    const files = `${r.projects !== undefined ? `프로젝트 ${r.projects}개, ` : ''}${r.credentials !== undefined ? `자격증명 파일 ${r.credentials}개, ` : ''}파일 ${r.files}개${r.missing ? `, 맞는 파일 없는 패턴 ${r.missing}개` : ''}${r.skippedFiles ? `, 건너뛴 파일 ${r.skippedFiles}개` : ''}${r.samples ? `, 예시라 읽지 않은 파일 ${r.samples}개` : ''}${r.truncated ? `, 항목 ${max}개에서 멈춘 패턴 ${r.truncated}개(너무 넓음)` : ''}`;
    return `${files}: ${r.added || '새로 가져온 값 없음'}${skipped ? ` (가져오지 않음: ${skipped})` : ''}`;
  },

  // src/report.ts: a seed phrase on the dashboard, by its word count
  'report.words': (n) => `${n}단어`,

  // src/diagnostics.ts: the diagnostics summary the user copies into a report (no values, entries or addresses)
  'diag.title': 'TrustButMask 진단 요약 (값·설정 항목·주소 없음)',
  // version: the package's, or { running, disk } when updated but not restarted; system: "platform release (arch)"
  'diag.version': (version, system, node) => `버전 ${typeof version === 'string' ? version : `${version.running} (디스크는 ${version.disk}, 다시 시작하지 않음)`} · ${system} · Node ${node}`,
  // keyStore: why there is no key store, when memory-only for that; since: the oldest record, shown when
  // it is not the start (other)
  'diag.memory': (persistent, keyStore, started, since, other) => `값 기억 ${persistent ? '파일(재시작해도 유지)' : keyStore ? `메모리 전용(키 저장소 없음: ${keyStore})` : '메모리 전용'} · 시작 ${started}${other ? ` · 기록 ${since}부터` : ''}`,
  'diag.counts': (requests, blocked, upstream, restore) => `요청 ${requests} · 차단 ${blocked} · API 오류 ${upstream} · 응답 복원 오류 ${restore}`,
  // pairs: [what, count], worded by tally
  'diag.reasons': (n, pairs) => `차단·오류 ${n}건의 사유: ${tally(pairs)}`,
  'diag.unresolved': (pairs) => `복원하지 못한 자리표시자(기록 합계): ${tally(pairs)}`,
  'diag.late': (n) => `앞서 마스킹되지 않은 채 나간 글(나중에 알게 된 값이 든 것, 기록 합계): ${n}`,
  'diag.kinds': (pairs) => `기억한 값(유형별): ${tally(pairs)}`,
  // more: [how many, how many shown] when not all are shown
  'diag.egress': (more) => `최종 검사 진단(최근 것부터${more ? `, ${more[0]}가지 중 ${more[1]}` : ''}):`,
  'diag.metadata': (removed, unclean, why) => `이미지·PDF 메타데이터(기록 합계): 뺀 분류 ${removed.join(', ') || '없음'} · 정리하지 못함 ${unclean}${why.length ? `(${tally(why)})` : ''}`,
  // s: src/diagnostics.ts DiagnosticsInput settings (counts and switches)
  'diag.settings': (s) => `설정(공용 파일 ${s.include}개 포함): 마스킹할 단어 ${s.dictionary} · 마스킹할 도메인 ${s.domains} · 마스킹 예외 ${s.allow} · 이미지·PDF ${s.allowBinary ? `보냄(${binaryWay(s)})` : '차단'} · 자격증명 파일 가져오기 ${s.learnCredentials ? '켬' : '끔'} · 프로젝트 비밀 파일 가져오기 ${s.learnProjects ? '켬' : '끔'} · 보호하지 않는 유형 ${s.skipKinds?.length ? s.skipKinds.join(',') : '없음'} · API 주소 ${s.customUpstream ? '바꿈' : '기본'}`,
  // problem: the inspector's state as a code; files: inspectFail as it applies (DIAG_FILES)
  'diag.inspector': (problem, files) => `OCR 검사기: 준비 안 됨(${problem}) · 그동안 ${DIAG_FILES[files] ?? files}`,
  'diag.shapes': (shapes) => `처음 보는 요청 형식(이번 실행): ${shapes.join(', ')}`,
  // required: requests without the token are refused; a: per state, { n, cowork, refused } counts
  'diag.token': (required, a) => {
    const cowork = (/** @type {{ cowork: number }} */ x) => (x.cowork ? `(Cowork ${x.cowork})` : '');
    return required
      ? `요청 토큰(이번 실행, 없으면 차단): 맞음 ${a.ok.n}${cowork(a.ok)} · 차단 없음 ${a.missing.refused} · 차단 틀림 ${a.wrong.refused}${a.unavailable.refused ? ` · 토큰 파일이 없어 차단 ${a.unavailable.refused}` : ''}`
      : `요청 토큰(이번 실행, 확인 꺼짐): 맞음 ${a.ok.n}${cowork(a.ok)} · 없음 ${a.missing.n}${cowork(a.missing)} · 틀림 ${a.wrong.n}${cowork(a.wrong)}`;
  },
  // sh: the shadow-mode counts; kinds: each kind shown with its candidates and judgments (name: judged
  // one, not, unsure, masked). The first counts are this run's, the candidates are kept across runs
  'diag.shadow': (sh, kinds) => {
    const kind = (/** @type {Record<string, any>} */ k) => `${kindName(k.kind)} 후보 ${k.candidates}(판정 맞음 ${k.name ?? 0}, 아님 ${k.not ?? 0}, 모르겠음 ${k.unsure ?? 0}, 마스킹 ${k.masked ?? 0})`;
    return `AI 관찰 모드: 이번 실행 받은 글 ${sh.queued} · 읽은 글 ${sh.readSecond ? `첫 모델 ${sh.read}, 두 번째 모델 ${sh.readSecond}` : sh.read} · 버린 글 ${sh.dropped} · 실패 ${sh.failed} · ${kinds.map(kind).join(' · ')}${sh.problem ? ` · 탐지 모델 준비 안 됨(${sh.problem})` : ''}`;
  },
  'diag.learned': (l) => `파일에서 가져오기: 경로 ${l.patterns} · 읽은 파일 ${l.files} · 가져온 값 ${l.added} · 못 찾은 경로 ${l.missing} · 건너뛴 파일 ${l.skippedFiles}`,

  // src/keystore.ts: where the vault key is and why it cannot be used. kind: file, keychain, secret or
  // dpapi (KEY_PLACES); id: its path or item. where: a place as keystore.place words it. why: the
  // tool's own message (English), or for DPAPI one of these entries (keystore.psTimeout, notKey…)
  'keystore.place': (kind, id) => `${KEY_PLACES[kind]} ${id}`,
  // WSL before a key exists: the keyring's item, or else the DPAPI file
  'keystore.placeEither': (secret, dpapi) => `${KEY_PLACES.secret} ${secret} 또는 ${KEY_PLACES.dpapi} ${dpapi}`,
  'keystore.unsupported': (platform) => `키 저장소(${platform}에서는 지원하지 않음)`,
  // value: as written in JSON (quoted)
  'keystore.badMode': (value) => `TRUSTBUTMASK_VAULT는 "memory"나 "file"이어야 합니다(지금: ${value})`,
  'keystore.notKey': (where) => `${where}이(가) 32바이트 키가 아닙니다`,
  'keystore.missing': (where) => `${where}이(가) 없어 값 기억 파일을 풀 수 없습니다`,
  'keystore.noSecurity': '`security` 명령이 없음',
  'keystore.toolFailed': (tool, why) => `${tool} 명령이 실패했습니다: ${why}`,
  'keystore.readBack': (where, why) => `${where}을(를) 저장한 뒤 다시 읽지 못했습니다: ${why}`,
  'keystore.changed': (where) => `${where}을(를) 만드는 사이 다른 프로세스가 바꿨습니다. 다시 시작하세요`,
  'keystore.noSecretTool': '`secret-tool` 명령이 없음, libsecret-tools 설치 필요',
  'keystore.noSecretService': (why) => `Secret Service가 없음: ${why}`,
  'keystore.psTimeout': (seconds) => `${seconds}초 안에 응답 없음`,
  // protect: encrypting (else decrypting)
  'keystore.dpapiFailed': (protect, why) => `DPAPI ${protect ? '암호화' : '풀기'} 실패: ${why}`,
  'keystore.noPowershell': '`powershell.exe`를 실행할 수 없음(WSL interop이 꺼져 있거나, PATH와 /mnt/c 아래에 없음)',
  // why: the failure, its final periods taken off; path: the DPAPI key file no vault uses yet
  'keystore.deleteToRetry': (why, path) => `${why}. ${path}을(를) 쓰는 값 기억 파일은 없으니, 새 키를 만들려면 이 파일을 지우세요`,
  'keystore.roundTrip': 'DPAPI가 키를 그대로 돌려주지 않음',
  'keystore.noDpapi': (why) => `DPAPI를 쓸 수 없음: ${why}`,
  'keystore.raced': (where) => `${where}을(를) 그사이 다른 프로세스가 만들었습니다. 다시 시작하세요`,
  'keystore.noStore': (platform) => `${platform}에서 지원하는 키 저장소가 없음`,

  // src/service.ts: the always-on service as install and uninstall report it (name: the launchd label
  // or systemd unit; why: the failure, as the program said it or as service.wslWhy words it)
  'service.bootstrapFailed': (why) => `launchctl bootstrap이 30초 동안 계속 실패했습니다: ${why}`,
  // target: the launchd service target (gui/<uid>/<label>)
  'service.notStopped': (target) => `등록된 서비스(launchd 에이전트)가 25초 안에 멈추지 않았습니다. launchctl print ${target}로 확인하고 launchctl bootout ${target}로 멈춘 뒤 다시 실행하세요`,
  'service.started': (name) => `${name} 시작함`,
  // where: the log file, or the command that shows it
  'service.log': (where) => `로그 ${where}`,
  'service.removed': (name) => `${name} 멈추고 제거함`,
  'service.none': SERVICE_NONE,
  // value: as written in JSON (quoted)
  'service.newline': (value) => `systemd 유닛에는 줄바꿈을 넣을 수 없습니다: ${value}`,
  'service.noSystemctl': 'systemctl 명령이 없음',
  'service.noSystemd': (why) => `systemd --user를 쓸 수 없습니다(${why}). WSL이면 /etc/wsl.conf의 [boot]에 systemd=true를 넣고 WSL을 다시 시작하세요`,
  // wsl: under WSL, where it keeps the proxy up with the distro
  'service.linger': (wsl) => (wsl ? 'WSL이 켜질 때 TrustButMask도 늘 뜨게 하려면 loginctl enable-linger(권장)' : '로그아웃 뒤에도 돌리려면 loginctl enable-linger'),
  // uninstall without a unit, when the WSL keep-awake was there: warn, something could not be taken
  // out or checked; removed, something was
  'service.keepLeft': (warn, removed) => (warn ? (removed ? 'WSL 깨워 두기를 일부만 제거함' : 'WSL 깨워 두기를 빼지 못했거나 확인하지 못함') : removed ? 'WSL 깨워 두기만 남아 있어 제거함' : SERVICE_NONE),
  // why a Windows program failed: its exit code when it ran, else whether it timed out
  'service.wslWhy': (code, timedOut) => (code !== undefined ? `종료 코드 ${code}` : timedOut ? '응답 없음' : 'Windows 프로그램을 실행할 수 없음'),
  'service.keepNotHome': (home) => `WSL 깨워 두기를 넣지 않음: HOME(${home})이 계정의 홈 폴더가 아님. ${KEEP_OPEN}`,
  'service.keepBadName': `WSL 깨워 두기를 넣지 않음: 배포판 이름(WSL_DISTRO_NAME)이나 사용자 이름이 비었거나 명령에 넣을 수 없는 글자가 있음. ${KEEP_OPEN}`,
  'service.keepFailed': (why) => `WSL 깨워 두기를 넣지 못함(${why}). ${KEEP_OPEN}`,
  // value: the Run key's value name, as the startup apps list shows it
  'service.keepAdded': (value) => `Windows에 로그인하면 WSL을 깨워 둠(시작 앱의 ${value})`,
  'service.keepNotNow': (why) => `지금은 띄우지 못함(${why}). 다음에 Windows에 로그인할 때까지 WSL 터미널을 하나 열어 두세요`,
  // retry: say first to remove it again from a WSL terminal
  'service.keepUnsure': (why, retry, value) => `WSL 깨워 두기가 남았는지 확인하지 못함(${why}). ${retry ? 'WSL 터미널에서 다시 제거하거나, ' : ''}Windows 설정의 시작 앱에 ${value}가 있으면 끄세요`,
  'service.notHome': (home) => `HOME ${home}이 계정의 홈 폴더가 아님`,
  'service.noDistro': '배포판 이름 WSL_DISTRO_NAME을 모름',
  'service.keepRemoved': (value) => `WSL 깨워 두기 제거함(시작 앱의 ${value})`,
  'service.keepRemoveFailed': (why, value) => `WSL 깨워 두기를 빼지 못함(${why}). Windows 설정의 시작 앱에서 ${value}를 끄세요`,
  'service.keepStopped': 'WSL을 깨워 두던 프로세스 멈춤',
  // no service manager: how to stop or restart, and where the log is
  'service.manual': '(npm start로 직접 띄운 경우: 그 터미널에서 Ctrl-C로 멈춤)',
  'service.manualLogs': '(npm start를 실행한 터미널)',
  'service.noManager': (platform) => `${platform}에서 지원하는 서비스 관리자가 없습니다`,
  'service.noneHere': '이 플랫폼에는 등록한 것 없음',

  // src/update.ts: `trustbutmask update`. The ✗ before a stop and the indent of a line under it stay in
  // code. from, to: versions ('' when not known); self: the command to run again; why: git's first line
  'update.notGit': 'git으로 받은 폴더가 아니라 업데이트할 수 없습니다. 새 버전을 받아 설치 스크립트를 다시 실행하세요.',
  'update.detached': '브랜치가 아닌 커밋을 꺼내 둔 상태(detached HEAD)라 업데이트하지 않았습니다.',
  'update.detachedFix': 'main으로 돌아간 뒤 다시 실행하세요: git checkout main',
  'update.changed': '이 폴더의 파일을 고친 것이 있어 업데이트하지 않았습니다. 고친 내용을 덮어쓰지 않으려고 멈췄습니다.',
  'update.changedFix': '고친 것이 필요 없으면 git checkout -- . 으로 되돌린 뒤 다시 실행하세요.',
  'update.noUpstream': (branch) => `${branch} 브랜치가 따라가는 원격 브랜치가 없어 어디서 받을지 모릅니다.`,
  'update.cannotAsk': '진행할지 물어볼 수 없습니다. 묻지 않고 진행하려면 --yes를 붙이세요.',
  'update.confirm': '진행할까요? [y/N] ',
  'update.nothingChanged': '아무것도 바꾸지 않았습니다.',
  // label: the install's profile
  'update.installFailed': (label) => `설치 스크립트가 실패했습니다(${label}). 새 버전은 받아 두었습니다.`,
  'update.installFailedFix': '위 오류를 고친 뒤 다시 실행하면 설치 스크립트를 다시 실행합니다. 이전 버전으로 되돌리지 마세요: 새 버전이 쓴 값 기억 파일을 읽지 못해 요청이 모두 차단될 수 있습니다.',
  'update.restartFailed': '새 코드로 TrustButMask를 다시 시작하지 못했습니다. 직접 다시 시작하세요(docs/operations.md "TrustButMask 다시 시작·멈추기").',
  // pull: the plan runs after a pull, else it finishes what an earlier update left; labels: the profiles
  'update.restartOnly': (pull) => `다시 설치할 프로필이 없어 ${pull ? '받은 뒤 ' : ''}상시 실행만 다시 시작합니다.`,
  'update.reinstall': (pull, labels) => `${pull ? '받은 뒤' : '이어서'} 설치 스크립트를 다시 실행합니다: ${labels.join(', ')}`,
  'update.legacy': '이전 버전으로 설치한 프로필은 설치 옵션 기록이 없어 기본 옵션으로, 환경변수는 서비스에 넣은 값(서비스가 없으면 settings의 주소에 든 포트만)으로 다시 실행합니다. 설치할 때 --no-settings·--dev나 다른 환경변수를 붙였다면 끝난 뒤 그대로 직접 다시 실행하세요.',
  'update.noRecord': (pull) => `설치 기록이 없어 ${pull ? '받기만 합니다' : '할 것이 없습니다'}. npm start로 쓰고 있다면 다시 띄우세요.`,
  'update.skipped': (labels) => `settings 파일이 없어 건너뜁니다(지운 프로필): ${labels.join(', ')}`,
  // upstream: the remote branch followed
  'update.ownCommits': (upstream) => `이 폴더에 ${upstream}에 없는 커밋이 있어 업데이트하지 않았습니다. 그 커밋을 덮어쓰지 않으려고 멈췄습니다.`,
  'update.ownCommitsFix': (upstream) => `직접 정리하세요: git log ${upstream}..HEAD`,
  'update.unfinished': (from) => `받아 둔 버전${from ? `(${from})` : ''}의 설치를 마치지 못했습니다.`,
  'update.oldNode': '받아 둔 버전은 이 Node로 실행할 수 없습니다. 위 안내대로 Node를 설치하고 설치 스크립트를 다시 실행하세요.',
  'update.checking': (upstream) => `새 버전을 확인합니다(${upstream}).`,
  'update.checkFailed': (why) => `새 버전을 확인하지 못했습니다: ${why}`,
  'update.resumed': (from) => `업데이트를 마쳤습니다${from ? `: ${from}` : ''}.`,
  'update.resumedOffline': (from, self) => `업데이트를 마쳤습니다${from ? `: ${from}` : ''}. 새 버전은 확인하지 못했습니다. 네트워크가 되면 ${self}를 다시 실행하세요.`,
  'update.fetchFailed': (why) => `새 버전을 받지 못했습니다: ${why}`,
  'update.fetchFailedFix': '네트워크를 확인한 뒤 다시 실행하세요.',
  'update.upToDate': (from) => `이미 최신입니다${from ? ` (${from})` : ''}.`,
  // count: the new commits
  'update.versions': (from, to, count) => `${from && to && from !== to ? `${from} → ${to}` : `${to || from || '새 커밋'}`} (커밋 ${count}개)`,
  'update.todo': '업데이트할 때 할 일(CHANGELOG):',
  'update.owedToo': '받아 둔 버전의 설치를 마치지 못해, 새 버전을 받은 뒤 함께 설치합니다.',
  'update.pullFailed': (why) => `받지 못했습니다: ${why}`,
  'update.undoFailed': (why) => `새 버전은 이 Node로 실행할 수 없는데, 이전 버전으로 되돌리지 못했습니다: ${why}`,
  // commit: the one to go back to
  'update.undoFix': (commit) => `직접 되돌리세요: git reset --keep ${commit}`,
  'update.undone': (from) => `새 버전은 이 Node로 실행할 수 없어 이전 버전${from ? `(${from})` : ''}으로 되돌렸습니다.`,
  'update.undoneFix': (self) => `위 안내대로 Node를 설치하고 설치 스크립트를 다시 실행한 뒤(trustbutmask 명령이 쓸 Node가 그때 정해집니다) ${self}를 다시 실행하세요.`,
  'update.resumedOld': (from) => `받아 둔 버전${from ? `(${from})` : ''}의 설치를 마쳤습니다. 새 버전은 Node를 올린 뒤 받으세요.`,
  'update.done': (from, to) => `업데이트했습니다${from && to && from !== to ? `: ${from} → ${to}` : ''}. 바뀐 점은 CHANGELOG.md에 있습니다.`,

  // The commands' usage (scripts/help.ts and each command's --help): the labels, the argument
  // placeholders in a usage line, and the refusal of an unknown argument
  'usage.label': '사용법:',
  'usage.options': '옵션',
  'usage.argOptions': '[옵션]',
  'usage.argCommand': '<명령>',
  'usage.argName': '<이름>',
  'usage.argFile': '<파일>',
  'usage.line': (usage) => `사용법: ${usage}`,
  // arg: an option (it starts with -) or a stray word
  'usage.unknownArg': (arg) => `모르는 ${arg.startsWith('-') ? '옵션' : '인자'}입니다: ${arg}`,
  'usage.helpFlag': '--help를 붙이면 자세히 나옵니다.',

  // scripts/check-node.mjs: a Node that cannot run TrustButMask (version: this Node's; min: the
  // floor; path: where this Node is). Loaded on any Node: keep this table plain old JS
  'node.modifierBug': (version) => `이 Node(${version})의 정규식 엔진에는 수식자 그룹((?i:…))의 대소문자를 가끔 틀리게 처리하는 버그가 있습니다. 내장 탐지 규칙은 이 버그를 피하도록 고쳤지만, 설정의 dictionary(마스킹할 단어) 정규식에 (?i:…)를 썼다면 그 값을 놓칠 수 있습니다.`,
  'node.path': (path) => `경로 ${path}`,
  'node.fixedIn': 'Node 26.14.0부터 고쳐졌습니다.',
  'node.tooOld': (min, version) => `TrustButMask는 Node ${min} 이상이 필요합니다(25는 25.4 이상). 지금 Node는 ${version}입니다.`,
  'node.modifiers': (version) => `이 Node(${version})는 정규식 수식자를 바르게 처리하지 않아 일부 값을 놓칩니다.`,
  'node.olderMiss': '이전 버전은 정규식 처리 차이로 일부 값을 놓칩니다.',
  'node.rerunService': '상시 실행 서비스를 쓴다면 Node를 설치한 뒤 이것도 다시 실행하세요. 서비스가 쓸 Node는 설치할 때 정해집니다.',
  // records: where the install records are (they hold the options and env it was given)
  'node.rerunAsInstalled': (records) => `설치할 때 붙인 옵션(--no-service·--dev 등)과 환경변수(TRUSTBUTMASK_로 시작하는 것, CLAUDE_CONFIG_DIR)를 그대로 붙여 실행하세요. 최근 버전으로 설치했다면 ${records}에 남아 있습니다.`,
  // several: more than one version manager's command follows
  'node.installWith': (several) => `Node LTS 최신판을 설치한 뒤 다시 실행하세요. 이 컴퓨터에 있는 설치 도구의 명령입니다${several ? '. 쓰는 것 하나면 됩니다' : ''}.`,
  'node.installFromSite': 'Node LTS 최신판을 https://nodejs.org 에서 받아 설치한 뒤 다시 실행하세요.',
  'node.aptTooOld': '배포판 패키지(apt·dnf)의 nodejs는 대개 너무 오래돼 쓸 수 없습니다. nodejs.org의 Linux 안내(nvm 등)를 따르세요.',

  // scripts/check-user.mjs: run as another user than the one it would install for (via: sudo, doas
  // or pkexec; user: the one who ran it, when known)
  'user.homeOwner': (home) => `홈 폴더(${home})의 주인이 지금 사용자가 아니라서 멈췄습니다.`,
  'user.homeOwnerWhy': '다른 사용자로 바꾸면서 홈 폴더는 그대로 둔 상태(sudo -E, su -m 등)에서 실행하면 그 홈에 지금 사용자 소유 파일이 남고, 그 홈 주인의 Claude Code는 보호되지 않습니다.',
  'user.homeOwnerFix': '홈 폴더 주인으로 로그인해 같은 명령을 다시 실행하세요.',
  'user.via': (via, user) => `${via}로 실행해서 멈췄습니다. TrustButMask는 Claude Code를 쓰는 ${user ? `사용자(${user})` : '사용자'}로 실행해야 합니다.`,
  'user.viaWhy': 'root로 실행하면 root의 홈에 설치되거나 사용자 홈에 root 소유 파일이 남아, 정작 그 사용자의 Claude Code는 보호되지 않습니다.',
  'user.viaFix': (via) => `${via} 없이 같은 명령을 다시 실행하세요.`,
  'user.nothingChanged': '아무것도 바꾸지 않았습니다.',

  // scripts/cli.mjs: `trustbutmask help` (each command's line) and its refusals
  'cli.status': 'Claude Code가 프록시를 거치는지 봅니다',
  'cli.dashboard': '대시보드 주소를 보입니다(--open: 브라우저로 열기)',
  'cli.connect': '프록시에 다시 연결합니다',
  'cli.disconnect': '프록시 연결을 끊습니다(새 세션은 보호 없이 보냅니다)',
  'cli.update': '새 버전을 받고 설치할 때와 같은 옵션으로 다시 설치합니다',
  'cli.install': '설치 스크립트를 실행합니다',
  'cli.uninstall': '제거합니다',
  'cli.inspectorSetup': '이미지·PDF 글자를 읽는 OCR 검사기를 설치합니다',
  'cli.shadowSetup': 'AI 관찰 모드의 탐지 모델을 설치합니다',
  'cli.coworkPlugin': 'Claude 데스크톱 앱의 Cowork에 올릴 플러그인 파일을 만듭니다',
  'cli.language': '화면 언어를 보이거나 바꿉니다(ko·en)',
  'cli.version': '버전을 보입니다',
  // example: a command's --help; guide: the user guide's path
  'cli.more': (example, guide) => `명령 뒤에 --help를 붙이면 그 명령의 사용법이 나옵니다(예: ${example}).\n설명서: ${guide}`,
  // command: one of the list, given after help or version
  'cli.helpOf': (command) => `${command}의 사용법은 trustbutmask ${command} --help로 봅니다.`,
  'cli.versionHelp': 'TrustButMask 버전을 보입니다.',
  'cli.unknownCommand': (command) => `모르는 명령입니다: ${command}`,
  'cli.seeList': 'trustbutmask help로 명령 목록을 봅니다.',
  'cli.runFailed': (why) => `실행하지 못했습니다: ${why}`,

  // scripts/launcher.mjs goneLines: the folder or the Node an install named is gone (path: under ~;
  // command: the install script's, to copy; records: where the install records are)
  'gone.repo': (path) => `설치한 폴더(${path})가 없습니다. ${goneEffect('그 폴더')}`,
  'gone.repoMoved': (command, records) => `폴더를 옮겼다면 새 폴더에서 설치 스크립트를 다시 실행하세요(${command}). ${goneAgain(records)}`,
  'gone.repoDeleted': (command) => `지웠다면 다시 클론해 클론한 폴더에서 설치 스크립트를 다시 실행하거나, 더 쓰지 않으려면 그 폴더에서 제거하세요(${command}).`,
  'gone.node': (path) => `설치할 때 정한 Node(${path})가 없습니다. ${goneEffect('그 Node')}`,
  'gone.nodeFix': (command, records) => `Node를 설치한 뒤 설치 스크립트를 다시 실행하세요(${command}). ${goneAgain(records)}`,

  // scripts/update.ts: `trustbutmask update --help` and its refusal
  'update.help': '새 버전을 받고, 설치한 프로필마다 설치할 때와 같은 옵션·환경변수로 설치 스크립트를 다시 실행합니다. 받기 전에 바뀌는 버전과 새 버전의 할 일을 보이고 진행할지 묻습니다. TrustButMask 폴더의 파일을 고쳤거나 원격에 없는 커밋이 있으면 덮어쓰지 않으려고 멈추고, 새 버전이 지금 Node로 돌지 않으면 받은 것을 되돌립니다.',
  'update.yesHelp': '묻지 않고 진행합니다',
  'update.onlyYes': '쓸 수 있는 옵션은 --yes(묻지 않고 진행)뿐입니다.',

  // scripts/switch.ts: `trustbutmask status | connect | disconnect`. settings: a profile's settings
  // file; command: one to copy. The "  ! " and "- " before a line stay in code
  // profiles: some are installed; since: when it was cut (local time)
  /** @param {'on' | 'off' | 'mixed' | 'none'} state @param {boolean} profiles @param {string} [since] */
  'switch.status': (state, profiles, since) =>
    `프록시 연결: ${{ on: '연결됨', off: '연결 끊김 · 보호 안 됨', mixed: '일부 프로필만 연결 끊김', none: profiles ? '연결하거나 끊을 수 있는 프로필 없음' : '설치 안 됨' }[state]}${since ? ` (${since}부터)` : ''}`,
  'switch.otherUrl': (settings) => `${settings}: ANTHROPIC_BASE_URL이 다른 주소라 그대로 두었습니다.`,
  // recorded: the install's options are known, so the command below has them
  'switch.noHooks': (settings, recorded) => `${settings}: TrustButMask 훅이 없어 그대로 두었습니다. 설치 스크립트를 다시 실행하세요${recorded ? '' : '. 설치할 때 붙인 옵션·환경변수가 있으면 그대로 붙이세요'}.`,
  'switch.gone': (settings) => `${settings}: 파일이 없어 그대로 두었습니다.`,
  'switch.unreadable': (settings) => `${settings}: 올바른 settings 파일이 아니라 그대로 두었습니다.`,
  'switch.failed': (why) => `바꾸지 못했습니다: ${why}`,
  'switch.noneToSwitch': (records) => `연결하거나 끊을 수 있는 프로필이 없습니다. 위 이유를 보고 고친 뒤 그 프로필의 설치 스크립트를 다시 실행하세요. 설치할 때 붙인 옵션·환경변수는 그대로 붙이세요. 최근 버전으로 설치했다면 그 값이 ${records}에 남아 있습니다.`,
  'switch.notInstalled': (command) => `설치된 프로필이 없습니다. 먼저 ${command}로 설치하세요.`,
  'switch.offNew': '새로 여는 Claude Code 세션은 프록시를 거치지 않고 보호 없이 Anthropic에 바로 보냅니다.',
  'switch.offOpen': '열려 있는 세션은 계속 거쳐 가며 마스킹합니다. 끊긴 상태로 쓰려면 그 세션을 닫고 다시 여세요.',
  'switch.offResume': '끊긴 동안 지난 대화를 이어 열면(--resume, --continue) 그 대화의 지난 내용도 보호 없이 나갑니다.',
  'switch.offReconnect': (command) => `다시 연결하려면: ${command} (대시보드의 관리 탭에서도 됩니다)`,
  // via: the proxy variable set; host: the proxy's address NO_PROXY should name
  'switch.proxyRisk': (settings, via, host) => `${settings}: 환경변수 ${via}가 설정되어 있고 NO_PROXY가 이 주소(${host})를 빼 주지 않습니다. Claude Code가 마스킹하기 전 요청과 로그인 정보를 TrustButMask가 아닌 그 프록시로 평문으로 보냅니다.`,
  // inSettings: NO_PROXY or no_proxy, when that settings file's env has one (it replaces the shell's)
  'switch.proxyFix': (settings, inSettings, host) => `${inSettings ? `${settings}의 env.${inSettings}` : 'Claude Code를 띄우는 셸 설정의 NO_PROXY'}에 ${host} 항목을 더하고 Claude Code를 다시 시작하세요(docs/operations.md "세션 시작 상태 훅").`,
  'switch.cutUntilFixed': (disconnect, connect) => `고치기 전까지는 ${disconnect}로 끊으세요. 끊어도 열려 있는 Claude Code 세션은 계속 그 프록시로 평문을 보내므로 그 세션도 닫으세요. 고친 뒤 ${connect}로 다시 연결합니다.`,
  'switch.onOpen': '열려 있는 세션도 다음 메시지부터 프록시를 거쳐 마스킹합니다.',
  // connect: asked to connect (else to disconnect)
  'switch.notAll': (connect) => (connect ? '아직 끊긴 프로필이 있습니다. 위 이유를 확인하세요.' : '아직 연결된 프로필이 있습니다. 위 이유를 확인하세요.'),
  'switch.otherProxy': '연결했지만 Claude Code가 다른 프록시로 보냅니다. 위 안내를 따르세요.',

  // scripts/dashboard.ts: `trustbutmask dashboard`
  'dash.help': '대시보드 주소를 보입니다. 주소에 대시보드를 여는 토큰이 들어 있으니 다른 사람에게 보내지 마세요. TrustButMask가 응답하지 않아도 대시보드 토큰이 있으면 주소를 보이고, 무엇을 할지 함께 알립니다.',
  'dash.openHelp': '브라우저로도 엽니다',
  'dash.onlyOpen': '쓸 수 있는 옵션은 --open(브라우저로 열기)뿐입니다.',
  'dash.startProxy': 'TrustButMask를 띄우세요.',
  // loaded: the service is loaded, so it is restarted (else started); the labels go before its commands
  'dash.startService': (loaded) => `상시 실행 서비스를 ${loaded ? '다시 시작' : '시작'}하세요. 그래도 안 되면 로그를 확인하세요.`,
  'dash.restartLabel': '다시 시작',
  'dash.startLabel': '시작',
  'dash.logLabel': '로그',
  'dash.badConfig': '설정을 읽을 수 없습니다.',
  'dash.fixConfig': '설정 파일을 고친 뒤 다시 실행하세요.',
  'dash.noToken': (path) => `대시보드 토큰이 없습니다(${path}).`,
  'dash.tokenMade': 'TrustButMask가 처음 시작할 때 만듭니다.',
  'dash.notAnswering': (port) => `${port} 포트에서 대시보드가 응답하지 않습니다. 아래 주소는 TrustButMask가 뜬 뒤에 열립니다.`,
  'dash.openFailed': '브라우저를 열지 못했습니다. 위 주소를 직접 여세요.',

  // scripts/language.mjs: `trustbutmask language`, and the OS-language line of install and the server
  'lang.help': '대시보드·명령·훅·차단 문구의 언어를 보이거나 바꿉니다. 언어를 주지 않으면 지금 언어와 그렇게 정해진 까닭을 보입니다. 바꾼 언어는 TrustButMask를 다시 시작하지 않아도 바로 쓰고, 열어 둔 대시보드는 새로 고치면 바뀝니다.',
  'lang.values': '언어',
  'lang.onlyValues': '쓸 수 있는 값은 ko(한국어)와 en(영어)뿐입니다.',
  // lang: ko | en; why: chosenLanguage's (file, installed, os, unread)
  'lang.current': (lang, /** @type {'file' | 'installed' | 'os' | 'unread'} */ why) =>
    `지금 언어는 ${lang === 'ko' ? '한국어' : '영어'}입니다(${{ file: '언어 파일에 적힘: 설치할 때나 이 명령·대시보드에서 정함', installed: '언어를 고를 수 있기 전 버전으로 설치함', os: 'OS 언어를 따름', unread: '언어 파일이나 상태 폴더를 읽지 못해 한국어로 보임' }[why]}).`,
  'lang.change': (command) => `바꾸려면: ${command}`,
  'lang.set': (lang) => `언어를 ${lang === 'ko' ? '한국어' : '영어'}로 정했습니다. 열어 둔 대시보드는 새로 고치면 바뀝니다.`,
  'lang.writeFailed': (why) => `언어 파일을 쓰지 못했습니다: ${why}`,
  // The line install and the server show when the language came from the OS, with lang.useThis of the other table
  'lang.fromOs': '한국어(OS 언어를 따름).',
  // command: trustbutmask language (or the npm form); the way to switch to this table's language
  'lang.useThis': (command) => `한국어로 바꾸려면: ${command} ko`,

  // scripts/cowork-plugin.mjs and cowork-files.mjs: `trustbutmask cowork-plugin`
  'cowork.help': 'Claude 데스크톱 앱의 Cowork에 올릴 플러그인 파일(zip)을 만듭니다. 이 플러그인은 Claude Code에 설치한 것과 같은 훅으로, 복원하지 않은 자리표시자가 든 도구 실행을 막습니다. 저장소 폴더를 옮기거나 Node를 바꾸면 다시 만들어 올려야 합니다. WSL에서 실행하면 Windows의 앱에 올릴 파일을 만듭니다.',
  // wsl: made for Windows (name: the zip's in the Downloads folder); path: the default out, elsewhere
  'cowork.outHelp': (wsl, name, path) => `만들 파일 경로(기본 ${wsl ? `Windows 다운로드 폴더의 ${name}` : path})`,
  'cowork.onlyOut': '쓸 수 있는 옵션은 --out(만들 파일 경로)뿐입니다.',
  'cowork.outMissing': '--out 다음에 만들 파일 경로를 적으세요.',
  'cowork.outWindows': '--out에는 WSL 경로를 적으세요.',
  'cowork.outWindowsExample': `예: C:\\Users\\<사용자>\\Downloads는 /mnt/c/Users/<사용자>/Downloads입니다.`,
  'cowork.platform': 'Cowork 플러그인은 macOS나 WSL에서만 만들 수 있습니다.',
  'cowork.platformWhy': 'Windows의 Claude 데스크톱 앱은 WSL에 설치한 TrustButMask에 붙입니다. 순서는 설명서의 Cowork 절에 있습니다.',
  'cowork.noDistro': 'WSL 배포판 이름(WSL_DISTRO_NAME)을 알 수 없습니다.',
  'cowork.noDistroFix': 'WSL 터미널에서 직접 실행하세요.',
  'cowork.noWinHome': 'Windows 사용자 폴더를 찾지 못했습니다.',
  // example: a path to give, with cowork.userArg for the user's folder
  'cowork.noWinHomeFix': (example) => `--out으로 만들 파일 경로를 정하세요(예: --out ${example}).`,
  'cowork.userArg': '<사용자>',
  'cowork.notZip': '--out 파일 이름은 .zip으로 끝나야 합니다.',
  'cowork.noFolder': (path) => `폴더가 없습니다: ${path}`,
  'cowork.noFolderFix': '--out으로 있는 폴더 안의 경로를 정하세요.',
  'cowork.homeDiffers': (home, own) => `HOME(${home})이 이 사용자의 홈 폴더(${own})와 다릅니다.`,
  'cowork.homeDiffersFix': 'HOME을 바꾸지 않은 WSL 터미널에서 실행하세요.',
  'cowork.badNames': 'WSL 배포판 이름과 사용자 이름에 영문자·숫자·. _ - 밖의 글자가 있으면 훅 명령에 넣을 수 없습니다.',
  // value: as written in JSON (quoted)
  'cowork.badHookArg': (value) => `훅 명령에 넣을 수 없는 글자가 있습니다: ${value}`,
  'cowork.writeFailed': (code) => `플러그인 파일을 만들지 못했습니다: ${code}`,
  // path: the zip, as Windows writes it on WSL
  'cowork.made': (path) => `Cowork 플러그인 파일을 만들었습니다: ${path}`,
  // distro: the WSL distribution the hook calls (on WSL only)
  'cowork.upload': (distro) => `이 파일을 Claude 데스크톱 앱의 플러그인 화면에서 올리세요. 설치를 마친 Cowork 세션부터 훅이 동작합니다.${distro ? ` 훅은 WSL 배포판 ${distro}의 TrustButMask를 부르니, 이 배포판을 지우거나 이름을 바꾸면 다시 만들어 올리세요.` : ''} 순서는 설명서의 Cowork 절에 있습니다.`,

  // src/dashboard.ts: the server's log, after [warn] (the activity record the dashboard shows)
  'activity.readFailed': (why) => `요청 기록을 읽지 못해 처음부터 셉니다: ${why}`,
  'activity.saveFailed': (why) => `요청 기록을 저장하지 못했습니다: ${why}`,

  // scripts/inspector-setup.mjs and shadow-setup.mjs alike: the steps' titles and what fails in both
  'setup.stepPackages': '패키지',
  'setup.stepSandbox': '샌드박스',
  'setup.sandboxDetail': 'TrustButMask처럼 네트워크·쓰기·홈 폴더를 막은 채 띄워 봅니다.',
  'setup.pipFailed': '패키지를 설치하지 못했습니다. 위의 오류를 확인하세요.',
  // code: the error's code, else its name
  'setup.portFailed': (code) => `샌드박스를 확인할 포트를 열지 못했습니다(${code}).`,
  'setup.reportIfAgain': '다시 실행해도 같으면 프로젝트에 알려 주세요.',

  // scripts/inspector-setup.mjs: `trustbutmask inspector-setup`. path: the --python value (a name,
  // path or version, uv takes 3.12), or python3; offFix's is the config file's. Paths are under ~
  'ocrSetup.help': (venv, venvCommand) => `이미지·PDF의 글자를 읽는 OCR 검사기를 설치합니다(설정 inspectBinary). ${venv}에 Python 가상 환경을 만들어 버전과 해시를 고정한 패키지를 설치하고, OCR 모델을 미리 받은 뒤 TrustButMask와 같은 샌드박스에서 한 번 띄워 확인합니다. uv가 있으면 uv를, 없으면 ${venvCommand}와 pip를 씁니다. uv 없이 설치할 때 Python 환경이 이미 있으면 그대로 씁니다.`,
  'ocrSetup.pythonHelp': '쓸 Python(3.11 이상)을 이름이나 경로로 정합니다(uv가 있으면 3.12 같은 버전으로도 정할 수 있습니다)',
  'ocrSetup.onlyPython': '쓸 수 있는 옵션은 --python(쓸 Python 지정)뿐입니다.',
  'ocrSetup.pythonMissing': '--python 다음에 쓸 Python의 이름이나 경로를 적으세요.',
  // inspector.py warm_up's English line, as printed above
  'ocrSetup.checkLine': "위에 'did not read its check line'이 보이면 OCR 엔진이 시험 줄의 숫자를 읽지 못한 것입니다. 다시 실행해도 같으면 프로젝트에 알려 주세요.",
  'ocrSetup.pythonNotFound': (path) => `--python으로 지정한 Python(${path})을 찾을 수 없습니다.`,
  'ocrSetup.pythonNotFoundFix': '이름이나 경로를 확인한 뒤 다시 실행하세요.',
  'ocrSetup.venvFailed': 'Python 환경을 만들지 못했습니다. 위의 오류를 확인하세요.',
  'ocrSetup.title': 'TrustButMask OCR 검사기 설치',
  'ocrSetup.stepPython': 'Python 환경',
  'ocrSetup.uvNotFound': (path) => `--python으로 지정한 Python(${path})을 uv가 찾지 못했다면 이름이나 버전을 바꿔 다시 실행하세요.`,
  'ocrSetup.noPython': 'uv도 python3도 찾을 수 없습니다.',
  'ocrSetup.noPythonFix': 'uv(https://docs.astral.sh/uv/)나 Python 3.11 이상을 설치한 뒤 다시 실행하세요. uv는 맞는 Python을 직접 받아 옵니다.',
  'ocrSetup.unknownVersion': (path) => `${path}에서 Python 버전을 알 수 없습니다. Python이 맞는지 확인하세요.`,
  'ocrSetup.tooOld': (path, version) => `Python 3.11 이상이 필요합니다(${path}: ${version}).`,
  'ocrSetup.tooOldFix': 'uv를 설치하거나, 3.11 이상을 --python으로 지정해 다시 실행하세요.',
  'ocrSetup.venvKept': 'Python 환경이 이미 있어 그대로 씁니다.',
  'ocrSetup.stepModels': 'OCR 모델',
  'ocrSetup.modelsDetail': 'OCR 검사기를 한 번 띄워 받습니다. 처음에는 수십 MB를 내려받습니다.',
  'ocrSetup.modelsMissing': 'OCR 모델을 받지 못했습니다. 위의 오류를 확인하세요.',
  'ocrSetup.modelsMissingFix': '인터넷에 연결된 상태에서 다시 실행하세요.',
  'ocrSetup.unavailable': 'OCR 검사기에 필요한 패키지가 빠졌거나 OCR이 시험 글자를 읽지 못했습니다. 위의 오류를 확인하세요.',
  'ocrSetup.unavailableFix': '패키지가 빠졌다면 다시 실행해 설치합니다.',
  // error: the inspector's own code (English), when it gave one
  'ocrSetup.notReady': (error) => `OCR 검사기가 준비되지 않았습니다${error ? `(${error})` : ''}. 위의 오류를 확인하세요.`,
  'ocrSetup.installThenRerun': '설치한 뒤 다시 실행하세요.',
  // bwrap's own English errors, as printed above
  'ocrSetup.bwrapUserns': 'Linux에서 bubblewrap이 뜨지 못했다면(위에 "setting up uid map", "No permissions to create new namespace", "Operation not permitted"), 이 시스템이 일반 사용자의 사용자 네임스페이스를 막고 있는 것입니다.',
  'ocrSetup.bwrapApparmor': 'Ubuntu 23.10 이후는 AppArmor가 막습니다(kernel.apparmor_restrict_unprivileged_userns가 1). 배포판의 bubblewrap 패키지(/usr/bin/bwrap)를 쓰고 있는지, 관리자가 user.max_user_namespaces나 kernel.unprivileged_userns_clone(Debian 계열)을 0으로 두지 않았는지 확인하세요.',
  'ocrSetup.sandboxNotReady': (error) => `샌드박스 안에서 OCR 검사기가 준비되지 않았습니다${error ? `(${error})` : ''}. 위의 오류를 확인하세요.`,
  'ocrSetup.notBlocking': "위에 'the sandbox does not block'이 보이면 샌드박스가 막아야 할 것을 막지 못한 것입니다. 다시 실행해도 같으면 프로젝트에 알려 주세요.",
  'ocrSetup.startFailed': (code) => `OCR 검사기를 띄우지 못했습니다(${code}).`,
  'ocrSetup.unknownReply': 'OCR 검사기가 알 수 없는 응답을 보냈습니다.',
  // line: the start of what it printed (the ping holds no values)
  'ocrSetup.gotLine': (line) => `받은 줄: ${line}`,
  'ocrSetup.exited': (code) => `OCR 검사기가 응답 없이 끝났습니다(종료 코드 ${code}). 위의 오류를 확인하세요.`,
  'ocrSetup.ready': 'OCR 검사기 준비됨',
  // before the service's restart command
  'ocrSetup.restartLabel': '다시 시작',
  'ocrSetup.off': '설정의 inspectBinary가 "off"라 TrustButMask는 이 OCR 검사기를 쓰지 않습니다.',
  'ocrSetup.offFix': (path) => `쓰려면 ${path}에서 inspectBinary를 빼거나 "strip"으로 바꾼 뒤 TrustButMask를 다시 시작하세요.`,
  // mode: the config's inspectBinary, strip, block or redact, and pdf its PDFs' (config.ts pdfMode); undefined when the config could not be read
  'ocrSetup.done': (mode, pdf) =>
    `이제 이미지·PDF 속 글자를 읽습니다. ${Object.hasOwn(IMAGE_DONE, mode) && Object.hasOwn(PDF_DONE, pdf) ? `${IMAGE_DONE[mode]}, ${PDF_DONE[pdf]}` : '마스킹할 값이 보이는 파일은 설정(inspectBinary·inspectPdf)에 따라 빼고 보내거나 요청을 차단합니다.'}`,
  'ocrSetup.allBlocked': '다만 설정의 allowBinary가 false라 지금은 이미지·PDF가 든 요청을 모두 차단합니다. 대시보드 설정에서 이미지·PDF를 켜면 검사해서 보냅니다.',
  'ocrSetup.noRestart': '실행 중인 TrustButMask도 다음 파일부터 씁니다. 다시 시작하지 않아도 됩니다.',

  // scripts/shadow-setup.mjs: `trustbutmask shadow-setup` (names: the models', joined with ", ")
  // setup: inspector-setup's command; hub: "Hugging Face"; first, second: the two models' names
  'modelSetup.help': (setup, hub, first, second) => `AI 관찰 모드의 탐지 모델을 설치합니다. OCR 검사기를 먼저 설치해야 합니다(${setup}). ${hub}에서 고정한 버전의 모델 파일을 받아 SHA-256을 확인하고, TrustButMask와 같은 샌드박스에서 모델마다 한 번 띄워 확인합니다. 기본은 두 모델을 모두 설치합니다: ${first}(${FIRST_MODEL}), ${second}(${SECOND_MODEL}).`,
  'modelSetup.modelHelp': (names) => `한 모델만 설치합니다(${names})`,
  'modelSetup.onlyModel': '쓸 수 있는 옵션은 --model(모델 이름)뿐입니다.',
  'modelSetup.modelMissing': (names) => `--model 다음에 모델 이름을 적으세요: ${names}`,
  'modelSetup.title': 'TrustButMask AI 관찰 모드 탐지 모델 설치',
  'modelSetup.noInspector': 'OCR 검사기가 설치되어 있지 않습니다. 탐지 모델은 그 Python 환경과 샌드박스를 함께 씁니다.',
  'modelSetup.noInspectorFix': '먼저 설치한 뒤 다시 실행하세요.',
  'modelSetup.noPip': 'OCR 검사기의 Python 환경에 pip가 없습니다(uv로 만든 환경일 수 있습니다).',
  'modelSetup.noPipFix': 'uv를 설치하거나 pip를 넣은 뒤 다시 실행하세요.',
  'modelSetup.stepFiles': '모델 파일',
  'modelSetup.filesBoth': `두 모델을 받습니다. 두 번째(${SECOND_MODEL})는 약 300MB입니다.`,
  // size: the file's, in MB
  'modelSetup.fileKept': (size) => `${size}, 해시 일치`,
  'modelSetup.allKept': '이미 받아 두었습니다(해시 일치).',
  'modelSetup.fetchFailed': (why) => `모델을 받지 못했습니다: ${why}.`,
  'modelSetup.filesMissing': '탐지 모델 파일을 읽지 못했습니다. 위의 오류를 확인하세요.',
  'modelSetup.filesMissingFix': '다시 실행하면 파일을 다시 확인합니다.',
  'modelSetup.unavailable': '탐지 모델에 필요한 패키지가 빠졌거나 샌드박스가 막아야 할 것을 막지 못했습니다. 위의 오류를 확인하세요.',
  // error: the model process's own code (English), or modelSetup.unknownReply or noReply
  'modelSetup.notReady': (error) => `샌드박스 안에서 탐지 모델이 준비되지 않았습니다(${error}). 위의 오류를 확인하세요.`,
  'modelSetup.ready': '탐지 모델 준비됨',
  // second: the second model was set up (a running proxy loads it only when it starts)
  'modelSetup.turnOn': (second) => `켜려면 설정에 "shadowMode": true를 넣고 TrustButMask를 다시 시작하세요(${second ? `이미 켜 두었어도 ${SECOND_MODEL}를 찾는 두 번째 모델은 다시 시작해야 씁니다` : '이미 켜 두었으면 다시 시작하지 않아도 다음 글부터 읽습니다'}).`,
  'modelSetup.unknownReply': '알 수 없는 응답',
  'modelSetup.noReply': (code) => `응답 없이 끝남, 종료 코드 ${code}`,

  // scripts/judge-setup.mjs (npm run judge-setup). github, hub: the sites' names; first: the default model
  'judgeSetup.help': (github, hub, first) => `정의한 비밀 판정의 판정 서버를 설치합니다(만드는 중인 기능, docs/context-block.md). ${github}에서 llama.cpp의 고정한 빌드를, ${hub}에서 고정한 버전의 Gemma 4 모델 파일을 받아 SHA-256을 확인하고, TrustButMask가 쓸 샌드박스에서 한 번 띄워 확인합니다. 기본 모델은 ${first}이고, 마지막에 설치한 모델을 씁니다.`,
  'judgeSetup.modelHelp': (names) => `설치할 모델(${names}). gemma-4-26b-a4b는 메모리가 32GB 이상인 컴퓨터용입니다`,
  'judgeSetup.title': 'TrustButMask 판정 서버 설치',
  'judgeSetup.unsupported': (system) => `이 시스템(${system})에서 쓸 llama.cpp 빌드가 없습니다. macOS(Apple Silicon)와 Linux(x64·arm64)만 됩니다.`,
  'judgeSetup.stepBuild': '실행기',
  'judgeSetup.stepModel': '모델 파일',
  'judgeSetup.checking': '받아 둔 파일이 있으면 해시를 확인합니다(모델은 수십 초 걸립니다).',
  'judgeSetup.progress': (pct, got, total) => `${pct}% (${got}/${total}MB)`,
  'judgeSetup.fetchFailed': (why) => `받지 못했습니다: ${why}.`,
  'judgeSetup.unpackFailed': '실행기 압축을 풀지 못했습니다. 위의 오류를 확인하세요.',
  'judgeSetup.sandboxDetail': '네트워크 대신 소켓만 열고 그 폴더에만 쓰게 한 채 띄워 봅니다.',
  'judgeSetup.notLaunched': (why, folder) => `판정 서버를 띄울 수 없습니다(${judgeWhy(why, folder)}).`,
  'judgeSetup.notReady': (error) => `샌드박스 안에서 판정 서버가 답하지 않았습니다(${error}).`,
  'judgeSetup.ready': '판정 서버 준비됨',
  'judgeSetup.next': '판정한 것을 기록하는 기능은 아직 만드는 중이라, 지금은 설치만 합니다(docs/context-block.md).',

  // scripts/install.mjs: install and uninstall. path: under ~ unless said (settings: the profile's
  // settings.json; doc: a file in docs/); command: one to copy; why: an error's message as a
  // sentence; code: an error's code, else its name. Labels go before a status line or a command,
  // padded in code
  'install.help': (services) => `이 컴퓨터가 TrustButMask를 쓰도록 설정합니다. 로그인할 때 TrustButMask를 띄우는 상시 실행(${services})을 등록하고, Claude Code 설정에 프록시 주소·훅·파일 보호 규칙을 더하고, trustbutmask 명령을 만듭니다. uninstall은 이것을 되돌립니다.`,
  'install.optNoService': '상시 실행은 등록하거나 제거하지 않습니다',
  'install.optNoSettings': 'Claude Code 설정은 고치지 않습니다',
  'install.optHarden': (command) => `Claude Code가 프록시를 거치지 않고 보내는 통신과 자동 업데이트를 끄는 설정도 더합니다(자동 업데이트가 꺼지면 ${command}로 직접 업데이트합니다)`,
  'install.optUnharden': '--harden으로 더한 설정만 뺍니다(다른 것은 그대로 둡니다)',
  'install.optDev': '이 저장소를 Claude Code로 고칠 때 씁니다(파일 보호 규칙에서 저장소 폴더를 뺍니다)',
  'install.optPurge': 'uninstall과 함께: TrustButMask가 남긴 것도 지웁니다(값 기억 파일, 키 저장소의 키, 통계·대시보드 토큰·OCR 검사기·AI 관찰 모드 모델이 든 상태 폴더, TrustButMask 설정 파일, 로그)',
  'install.optYes': '--purge와 함께: 묻지 않고 지웁니다(물어도 답할 사람이 없는 곳에서)',
  'install.helpNotes': '--harden과 --unharden은 서로, 그리고 --no-settings와 함께 쓸 수 없습니다.\n상시 실행을 등록할 곳이 없으면(Windows, systemd가 없는 WSL) 그 단계는 건너뜁니다.\n설정은 ~/.claude/settings.json(CLAUDE_CONFIG_DIR가 있으면 그 폴더의 settings.json)에 합치고 덮어쓰지 않습니다. 처음 설치하기 전 파일은 settings.json.bak으로 남깁니다.',
  'install.guide': (path) => `설명서: ${path}`,
  // options: the ones it takes, joined with ", "
  'install.known': (options) => `쓸 수 있는 것은 ${options}뿐입니다.`,
  'install.configDirRelative': (dir) => `CLAUDE_CONFIG_DIR가 절대 경로가 아닙니다(${dir}). Claude Code는 시작한 폴더마다 다르게 풀기 때문에 어느 settings.json을 고칠지 정할 수 없습니다. 절대 경로로 바꾼 뒤 다시 실행하세요.`,
  'install.hardenWith': '--harden은 uninstall·--unharden과 함께 쓸 수 없습니다.',
  'install.unhardenUninstall': '--unharden은 uninstall과 함께 쓸 수 없습니다. uninstall이 --harden 키도 함께 뺍니다.',
  'install.purgeOnlyUninstall': '--purge는 uninstall과 함께만 씁니다.',
  'install.purgeHow': (command) => `지우려면: ${command}`,
  'install.purgeAlone': '--purge는 상시 실행과 settings를 모두 빼야 지울 수 있어 다른 옵션과 함께 쓸 수 없습니다.',
  'install.yesOnlyPurge': '--yes는 --purge와 함께만 씁니다.',
  // home: HOME as JSON (quoted)
  'install.noHome': (home) => `홈 폴더를 알 수 없어(HOME=${home}) 지우지 않았습니다.`,
  // option: --harden or --unharden
  'install.settingsOnly': (option) => `${option}은 settings.json만 고치므로 --no-settings와 함께 쓸 수 없습니다.`,
  'install.recordsFailed': (path, code) => `설치 기록(${path})을 정리하지 못했습니다(${code}). 폴더 권한을 확인한 뒤 다시 실행하세요.`,
  'install.stateDirOpen': (path) => `${path} 폴더를 다른 계정이 볼 수 있는데 권한을 좁히지 못했습니다. 폴더 주인을 확인하고 권한을 사용자만 읽고 쓰게(700) 바꾸세요.`,
  'install.fixConfig': '설정을 고친 뒤 다시 실행하세요. 아무것도 바꾸지 않았습니다.',
  // name: the environment variable; value: as given, unexpanded
  'install.tildePath': (name, value) =>
    `${name} 값이 ~로 시작합니다(${value}). 따옴표 안의 ~는 홈 폴더로 바뀌지 않아서 지금 폴더 아래의 ~ 폴더를 가리키게 됩니다. "$HOME/…"이나 절대 경로로 바꾼 뒤 다시 실행하세요.`,
  'install.relativePath': (name, value) =>
    `${name} 값이 절대 경로가 아닙니다(${value}). 상대 경로는 명령을 실행한 폴더에 따라 다른 파일을 가리킵니다. 절대 경로로 바꾼 뒤 다시 실행하세요.`,
  'install.configMissing': (path) =>
    `TRUSTBUTMASK_CONFIG로 지정한 설정 파일이 없습니다(${path}). 이대로면 그 파일에 적으려던 마스킹할 단어·도메인 없이 기본 설정으로 실행합니다. 경로가 틀렸으면 고쳐서 다시 실행하세요. 맞는 경로라면 대시보드에서 설정을 저장할 때 파일이 만들어집니다.`,
  // removed: an uninstall removed them; otherwise the install script's command stands in their place.
  // count: how many such commands
  'install.hookByHand': (backup, removed, count) =>
    `손으로 넣었거나 고친 TrustButMask 훅 명령 ${count}개를 ${removed ? '뺐습니다' : '설치 스크립트의 명령으로 바꿨습니다'}. 그 명령에 덧붙인 것이 있었다면 ${removed ? '빼기' : '바꾸기'} 전 settings 사본(${backup})에 있습니다${removed ? '' : '. 계속 쓰려면 훅을 따로 하나 두세요'}. 사본에는 요청 토큰이 들어 있을 수 있어 본인만 읽게 했습니다.`,
  // off: the profile is disconnected (src/switch.ts), so the leak comes when it is connected again;
  // inSettings: NO_PROXY or no_proxy, when settings' env has one (it replaces the shell's)
  'install.proxyRisk': (via, off, settings, inSettings, doc) =>
    `환경변수 ${via}가 설정되어 있고 NO_PROXY가 127.0.0.1을 빼 주지 않습니다. ${off ? '다시 연결하면' : '이대로면'} Claude Code가 마스킹하기 전 요청과 로그인 정보를 TrustButMask가 아닌 그 프록시로 평문으로 보냅니다. ${inSettings ? `${settings}의 env.${inSettings}` : 'Claude Code를 띄우는 셸 설정의 NO_PROXY'}에 127.0.0.1을 더하고 Claude Code를 다시 시작하세요(${doc} "세션 시작 상태 훅").`,
  'install.labelService': '상시 실행',
  'install.serviceFailed': (why) => `상시 실행을 등록하지 못했습니다: ${why}`,
  'install.serviceFailedWhy': 'settings는 고치지 않았습니다. TrustButMask가 꺼져 있으면 Claude Code 요청이 모두 실패합니다.',
  'install.startLabel': '다시 켜기',
  'install.logLabel': '로그',
  'install.notAtLogin': '로그인할 때 시작하도록 등록하지 못했습니다.',
  // key: the settings key of the wrong shape (one of SETTINGS_SHAPES); settings: its full path
  'install.badShape': (settings, key) => `${settings}: ${SETTINGS_SHAPES[key]}. 고친 뒤 다시 실행하세요.`,
  'install.nothingServiceOnly': '아무것도 바꾸지 않았습니다. 상시 실행만 제거하려면 --no-settings를 붙여 다시 실행하세요.',
  // settings: its full path
  'install.notJsonObject': (settings) => `${settings}가 올바른 JSON 객체가 아닙니다. 고친 뒤 다시 실행하세요.`,
  // key: a --harden key (env.X, or a settings key); value: the user's, as JSON
  'install.keptValue': (key, value) => `${key}가 이미 ${value}로 되어 있어 그대로 두었습니다.`,
  'install.labelSettings': '설정',
  'install.settingsDone': (settings, changed) => `${settings} ${changed ? '고침' : '바꿀 것 없음'}`,
  'install.labelSwitch': '프록시 연결',
  'install.switchedOff': '끊어 둔 상태라 그대로 두었습니다. 새로 여는 세션은 프록시를 거치지 않고 보호 없이 보냅니다.',
  'install.reconnect': (command) => `다시 연결하려면 대시보드의 관리 탭이나 ${command}`,
  'install.labelGuard': '파일 보호',
  // count: the permissions.deny rules in place
  'install.guardOn': (count) => `Claude가 대시보드 토큰·키를 읽거나 TrustButMask 설정·기록·코드를 고치지 못하게 함(permissions.deny ${count}개)`,
  'install.guardDev': (path) => `--dev: 이 저장소 폴더는 빼 둠(${path})`,
  'install.hardenOn': (count) => `${count}개 켬`,
  // dir: the CLAUDE_CONFIG_DIR in that settings file's env; run: what this run does, to do there too
  /** @param {string} settings @param {string} dir @param {'install' | 'uninstall' | 'unharden'} run */
  'install.otherConfigDir': (settings, dir, run) =>
    `${settings}의 env에 CLAUDE_CONFIG_DIR(${dir})가 있습니다. Claude Code가 그 폴더의 settings.json을 읽는다면 그 폴더${{ uninstall: '에서도 제거하세요', unharden: '에서도 --harden 설정을 빼세요', install: '로도 설치하세요' }[run]}.`,
  // url: the ANTHROPIC_BASE_URL found; restart: this run does not restart a running proxy
  'install.baseKept': (url, settings, restart) =>
    `env.ANTHROPIC_BASE_URL이 이미 ${url}로 되어 있어 그대로 두었습니다. 이대로는 프록시를 거치지 않습니다. 그 주소로 계속 보내려면 TrustButMask 설정의 upstream에 옮겨 적고, ${settings}에서 이 값을 뺀 뒤 다시 실행하세요${restart ? '. 이 설치는 실행 중인 TrustButMask를 다시 시작하지 않으므로 직접 다시 시작해야 upstream이 적용됩니다' : ''}(docs/configuration.md).`,
  // required: the proxy refuses requests without the token (the config's requireRequestToken)
  'install.tokenFileFailed': (code, required) => `요청 토큰 파일을 쓰지 못해 settings.json에 요청 토큰을 넣지 않았습니다(${code}).${required ? REFUSED : ''} 값 기억 파일 폴더에 쓸 수 있게 한 뒤 다시 실행하세요.`,
  // header: the request token header's name; tokenFile: where the token is
  'install.headersInShell': (settings, required, header, tokenFile) =>
    `ANTHROPIC_CUSTOM_HEADERS가 ${settings} 밖(셸 등)에 있어 settings.json에 요청 토큰을 넣지 않았습니다(넣으면 settings.json의 값이 셸의 값을 대신해 셸에 둔 헤더가 빠집니다).${required ? `${REFUSED} 그 값에 ${header}: <${tokenFile}의 내용> 줄을 더하거나 설정 파일에 "requireRequestToken": false를 넣으세요.` : ' 설정의 "requireRequestToken"이 false라 토큰 없는 요청도 받습니다.'}`,
  'install.chmodFailed': (settings, code) => `요청 토큰이 든 ${settings}을(를) 본인만 읽게 바꾸지 못했습니다(${code}). 이 컴퓨터의 다른 OS 사용자가 그 파일을 읽을 수 있으면 직접 권한을 좁히세요(chmod 600).`,
  // command: the trustbutmask command's path; records: the unnamed ones, joined; dir: the state folder
  'install.unnamedKeptCommand': (command, records, dir) => `어느 프로필인지 알 수 없는 설치 기록이 남아 있어 ${command}를 남겼습니다: ${records}(${dir}). 그 프로필의 CLAUDE_CONFIG_DIR로 제거하세요.`,
  'install.serviceLeft': '상시 실행은 남아 있어 TrustButMask가 계속 돕니다. 쓰지 않으면 상시 실행도 빼세요.',
  'install.labelCommand': '명령',
  // what: a path, or the key store keystore.place names
  'install.removed': (what) => `${what} 지움`,
  'install.removeFailed': (path, why) => `${path}를 지우지 못했습니다: ${why}`,
  // path: settings.json's full path when that write failed
  'install.writeFailed': (path, why) => `${path}를 쓰지 못했습니다: ${why}`,
  'install.useNpm': (path) => `대신 이 폴더에서 npm run으로 실행하세요(${path}).`,
  'install.foreign': (path) => `${path}에 TrustButMask가 만들지 않은 파일이 있어 그대로 두었습니다.`,
  // same: the command was there already as it would be written
  'install.launcherDone': (same) => `trustbutmask ${same ? '바꿀 것 없음' : '만듦'}`,
  // dir: the command's folder; path: the command
  'install.notOnPath': (dir, path) => `${dir}가 PATH에 없어 trustbutmask를 이름만으로 실행할 수 없습니다. 셸 설정(~/.zshrc 등)에 이 줄을 더하고 새 터미널을 여세요. 그 전에는 전체 경로(${path})로 실행합니다.`,
  // --no-settings: settings, when its env has ANTHROPIC_CUSTOM_HEADERS (else the line goes where the
  // URL went); failed: the token file could not be written (its code)
  'install.noSettingsToken': (settings, header, tokenFile, failed) =>
    `--no-settings라 Claude Code 설정에 요청 토큰을 넣지 않았습니다. ${settings !== undefined ? `${settings}의 ANTHROPIC_CUSTOM_HEADERS(셸의 값보다 우선합니다)에` : 'ANTHROPIC_BASE_URL을 넣은 곳의 ANTHROPIC_CUSTOM_HEADERS에'} ${header}: <${tokenFile}의 내용>${failed ? `(그 파일을 쓰지 못했습니다: ${failed}. 값 기억 파일 폴더에 쓸 수 있게 한 뒤 다시 실행하세요)` : ''} 줄을 더하세요. 없으면 TrustButMask가 요청을 차단합니다. 확인하지 않으려면 설정 파일에 "requireRequestToken": false를 넣으세요.`,
  'install.otherProfiles': '다른 Claude Code 프로필에도 설치되어 있어 지우지 않았습니다. 값 기억 파일은 모든 프로필이 함께 쓰고, 그 프로필의 설치 기록도 이 폴더에 있습니다. 그 프로필을 먼저 빼고 다시 실행하세요.',
  'install.unnamedRecords': (records, dir, command) => `어느 프로필인지 알 수 없는 설치 기록: ${records}(${dir}). 그 프로필의 CLAUDE_CONFIG_DIR로 ${command}를 실행하세요.`,
  /** @param {'purge' | 'uninstall' | 'unharden' | 'harden' | 'install'} run */
  'install.title': (run) =>
    ({ purge: 'TrustButMask 제거 (--purge)', uninstall: 'TrustButMask 제거', unharden: 'TrustButMask --harden 설정 빼기', harden: 'TrustButMask 설치 (--harden)', install: 'TrustButMask 설치' })[run],
  'install.purgeList': '상시 실행과 settings에서 뺀 뒤 아래를 지웁니다. 되돌릴 수 없습니다.',
  // after a folder's path and its slash
  'install.ifEmpty': '(비었을 때만)',
  // mac: the key store is the Keychain (else Secret Service)
  'install.purgeKey': (mac) => `${mac ? '키체인' : 'Secret Service'}의 TrustButMask 키(있으면). 다른 경로의 값 기억 파일이 있다면 그것도 열 수 없게 됩니다.`,
  'install.purgeLeft': (paths) => `이름이 흔해 사용자 파일일 수 있어 남깁니다(값은 들어 있지 않음): ${paths}`,
  'install.cannotAsk': '지울지 물어볼 수 없습니다. 확인 없이 지우려면 --yes를 붙이세요.',
  'install.askPurge': '모두 지울까요? [y/N] ',
  'install.settingsUnchanged': 'settings와 설치 기록은 그대로입니다. 고친 뒤 다시 실행하세요.',
  'install.labelRecord': '설치 기록',
  'install.labelLanguage': '언어',
  // command: the language command to change it with (trustbutmask language, or the npm form)
  'install.languageUnread': (command) => `언어 파일이나 상태 폴더를 읽지 못해 언어를 적지 않았습니다. 지금은 한국어로 보입니다. 정하려면: ${command} [ko|en]`,
  'install.languageFailed': (path, reason) => `언어 파일을 쓰지 못했습니다(${path}): ${reason}`,
  'install.languageStopped': 'settings와 상시 실행은 바꾸지 않았습니다. 고친 뒤 다시 실행하세요.',
  'install.stillUp': (port) => `TrustButMask가 아직 ${port}번 포트에서 응답해 지우지 않았습니다(npm start로 띄운 것 등). 상시 실행과 settings는 이미 뺐습니다. TrustButMask를 멈춘 뒤 다시 실행하세요.`,
  'install.rerunLabel': '다시 실행',
  'install.labelPurged': '지움',
  'install.places': (count) => `${count}곳`,
  'install.purgeFailed': (path, code) => `${path}를 지우지 못했습니다(${code}).`,
  'install.labelKey': '키',
  'install.keyKept': '값 기억 파일을 지우지 못해 키 저장소의 키는 남겨 두었습니다.',
  'install.noKeyLeft': '키 저장소에 남은 키 없음',
  'install.keyRemoveFailed': (why) => `키 저장소의 키를 지우지 못했습니다: ${why}`,
  'install.keyLeft': (doc) => `키 저장소의 TrustButMask 키가 남아 있습니다. 직접 지우려면 ${doc} "값 기억 파일과 키 지우기"를 보세요.`,
  'install.purgeFilesLeft': '지우지 못한 파일이 있습니다. 권한을 확인한 뒤 직접 지우거나 다시 실행하세요.',
  // settings: another profile's (full path); off: it is disconnected
  'install.otherProfileLeft': (settings, off) =>
    off ? `${settings}는 프록시 연결을 끊어 둔 프로필이라 지금은 프록시를 거치지 않지만 훅과 설치 기록이 남아 있습니다. 그 프로필도 빼려면 이렇게 실행하세요.` : `${settings}는 아직 이 프록시를 가리킵니다. 그 프로필도 빼려면 이렇게 실행하세요.`,
  // Linux with no secret-tool (keyToolWhere): a vault there already (it cannot start), or none yet
  'install.keyCannotOpen': (shellOnly, doc) => `${keyToolWhere(shellOnly)} 값 기억 파일의 키를 열지 못해 TrustButMask가 시작하지 않습니다. 그동안 Claude Code 요청은 모두 실패합니다. ${keyToolFix(doc)}`,
  'install.keyNowhere': (shellOnly, doc) => `${keyToolWhere(shellOnly)} 값 기억 파일의 키를 둘 곳이 없습니다. 이대로는 기억한 값을 메모리에만 둡니다. TrustButMask를 다시 시작할 때마다 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다. ${keyToolFix(doc)}`,
  'install.notesTitle': '주의',
  'install.startByHand': 'TrustButMask를 띄우세요. 띄우기 전에는 Claude Code 요청이 모두 실패합니다.',
  'install.reconnectStep': '프록시에 다시 연결하세요. 끊어 둔 동안 새로 여는 세션은 프록시를 거치지 않고 보호 없이 보냅니다.',
  'install.restartSessions': '열려 있는 Claude Code 세션을 다시 시작하세요. 그래야 설정이 적용됩니다.',
  // service: this run takes the service out too (without --no-service), so open sessions would send
  // to nothing
  'install.restartSessionsUninstall': (service) => `열려 있는 Claude Code 세션을 다시 시작하세요.${service ? ' 그대로 두면 멈춘 TrustButMask로 요청해 모두 실패합니다.' : ''}`,
  // --no-settings uninstall, settings still holding our URL. removed: the service was taken out now
  'install.stillPoints': (removed, settings) =>
    `settings.json을 고치지 않았으므로 Claude Code는 여전히 ${removed ? '멈춘 TrustButMask로' : 'TrustButMask로'} 요청을 보냅니다. ${removed ? '열려 있는 세션과 새로 여는 세션 모두 요청이 실패하니' : 'TrustButMask가 꺼져 있으면 열려 있는 세션과 새로 여는 세션 모두 요청이 실패하니'}, settings에서도 빼고 세션을 다시 시작하세요(${settings}).`,
  'install.offStillPoints': (removed, settings) =>
    `프록시 연결을 끊어 둔 상태라 지금은 프록시를 거치지 않지만, 다시 연결하면 ${removed ? '멈춘 TrustButMask로 보내 요청이 실패합니다' : 'TrustButMask로 보내므로 꺼져 있으면 요청이 실패합니다'}. 남은 훅과 설치 기록도 빼려면 이렇게 실행하세요(settings: ${settings}).`,
  // No example number here: a screenshot of this output would itself be left out for holding one.
  'install.checkItWorks': '작동을 확인하세요. 대시보드의 마스킹 미리보기에 아무 전화번호나 넣으면 자리표시자로 바뀌어야 합니다.',
  'install.nextTitle': '다음 할 일',
  'install.recommendTitle': '권장',
  // claude.ai connectors left on: by a value in settings' env (set), or by nothing turning them off
  'install.connectorsSet': (settings) => `${CONNECTORS_ON} 커넥터를 쓰지 않는다면 ${settings}의 env.ENABLE_CLAUDEAI_MCP_SERVERS를 "false"로 바꾸세요.`,
  'install.connectorsUnset': `${CONNECTORS_ON} 커넥터를 쓰지 않는다면 --harden으로 다시 실행해 끄세요. 프록시를 거치지 않는 다른 통신과 자동 업데이트도 함께 꺼집니다.`,
  'install.moreLabel': '자세히',
  // path: docs/security-review.md, which is in Korean only
  'install.securityDoc': (path) => path,
  'install.leftTitle': '남은 것',
  'install.notDeleted': 'TrustButMask가 지우지 않는 것입니다.',
  'install.leftHistory': 'Claude Code 대화 기록',
  'install.leftHistoryWhy': '마스킹하기 전의 원문이 평문으로 남아 있습니다. claude purge로 지웁니다.',
  'install.leftJournal': 'journalctl의 trustbutmask 기록(값은 없음)은 저널 보관 기간이 지나면 지워집니다.',
  'install.leftBak': (path) => `설치 전 settings 사본입니다(${path}).`,
  'install.leftHooksBak': (path) => `손으로 넣었거나 고친 훅 명령을 바꾸거나 빼기 전 settings 사본입니다(${path}).`,
  'install.leftRepoLabel': '이 폴더',
  'install.leftRepo': (path) => `${path}. 이제 지워도 됩니다. 디버그용 TRUSTBUTMASK_DUMP_DIR을 썼다면 그 폴더도 지웁니다.`,
  'install.historyDoc': (doc) => `${doc} "로컬 대화 기록 정리"`,
  'install.keptForReinstall': '값 기억 파일·키·대시보드 토큰·설정 파일은 남겨 두었습니다. 다시 설치하면 그대로 이어서 씁니다.',
  'install.purgeAllLabel': '모두 지우려면',
  'install.updateLabel': '업데이트할 때',
  'install.uninstallLabel': '제거할 때',
};
