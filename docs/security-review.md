# 보안 검토용 요약

팀의 Claude Code 사용을 검토하는 보안 담당자를 위한 한 장짜리 요약이다. 근거와 한계는 [동작 방식](how-it-works.md), 탐지하는 유형은 [탐지 규칙](detection.md), 마스킹하는 서비스·플랫폼 이름 목록은 [README](../README.ko.md#무엇을-마스킹하나)에 있다. 형식별 세부 조건은 코드([src/detect.ts](../src/detect.ts))와 테스트가 기준이다.

## 한 줄 요약

TrustButMask는 개발자 PC에서 돌며 Claude Code가 Anthropic API로 보내는 요청에서 개인정보·비밀번호·키·지정한 기밀을 자리표시자로 바꿔 보낸다. **유출을 줄이는 도구이지 막는 장치가 아니다.** 형식이 없는 기밀은 등록하지 않으면 못 잡고, 프롬프트 인젝션은 막지 못한다.

이 문서에서 마스킹은 개인정보 처리 지침의 마스킹(값을 `*` 등으로 덮어 되돌릴 수 없게 하는 처리)과 달리, 값을 자리표시자로 바꿔 보내고 응답에서 정한 범위만 원래 값으로 복원하는 것을 말한다(값과 자리표시자의 대응은 개발자 PC에 암호화해 둔다).

## 무엇을 보장하나

| 항목 | 내용 |
|---|---|
| 보호 대상 | Claude Code → Anthropic API 요청 본문(`POST /v1/messages`, `count_tokens`). `ANTHROPIC_BASE_URL`로 이 프록시를 거치는 설정만 해당한다. Bedrock·Vertex AI·Foundry 같은 클라우드 경유 설정은 거치지 않는다(세션 시작 상태 줄이 🔴로 알림). Claude 데스크톱 앱의 Cowork는 앱의 Gateway 설정으로 거치게 할 수 있지만, 그 설정은 각자 앱에서 하는 것이라 아래 관리 설정의 강제를 받지 않고, 훅도 각자 올린 앱 플러그인이라 플러그인을 빼면 꺼진다. 앱의 Code 탭은 터미널의 Claude Code처럼 `~/.claude` 설정을 읽어 설치한 훅이 붙지만, 요청을 보내는 곳은 앱의 연결 설정을 따르므로 Gateway로 연결해 두면 거치고 Gateway 설정을 빼면 `settings.json`에 프록시 주소가 있어도 거치지 않는다(앱 18.57950에서 확인). 아래 관리 설정으로 주소를 고정해도 Code 탭은 앱의 연결 설정대로 보낸다(앱 18.57950.2에서 확인. 앱이 관리 설정이 우선한다는 경고를 띄웠지만 요청은 Anthropic으로 바로 나갔다). Cowork의 artifact는 앱이 HTML을 바로 그려서, 페이지 안의 이미지·요청 주소에 든 원래 값은 아무것도 실행하지 않아도 그 주소로 나간다([사용 설명서](guide.md#claude-데스크톱-앱-cowork에서-쓰기)). 사용자가 [프록시 연결을 끊어 둔](operations.md#프록시-연결-잠깐-끊기) 동안 새로 연 세션도 거치지 않는다(⚪로 알림, 대시보드에 경고). |
| 보장 | TrustButMask가 아는 값(탐지했거나 등록했거나 한 번 본 값)은 나가는 요청에 남지 않는다. 보내기 직전에 최종 검사를 하고, 남아 있으면 요청을 차단한다. |
| 실패 시 | 막는 쪽으로 실패한다. 마스킹 오류, 값 기억 파일 저장 실패, 시간 상한(2초에 글 1만 자마다 50ms를 더한 시간, 많아야 30초) 안에 값을 다 찾지 못한 요청은 400, 응답 복원 오류는 502 또는 스트림 종료. TrustButMask가 꺼져 있거나 오류가 나면 Claude Code 요청이 실패할 뿐, 마스킹되지 않은 채 나가지 않는다. Claude Code 요청이 TrustButMask에 닿지 않게 되는 경우는 예외다(아래 "무엇을 못 하나"). |

보장 밖(전체 목록은 [보안 경계](how-it-works.md#보안-경계)):

- **이미지·PDF 내용:** 안의 글자만 골라 바꾸지는 못한다. 안의 글자를 읽어 마스킹할 값이 보이면 그 파일을 빼고 보내거나 요청을 차단하지만(켜면 이미지는 찾은 값이 든 칸만 검게 덮어 보낸다: `"redact"`), 글자 인식이 놓친 값은 나간다. 기본값은 파일 보내기(`allowBinary`) 켜짐, OCR 검사(`inspectBinary`)는 값이 보인 파일을 빼고 보내는 `strip`이다. OCR 검사를 끄면 `allowBinary`의 기본값도 꺼진다.
- **남는 메타데이터와 정리하지 못한 파일:** PNG·JPEG·GIF·WebP·PDF의 메타데이터는 대부분 빼지만 일부는 남는다([알려진 한계](how-it-works.md#알려진-한계)). 정리하지 못한 파일은 기본으로 그대로 보낸다(`binaryCleanFail`로 요청을 차단할 수 있다). 그런 PDF는 OCR 검사가 문서 정보·XMP도 읽어 판정한다(이전 판·이미지의 메타데이터는 읽지 않음).
- **API 프로토콜 필드:** 모델 이름, 도구 호출 id 등. 항상 그대로 보낸다.
- **도구 입력 밖과 서버 도구 입력의 JSON 숫자:** 토큰 수·스키마 값처럼 API가 정한 숫자. 항상 그대로 보낸다.
- **이미 보낸 문자열에서 나중에 알게 된 값:** 처음 보낼 때 이미 보낸 것이라, 프롬프트 캐시를 지키려고 그 문자열은 그대로 다시 보낸다. 비밀번호·키면 대시보드의 **노출된 비밀** 경고로 교체를 알리지만, 이 목록은 나간 것 중 일부만 담는다([한 번은 나가는 것](how-it-works.md#한-번은-나가는-것)).
- **마스킹 예외(`allow`):** 사용자가 넣은 값과 그 인코딩된 모양은 그대로 보낸다.
- **보호하지 않는 유형(`skipKinds`):** 사용자가 대시보드 **설정** 탭의 [보호할 유형](configuration.md#보호할-유형-skipkinds)에서 끈 유형(비밀번호·키, 이메일 등)의 값은 실제 값으로 보낸다. 그 값이 보이는 이미지·PDF도 빼지 않고, 그 값 때문에 요청을 차단하지도 않는다. 마스킹할 단어·도메인에 넣은 값은 계속 마스킹한다. 개인 설정이라 팀 공용 파일이나 관리 설정으로 막거나 켜 둘 수 없고, 진단 요약의 `보호하지 않는 유형`과 세션 시작 상태 줄로 끈 것을 알 수 있다.

## 무엇을 마스킹하나

- 자동 탐지: 비밀번호·키(주요 클라우드·SaaS 형식, 비밀 이름 키에 대입한 값, 한국어로 적은 비밀번호, 암호화폐 개인키·시드 문구), 주민·외국인등록번호, 운전면허번호, 여권번호, 건강보험증번호, 차량 번호, 계좌번호, 사업자번호, 미국 사회보장번호(SSN)·개인납세자번호(ITIN)·사업자번호(EIN)·여권번호·Medicare 번호(MBI)·계좌번호, 인도 Aadhaar 번호·PAN·GSTIN·선거인증 번호·UPI 주소·여권번호·계좌번호, 영국 국민보험번호·NHS 번호·VAT 번호·운전면허번호·납세자 번호(UTR)·여권번호·계좌번호, 호주 납세자 번호(TFN)·사업자번호(ABN)·Medicare 번호·개인 의료 식별번호(IHI)·계좌번호, 캐나다 사회보험번호(SIN)·사업자번호(BN)·건강카드 번호·여권번호·계좌번호, 전화번호(국내·미국·캐나다·인도·영국·호주·`+국가번호`), 이메일, 국내 주소(`강남구`처럼 시·군·구 정식 이름이 붙은 도로명·지번), 카드번호, IP, 암호화폐 지갑 주소, AWS 계정 ID, MAC 주소, 메신저·SNS 계정 주소와 게시물·영상·초대 링크 등. URL 인코딩·이스케이프·HTML 엔티티로 쓴 값도 잡는다.
- 이 컴퓨터: 사용자명·PC 이름과 git 전역 설정의 이름(`user.name`). 시작할 때 OS와 git 설정 파일에서 읽어 미리 기억하고, `user`·`MacBook-Pro`처럼 흔한 이름은 뺀다.
- 등록: 회사가 정한 코드명·고객사명(마스킹할 단어, 정규식 가능)과 사내 도메인(마스킹할 도메인, 하위 도메인 포함).
- 기억: 한 번 마스킹한 값은 이후 문맥 없이 나와도 마스킹한다(복원된 값이 Claude Code 메모리 파일에 저장되어 다음 세션에 실려 오는 경우 등). 사용자명·PC 이름·IP·번호로 끝나는 주소·내부 번호는 더 긴 낱말·숫자의 일부일 때 예외다([동작 요약](how-it-works.md#동작-요약)). 모양을 바꿔 다시 나온 값(지원하지 않는 인코딩, 구분자를 바꾸고 다른 숫자에 붙여 쓴 번호 등)은 기억한 값이어도 놓칠 수 있다([잡지 않는 것](detection.md#잡지-않는-것)).

## 무엇을 못 하나

- **등록하지 않은 형식 없는 기밀**(사람 이름, 시·군·구가 빠졌거나 `강남`처럼 줄여 쓴 주소, 사업 내용 서술)은 못 잡는다.
- **처음 보는 값이 문맥 없이** 나오면 한 번은 나갈 수 있다. 파일에서 가져오기(프로젝트 비밀 파일은 `learnProjects`, 자격증명 파일은 `learnCredentials`, 둘 다 기본 꺼짐)로 줄일 수 있다.
- 다섯 번 이상 URL 인코딩한 값, 지원하지 않는 인코딩·겹침(base64를 다시 base64로 감싼 것 등), 풀어도 글이 되지 않는 base64·16진, 쪼개 쓴 값은 대부분 못 잡는다([인코딩된 값](detection.md#인코딩된-값), [잡지 않는 것](detection.md#잡지-않는-것)).
- **프롬프트 인젝션**: 속은 Claude가 개발자 PC에서 값을 다른 곳으로 보내는 일(스크립트 실행, 디스크의 파일 직접 읽기)은 막지 못한다. 도구별 복원 제한은 실수 방지용이다. 인젝션은 Claude Code의 권한 설정과 샌드박스로 막아야 한다.
- **같은 OS 사용자로 도는 악성 프로그램**은 막지 못한다. 그 프로그램은 키 저장소에서 키를 꺼내 값 기억 파일을 풀 수 있고, 대시보드 토큰 파일도 읽을 수 있다. 값 기억 파일·키·대시보드를 지키는 범위는 같은 PC의 다른 OS 사용자와 웹페이지까지다([공격 표면](#공격-표면)).
- **같은 PC의 다른 OS 사용자가 보내는 요청**: 요청 토큰이 없는 요청은 차단한다([공격 표면](#공격-표면)). 토큰을 읽을 수 있는 사용자(관리자 권한, 토큰이 든 파일의 권한을 누가 다시 넓힌 경우)와 토큰 요구를 끈 설정(`requireRequestToken: false`)에서는 값을 기억시키거나 이미 기억된 값인지 알아볼 수 있다. 기억한 값을 꺼내지는 못한다([알려진 한계](how-it-works.md#알려진-한계)).
- Claude Code 밖의 트래픽(브라우저, 다른 AI 도구)은 대상이 아니다.
- **Anthropic 쪽 보관과 학습**은 바꾸지 못한다. 마스킹한 값은 자리표시자로 나가지만 코드·문서 내용과 위의 마스킹하지 못한 값은 그대로 나가 계정의 약관과 설정대로 남는다([Anthropic 쪽에 남는 것](#anthropic-쪽에-남는-것)).
- **Claude Code 요청이 TrustButMask에 닿지 않게 되는 설정**: `~/.claude/settings.json`에 JSON 문법 오류나 Claude Code가 거부하는 값(타입·범위가 틀린 값)이 하나라도 있으면 파일 전체가 적용되지 않아 TrustButMask 주소·훅·파일 보호 규칙이 빠지고 요청이 바로 나간다(세션 시작 상태 줄도 뜨지 않음). 셸이나 settings.json의 `env`에 프록시 환경변수(`HTTPS_PROXY` 등)가 있고 `NO_PROXY`에 `127.0.0.1`이 없으면 마스킹하기 전 요청과 로그인 정보가 평문으로 그 프록시에 간다(상태 줄이 🔴, 설치 스크립트가 경고). [관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)으로 주소를 고정하고 `env`에 `NO_PROXY`도 넣으면 둘 다 막는다([알려진 한계](how-it-works.md#알려진-한계)). Claude 데스크톱 앱의 Code 탭은 `settings.json`의 주소가 아니라 앱의 연결 설정을 따르므로, 앱에서 Gateway로 연결하지 않으면 거치지 않는다. 관리 설정으로 주소를 고정해도 마찬가지다(세션 시작 상태 훅은 앱이 넣은 주소를 보고 🔴 줄을 만들지만 Code 탭 화면에는 뜨지 않았다(앱 18.57950). 대시보드 맨 위 상태도 settings.json만 보므로 "보호 중"으로 보인다).
- **저장소의 프로젝트 설정**: 클론한 저장소의 `.claude/settings.json`에 든 주소·프록시 환경변수·클라우드 제공자 스위치는 그 폴더를 신뢰하면 사용자 설정을 이겨, 그 저장소의 세션은 TrustButMask를 거치지 않는다. `disableAllHooks: true`도 함께 있으면 상태 줄도 뜨지 않는다. 관리 설정의 주소·`allowedProviders`·`NO_PROXY`로 막는다([알려진 한계](how-it-works.md#알려진-한계)).
- Claude Code가 API 밖으로 직접 보내는 통신(`/feedback`이 올리는 대화 기록, claude.ai 커넥터가 돌려준 결과 등)은 거치지 않는다. 설정으로 끈다([아래](#claude-code가-프록시를-거치지-않고-보내는-것)).

## Claude Code가 프록시를 거치지 않고 보내는 것

TrustButMask는 `ANTHROPIC_BASE_URL`로 가는 API 요청만 본다. Claude Code에는 이와 별도로 Anthropic과 제3자 서비스에 직접 보내는 통신이 있다(Claude Code 공식 문서 [Data usage](https://code.claude.com/docs/en/data-usage) 기준. claude.ai 커넥터 줄은 Claude Code 2.1.x의 디버그 로그로 확인했다).

| 통신 | 보내는 것 | 끄는 방법 |
|---|---|---|
| `/feedback`·`/bug`·`/share`, Claude가 초안을 쓴 피드백 | 대화 기록(코드 포함). 로컬 기록에는 복원한 실제 값이 있으므로 **마스킹되지 않은 값이 나간다.** | `DISABLE_FEEDBACK_COMMAND=1` |
| Remote Control 연결 중 | 기기 사이 동기화를 위해 대화 기록을 Anthropic 서버에 저장한다. 위와 같이 실제 값이 든 기록이다. | 설정 `disableRemoteControl: true` |
| 세션 품질 설문 뒤 "대화 기록을 봐도 될까요?"에 Yes | 대화 기록과 세션 로그 파일. 알려진 API 키·토큰 모양만 지우고 나머지는 그대로 올린다. | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` 또는 `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1` |
| 오류 보고 (Pro·Max 등 구독 로그인일 때) | Claude Code 내부 오류 메시지와 스택. 비밀·경로·이메일 모양은 Claude Code가 지우고 보낸다. | `DISABLE_ERROR_REPORTING=1` |
| 사용 지표 | 지연·사용 패턴. 코드·프롬프트·파일 경로는 없다. | `DISABLE_TELEMETRY=1` |
| Artifact 도구 | 디스크의 HTML·Markdown 파일을 claude.ai에 페이지로 올린다. 파일에는 복원한 실제 값이 있을 수 있다. | 설정 `enableArtifact: false` |
| 클라우드 예약 작업(`/schedule`, `RemoteTrigger` 도구) | claude.ai에 작업을 만들고, 작업은 Anthropic 클라우드에서 프록시 없이 돈다. | `permissions.deny`에 `RemoteTrigger` |
| claude.ai 커넥터(이름이 `claude.ai …`인 MCP 서버. claude.ai 계정에 연결한 Google Drive 등) | Claude Code는 이 커넥터를 Anthropic 중계(`mcp-proxy.anthropic.com`)로 부르고, `ANTHROPIC_BASE_URL`과 무관하다. **커넥터가 돌려준 결과(문서 내용, 조회 결과)는 원문 그대로 중계를 지난다.** TrustButMask는 그 결과를 다음 API 요청에서야 마스킹한다. 도구 입력의 마스킹한 값은 대부분 자리표시자로 남는다(홈 폴더 경로의 사용자명처럼 모든 도구에 복원하는 예외는 [복원 정책](how-it-works.md#복원-정책)). `.mcp.json`·`claude mcp add`로 직접 등록한 서버는 로컬에서 바로 붙으므로 해당하지 않는다. | `ENABLE_CLAUDEAI_MCP_SERVERS=false` 또는 설정 `disableClaudeAiConnectors: true`(어느 설정 파일에서든 `true`면 꺼지고, 프로젝트 설정의 `env`가 다시 켜지 못한다) |
| WebFetch 도메인 안전 검사 | 가져올 URL의 호스트 이름만. 마스킹한 호스트는 WebFetch에 복원하지 않고 훅이 자리표시자를 막으므로, 모델이 이미 아는 호스트만 나간다. | 끄지 않는다(`skipWebFetchPreflight: true`로 끌 수 있지만 차단 목록 검사가 빠진다) |

`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`은 지표·오류 보고·설문·`/feedback`을 한 번에 끄지만, Remote Control과 Claude Code 자동 업데이트도 함께 꺼진다(`claude update`로 직접 업데이트). 버전마다 범위가 달라질 수 있으므로 `DISABLE_FEEDBACK_COMMAND=1`과 `disableRemoteControl`도 함께 둔다.

개인은 `trustbutmask install --harden`(처음 설치할 때는 `node scripts/install.mjs --harden`)으로 위 표의 끄는 설정을 WebFetch 검사만 빼고 모두 `~/.claude/settings.json`에 한 번에 넣는다. 기본 설치는 넣지 않는다(사용자 기능을 말없이 끄지 않도록). 이미 다른 값으로 둔 키는 바꾸지 않고 경고한다. 넣은 키는 `uninstall`이나 `--unharden`으로만 빠지고(settings.json의 `env`가 커넥터를 켜 두었으면 `--harden`을 다시 실행할 때 `disableClaudeAiConnectors`를 뺀다), 원래 사용자가 갖고 있던 키와 규칙은 남는다. 팀은 [관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)에 넣는다.

## 데이터는 어디에 있나

| 데이터 | 위치 | 보호 |
|---|---|---|
| 기억한 값과 자리표시자 대응(값 기억) | `~/.local/state/trustbutmask/vault.bin` | AES-256-GCM. 키는 macOS 키체인 / Linux Secret Service / 키링 없는 WSL은 Windows DPAPI로 암호화한 `vault.dpapi`(표 아래 주의 참고). 키 저장소가 없으면 메모리에만 둔다(사용자가 고르면 키 파일, 보호가 약함). `vault.bin`에는 값 말고도 새로 기억한 값마다 마스킹한 까닭(`keyword` 같은 짧은 이름)과, 여러 유형으로 찾은 값·인코딩된 값의 유형들(인코딩된 값은 풀었을 때 든 값의 유형)이 들어 있다. |
| 설정(마스킹할 단어·도메인, 마스킹 예외) | `~/.config/trustbutmask/config.json` | 평문. 대시보드로 저장하면 권한 0600(직접 만든 파일은 만든 권한 그대로). 대시보드의 **마스킹하지 않기**를 누른 값은 비밀번호·키·카드번호도 이 파일의 마스킹 예외에 그대로 적히고, 대시보드 설정 탭에도 보인다 |
| 통계 파일 3개 | 값 기억 파일 옆 `stats.json`·`activity.json`·`numbering.json`(값 기억이 메모리 전용이면 없음) | 자리표시자별 횟수(전체와 Claude Code 세션 ID별, 세션마다 처음·마지막 시각, 둘 다 출처(사용자 메시지·Read 결과 등 요청 속 자리의 갈래)별로도), 노출된 비밀의 자리표시자와 처음 본 시각, 차단·오류(최근 100건)의 시각·경로·결과·HTTP 상태·고정 사유·최종 검사 진단(유형·구조 경로·길이 구간·위치·앞뒤 분류)·차단한 이미지·PDF의 형식·크기·결과·세션 ID, 진단 요약에 쓰는 까닭·분류별 합계, 번호를 다시 매길 때 바꾸는 무작위 ID, 닫은 덜 마스킹하는 설정 경고의 지문(토큰을 키로 한 HMAC). 값은 없음 |
| 제외한 파일·덮어 보낸 이미지 기록 | 값 기억 파일 옆 `held-files.json`(값 기억이 메모리 전용이면 없음) | 0600. OCR 검사가 빼거나 요청째 차단하거나 덮어 보낸 파일마다(최근 200개) 시각·형식·크기·결과·읽지 못한 이유·덮은 칸 수·출처·세션 ID, 보인(덮은) 값의 유형·글자 수·자리표시자, 값과 파일 바이트의 HMAC(키는 값 기억 파일 키에서 HKDF로 따로 만든다). 값을 잊거나 마스킹하지 않기를 하면 그 값의 HMAC과 자리표시자를 바로 뺀다(그 파일을 다시 빼면 다시 남음. 기록 파일을 쓰지 못하면 파일째 지운다). 기록 초기화·모두 잊기 때 지운다. 값과 파일 내용은 없음. 다만 값 기억 파일 키를 가진 사람은 전화번호처럼 경우의 수가 적은 유형을 모두 대입해 기억하지 않은 값도 HMAC에서 알아낼 수 있다(그 키로는 기억한 값도 모두 풀 수 있다) |
| AI 관찰 모드 후보(기본 꺼짐) | 값 기억 파일 옆 `shadow.bin`(켰을 때만, 값 기억이 메모리 전용이면 없음) | AES-256-GCM. 키는 값 기억 파일 키에서 HKDF로 따로 만든다. 마스킹되지 않은 채 나간 것 같은 사람 이름·주소·조직 이름·비밀번호·키·내부 번호와 보낸 글의 앞뒤 30자(규칙이 놓친 다른 값이 있을 수 있음), 그 후보를 보인 세션 ID와 출처(요청 속 자리의 갈래, 전체와 세션마다), 판정 개수, "아님"으로 판정한 값의 HMAC. AI 관찰 모드는 개발자 PC에서 도는 탐지 모델이 보낸 글을 다시 읽기만 하는(글을 바깥으로 보내지 않는) 관찰 기능이고, 보장 목록에 들지 않는다 |
| 이미지·PDF 사본(메모리만) | TrustButMask 프로세스 메모리 | OCR 검사가 빼거나 요청째 차단하거나 덮어 보낸 파일(메타데이터를 뺀 바이트, 정리하지 못한 파일은 원래 바이트. 덮어 보낸 파일은 덮은 그림도. 모두 합쳐 100MB까지)과 거기서 읽은 값. 들어온 이미지·PDF에서 메타데이터를 뺀 사본(빼거나 차단한 파일이면 그림에 값이 보임)도 64MB까지 둔다. 둘 다 기록 초기화·모두 잊기·`allowBinary` 끄기·다시 시작 때 버린다. 같은 파일을 다시 읽지 않으려고 둔 OCR 검사 결과(읽은 글자, 최근 파일 500개)와 `"redact"`로 덮은 이미지(모두 합쳐 base64 2억 자까지, 찾은 값은 덮였고 나머지는 원본 그대로)는 다시 시작할 때까지 남는다(덮은 이미지는 `allowBinary`를 끄면 버린다). 모두 디스크에 쓰지 않는다 |
| 세션별 알림 기록 | 값 기억 파일 옆 `notices/exposed-<세션 ID>` | 0600. 그 세션에 노출된 비밀을 알린 가장 최근 시각 하나. 알림을 기록할 때 30일 넘게 쓰지 않은 것을 지운다. 값·자리표시자 없음 |
| 설치 기록 | `~/.local/state/trustbutmask/installed-*`, `update-pending` | 설치 스크립트가 settings.json에 넣은 주소, 프로필의 settings 경로, 파일 보호 규칙, `--harden`으로 넣은 키, 프록시 연결을 끊은 시각, 설치할 때 붙인 옵션과 `TRUSTBUTMASK_*`·`CLAUDE_CONFIG_DIR` 환경변수(업데이트가 같은 옵션으로 다시 설치하려고), 설치를 마치지 못한 업데이트의 커밋·클론한 폴더 경로·시각. 제거할 때 자기가 넣은 것만 빼고 업데이트 때 같은 설치를 되풀이하려는 기록이다. 값 없음 |
| 화면 언어 | `~/.local/state/trustbutmask/language` | 0600. `ko` 또는 `en`. 값 없음 |
| 판정 서버 파일(만드는 중, 설치했을 때만) | `~/.local/state/trustbutmask/judge/` | `npm run judge-setup`이 받은 llama.cpp 빌드와 Gemma 4 모델 파일(모델 파일은 0600), 고른 모델 이름, 판정 서버의 소켓 폴더 `run/`(0700). 값 없음. 아직 판정하는 곳이 없다 |
| 대시보드 접근 토큰 | 값 기억 파일 옆 `dashboard.token` | 0600. 같은 PC의 다른 OS 사용자를 막는다. |
| 요청 토큰 | 값 기억 파일 옆 `request.token`, Claude Code의 settings.json `env.ANTHROPIC_CUSTOM_HEADERS`, 손으로 넣었거나 고친 훅 명령을 설치 스크립트가 바꾸거나 뺄 때(제거 포함) 남기는 그 파일의 사본 `settings.json.hooks.bak` | 파일은 0600. 토큰을 넣은 settings.json도 설치 스크립트가 본인만 읽게(그룹·다른 사용자 권한을 빼고) 바꾸고, 사본도 0600으로 쓴다. 대시보드는 열지 못한다. 없거나 틀린 요청은 차단한다. |
| 파일에서 가져온 값의 출처(읽기만 함) | `learn`에 적은 파일, `learnProjects`를 켜면 Claude Code 프로젝트 폴더 바로 아래의 `.env`·`.env.*`·`.envrc`·`.dev.vars*`·`terraform.tfvars[.json]`·`*.auto.tfvars[.json]`과 Rails 키 `config/master.key`·`config/credentials/*.key`(예시·테스트 이름 제외), `learnCredentials`를 켜면 `~/.aws/credentials`·`~/.aws/config`·`~/.config/gh/hosts.yml`·`~/.npmrc`·`~/.docker/config.json`·`~/.netrc`·`~/.pgpass`·`~/.git-credentials`·`~/.config/git/credentials`·`~/.composer/auth.json`·`~/.config/composer/auth.json`·`~/.ncloud/configure`·`~/.kube/config`·`~/.config/containers/auth.json`·`~/.s3cfg`·`~/.my.cnf`·`~/.pypirc`·`~/.cargo/credentials.toml`·`~/.cargo/credentials`·`~/.config/gcloud/application_default_credentials.json`(셋 다 시작·설정 저장·대시보드 **지금 가져오기** 때) | TrustButMask가 로컬에서 읽기만 하고 내용은 보내지 않는다. 가져온 값은 위 값 기억(암호화)에만 저장하고, 로그·대시보드에는 개수만 남긴다. |
| 로그 | macOS `~/Library/Logs/trustbutmask.log`, Linux journald | 요청마다 경로·마스킹한 개수·처리 시간, 이미지·PDF의 형식·크기·뺀 메타데이터 분류·OCR 검사 결과(유형·개수), 메타데이터를 정리하지 못한 이유·OCR 검사 실패 코드, 차단 사유(고정 문구, 브라우저 요청은 그 사이트 주소), 복원하지 못한 자리표시자의 개수, 가져오거나 잊은 값의 개수, 설정 변경(목록은 개수 변화, 켬·끔은 그 값, 업스트림은 바뀌었다는 것만), 최종 검사로 차단한 요청의 진단(유형·구조 경로·위치). 마스킹한 값은 쓰지 않는다. 마스킹하는 쪽(요청 처리·잊기·파일에서 가져오기)의 내부 오류는 종류(`RangeError` 등)만 쓴다. 그 밖의 오류(파일 저장 실패, 시작할 때 설정 파일을 읽지 못한 오류, OCR 검사기의 오류 등)는 메시지를 쓰므로 파일 경로(사용자명)나 설정·읽은 글의 일부가 들어갈 수 있다. |

- 주의: DPAPI 키는 같은 Windows 사용자로 도는 프로그램이 `\\wsl$`로 두 파일을 읽어 풀 수 있다. 배포판을 다른 PC로 옮기거나 관리자가 Windows 암호를 재설정하면 키를 잃는다.
- 플랫폼별 키 보관 방식과 실제로 확인한 범위(macOS 실제 기기, Linux CI, WSL·Windows는 단위 테스트만)는 [운영](operations.md#플랫폼별-차이)에 있다.
- 제거는 `trustbutmask uninstall`(`node scripts/install.mjs uninstall`)이다([README](../README.ko.md#설치)). 값 기억 파일·키·토큰·설정 파일은 남는다. `uninstall --purge`가 이것까지 모두 지운다([값 기억 파일과 키 지우기](operations.md#값-기억-파일과-키-지우기)). Claude Code의 대화 기록은 어느 쪽도 지우지 않는다.

TrustButMask 자신이 외부로 보내는 통신은 설정한 업스트림(기본 `https://api.anthropic.com`) 하나뿐이다. 업데이트 확인, 원격 수집, 분석 전송은 없다. OCR 검사기는 아래 [공격 표면](#공격-표면)을 본다.

Claude Code 자신은 개발자 PC에 대화를 평문으로 남긴다. 원문과 응답에서 복원한 값이 그대로 들어 있어 실제 값이 남는다.

- 대화 기록(`~/.claude/projects/`): 기본 30일 뒤 지워지고 `cleanupPeriodDays`로 줄일 수 있다(관리 설정으로 강제 가능). Claude Desktop에서 시작한 세션은 `desktopSessionCleanupPeriodDays`를 따로 정해야 지워진다. TrustButMask는 대시보드 통계 탭의 세션 목록을 보일 때 이 파일의 앞부분과 끝부분에서 작업 폴더와 세션 제목만 읽는다(저장하거나 보내지 않고, 값을 숨긴 동안은 기억한 값을 자리표시자로 바꿔 보인다). Claude 데스크톱 앱 Cowork의 세션은 앱이 세션마다 두는 파일(`~/Library/Application Support/Claude-3p/local-agent-mode-sessions/` 아래 `local_*.json`. WSL에서는 Windows 사용자 폴더의 `AppData` 아래 같은 이름의 폴더)에서 세션 ID·제목·고른 폴더만 같은 방식으로 쓴다.
- 프롬프트 기록(`~/.claude/history.jsonl`)과 자동 메모리(`~/.claude/projects/<프로젝트>/memory/`): 이 설정으로 지워지지 않는다.

정리 방법은 [운영](operations.md#로컬-대화-기록-정리)에 있다.

### Anthropic 쪽에 남는 것

프록시를 지나 Anthropic에 닿은 요청(마스킹한 요청)과 그 응답은 계정의 약관과 설정대로 보관된다. 2026-12-09에 Claude Code 문서 [Data usage](https://code.claude.com/docs/en/data-usage)와 Claude Platform 문서 [API and data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)·[Retrieve session transcripts](https://platform.claude.com/docs/en/manage-claude/compliance-sessions)에서 확인한 내용은 다음과 같다. 정책은 바뀔 수 있으니 링크한 문서가 기준이다.

- 상용 약관(Team·Enterprise·API 키): 표준 보관 기간은 30일이다. 고객이 개발 파트너 프로그램 등으로 제공하기로 하지 않는 한 학습에 쓰지 않는다.
- 무보존(ZDR) 계약: API 키 조직의 무보존 계약이나 Enterprise의 Claude Code 무보존이 켜져 있으면 응답을 돌려준 뒤 요청과 응답을 보관하지 않고, Compliance API도 그 세션을 담지 않는다(아래 마지막 항목의 예외는 남는다). Fable·Mythos 계열처럼 30일 보관이 조건인 모델을 쓰려고 30일 보관을 켠 작업 공간은 무보존이 아니다.
- Compliance API를 켠 Enterprise 조직: Enterprise 계정으로 로그인한 Claude Code 세션을 기본 6년(조직이 대화 보관 기간을 정해 두었으면 그 기간, HIPAA 조직은 30일) 보관한다. Anthropic이 받은 요청으로 만드는 기록이라, 프록시를 거친 세션이면 여기에도 마스킹한 요청과 자리표시자가 든 응답이 남는다.
- 개인 구독(Free·Pro·Max·Ultra): 모델 개선 설정을 켜 두면 Claude Code 세션도 학습에 쓰이고 5년 보관한다. 끄면 30일이다. 설정은 [claude.ai 개인정보 설정](https://claude.ai/settings/data-privacy-controls)에서 확인한다.
- 법이 요구하거나 자동 안전 검사에 걸린 대화는 무보존(ZDR) 계약이 있어도 남을 수 있다. 안전 검사에 걸리면 최대 2년이다.

## 공격 표면

### TrustButMask 서버

- `127.0.0.1`에만 연다. Host 헤더를 검사해 DNS 리바인딩을 막고, 브라우저에서 온 요청은 거부한다(웹페이지가 TrustButMask를 건드리지 못하게). 검사하는 요청(`POST /v1/messages`·`count_tokens`)은 요청 토큰(`x-trustbutmask-auth`)이 없거나 틀리면 본문을 읽기 전에 차단한다(400). 같은 PC의 다른 OS 사용자가 값을 기억시키거나 기억한 값인지 알아보지 못하게 하려는 것이다. 설치 스크립트가 Claude Code의 `ANTHROPIC_CUSTOM_HEADERS`에 이 토큰을 넣고, Cowork는 사용자가 앱 연결 설정에 넣는다. GET·HEAD는 토큰 없이 보낸 사람의 로그인 정보로 그대로 전달한다(값 기억에 닿지 않는다). 설정 `requireRequestToken: false`면 차단하지 않고 세기만 한다([무엇을 못 하나](#무엇을-못-하나)). TrustButMask는 이 헤더를 업스트림으로 넘기지 않는다. 사용자 settings.json에는 TrustButMask 주소를 넣을 때만 두고, 제거·프록시 연결 끊기·다른 주소를 그대로 둘 때는 뺀다. 그래도 토큰이 밖으로 나가는 길은 남는다. 프로젝트·관리 설정이 다른 `ANTHROPIC_BASE_URL`이나 클라우드 제공자를 정하면 Claude Code가 사용자 settings의 이 헤더를 그쪽으로 보내고, Claude가 settings.json을 읽으면 토큰이 요청 본문에 실린다(마스킹하지 않는다). 토큰은 이 컴퓨터의 127.0.0.1에 요청하는 데만 쓸모가 있어, 밖에서 얻어도 쓸 데가 없다. Claude Code(2.1.335)는 이 헤더를 `/v1/messages`·`count_tokens`·하위 에이전트 요청에 모두 붙였다.
- 인증 헤더(API 키, OAuth 토큰)는 손대지 않고 그대로 전달하며 저장하지 않는다.
- **의존성 0개**(Node 표준 라이브러리만). 빌드 단계가 없어 저장소의 소스가 그대로 실행된다. 공급망 검토 범위는 이 저장소뿐이다(예외는 아래 OCR 검사기이고, 기본 꺼짐인 AI 관찰 모드가 같은 Python 환경에 패키지와 모델 파일을 더한다).

### 대시보드

- 데이터 API(`/_trustbutmask/api`)는 대시보드 페이지 자신의 요청(`Sec-Fetch-Site: same-origin`)과 토큰 헤더를 둘 다 요구한다. 페이지는 다른 사이트에 끼워 넣을 수 없고(`frame-ancestors 'none'`) 캐시하지 않는다. 그래서 다른 웹사이트는 데이터를 읽지 못한다.
- 토큰 파일은 0600이라 같은 PC의 다른 OS 사용자는 막힌다. 같은 사용자로 도는 프로그램은 읽을 수 있다. 값 기억 파일의 키를 꺼낼 수 있는 것과 같은 수준이다.
- Claude가 실행하는 명령은 설치 스크립트가 넣는 Claude Code 권한 규칙(`permissions.deny`)으로 막는다. 토큰·키 파일 읽기와, 값 기억 파일 폴더·설정 파일·상시 실행 정의 파일·TrustButMask 저장소 폴더(상시 실행이 그 코드를 실행) 쓰기를 금지한다. 저장소 폴더는 `--dev`로 설치하면 빠진다(TrustButMask를 고치는 개발자용)([바꾸는 것](operations.md#바꾸는-것)). Claude Code의 샌드박스를 켜면 Bash 명령에도 OS 수준으로 걸린다(macOS에서 와일드카드·하드 링크·심볼릭 링크·상위 폴더 옮기기로 우회되지 않는 것을 확인했다). 샌드박스를 끄면 Bash 명령은 막지 못한다. 자리표시자 잔존 검사 훅도 토큰이 든 도구 입력과 토큰 파일 이름이 든 Bash·Read·Grep·Glob·NotebookRead 입력을 막지만, 우회할 수 있는 보조 장치다. 훅이 꺼진 세션에서는 이 막음도 없다([알려진 한계](how-it-works.md#알려진-한계)).
- 토큰이 있으면 설정을 덜 마스킹하게 바꿀 수 있다. 확인 창은 페이지에만 있다. 대신 바뀔 때마다 로그에 `[config]` 줄(개수만, 값 없음)이 남는다. API 주소(업스트림)는 토큰으로도 바꿀 수 없다. 로그인 정보가 함께 가는 주소라 설정 파일을 고치고 다시 시작해야 바뀌고, 기본값이 아니면 대시보드에 경고가 계속 뜬다.
- 토큰이 있으면 프록시 연결을 끊을 수도 있다(새 세션의 요청이 프록시를 거치지 않고 보호 없이 나간다). 이때 TrustButMask는 Claude Code의 settings.json에서 설치 때 넣은 `ANTHROPIC_BASE_URL`을 빼거나 같은 값을 다시 넣기만 하고, 다른 주소로 바꾸지는 못한다. 로그에 `[switch]` 줄이 남고, 끊긴 동안 대시보드와 세션 시작 줄에 계속 보인다. Claude Code의 샌드박스 안에서 도는 명령은 settings.json을 직접 고치지 못하지만, 토큰으로 대시보드 API를 부르는 것은 위 설정 변경과 같은 수준으로 막지 못한다.
- 화면에는 처음에 값마다 길이와 몇 글자만 보이고, 전체 값은 따로 켜야 보인다(비밀번호·키·카드번호 포함). 화면을 공유할 때 값이 드러나지 않게 하려는 것이다. 토큰이 있으면 전체 값도 받아 올 수 있다. 토큰으로 설정을 바꿔 이후 값을 마스킹하지 않게 할 수도 있으므로, 토큰을 가진 쪽에게서 전체 값을 감춰 얻는 보호는 거의 없다.

### OCR 검사기

의존성 0개의 예외다. AI 관찰 모드(기본 꺼짐)를 설치하면 같은 Python 환경에 패키지와 탐지 모델 파일을 더한다(아래 "공급망"). 엔진을 고른 근거와 측정은 [엔진 선택 기록](binary-inspect.md)에 있다.

- 무엇인가: 별도 Python 프로세스(`inspector/`)가 OCR(RapidOCR·ONNX Runtime·OpenCV), QR 코드 읽기(OpenCV), PDF 읽기(PDFium)를 맡는다. `inspectBinary`가 켜져 있고(기본) `allowBinary`로 파일을 보낼 때만 쓴다. `"redact"`로 켜면 이미지마다 OCR 모델 없는 프로세스(`inspector/redact.py`)를 같은 샌드박스에서 새로 띄워 칸을 검게 덮은 PNG를 만든다. 계속 도는 OCR 검사기가 그림을 만들지 않게 한 것은, 검사기가 장악당해도 앞서 뺀 그림을 덮은 그림에 섞어 내보내지 못하게 하려는 것이다.
- 공급망: 패키지는 `inspector/requirements.txt`에 버전과 해시를 고정하고 미리 빌드된 wheel만 받는다. OCR 모델은 설치할 때 한 번 내려받고 RapidOCR이 불러올 때마다 SHA-256을 확인한다(다르면 다시 받으려다 샌드박스에 막혀 실패한다. 기대 해시도 venv 안의 RapidOCR에 있으므로 이것은 손상 확인이고, 변조는 아래 파일 보호 규칙에 기댄다). OCR 검사기는 프로세스마다 첫 요청 전에 시험 줄을 읽혀 보고, 엔진이 글자를 읽지 못하면 파일을 읽지 않는다. AI 관찰 모드(기본 꺼짐)를 설치하면 tokenizers(`inspector/requirements-shadow.txt`, 해시 고정)와 탐지 모델 파일(두 모델, Hugging Face의 고정 커밋, 파일마다 SHA-256 확인. 받는 곳은 [쓰는 모델](model-shadow.md#쓰는-모델))을 더 받는다. 두 모델은 OCR 검사기와 같은 샌드박스에서 각자 따로 프로세스로 돈다. 만드는 중인 정의한 비밀 판정의 서버를 설치하면(`npm run judge-setup`) llama.cpp 빌드(GitHub 릴리스)와 Gemma 4 모델 파일(Hugging Face의 고정 커밋)을 크기와 SHA-256을 확인해 받는다. 이 서버는 네트워크 대신 소켓 폴더 하나만 열고 그 폴더에만 쓰는 따로 만든 샌드박스에서 돈다. 패키지와 AI 관찰 모드·판정 서버 파일의 해시는 설치할 때만 확인하고, 그 뒤에는 상태 폴더의 파일 보호 규칙에 기댄다.
- 샌드박스: 요청에 실려 온 파일을 네이티브 코드(PDFium·Pillow·OpenCV·ONNX Runtime)로 읽으므로, 이 라이브러리의 취약점을 노린 파일이 코드를 실행할 수 있다고 보고 OS 샌드박스 안에서만 띄운다. macOS는 `sandbox-exec`(기본 거부 프로필), Linux는 bubblewrap(`bwrap`, 새 네임스페이스)이다. 안에서는 네트워크가 없고(TrustButMask 포트 포함), 디스크에 쓸 수 없고(Linux는 bubblewrap이 만드는 `/dev`의 메모리 임시 영역만, 프로세스와 함께 사라진다), 그 Python 말고는 프로그램을 띄울 수 없다. 읽기는 시스템 폴더와 venv·그 Python·`inspector/` 폴더뿐이다(AI 관찰 모드 프로세스는 모델 폴더도 읽는다). macOS는 시스템 폴더도 목록으로만 열어(Homebrew의 패키지는 읽고 그 `etc`·`var`의 서비스 설정·데이터, 키체인, 터미널은 막는다) 홈 폴더(다른 사용자의 홈 포함)와 저장소의 나머지는 읽지 못한다. 환경변수도 TrustButMask의 것을 넘기지 않는다(로케일·쪽수 상한만. AI 관찰 모드 프로세스는 모델 폴더와 남길 유형도 받는다). macOS에서는 system.sb가 허용하는 시스템 서비스 조회(설정을 쓰는 cfprefsd 포함)도 막는다. 샌드박스 도구가 없거나(Linux에 bubblewrap이 없음, 그 밖의 OS) 뜨지 못하면(사용자 네임스페이스를 막은 Linux), 또는 OCR 검사기의 Python 폴더가 홈 폴더나 값 기억 파일·설정·SSH 키 폴더를 감싸면(`--prefix=~/.local`로 빌드한 Python) OCR 검사기를 띄우지 않고 설치하지 않은 것과 같이 다룬다. OCR 검사기는 시작할 때 TrustButMask 포트 접속·밖으로 가는 경로·venv와 홈 폴더 쓰기·저장소와 값 기억 파일 폴더 등 읽기가 실제로 실패하는지 스스로 확인하고, 하나라도 되면 파일을 읽지 않는다.
- 남는 위험: 커널·샌드박스 자체의 취약점은 막지 못한다. 또 OCR 검사기는 파일마다 새로 뜨지 않고 계속 도는 프로세스라, 한 파일로 장악당하면 그 뒤 파일마다 "글자 없음"이라고 거짓으로 답해 값이 보이는 이미지·PDF가 그대로 나가게 할 수 있다. `"redact"`에서는 글자 칸의 위치를 거짓으로 답해 값이 아닌 자리를 덮게 할 수도 있다. 샌드박스는 가져가거나 보내는 것을 막을 뿐 거짓 답은 막지 못한다. OCR 검사기가 다시 시작되면(시간 초과·멈춤·TrustButMask 재시작) 끝난다.
- 실행 중 통신: 샌드박스에 더해, HTTP 프록시 환경변수를 닫힌 로컬 포트로 돌려 라이브러리가 모델을 새로 받으려 해도 실패하게 한다(모델이 없으면 그 파일은 읽지 못한 것으로 친다). ONNX Runtime의 사용 통계(Microsoft로 보내는 1DS 텔레메트리와 그 기기 ID 파일)는 `ORT_DISABLE_TELEMETRY`와 `disable_telemetry_events()`로 끈다.
- 읽는 형식: 이미지는 Pillow에서 PNG·JPEG·GIF·WebP만 연다(EPS처럼 외부 프로그램을 부르는 형식은 열지 않는다). OpenCV에는 파일이 아니라 풀어 낸 픽셀만 넘긴다. PDFium은 JavaScript 엔진 없이 빌드된 것이라 PDF 안의 스크립트를 실행하지 않고 글자로만 읽는다.
- 데이터: 파일 바이트를 stdin으로 받아 읽은 글자를 돌려줄 뿐 파일을 디스크에 쓰지 않는다.
- 실행되지 않는 경우: `trustbutmask inspector-setup`으로 설치하지 않았거나, 샌드박스 도구가 없거나, `"off"`로 끄면 실행되지 않는다. 그런데 켜 두면 이미지·PDF는 빠진다(`"block"`이면 그 요청이 차단된다). `trustbutmask inspector-setup`은 마지막 단계에서 TrustButMask와 같은 샌드박스로 한 번 띄워 확인한다.

### 배포와 업데이트

- 자동 업데이트는 없다. 사용자가 `trustbutmask update`로 직접 업데이트한다. 클론한 브랜치의 새 커밋을 앞으로 감기로만 받고(고친 파일·자기 커밋이 있으면 멈춤) 설치 스크립트를 다시 실행한다. 받기 전에 버전과 CHANGELOG의 **할 일**을 보이고 묻는다([업데이트](operations.md#업데이트)). 받는 곳은 클론한 원격 저장소이고 서명 확인은 하지 않는다(아래 태그와 같다).
- `trustbutmask` 명령은 `~/.local/bin`의 짧은 sh 파일이다. 설치 스크립트가 서비스와 같은 Node와 저장소의 절대 경로를 넣어 쓰고, 파일 보호 규칙(`Edit` 금지)에 넣는다. 사용자가 나중에 실행하는 파일이라 서비스 정의 파일과 같은 이유다.
- 릴리스 태그(`v0.1.0` 등)는 주석 태그이고 서명하지 않았다. 검토한 버전은 커밋 해시로 확인한다.

## 도입할 때 권하는 설정

1. 회사 코드명·고객사명·사내 도메인을 팀 공용 설정 파일 하나에 모으고 각자 `include`로 불러온다([팀 공용 설정](configuration.md#팀-공용-설정-include)). 공용 파일은 목록만 담을 수 있어 API 주소 등을 바꾸지 못하고, 파일이 없으면 TrustButMask가 시작하지 않는다. 다만 마스킹 예외(`allow`)는 담을 수 있고, 공용 파일은 보통 저장소 안에 있어 파일 보호 규칙이 지키지 않는다. 그 저장소에서 작업하는 Claude가 공용 파일에 넓은 `allow`를 넣으면 다음 시작부터 덜 마스킹한다. 공용 파일의 변경은 코드 리뷰로 확인한다.
   - 확인: 대시보드 설정 탭에 공용 파일의 항목이 읽기 전용으로 보이고, 관리 탭에서 복사한 **진단 요약**에 `공용 파일 N개 포함`이 나온다.
2. 관리 설정으로 모든 PC의 Claude Code가 프록시를 거치게 하고, 프록시를 거치지 않는 통신(`/feedback` 등)을 끈다([관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)). 회사 프록시(`HTTPS_PROXY` 등)를 쓰는 PC가 있으면 `env`에 `NO_PROXY`도 넣는다. claude.ai 관리 콘솔로 배포하던 정책은 프록시를 거치는 세션에 적용되지 않으므로 MDM이나 관리 설정 파일로 옮긴다. Claude 데스크톱 앱(Code 탭·Cowork)은 관리 설정의 주소를 따르지 않으므로, 앱을 쓰는 PC는 앱에서 Gateway로 연결해야 한다([사용 설명서](guide.md#claude-데스크톱-앱-cowork에서-쓰기)).
   - 확인: Claude Code의 `/status`(Setting sources 줄)에 관리 설정이 보이고, 사용자 `settings.json`에서 `ANTHROPIC_BASE_URL`을 빼도 세션 시작 줄이 🟢이다. 앱의 Code 탭에는 이 줄이 뜨지 않았으므로(앱 18.57950) 앱의 연결 설정으로 확인한다.
3. Claude Code 권한 설정에서 네트워크 명령(`curl`, `ssh` 등)은 확인을 거치게 하고, 가능하면 샌드박스를 켠다([확인 예시](configuration.md#네트워크-명령-확인받기), [샌드박스 예시](configuration.md#샌드박스로-나가는-곳-줄이기)). 확인은 명령 이름만 보므로 스크립트 안의 통신까지 줄이는 것은 샌드박스다. Claude가 비밀 파일을 읽을 일이 없으면 `.env` 읽기도 막는다([읽기 막기 예시](configuration.md#비밀-파일-읽기-막기)).
   - 확인: `/permissions`에 그 규칙이 보이고, 세션에서 `curl`을 쓰는 명령이 실행 전에 확인을 묻는다. `.env` 읽기를 막았으면 Claude가 Read로 `.env`를 열 때 거부된다.
4. 설치 스크립트로 상시 실행과 자리표시자 잔존 검사 훅을 함께 등록한다. 훅이 있어야 복원 정책이 완성된다. 각자 설치한 훅은 프로젝트 설정의 `disableAllHooks: true`로도 꺼지므로, 끌 수 없게 하려면 2의 관리 설정 `hooks`에 넣는다([관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)).
   - 확인: 세션 시작 줄이 🟢이고, `/hooks`의 PreToolUse에 `label-guard.mjs`가 있다. 재부팅한 뒤에도 🟢이면 상시 실행도 된 것이다.
5. 대시보드 **마스킹 미리보기**로 회사 데이터 샘플이 어떻게 마스킹되는지 확인한다.
   - 확인: 결과에 마스킹해야 할 값이 남지 않는다. 남으면 마스킹할 단어·도메인에 넣고, 잘못 마스킹한 것은 마스킹 예외에 넣은 뒤 다시 본다.

## 측정 방법

`npm run verify`(API 호출 없는 유출 점검)와 값을 다른 모양으로 바꿔 넣는 `npm run verify -- --variants`는 `npm test`에 들어 있다. 실제 Claude Code 세션에서 심은 가짜 값이 몇 개 나가는지는 `npm run leak-test`로 잰다. 순서·판정 기준·종료 코드는 [측정](measurement.md)에 있다.

2026-12-23 결과(Claude Code 2.1.352, `haiku`): 실제 세션에서 탐지 대상 53개 중 나간 값은 0개였다(탐지 대상이 아닌 사람 이름·주소 6개는 나갔다). API 없이 같은 가짜 값을 요청의 9자리 × 3표기에 넣어 7,155번 확인한 점검에서도 유출은 0이었다. 유형별 표, 외부 자료(한국어 개인정보 말뭉치 두 개, 영어 개인정보 말뭉치 하나, 인도·영국 합성 개인정보 자료, 공개 코드의 비밀값 자료)로 잰 탐지율과 놓친 까닭, 오탐은 [유출 측정 결과](benchmark.md)에 있다. TrustButMask 없이 돌린 비교 측정은 하지 않았다. Claude Code는 읽은 파일 내용을 도구 결과로 그대로 보내므로, TrustButMask가 없으면 읽은 값은 모두 나간다.

주요 한계([전체](measurement.md#한계)):

- 모델이 파일을 읽지 않거나 일부만 읽으면 그 값은 재지 못한다. 결과가 실행마다 다를 수 있다.
- 실제 세션 측정은 심은 형식만 잰다. 탐지 규칙 전체나 처음 보는 형식의 비밀은 대상이 아니다(규칙별 검사는 `npm test`, 외부 자료로 잰 탐지율은 [유출 측정 결과](benchmark.md)).
- Anthropic으로 나가는 요청 본문만 잰다. 응답 쪽 복원 결과나 Claude Code가 화면·디스크에 남기는 내용은 재지 않는다.

## 신고

마스킹해야 할 값이 그대로 나가는 경로를 찾으면 [SECURITY.md](../SECURITY.md)의 비공개 신고로 알린다.
