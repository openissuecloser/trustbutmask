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
 * The kinds that can be left unprotected (src/protect.ts SKIPPABLE) by the names of the dashboard's
 * switches (src/dashboard/app.js skipName: IP is "IP 주소" there, "IP(옛 버전)" in its KIND_NAMES).
 * @type {Record<string, string>}
 */
const SKIP_NAMES = {
  SECRET: '비밀번호·키', RRN: '주민번호', DRIVER_LICENSE: '운전면허번호', PASSPORT: '여권번호', HEALTH_INS: '건강보험증번호', BANK_ACCOUNT: '계좌번호', CARD: '카드번호', BRN: '사업자번호', ECOM_REG: '통신판매업 신고번호',
  PHONE: '전화번호', EMAIL: '이메일', ADDRESS: '주소', PLATE: '차량 번호', IP: 'IP 주소', MAC: 'MAC 주소', AWS_ACCOUNT: 'AWS 계정', WALLET: '지갑 주소', HANDLE: '메신저·SNS 계정', LINK_ID: '링크 ID',
};

/**
 * What happens to images and PDFs while the OCR inspector is not set up (config "inspectFail").
 * @type {Record<string, string>}
 */
const FILES = { strip: '빼고 보냅니다', block: '담은 요청을 차단합니다', send: '검사 없이 보냅니다' };

const MEMORY_ONLY = '기억한 값을 메모리에만 둡니다. TrustButMask를 다시 시작하면 자리표시자 번호가 처음부터 다시 매겨지고 통계도 남지 않습니다';

const REMOVE = '대화에서 빼거나(/rewind 또는 /clear)';
const STAYS = '그 파일이 대화에 남아 있는 동안은 다음 요청도 차단됩니다.';

/**
 * Why an image's or PDF's metadata could not be cleaned. The dashboard has its own copy (src/dashboard/app.js UNCLEAN).
 * @type {Record<import('../src/binmeta.ts').UncleanReason, string>}
 */
