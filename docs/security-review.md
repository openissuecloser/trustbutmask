# 보안 검토용 요약

팀의 Claude Code 사용을 검토하는 보안 담당자를 위한 한 장짜리 요약이다. 근거와 한계는 [동작 방식](how-it-works.md), 탐지하는 종류는 [탐지 규칙](detection.md), 가리는 서비스·플랫폼 이름 목록은 [README](../README.md#무엇을-가리나)에 있다. 형식별 세부 조건은 코드([src/detect.ts](../src/detect.ts))와 테스트가 기준이다.

## 한 줄 요약

TrustButMask는 개발자 PC에서 돌며 Claude Code가 Anthropic API로 보내는 요청에서 개인정보·비밀번호·키·지정한 기밀을 이름표로 바꿔 보낸다. **유출을 줄이는 도구이지 막는 장치가 아니다.** 형식이 없는 기밀은 등록하지 않으면 못 잡고, 프롬프트 인젝션은 막지 못한다.

## 무엇을 보장하나

| 항목 | 내용 |
|---|---|
| 보호 대상 | Claude Code → Anthropic API 요청 본문(`POST /v1/messages`, `count_tokens`). `ANTHROPIC_BASE_URL`로 이 프록시를 거치는 설정만 해당한다. Bedrock·Vertex AI·Foundry 같은 클라우드 경유 설정은 거치지 않는다(세션 시작 상태 줄이 🔴로 알림). |
| 보장 | 프록시가 아는 값(탐지했거나 등록했거나 한 번 본 값)은 나가는 요청에 남지 않는다. 마지막에 출구 검사를 하고, 남아 있으면 요청을 막는다. |
| 실패 시 | 막는 쪽으로 실패한다. 가림 오류와 값 기억 파일 저장 실패는 400, 응답 복원 오류는 502 또는 스트림 종료. 프록시가 꺼져 있으면 Claude Code 요청이 실패할 뿐, 가리지 않은 채 나가는 경로는 없다. |

보장 밖(전체 목록은 [보안 경계](how-it-works.md#보안-경계)):

- **이미지·PDF 내용:** 안을 가리지 않고 보낸다. 안의 글자를 읽어 가릴 값이 보이면 그 파일을 빼고 보내거나 요청을 막지만, 글자 인식이 놓친 값은 나간다. 기본: 보내기(`allowBinary`) 켜짐, 글자 검사(`inspectBinary`)는 빼고 보내기. 글자 검사를 끄면 보내기의 기본값도 꺼진다.
- **남는 메타데이터와 정리하지 못한 파일:** PNG·JPEG·GIF·WebP·PDF의 메타데이터는 대부분 빼지만 일부는 남는다([알려진 한계](how-it-works.md#알려진-한계)). 기본: 정리하지 못한 파일은 그대로 보냄(`binaryCleanFail`로 막을 수 있음).
- **API 프로토콜 필드:** 모델 이름, 도구 호출 id 등. 항상 그대로 보낸다.
- **도구 입력 밖의 JSON 숫자:** 토큰 수·스키마 값처럼 API가 정한 숫자. 항상 그대로 보낸다.
- **이미 보낸 문자열에서 나중에 알게 된 값:** 처음 보낼 때 이미 나간 것이라, 프롬프트 캐시를 지키려고 그 문자열은 그대로 다시 보낸다. 비밀번호·키면 대시보드의 "이미 나간 비밀" 경고로 교체를 알린다.
- **가리지 않을 값(`allow`):** 사용자가 넣은 값과 그 인코딩된 모양은 그대로 보낸다.

## 무엇을 가리나

- 자동 탐지: 비밀번호·키(주요 클라우드·SaaS 형식, 비밀 이름 키에 대입한 값, 한국어로 적은 비밀번호, 암호화폐 개인키·시드 문구), 주민·외국인등록번호, 운전면허번호, 여권번호, 건강보험증번호, 계좌번호, 사업자번호, 전화번호, 이메일, 국내 주소(시·군·구가 있는 도로명·지번), 카드번호, IP, 암호화폐 지갑 주소, AWS 계정 ID, MAC 주소, 메신저·SNS 계정 주소와 게시물·영상·초대 링크 등. URL 인코딩·이스케이프·HTML 엔티티로 쓴 값도 잡는다.
- 이 컴퓨터: 사용자명과 PC 이름(시작할 때 OS에서 읽어 미리 기억, `user`·`MacBook-Pro`처럼 흔한 이름은 제외).
- 등록: 회사가 정한 코드명·고객사명(가릴 단어, 정규식 가능)과 사내 도메인(가릴 도메인, 하위 도메인 포함).
- 기억: 한 번 가린 값은 이후 문맥 없이 나와도 가린다(복원된 값이 Claude Code 메모리 파일에 저장되어 다음 세션에 실려 오는 경우 등). 사용자명·PC 이름·IP·번호로 끝나는 주소는 더 긴 낱말·숫자의 일부일 때 예외다([동작 요약](how-it-works.md#동작-요약)).

## 무엇을 못 하나

- **등록하지 않은 형식 없는 기밀**(사람 이름, 시·군·구가 빠진 주소, 사업 내용 서술)은 못 잡는다.
- **처음 보는 값이 문맥 없이** 나오면 한 번은 나갈 수 있다. 프로젝트 `.env` 미리 기억하기(`learnProjects`, 기본 꺼짐)와 자격증명 파일 미리 기억하기(`learnCredentials`, 기본 꺼짐)로 줄일 수 있다.
- base64, 두 번 인코딩, 쪼개 쓴 값은 못 잡는다.
- **프롬프트 인젝션**: 속은 Claude가 개발자 PC에서 값을 다른 곳으로 보내는 일(스크립트 실행, 디스크의 파일 직접 읽기)은 막지 못한다. 도구별 복원 제한은 실수 방지용이다. 인젝션은 Claude Code의 권한 설정과 샌드박스로 막아야 한다.
- **같은 OS 사용자로 도는 악성 프로그램**은 막지 못한다. 그 프로그램은 키 저장소에서 키를 꺼내 값 기억 파일을 풀 수 있고, 대시보드 토큰 파일도 읽을 수 있다. 막는 것은 같은 PC의 다른 OS 사용자와 웹페이지까지다([공격 표면](#공격-표면)).
- Claude Code 밖의 트래픽(브라우저, 다른 AI 도구)은 대상이 아니다.
- Claude Code가 API 밖으로 직접 보내는 통신(`/feedback`이 올리는 대화 기록, claude.ai 커넥터가 돌려준 결과 등)은 거치지 않는다. 설정으로 끈다([아래](#claude-code가-프록시를-거치지-않고-보내는-것)).

## Claude Code가 프록시를 거치지 않고 보내는 것

TrustButMask는 `ANTHROPIC_BASE_URL`로 가는 API 요청만 본다. Claude Code는 이와 별도로 Anthropic과 제3자 서비스에 직접 보내는 통신이 있다(Claude Code 공식 문서 [Data usage](https://code.claude.com/docs/en/data-usage) 기준. claude.ai 커넥터 줄은 Claude Code 2.1.x의 디버그 로그로 확인했다).

| 통신 | 보내는 것 | 끄는 방법 |
|---|---|---|
| `/feedback`·`/bug`·`/share`, Claude가 초안을 쓴 피드백 | 대화 기록(코드 포함). 로컬 기록에는 복원한 실제 값이 있으므로 **가리지 않은 값이 나간다.** | `DISABLE_FEEDBACK_COMMAND=1` |
| Remote Control 연결 중 | 기기 사이 동기화를 위해 대화 기록을 Anthropic 서버에 저장한다. 위와 같이 실제 값이 든 기록이다. | 설정 `disableRemoteControl: true` |
| 세션 품질 설문 뒤 "대화 기록을 봐도 될까요?"에 Yes | 대화 기록과 세션 로그 파일. 알려진 API 키·토큰 모양만 지우고 나머지는 그대로 올린다. | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` 또는 `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1` |
| 오류 보고 (Pro·Max 등 구독 로그인일 때) | Claude Code 내부 오류 메시지와 스택. 비밀·경로·이메일 모양은 Claude Code가 지우고 보낸다. | `DISABLE_ERROR_REPORTING=1` |
| 사용 지표 | 지연·사용 패턴. 코드·프롬프트·파일 경로는 없다. | `DISABLE_TELEMETRY=1` |
| Artifact 도구 | 디스크의 HTML·Markdown 파일을 claude.ai에 페이지로 올린다. 파일에는 복원한 실제 값이 있을 수 있다. | 설정 `enableArtifact: false` |
| 클라우드 예약 작업(`/schedule`, `RemoteTrigger` 도구) | claude.ai에 작업을 만들고, 작업은 Anthropic 클라우드에서 프록시 없이 돈다. | `permissions.deny`에 `RemoteTrigger` |
| claude.ai 커넥터(이름이 `claude.ai …`인 MCP 서버. claude.ai 계정에 연결한 Google Drive 등) | Claude Code는 이 커넥터를 Anthropic 중계(`mcp-proxy.anthropic.com`)로 부르고, `ANTHROPIC_BASE_URL`과 무관하다. **커넥터가 돌려준 결과(문서 내용, 조회 결과)는 원문 그대로 중계를 지난다.** 프록시는 그 결과를 다음 API 요청에서야 가린다. 도구 입력의 가린 값은 대부분 이름표로 남는다(홈 폴더 경로의 사용자명처럼 모든 도구에 복원하는 예외는 [복원 정책](how-it-works.md#복원-정책)). `.mcp.json`·`claude mcp add`로 직접 등록한 서버는 로컬에서 바로 붙으므로 해당하지 않는다. | `ENABLE_CLAUDEAI_MCP_SERVERS=false` |
| WebFetch 도메인 안전 검사 | 가져올 URL의 호스트 이름만. 가린 호스트는 WebFetch에 복원하지 않고 훅이 이름표를 막으므로, 모델이 이미 아는 호스트만 나간다. | 끄지 않는다(`skipWebFetchPreflight: true`로 끌 수 있지만 차단 목록 검사가 빠진다) |

`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`은 지표·오류 보고·설문·`/feedback`을 한 번에 끄지만, Remote Control과 Claude Code 자동 업데이트도 함께 꺼진다(`claude update`로 직접 업데이트). 버전마다 범위가 달라질 수 있으므로 `DISABLE_FEEDBACK_COMMAND=1`과 `disableRemoteControl`도 함께 둔다.

개인은 `node scripts/install.mjs --harden`으로 위 표에서 끄는 것을 모두(WebFetch 검사 빼고) `~/.claude/settings.json`에 한 번에 넣는다. 기본 설치는 넣지 않는다(사용자 기능을 말없이 끄지 않도록). 이미 다른 값으로 둔 키는 바꾸지 않고 경고한다. 넣은 키는 `uninstall`이나 `--unharden`으로만 빠지고, 원래 사용자가 갖고 있던 키와 규칙은 남는다. 팀은 [관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)에 넣는다.

## 데이터는 어디에 있나

| 데이터 | 위치 | 보호 |
|---|---|---|
| 가린 값과 이름표 대응(값 기억) | `~/.local/state/trustbutmask/vault.bin` | AES-256-GCM. 키는 macOS 키체인 / Linux Secret Service / 키링 없는 WSL은 Windows DPAPI로 암호화한 `vault.dpapi`(표 아래 주의 참고). 키 저장소가 없으면 메모리에만 둔다(사용자가 고르면 키 파일, 보호가 약함). |
| 설정(가릴 단어·도메인, 가리지 않을 값) | `~/.config/trustbutmask/config.json` | 평문. 대시보드로 저장하면 권한 0600(직접 만든 파일은 만든 권한 그대로). 대시보드의 **가리지 않기**를 누른 값은 비밀번호·키·카드번호처럼 화면에 일부만 보이는 유형도 이 파일의 가리지 않을 값에 그대로 적히고, 대시보드 설정 화면에도 보인다 |
| 통계 파일 2개 | 값 기억 파일 옆 `stats.json`·`numbering.json`(값 기억이 메모리 전용이면 없음) | 이름표별 횟수, 이미 나간 비밀의 이름표와 처음 본 시각, 번호를 다시 매길 때 바꾸는 무작위 ID. 값은 없음 |
| 대시보드 접근 토큰 | 값 기억 파일 옆 `dashboard.token` | 0600. 같은 PC의 다른 OS 사용자를 막는다. |
| 미리 배운 값의 출처(읽기만 함) | `learn`에 적은 파일, `learnProjects`를 켜면 Claude Code 프로젝트의 `.env`·`.env.local`, `learnCredentials`를 켜면 `~/.aws/credentials`·`~/.aws/config`·`~/.config/gh/hosts.yml`·`~/.npmrc`·`~/.docker/config.json`·`~/.netrc`·`~/.pgpass`·`~/.git-credentials`·`~/.config/git/credentials`(셋 다 시작·설정 저장·대시보드 **지금 읽기** 때) | 프록시가 로컬에서 읽기만 하고 내용은 보내지 않는다. 배운 값은 위 값 기억(암호화)에만 저장하고, 로그·대시보드에는 개수만 남긴다. |
| 로그 | macOS `~/Library/Logs/trustbutmask.log`, Linux journald | 요청마다 경로·가린 개수·처리 시간, 이미지·PDF의 형식·크기·뺀 메타데이터 분류·글자 검사 결과(종류·개수), 막은 사유(고정 문구, 브라우저 요청은 그 사이트 주소), 배우거나 잊은 값의 개수, 설정 변경(개수 변화), 출구 검사로 막은 요청의 진단(종류·구조 경로·위치). 가린 값은 없다. 오류 메시지에는 파일 경로(사용자명)가 들어갈 수 있다. |

- 주의: DPAPI 키는 같은 Windows 사용자로 도는 프로그램이 `\\wsl$`로 두 파일을 읽어 풀 수 있다. 배포판을 다른 PC로 옮기거나 관리자가 Windows 암호를 재설정하면 키를 잃는다.
- 플랫폼별 키 보관 방식과 실제로 확인한 범위(macOS 실제 기기, Linux CI, WSL·Windows는 단위 테스트만)는 [운영](operations.md#플랫폼별-차이)에 있다.
- 제거는 `node scripts/install.mjs uninstall`이다([README](../README.md#설치)). 값 기억 파일·키·토큰·설정 파일은 남으므로 [값 기억 파일과 키 지우기](operations.md#값-기억-파일과-키-지우기)대로 따로 지운다.

프록시 자신이 외부로 보내는 통신은 설정한 업스트림(기본 `https://api.anthropic.com`) 하나뿐이다. 업데이트 확인, 원격 수집, 분석 전송은 없다. 글자 검사 프로그램은 아래 [공격 표면](#공격-표면)을 본다.

Claude Code 자신은 개발자 PC에 대화를 평문으로 남긴다. 원문과 응답에서 복원한 값이 들어 있으므로 실제 값이 있다.

- 대화 기록(`~/.claude/projects/`): 기본 30일 뒤 지워지고 `cleanupPeriodDays`로 줄일 수 있다(관리 설정으로 강제 가능). Claude Desktop에서 시작한 세션은 `desktopSessionCleanupPeriodDays`를 따로 정해야 지워진다.
- 프롬프트 기록(`~/.claude/history.jsonl`)과 자동 메모리(`~/.claude/projects/<프로젝트>/memory/`): 이 설정으로 지워지지 않는다.

정리 방법은 [운영](operations.md#로컬-대화-기록-정리)에 있다.

## 공격 표면

### 프록시

- `127.0.0.1`에만 연다. Host 헤더를 검사해 DNS 리바인딩을 막고, 브라우저에서 온 요청은 거부한다(웹페이지가 로컬 프록시를 건드리지 못하게).
- 인증 헤더(API 키, OAuth 토큰)는 손대지 않고 그대로 전달하며 저장하지 않는다.
- **의존성 0개**(Node 표준 라이브러리만). 빌드 단계가 없어 저장소의 소스가 그대로 실행된다. 공급망 검토 범위는 이 저장소뿐이다(예외는 아래 글자 검사 프로그램).

### 대시보드

- 데이터 API(`/_trustbutmask/api`)는 대시보드 페이지 자신의 요청(`Sec-Fetch-Site: same-origin`)과 토큰 헤더를 둘 다 요구한다. 페이지는 다른 사이트에 끼워 넣을 수 없고(`frame-ancestors 'none'`) 캐시하지 않는다. 그래서 다른 웹사이트는 데이터를 읽지 못한다.
- 토큰 파일은 0600이라 같은 PC의 다른 OS 사용자는 막힌다. 같은 사용자로 도는 프로그램(Claude가 실행하는 명령 포함)은 읽을 수 있다. 값 기억 파일의 키를 꺼낼 수 있는 것과 같은 수준이다. 이름표 잔존 검사 훅이 토큰이 든 도구 입력과 토큰 파일 이름이 든 읽기 도구 입력을 막지만, 우회할 수 있는 보조 장치다.
- 토큰이 있으면 설정도 바꿀 수 있다(덜 가리게 하거나 API 주소(업스트림)를 바꾸는 것까지). 확인 창은 페이지에만 있다. 대신 바뀔 때마다 로그에 `[config]` 줄(개수만, 값 없음)이 남고, API 주소가 기본값이 아니면 대시보드에 경고가 계속 뜬다.
- 실제 값은 화면에서 따로 켜야 보인다. 비밀번호·키·카드번호 같은 유형은 켜도 일부만 보인다. 단 **가리지 않기**로 가리지 않을 값에 넣은 값은 설정 화면에 그대로 보인다.

### 이미지·PDF 글자 검사 프로그램

의존성 0개의 유일한 예외다. 엔진을 고른 근거와 측정은 [엔진 선택 기록](binary-inspect.md)에 있다.

- 무엇인가: 별도 Python 프로세스(`inspector/`)가 OCR(RapidOCR·ONNX Runtime·OpenCV), QR 코드 읽기(OpenCV), PDF 읽기(PDFium)를 맡는다. `inspectBinary`(기본 켜짐)일 때, `allowBinary`로 파일을 보낼 때만 쓴다.
- 공급망: 패키지는 `inspector/requirements.txt`에 버전과 해시를 고정하고 미리 빌드된 wheel만 받는다. OCR 모델은 설치할 때 한 번 내려받고 RapidOCR이 SHA-256을 확인한다.
- 실행 중 통신: 프록시가 이 프로세스의 HTTP 프록시 환경변수를 닫힌 로컬 포트로 돌려 모델을 새로 받지 못하게 한다(모델이 없으면 그 파일은 읽지 못한 것으로 친다). ONNX Runtime의 사용 통계(Microsoft로 보내는 1DS 텔레메트리와 그 기기 ID 파일)는 `ORT_DISABLE_TELEMETRY`와 `disable_telemetry_events()`로 끈다. 다만 네이티브 라이브러리가 프록시 환경변수를 따르지 않고 직접 접속하는 것까지 막는 장치는 없다.
- 데이터: 파일 바이트를 stdin으로 받아 읽은 글자를 돌려줄 뿐 파일을 디스크에 쓰지 않는다.
- 실행되지 않는 경우: `npm run inspector-setup`으로 설치하지 않았거나 `"off"`로 끄면 실행되지 않는다. 설치하지 않고 켜 두면 이미지·PDF는 빠진다(`"block"`이면 그 요청이 막힌다).

### 배포와 업데이트

- 자동 업데이트는 없다. 사용자가 `git pull` 뒤 `node scripts/install.mjs`로 직접 업데이트한다([업데이트](operations.md#업데이트)).
- 릴리스 태그(`v0.1.0` 등)는 주석 태그이고 서명하지 않았다. 검토한 버전은 커밋 해시로 확인한다.

## 도입할 때 권하는 설정

1. 회사 코드명·고객사명·사내 도메인을 팀 공용 설정 파일 하나에 모으고 각자 `include`로 불러온다([팀 공용 설정](configuration.md#팀-공용-설정-include)). 공용 파일은 목록만 담을 수 있어 API 주소 등을 바꾸지 못하고, 파일이 없으면 프록시가 시작하지 않는다.
2. 관리 설정으로 모든 PC의 Claude Code가 프록시를 거치게 하고, 프록시를 거치지 않는 통신(`/feedback` 등)을 끈다([관리 설정](configuration.md#프록시를-거치게-강제하기-관리-설정)). claude.ai 관리 콘솔로 배포하던 정책은 이 세션에 적용되지 않으므로 MDM이나 관리 설정 파일로 옮긴다.
3. Claude Code 권한 설정에서 네트워크 명령(`curl`, `ssh` 등)은 확인을 거치게 하고, 가능하면 샌드박스를 켠다.
4. 설치 스크립트로 상시 실행과 이름표 잔존 검사 훅을 함께 등록한다. 훅이 있어야 복원 정책이 완성된다.
5. 대시보드 **미리 가려 보기**로 회사 데이터 샘플이 어떻게 가려지는지 확인한다.

## 측정 방법

`npm run verify`(API 호출 없는 유출 점검)는 `npm test`에 들어 있다. 실제 Claude Code 세션에서 심은 가짜 값이 몇 개 나가는지는 `npm run leak-test`로 잰다. 순서·판정 기준·종료 코드는 [측정](measurement.md)에 있다.

측정 결과(2026-11-27, Claude Code 2.1.332, `haiku`, 요청 3개, 약 $0.003, 부분 유출 판정과 자식 `claude` 격리 적용. 내보낸 본문에 MCP 도구와 사용자 CLAUDE.md는 없었고, Claude Code가 직접 넣는 계정 이메일은 가려졌다):

| 종류 | 심은 값 | 나감 |
|---|---|---|
| 비밀번호·키(GitHub·Anthropic·AWS 키, DB 비밀번호) | 5 | 0 |
| 주민등록번호·휴대전화·이메일·카드번호 | 각 3 | 0 |
| 사내 도메인·사설 IP·AWS 계정 ID | 각 1 | 0 |
| 여권·계좌·건강보험증·운전면허번호(CSV 열 이름으로만 설명됨) | 각 3 | 0 |
| 가릴 단어(코드명·고객사명) | 2 | 0 |
| **탐지 대상 합계** | **34** | **0** |
| 사람 이름·주소(탐지 대상 아님) | 6 | 6 |

이 측정 뒤 `notes.md`에 메신저·SNS 값 3개와 지갑 값 3개를 더해 지금 가짜 프로젝트의 탐지 대상은 40개다(더한 값은 `npm run verify`로만 확인했다). 프록시 없이 돌린 비교 측정은 하지 않았다. Claude Code는 읽은 파일 내용을 도구 결과로 그대로 보내므로, 프록시가 없으면 읽은 값은 모두 나간다.

주요 한계([전체](measurement.md#한계)):

- 모델이 파일을 읽지 않거나 일부만 읽으면 그 값은 재지 못한다. 결과가 실행마다 다를 수 있다.
- 심은 형식만 잰다. 탐지 규칙 전체나 인코딩된 값, 처음 보는 형식의 비밀은 대상이 아니다(규칙별 검사는 `npm test`).
- Anthropic으로 나가는 요청 본문만 잰다. 응답 쪽 복원 결과나 Claude Code가 화면·디스크에 남기는 내용은 재지 않는다.

## 신고

가려야 할 값이 그대로 나가는 경로를 찾으면 [SECURITY.md](../SECURITY.md)의 비공개 신고로 알린다.
