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
};