const UNCLEAN = {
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
const installAt = (run) => (run.inRepo ? `TrustButMask 폴더에서 ${run.cmd}` : run.cmd);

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
 * The kinds a shadow-mode candidate is remembered as (src/shadow-watch.ts SHADOW_MASK_KIND).
 * @type {Record<(typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND)[keyof typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND], string>}
 */
const SHADOW_KINDS = { NAME: '사람 이름', ADDRESS: '주소', ORG: '조직 이름', SECRET: '비밀번호·키', INTERNAL_ID: '내부 번호' };

/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // a kind that can be left unprotected, by its switch's name; one not known here as its code
  'kind.skipName': (kind) => (Object.hasOwn(SKIP_NAMES, kind) ? SKIP_NAMES[kind] : kind),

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
  'status.inspector.unavailable': (files, run) => `\n⚠️ OCR 검사기가 설치되지 않아 이미지·PDF를 ${FILES[files]}. ${place(run)}을 실행하세요`,
  'status.inspector.modelsMissing': (files, run) => `\n⚠️ OCR 모델이 없어 이미지·PDF를 ${FILES[files]}. ${place(run)}을 다시 실행하세요`,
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
  // kinds: the kinds found, joined
  'block.fileValues': (kinds) => `이미지·PDF 속 글자에서 마스킹할 값(${kinds})이 보여 요청을 차단했습니다. 이미지·PDF 안의 글자는 자리표시자로 바꿀 수 없습니다. ${REMOVE}, 값이 보이지 않게 다시 찍어 보내세요. ${STAYS}`,
  // failed: why (FAILED), next: FAILED_NEXT, setup: the OCR inspector's setup command. Not set up: on
  // by default, so this is what a user who never set it up meets first.
  'block.inspectFailed': (/** @type {import('../src/inspect.ts').InspectFailure} */ failed, /** @type {keyof typeof FAILED_NEXT} */ next, /** @type {string} */ setup) => {
    const why = failed === 'models-missing' ? `${FAILED[failed]}. ${setup}을 다시 실행하세요` : FAILED[failed];
    const fix = failed === 'unavailable'
      ? `${setup}으로 OCR 검사기를 설치하거나, 검사하지 않으려면 설정의 "inspectBinary"를 "off"로 바꾸세요`
      : `${REMOVE}, 설정의 "inspectFail"을 "send"로 바꾸세요`;
    return `이미지·PDF 속 글자를 검사하지 못해 요청을 차단했습니다(${why}). ${fix}. ${FAILED_NEXT[next]}`;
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
  'config.inspectBinary': '"inspectBinary"는 "off", "strip", "block" 중 하나여야 합니다.',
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
  'server.inspector.unavailable': (files, setup) => `OCR 검사기가 설치되지 않아 이미지·PDF를 ${FILES[files]}.\n설치하려면(TrustButMask는 다시 시작하지 않아도 됩니다): ${setup}\n검사 없이 보내려면 설정에 넣으세요: "inspectBinary": "off", "allowBinary": true`,
  // reason: the inspector's state as a code (crashed, timeout, …), not a sentence
  'server.inspector.notReady': (reason) => `OCR 검사기가 준비되지 않았습니다(${reason}).\n위의 [inspector] 줄을 확인하세요. 다음 파일이 오면 다시 시작합니다.`,
  'server.shadow.fileRemove': (code) => `AI 관찰 모드 후보 파일을 지우지 못했습니다: ${code}`,
  'server.shadow.noModel': (setup) => `AI 관찰 모드를 켰지만 탐지 모델이 설치되지 않았습니다. 설치하세요(그다음 TrustButMask를 다시 시작하지 않아도 됩니다): ${setup}`,
  // second: the second model (secrets, internal numbers) is set up. kept: candidates are saved encrypted
  'server.shadow.on': (second, kept) => `AI 관찰 모드를 켭니다. 보낸 글에서 ${second ? '사람 이름·주소·조직 이름과 비밀번호·키·내부 번호로' : '사람 이름·주소·조직 이름으로'} 보이는 값을 찾아 대시보드 통계 탭에 보입니다. 후보는 ${kept ? '암호화해 값 기억 파일 옆에 둡니다' : '메모리에만 있습니다'}.`,
  'server.shadow.noSecond': (setup) => `비밀번호·키·내부 번호를 찾는 두 번째 탐지 모델은 설치되지 않아 쓰지 않습니다. 쓰려면 설치한 뒤 대시보드에서 AI 관찰 모드를 껐다 켜거나 TrustButMask를 다시 시작하세요: ${setup}`,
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
  'proxy.shadowMasked': (/** @type {keyof typeof SHADOW_KINDS} */ kind) => `후보 하나를 기억한 값(${SHADOW_KINDS[kind]})으로 옮겼습니다.`,
  'proxy.shadowSet': (on, reason) => `AI 관찰 모드를 ${on ? '켜지' : '끄지'} 못했습니다: ${reason}`,
  'proxy.shadowFeed': (reason) => `보낸 글을 넘기지 못했습니다: ${reason}`,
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
  // change: what the save changed (src/settings.ts describeChange); team: the shared files' counts
  // before and after, when their entries changed
  'proxy.saved': (change, team) => `대시보드에서 저장함: ${change}${team ? `, 공용 파일 ${team[0]}→${team[1]}개(항목 바뀜)` : ''}`,
  'proxy.switched': (on, state) => `프록시 연결 ${on ? '연결' : '끊음'} (${state})`,
  'proxy.browser': (origin) => `브라우저에서 온 요청(origin ${origin})`,
  'proxy.notAccepted': '받지 않는 요청',
  'proxy.forwardFailed': (method, code) => `${method} 전달: ${unreachable(code)}`,
  'proxy.upstreamFailed': (code) => unreachable(code),
  'proxy.vaultSaveFailed': (reason) => `값 기억 파일을 저장하지 못했습니다: ${reason}`,
  'proxy.apiError': (status, type) => `API 오류: HTTP ${status}${type ? ` (${type})` : ''}`,
  // counts: KIND=n pairs
  'proxy.unrestored': (counts) => `복원하지 못한 자리표시자: ${counts}`,
};
