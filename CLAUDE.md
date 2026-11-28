# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 개요

Claude Code → Anthropic API 요청에서 개인정보·비밀번호·키·기밀(코드명·고객사·도메인)을 로컬에서 이름표(`⟦KIND_N⟧`)로 가리고, 응답에서 복원하는 프록시. 의존성 없는 Node 단일 프로세스(Node ≥ 24.12, 25는 ≥ 25.4. `.ts`를 타입 제거로 직접 실행, 빌드 단계 없음. 22는 정규식 수식자 `(?-i:)`가 없어 안 되고, 23·24.11 이하·25.3 이하는 V8 버그로 수식자 그룹 안에 대안(`|`)이 있으면 수식자가 일부 빠져(`(?i:name|url)`이 `NAME`에 안 맞음) 탐지가 조용히 달라진다. 버전 검사(버전 + 실제 정규식 동작 확인)는 [scripts/check-node.mjs](scripts/check-node.mjs)가 `.ts`를 불러오기 전에 한다: npm `pre*` 스크립트, install.mjs는 검사 뒤 `.ts`를 동적 import, 서비스가 직접 띄우는 server.ts도 시작할 때 `checkNode()`. install이 서비스용 node를 고를 때는 `tooOld`(버전만)). 그래서 지울 수 있는 TS 문법만 쓴다(`enum`·`namespace`·생성자 매개변수 프로퍼티 불가). import에는 `.ts` 확장자를 붙인다.

사용자 문서는 한국어다. [README.md](README.md)는 소개·설치만 담고, 현재 동작은 [docs/guide.md](docs/guide.md)(사용 설명서: 할 일 순서·막혔을 때), [docs/configuration.md](docs/configuration.md)(설정 키·환경변수), [docs/detection.md](docs/detection.md)(탐지하는 종류와 찾는 방식 요약·잡지 않는 것·인코딩된 값·IP 가림. 형식별 세부 조건은 쓰지 않고 코드 주석·테스트에 둔다. 서비스·플랫폼 이름 목록은 README "무엇을 가리나"에만 두고, 탐지를 더하거나 빼면 거기를 고친다), [docs/operations.md](docs/operations.md)(서비스·통계 대시보드·값 잊기), [docs/how-it-works.md](docs/how-it-works.md)(처리 흐름·복원 정책·알려진 한계)에 있다. [docs/security-review.md](docs/security-review.md)는 보안 담당자용 한 장 요약이라 보장·한계·저장 위치가 바뀌면 함께 고친다. 공개 저장소(MIT)이므로 커밋하는 파일에 실제 개인정보·기밀 값을 넣지 않는다. 사람 기여자용 규칙(의존성, 탐지 규칙의 오탐 시험, 문서·화면 문구 말투, 커밋 메시지)은 [CONTRIBUTING.md](CONTRIBUTING.md)에 있고, 이 파일은 그중 작업에 필요한 것을 줄여 담는다. 둘이 어긋나면 CONTRIBUTING.md를 따르고 이 파일을 고친다.

## 명령

```sh
npm start                                  # 127.0.0.1:8787 (TRUSTBUTMASK_PORT 또는 config.port)
npm test                                   # node --test 'test/*.test.ts' (Node 24는 디렉터리 인자를 못 받는다)
node --test test/restore.test.ts           # 파일 하나
node --test --test-name-pattern='IPv6' 'test/*.test.ts'   # 테스트 이름으로 골라 실행
npm run dashboard [-- --open]              # 대시보드 주소(토큰 포함) 출력. 통계 초기화·종류별 값 잊기도 대시보드에서
npm run fp-scan -- [--base HEAD~3] [--json] [폴더...]   # 탐지 규칙 오탐 회귀 점검: 기준 ref 대비 새로 잡힘/사라짐(값은 가린 문맥만). 폴더 기본은 npm root -g, 새로 잡힘이 있으면 exit 1
npm run redos-scan -- [--quick] [--json]              # 탐지 규칙 느린 정규식 점검: 규칙 문자열 조각·여러 부분 머리 뒤에 조각 반복을 늘려 Detector.detect 시간이 길이보다 빨리 늘면 나열(작업 스레드, 혼자 돌리면 전체 20분 안팎, --quick 30초 안팎. 시간 판정이라 무거운 작업과 함께 돌리면 두 배 넘게 길어지고 가짜 느림이 나올 수 있어 혼자 돌린다), 있으면 exit 1, 점검 실패 2
npm run verify -- [--json] [--seed <n>]               # API 없이 유출 점검: leak-test 가짜 파일을 system·메시지·도구 입력·도구 결과(문자열·블록, 오류 결과)·count_tokens × 그대로·URL 인코딩·JSON 문자열 속으로 넣어 가짜 업스트림에 보낸 본문에서 값 검색(leak-test 판정기, 가림 코드와 별개) + SSE 복원 왕복(5자씩 끊음) + 복원된 응답을 담은 두 번째 요청. 문제 있으면 exit 1. npm test에도 있음
npm run leak-test -- [--json] [--keep] [--model haiku]   # 수동 유출 측정: 가짜 프로젝트 + 임시 프록시(메모리 vault) + 실제 claude -p, dump에서 심은 값 검색. 실제 API 호출(비용)이라 npm test에 없음
npm run binary-eval -- [--seeds 1,2] [--engine a,b] [--only image|pdf] [--quick] [--regen] [--json]   # 이미지·PDF 글자 감지 측정(준비 중): 가짜 파일을 Chrome으로 그린 말뭉치(.cache/binary-eval) × 엔진(oracle·macOS Vision/PDFKit, 설치돼 있으면 tesseract·pdftotext·RapidOCR·PDFium·pdf.js: engines.ts 머리 주석) → 글자 그대로/이어붙임/헷갈림허용·탐지·오탐·시간, 틀린 글자 쌍. 측정이라 npm test에 없음, Chrome은 샌드박스 밖에서
node scripts/install.mjs [uninstall] [--no-service] [--no-settings] [--harden | --unharden]   # --harden: 프록시를 거치지 않는 통신을 끄는 키도 병합, --unharden: 그 키만 뺌(서비스·훅·URL은 그대로)
node scripts/ci-linux-service.mjs          # CI 전용(GitHub Actions의 Linux): 실제 systemd --user·gnome-keyring으로 설치 → 가린 요청 → 재시작 뒤 같은 이름표 → 제거. 실제 홈에 설치하므로 로컬에서 돌리지 않는다
node scripts/build-icons.mjs               # assets/icon/icon.svg → PNG·ICO, 대시보드 파비콘 갱신(headless Chrome 필요)
```

macOS·Linux를 지원한다. OS별 부분은 두 모듈에만 있다: 키 보관 [src/keystore.ts](src/keystore.ts)(키체인 / `secret-tool` / WSL은 키링이 없으면 `powershell.exe` DPAPI로 감싼 `vault.dpapi` / opt-in 키 파일), 상시 실행 [src/service.ts](src/service.ts)(launchd / systemd `--user` / 없음). install·dashboard는 이 모듈을 거치고 `launchctl`·`systemctl`을 직접 부르지 않는다. 테스트는 두 모듈에 가짜 `exec`·`platform`을 넣어 OS와 무관하게 돈다([test/platform.test.ts](test/platform.test.ts)).

작업하는 컴퓨터에 install로 서비스(launchd `com.trustbutmask` / systemd `trustbutmask`)를 등록해 쓰고 있다면, 코드·config를 고친 뒤 다시 시작해야 반영된다. 서비스가 이 저장소를 가리키지 않거나 설치하지 않았다면 해당 없다. 다시 시작·멈춤 명령은 [docs/operations.md](docs/operations.md)에 있다.

install.mjs는 `~/.claude/settings.json`(`CLAUDE_CONFIG_DIR`가 있으면 그 폴더의 `settings.json`, Claude Code가 읽는 곳)에 `env.ANTHROPIC_BASE_URL`과 label-guard 훅(PreToolUse, matcher `*`), session-status 훅(SessionStart, [hooks/session-status.mjs](hooks/session-status.mjs): `GET /_trustbutmask/health`로 프록시 응답 여부를 `systemMessage` 한 줄로 보임, 로컬 주소만 확인. `CLAUDE_CODE_USE_*` 클라우드 제공자 스위치(`PROVIDERS`)가 켜져 있으면 묻지 않고 🔴)을 병합하고, `--harden`이면 `HARDEN`의 env·설정 키와 `permissions.deny` `RemoteTrigger`도 넣는다. 자기가 쓴 것만 `~/.local/state/trustbutmask/`의 `installed-base-url`·`installed-harden.json`(`CLAUDE_CONFIG_DIR`가 기본 폴더가 아니면 폴더 실제 경로의 해시를 붙인 이름으로 프로필마다 따로, 그 settings 경로는 `installed-settings-<해시>`에 적어 서비스 uninstall 때 아직 프록시를 가리키는 다른 프로필을 알림)에 기록해 uninstall·`--unharden`이 그것만 뺀다(사용자가 같은 값으로 둔 키, 원래 있던 빈 `permissions`는 남김). 기록 파일 쓰기·지우기는 settings 파일 rename이 성공한 뒤에만 한다.

환경변수:
- `TRUSTBUTMASK_CONFIG`: 설정 파일 경로(기본 `~/.config/trustbutmask/config.json`). 키는 `port`, `upstream`, `dictionary`, `domains`, `allow`, `allowBinary`, `binaryCleanFail`, `learn`, `learnCredentials`, `include`이고(`dictionary`·`allow` 항목은 문자열 또는 `{ pattern, regex? }`(`regex`가 `false`이거나 없으면 문자열과 같다)이고 다른 모양은 시작 시 거부. 정규식 `allow`는 `compileWholeRegex`로 값 전체 일치라 앞뒤 보기는 값 안쪽만 본다. 모르는 최상위 키·값 형식·port 범위는 [src/config.ts](src/config.ts)의 `checkConfig`가 시작 시 거부. 서버·install·dashboard가 같은 `readConfig`·`resolvePort`를 쓴다. `TRUSTBUTMASK_PORT`·`TRUSTBUTMASK_CONFIG`·`TRUSTBUTMASK_VAULT_FILE`이 빈 값이면 미설정. install은 서버처럼 `Detector`까지 만들어 잘못된 정규식·도메인도 시작 전에 거부), `ipRanges`는 폐기되어 경고만 낸다. `include`(팀 공용 파일)는 `readTeamFiles`가 읽고 `dictionary`·`domains`·`allow`만 허용(업스트림을 바꾸지 못하게), 없거나 틀리면 시작 거부. proxy.ts는 개인 설정 `live`와 공용 `team`을 따로 들고 `withTeam`으로 합쳐 `Detector`를 만든다. 대시보드는 `live`만 고치고, 저장할 때 공용 파일을 다시 읽는다(읽지 못하면 저장 거부).
- `TRUSTBUTMASK_VAULT=memory`: 키 저장소·파일 없이 메모리에서만 기억한다. `TRUSTBUTMASK_VAULT=file`: 키를 값 기억 파일 옆 `vault.key`(0600)에 둔다(키 저장소 없는 서버용, 보호가 약함). `vault.key`가 있으면 환경변수 없이도 그것을 쓴다. 다른 값이면 시작 거부. 키 저장소가 아예 없고(`KeyStoreUnavailable`) vault 파일도 없으면 경고 후 메모리 전용. 키 저장소가 실패하거나(잠김) vault 파일이 있는데 키를 못 열면 시작 거부.
- `TRUSTBUTMASK_VAULT_FILE`: 값 기억 파일 경로.
- `TRUSTBUTMASK_DUMP_DIR`: 실제로 내보낸(가린) 본문과 복원 전 업스트림 응답(`.reply.sse`·`.reply.json`)을 이 폴더에 쓴다. 디버깅의 주 수단이다.

린터·타입체커 설정은 없다.

테스트:
- 소켓 없이 `createProxy({ upstream, fetch, log: () => {} })`에 가짜 `fetch`를 넣어 돌린다([test/proxy.test.ts](test/proxy.test.ts)의 `makeProxy`). `store`를 빼면 메모리 vault를 쓴다.
- 파일 저장을 시험할 때는 키 저장소를 쓰지 않도록 `VaultFile(path, key)`에 키를 직접 넘긴다.
- 이름표 모양 문자열은 소스에 그대로 쓰지 않고 `L(kind, n)` 같은 도우미로 조립한다(`String.fromCodePoint`, [test/stats.test.ts](test/stats.test.ts) 참고). 프록시를 거치는 세션에서는 이름표 글자가 든 도구 입력이 label-guard 훅에 막히기 때문이다.

## 구조 (요청 → 응답 흐름)

- [src/server.ts](src/server.ts): Node http 어댑터. 설정은 [src/config.ts](src/config.ts)에서 읽는다. 127.0.0.1에만 바인드한다. Host 헤더 검사로 DNS 리바인딩을 막고, 본문은 64MB까지만 받는다.
- [src/proxy.ts](src/proxy.ts): Web 표준 `Request → Response` 핸들러.
  - `/_trustbutmask/*`는 대시보드로 보낸다(아래 dashboard.ts).
  - `POST /v1/messages`·`/count_tokens`만 검사한 뒤 전달한다. GET/HEAD는 통과시키고, 그 밖의 요청은 404다.
  - 브라우저에서 온 요청(`Origin`, 또는 `none`이 아닌 `Sec-Fetch-Site`)은 403이다. `/favicon.ico`는 전달하지 않고 404다.
  - `/_trustbutmask/health`(`HEALTH_PATH`)는 대시보드로 넘기지 않고 브라우저 차단 검사 뒤에 GET/HEAD면 빈 200으로 답한다(전달하지 않음, 토큰·값 없음).
  - 인증 헤더는 손대지 않고 전달한다.
  - 값 기억 파일 저장에 실패하면 그 요청을 400으로 막고, 성공할 때까지(`unsaved`) 다음 요청도 막는다(재시작하면 예전 파일의 번호가 다른 값에 붙으므로).
- [src/detect.ts](src/detect.ts): 규칙(L1) + 사전(L2) 탐지. 원문 값과 `Kind`만 돌려주고 이름표는 붙이지 않는다. 규칙 목록 `RULES`와 `Detector`가 여기 있고, 나머지는 파일을 나눴다(import 순환이 없게 아래쪽 파일은 detect.ts를 `import type`으로만 가져온다):
  - 나라별 규칙: [src/korea.ts](src/korea.ts)(주민·외국인등록·운전면허·여권·사업자·건강보험증·계좌·통신판매업신고번호, 한국 전화번호, 한국어 비밀번호 메모). 규칙 배열을 내보내고 `RULES`가 원래 자리에 펼친다(`KR_ID_RULES` 등). 같은 값을 먼저 잡은 규칙의 종류가 남으므로 순서도 동작이다. 다른 나라 규칙도 같은 모양의 파일로 붙인다(종류 이름 규칙은 아래 "작업 시 주의").
  - 규칙 파일이 함께 쓰는 도우미: [src/rule-util.ts](src/rule-util.ts)(`nearKeyword`, `ci`·`word`, `notPlaceholder`, `secretValue`, `SECRET_NAME`). 우회 표기 이메일·도메인은 [src/defang.ts](src/defang.ts), IP 종류 판정은 [src/ip.ts](src/ip.ts), 설정 항목 검사·사용자 정규식·가릴 단어/도메인 변형은 [src/patterns.ts](src/patterns.ts).
  - 모양만으로 약한 값(통신판매업신고번호, 여권번호, 계좌번호, 하이픈 없는 운전면허번호, 건강보험증번호, 하이픈 아닌 구분자나 구분자 없는 주민번호 중 체크섬이 맞지 않는 것)은 `nearKeyword`로 근처 낱말을 요구한다. 이런 규칙(과 키 이름 뒤 비밀값 규칙)은 `keyed`로 표시하고, [src/table.ts](src/table.ts) `tableHits`가 표의 열 이름 줄을 찾아 그 열의 칸마다 `열 이름: 칸`으로 다시 검사한다(열 이름 줄이 같은 문자열 안에 있어야 함). `pairHits`는 같은 방식(`keyedValue`)으로 한 객체 안의 `name`·`key` 칸과 `value` 칸 짝(k8s `env`, ECS, `aws ssm`, Terraform `set`)을 본다: 안쪽 `{…}` 하나 또는 YAML 매핑의 형제 키. table.ts는 `RULES`를 가져올 수 없어 detect.ts가 `KeyedRules`(`keyed` 규칙과 `keyedSecret`)를 넘긴다. 정규식 원문은 `ruleSources`로 redos-scan에 넘긴다.
  - 암호화폐 지갑: 체크섬 디코더는 [src/wallets.ts](src/wallets.ts). 규칙은 인코딩마다 하나(base58·대문자 base32·bech32, 그 밖에 cashaddr·TON)이고 `classify`(`base58Kind` 등)가 첫 글자·길이로 형식을 골라 주소면 `WALLET`, 키면 `SECRET`을 돌려준다. 이런 규칙은 `keys: true`로 표시해 `SECRET` 값도 키 형식(`secretFormat`, 채움 문자 거름)으로 다룬다. 형식마다 정규식을 따로 두면 정규식 하나당 본문 전체를 한 번 더 훑어 느려진다. 시드 문구는 [src/mnemonic.ts](src/mnemonic.ts) `mnemonicHits`(`tableHits`처럼 규칙 밖 단계, 낱말을 한 번 훑는 선형 검사, 단어 목록은 [src/bip39-words.ts](src/bip39-words.ts)). 12~21단어는 근처 낱말이나 번호 목록이 있어야 한다.
- [src/social.ts](src/social.ts): 메신저·SNS 계정(`HANDLE`)과 게시물·영상·초대·단축 링크 ID(`LINK_ID`) 규칙. detect.ts `RULES` 끝에 합친다. 값은 `Rule.value`로 고른다: 아이디와 낱말일 수 있는 코드는 호스트째(`x.com/vitejs`), 무작위·숫자 ID(`idForm`)만 ID 하나. vault는 기억한 값을 어디서나 문자열로 가리므로, 아이디만 기억하면 같은 이름의 패키지·폴더까지 가려지기 때문이다. 호스트 앞 경계는 정규식이 아니라 `hostStart`로 본다(앞 보기로 시작하는 정규식은 V8이 모든 위치에서 시도해 느리다). 호스트가 하나도 없는 문자열은 `Rule.gate`로 규칙 묶음을 건너뛴다(규칙을 고치면 `GATE`·`ADDRESS`도 고친다). `allow`는 `addressTail`로 아이디·코드만 넣어도 맞는다(`Detector.allows`, forgetAllowed도 같은 검사). `hostStart`의 `BEFORE`는 이스케이프 꼬리(`%20`, JSON 문자열 속 `\n`, `\x2f`, `&#47`)와 색 코드(`ANSI`)도 호스트 앞으로 받는다. 단 그 이스케이프가 호스트 이름 글자(영숫자·`-`·`_`·`.`·`@`)를 뜻하면 `escapedHostChar`가 풀어 보고 거절한다(`foo%2Dx.com`은 다른 호스트). 풀이는 decodeView가 읽는 표기(앞자리 0, 세미콜론 없는 엔티티는 이어지는 숫자까지, `\u{…}`, 이름 엔티티)와 `%uXXXX`를 따른다. 세미콜론 없는 16진 엔티티 뒤에 16진 글자가 오면(국가 접두어, `discord`·`fb` 같은 호스트 첫 글자) 엔티티가 그 글자까지 먹으므로 다른 호스트로 본다. `BEFORE`에 남은 점·@ 부정 앞보기는 이 검사와 겹치지만 정규식을 건드리지 않으려고 둔다. vault에는 경계를 두지 않는다: 호스트째 기억한 값도 다른 값처럼 어디서나 문자열로 가린다(다른 호스트 이름 끝 `netflix.com/support`의 뒷부분 포함). 앞쪽 경계를 허용 목록으로 둔 적이 있는데, 목록 밖 이스케이프 뒤의 값이 가림·출구 검사 둘 다 빠져 새고, 값마다 앞 보기가 붙어 기억한 값 수에 비례해 느려졌다. 다른 호스트 이름 끝에 붙어 가려진 이름표도 기본 복원 정책을 따른다(네트워크 명령·WebFetch는 훅이 막음). 어느 호스트를 가리키는지 짐작해 복원하는 예외는 다시 넣지 않는다: 리뷰마다 계정 주소 자체를 제3자에게 되돌리는 구멍이 나왔고, 계정이 다른 호스트 끝과 겹치는 일은 드물며 실패해도 막는 쪽이다. quoted-printable `=2F`는 `BEFORE`에 넣지 않는다(`?team=10x.com`과 구별 안 됨, 메일 문맥은 decodeView가 푼다). 경로 구분자는 JSON의 `\/`도 받는다(`SLASH`).
- [src/vault.ts](src/vault.ts):
  - `Vault`: 값 ↔ 이름표. 번호는 종류별 삽입 순이고 재시작해도 고정된다.
  - 기억한 값은 문자열 일치로 가리되 종류마다 경계가 있다(`#build`가 만든 `Matcher`를 가림·출구 검사·`findAll`이 함께 씀): `BOUNDED_KINDS`(이 컴퓨터 이름)는 뒤쪽 영숫자를 정규식 뒤 보기로 본다. 호스트째 기억한 계정·링크(social.ts)에는 경계를 두지 않는다(아래 social.ts 항목). 출구 검사는 이름표 자리의 NUL도 경계 글자로 친다. IP 종류는 앞뒤 숫자(IPv6·`0x`는 16진 숫자, IPv6의 `::` 끝도)를 정규식이 아니라 코드(`#bounded`)로 본다: 주소마다 앞뒤 보기를 붙이거나 거부한 자리마다 모든 주소를 담은 정규식을 돌리면 IP가 많을 때 수십~수천 배 느려졌다. 거부한 자리에서는 그 주소의 앞부분 중 기억한 형태(`Matcher.shorter`, 미리 만듦)를 긴 것부터 각자의 경계로 본다(주소 수와 무관). 앞의 숫자로 끝나는 이스케이프(`%20`·`%2520`·`\x20` 등 `DIGIT_ESCAPE`. `=20`은 가림에서 그 문자열이 quoted-printable 메일 원문일 때만이고 출구 검사는 치지 않는다: 출구 검사는 요청의 새 문자열을 한 JSON으로 보므로 한 문자열의 메일 머리글이 다른 문자열까지 바꿔 멀쩡한 요청을 막았다)와 바로 앞에서 끝난 다른 값(가림은 가린 값, `findAll`은 겹친 것까지 모든 값)을 구분자로 친다. 출구 검사에서는 그 값이 NUL이라 가림과 저절로 같다. 뒤쪽은 출구 검사만 NUL도 숫자로 친다.
  - `Ledger`: 문자열마다 "클라이언트 형태 → 실제 보낸 형태"를 기억해 다음 턴에 바이트 그대로 다시 보낸다. 프롬프트 캐시 유지와 과거 블록 불변의 핵심이다. 메모리 전용(LRU 5만 개)이라, 재시작 직후 첫 요청은 기록을 다시 가리므로 캐시가 한 번 깨지고 통계도 한 번 더 센다.
- [src/store.ts](src/store.ts): vault를 AES-256-GCM 파일(`~/.local/state/trustbutmask/vault.bin`)로 저장한다. 키는 [src/keystore.ts](src/keystore.ts)가 연다. vault가 이미 있으면 `create: false`로 열어, 키가 없을 때 새 키를 만들어 기존 파일을 못 풀게 되는 일을 막는다.
- [src/mask.ts](src/mask.ts): 요청 쪽. 순서는 탐지 → 기억 → 문자열 일치로 가림 → 출구 검사다. 새로 만든 부분에 아는 값이 남아 있으면 `BlockedError`를 낸다. 이때 `egressDiag`가 재현용 진단(종류, 프로토콜 키와 `DIAG_TYPES`만 남긴 구조 경로, 길이 구간·위치, 앞뒤가 이름표·낱말·끝인지. 값 없음. 출구 검사와 같은 배열을 `vault.leakSpots`로 한 번만 훑음: 문자열마다 정규식을 만들면 긴 대화에서 프록시가 멈춤)을 `BlockedError.diag`에 담고 proxy.ts는 로그 줄에만 `[diag: …]`로 붙인다.
  - 인코딩된 값: [src/decode.ts](src/decode.ts)의 `decodeView`가 URL·`\x`·8진 `\NNN`·`\u`·JSON `\/`·HTML 엔티티·(메일 문맥의) quoted-printable을 풀고 보이지 않는 글자·전각을 정리한 사본을 만들고, 원문 위치는 글자마다가 아니라 바뀐 곳마다 하나씩, 같은 길이의 이스케이프가 이어지면 한 기록(`step`)으로 typed array에 둔다(64MB 본문 대비). 따로 떨어진 곳이 `MAX_CHANGES`(400만)를 넘으면 `TooManyEscapes` → 요청을 막는다. 1단계가 끝난 뒤 사본의 바뀐 곳 앞뒤 1024자(`WINDOW_MARGIN`)만 탐지하고, 거기 나온 아는 값의 원문 구간(인코딩된 모양)을 같은 종류의 별도 값으로 기억한다(`found`에는 세지 않음. 모아서 마지막에 넣어 vault 정규식을 한 번만 만든다). 그 뒤의 문자열 일치 가림·출구 검사·복원은 그대로이고, 네트워크 Bash는 인코딩된 모양의 호스트를 복원하지 않는다.
  - 겹치는 아는 값: 가장 긴 값부터 맞추는 `vault.mask`는 한 값이 다른 값 안에서 시작해 밖으로 끝나면 뒤 값의 나머지를 남긴다(출구 검사는 값 전체만 본다). 그래서 1단계 끝에 `learnOverlaps`가 새 문자열마다 `vault.overlaps`로 겹친 구간을 찾아 값 하나로 기억한다. 그러려면 겹친 두 값이 모두 기억되어 있어야 해서, 목록 규칙(가릴 단어·도메인, `Rule.overlapping`)은 일치마다 다음 글자부터 다시 찾고, `learnEncoded`는 겹친 것까지 찾는 `vault.findAll`을 쓴다. 종류는 복원 범위가 가장 좁은 것(`restoredReach`: SECRET → 그 밖 → USERNAME·HOSTNAME → 호스트 → LITERAL).
  - `AskUserQuestion` 답: Claude Code가 `"질문"="답"` 모양의 `tool_result` 텍스트로 보내서 키 이름이 없다. [src/ask.ts](src/ask.ts)의 `askedSecrets`가 대화 기록의 `tool_use`(질문·선택지)와 짝지어, 비밀을 묻는 질문에 선택지가 아닌 한 덩어리 값 중 비밀값 모양(rule-util.ts `secretValue`)이고 경로·파일 이름·설정 모양이 아니며 강한 것([src/strength.ts](src/strength.ts) `strongEnough`, learn.ts와 같은 조건)만 돌려주고, 1단계 끝에 `SECRET`으로 기억한다(전송 기록에서 재사용한 결과는 건너뜀).
  - base64 이미지·PDF가 든 요청은 `allowBinary`가 없으면 막는다. 있으면 [src/binmeta.ts](src/binmeta.ts)(PDF는 [src/pdfmeta.ts](src/pdfmeta.ts), 같은 길이로 덮어 xref 유지)가 메타데이터를 뺀 바이트로 바꿔 보낸다(픽셀은 그대로, 결정적·멱등, 결과는 `CleanCache`에 원본 해시로). 정리하지 못한 파일은 `binaryCleanFail`(`send`/`block`)에 따른다. 전송 기록 `bin` 키와 통계는 원본 해시로, `SentFiles`에는 보낸 바이트를 둔다.
  - `walk`가 가리지 않는 것:
    - `thinking`·base64 블록 전체
    - 구조 위치의 `tool_use.id`·`tool_result.tool_use_id` (도구 입력 안의 `id`는 가린다)
    - `PROTOCOL_KEYS`의 키 이름
    - 도구 입력 밖의 `type`/`role`/`media_type` 열거값
    - 최상위의 문자열·숫자 값(`model`, `max_tokens` 등). 단 문자열로 쓴 `system`은 가린다
  - JSON 숫자는 클라이언트 도구(`tool_use`) 입력 안에서만, 값 전체(부호 제외)가 탐지되거나 아는 값일 때 이름표 문자열로 바꾼다. 그 밖의 숫자는 프로토콜(`budget_tokens`, 스키마 `maximum`, 인용 위치)이라 가리면 요청이 깨진다. 전송 기록 키는 `numKey(tool_use id, 값)`이고 id가 없으면 기록 없이 매번 가린다(다른 호출의 숫자가 재사용으로 면제되지 않게). `Ledger.key`의 `ns`(`str`/`num`/`bin`)로 키 영역을 나눈다.
  - system 끝에 `SYSTEM_NOTE`(이름표를 실제 값처럼 쓰라는 안내)를 붙인다. 없으면 모델이 답을 거부한다.
- [src/restore.ts](src/restore.ts): 응답 쪽. SSE는 `restoreStream`, 비스트림은 `restoreMessage`가 맡는다. 모델 출력은 신뢰하지 않으므로 복원은 권한이다. 단 실수 방지용이고 프롬프트 인젝션 경계는 아니다: 파일 쓰기에 복원된 값은 스크립트로 실행할 수 있고, 디스크의 값은 직접 읽을 수 있고, Bash 판정은 휴리스틱이다. 보장하는 것은 Anthropic으로 나가는 요청뿐이다(docs/how-it-works.md "보안 경계"). Bash 정규식을 더 촘촘하게 하는 것으로 이 한계를 메우려 하지 않는다. `sinkFor(tool, input)`가 도구별로 복원 범위를 정한다:
  - 어시스턴트 텍스트와 로컬 도구(Write·Edit·Agent 등): 전부 복원
  - Read·Grep·네트워크 아닌 Bash: 비밀번호·키만 빼고 복원
  - 신뢰 호스트에만 접속하는 네트워크 Bash: 신뢰 호스트(`DOMAIN`, 공인 포함 모든 IP 종류, 학습한 `DOMAIN`(하위 도메인 포함)을 호스트로 하는 `EMAIL`)만 복원. `gh`·`aws`·`git push`·`python -c`처럼 제3자에게 보내는 도구(`THIRD_PARTY`)는 호스트와 무관하게 제외한다.
  - 그 밖의 네트워크 Bash·WebFetch·MCP·모르는 도구: 복원하지 않음(`LITERAL`만 예외로 어디서나 복원)

  이번 요청에서 가린 이름표만 복원한다. 클라이언트가 보낸 이름표 모양 글자는 대상이 아니다.
  복원하지 못하고 남은 이름표는 `ctx.tally`(`Unresolved`: 정책상 남김 `withheld` / 모델이 괄호·대소문자·공백을 바꾼 `variant` / 블록 끝에서 잘린 `truncated` / 보내지 않은 번호 `invented`)에 세기만 하고(블록 전체 텍스트를 끝에서 세어 청크 경계와 무관, 세기 예외는 삼킴), proxy.ts가 응답이 끝나면 `ActivityEvent.unresolved`와 로그 줄에 개수만 남긴다(`withheld`만이면 로그 줄은 없고 대시보드의 `응답` 항목 줄도 흐림). 도구 입력에서 `variant`는 진짜 괄호가 한쪽이라도 있을 때만 센다. 응답이 중간에 끊기면(클라이언트 중단·업스트림 오류) 개수는 남지 않는다. 복원 결과는 바꾸지 않는다.
  같은 방식으로 응답 `usage`(스트림은 `message_start`, 입력 수가 있는 `message_delta`가 덮어씀)의 캐시 입력 토큰을 `ctx.cache`(`CacheUse`)에 받아 `ActivityEvent.cache`에 두고, 대시보드가 최근 요청 줄에 캐시에서 읽은 비율이 50% 미만일 때만 `캐시 재사용 N%`로 보인다(캐시에서 읽은 것이 없으면 생략, 묶인 줄은 가장 최근 요청 기준, 진단용, usage는 그대로 전달). 빠진·null 칸은 앞 값을 유지한다.
- [hooks/label-guard.mjs](hooks/label-guard.mjs): PreToolUse 훅. 복원되지 않은 이름표가 도구 입력에 남아 있으면 실행을 막는다(exit 2). 복원 정책은 이 훅이 있어야 완성된다.
- [src/stats.ts](src/stats.ts): 이름표별 히트 수(값은 저장하지 않음). `exposed`는 이미 나간 비밀의 이름표 → 처음 본 시각: mask.ts가 postHoc를 셀 때(재사용 문자열 `vault.leaks` 뒤 `vault.leakedSecrets`, 재사용 숫자 `wholeLabel`) SECRET만 모은다. 통계 초기화는 남기고, `clear-exposed`(대시보드 경고의 목록 초기화)는 빼면서 그 이름표를 `exposedAck`에 남겨 진행 중인 대화가 다시 보내도 `add`가 다시 넣지 않는다. 번호가 다시 매겨지는 forgetKind(forget.ts `dropExposed`)·`forgetAll`은 둘 다에서 빼고(그 종류가 vault에 없어 apply가 아무것도 저장하지 않을 때도 통계에 남은 이름표는 뺀다), 통계 저장이 실패해도 `#replace`의 `onFail`로 메모리의 두 목록은 비우고 더러움 표시(`#dirty`)로 다음 `add`가 다시 저장한다(`add`가 새 exposed를 저장하지 못했을 때도 같다). 재시작 뒤를 위해 번호 세대를 둔다: [src/store.ts](src/store.ts) `Numbering`(값 기억 파일 옆 평문 `numbering.json`, vault.bin 형식은 그대로. `epoch`는 forgetAll·새 vault(server.ts), `kinds.SECRET`은 SECRET forgetKind 때 무작위 ID로 바꿈)의 `numberingOf(n, 'SECRET')`를 stats `numbering`에 함께 저장하고, `HitStats`가 시작할 때 다르면 두 목록을 버린다(둘 다 없으면 빈 문자열로 같음, 테스트처럼 인자를 빼면 비교 안 함). `validExposed`·`validAck`는 SECRET 이름표와 ISO 시각만 받는다. 대시보드는 하나씩 잊은 줄을 값 숨김에서도 `missing`으로 받아 `잊은 값`으로 보인다. 하나씩 잊으면 번호를 다시 쓰지 않아 남기지만, 지금 하나씩 잊는 경로는 `forgetAllowed`(목록에서 뺌)와 `forgetUnlisted`(DICT·DOMAIN만)뿐이라 `missing`인 exposed 줄은 예전 버전의 개별 잊기가 남긴 것이다. `vault.leakedSecrets`는 보낸 문자열의 해시로 결과를 기억한다(SECRET이 바뀔 때까지, 2000개). 그 문자열이 다시 실려야 알 수 있어 나간 것 중 일부다.
- [src/report.ts](src/report.ts): 대시보드의 통계 집계(유형별·상위 항목·안 걸린 설정 항목). 값은 `withValues`일 때만. 안 걸린 설정 항목은 스냅샷에는 키만 싣고(dashboard.ts `unnamedUnused`), 이름은 설정 카드의 `아직 안 나옴` 표시용으로 `GET /api/config`의 `unused`·`unusedSince`에만 싣는다(카드가 항목 자체를 보이므로). `SHORT_KINDS`(SECRET·CARD·RRN·DRIVER_LICENSE·PASSPORT·HEALTH_INS·BANK_ACCOUNT)는 길이와 몇 글자만(`hintOf`: RRN은 앞, SECRET은 공개 형식 접두어 + 끝, 나머지는 끝).
- [src/dashboard.ts](src/dashboard.ts) + [src/dashboard/](src/dashboard/): `/_trustbutmask/` 로컬 대시보드. proxy.ts가 브라우저 차단 검사 전에 넘긴다. 데이터 API(`/api`, `GET|POST /api/config`, `GET /api/file?id=`, `GET /api/diagnostics`(진단 요약 텍스트, [src/diagnostics.ts](src/diagnostics.ts): 개수·종류·고정 사유·버전만, `?values`와 무관), `POST /api/preview`·`reset-stats`·`forget`·`forget-all`·`unmask`·`clear-activity`·`clear-exposed`·`learn`)는 `Sec-Fetch-Site: same-origin`에 더해 저장소 옆 `dashboard.token`(0600, 서버가 처음 시작할 때 만듦)과 같은 `x-trustbutmask-token` 헤더를 요구한다. 헤더는 로컬 프로그램이 위조할 수 있어서 토큰이 다른 OS 사용자를 막는다. 토큰이 없으면 API는 모두 거부한다. 값은 `?values=1`일 때만 싣는다. label-guard 훅은 토큰 값이 든 도구 입력과, 토큰 파일 이름이 든 읽기 도구(Bash·Read·Grep·Glob·NotebookRead) 입력도 막는다. 활동 기록의 사유는 고정 문구만 쓴다(오류 메시지에 요청 내용이 섞일 수 있음). `Activity`가 이번 실행의 최근 요청(값 없이 종류·개수만, 이미지·PDF 메타데이터 정리 결과는 `ActivityEvent.cleaned`의 분류·정리 못 한 개수·이유)을 메모리에 둔다. [src/sent-files.ts](src/sent-files.ts)의 `SentFiles`는 `allowBinary`로 보낸 이미지·PDF(메타데이터를 뺀 보낸 바이트)를 메모리에만 둔다(최근 요청 목록이 가리키는 것만, 합계 100MB, 가장 오래전에 보낸 것부터 버림, media type + ledger 해시로 중복 제거. 요청을 기록한 뒤에 넣는다: 목록이 넘쳐 잘릴 때 `Activity.trimmed`가 안 가리키는 파일을 지우므로. `clear-activity`·`allowBinary` 끔 때 비움, `CleanCache`도 같이 비움). `/api/file`은 API가 받는 media type만 그 형식으로 내주고 나머지는 `application/octet-stream` 첨부로 내준다. 페이지는 값 보기일 때만 버튼을 보이고, 바이트는 클릭할 때 받아 blob URL로 띄운다(CSP `img-src`·`frame-src blob:`).
- [src/settings.ts](src/settings.ts): 대시보드의 설정 편집. 고칠 수 있는 키는 `dictionary`·`allow`·`domains`·`allowBinary`·`binaryCleanFail`·`learnCredentials`·`upstream`(`port`는 settings.json과 엮여 표시만). 저장은 `checkSettings`(시작 검사 + `Detector` 생성) → 파일 해시(`version`)가 페이지가 읽은 것과 같은지 → 파일 쓰기(임시 파일 후 rename, 0600) → proxy.ts가 `live` 설정·`detector`를 바꾸고 새 `Ledger`. 요청은 본문을 다 읽은 뒤(마지막 await 다음) `live`·`detector`·`ledger`를 한꺼번에 잡아 쓴다. 저장·forget은 셋을 동기적으로 바꾸므로 요청은 전부 옛것이나 전부 새것을 본다. 업스트림은 https만(http는 localhost만, 프록시 자기 포트 거부). 파일 쓰기는 심볼릭 링크의 대상에 한다. 덜 가리는 변경의 확인 창은 페이지에만 있다(토큰이 경계). 가린 값 목록의 **가리지 않기**(`POST /api/unmask`에 `{label, numbering, version}`, proxy.ts `unmask`)는 값 대신 이름표를 받아(일부만 보이는 종류도 되게) vault에서 값을 찾고, 글자 그대로의 개인 `dictionary`·`domains` 항목이 값 전체로 찾으면 그 항목을 빼고(allow는 대소문자까지 같아야 맞아 다른 모양을 놓침), 그 뒤에도 어떤 종류로든 값 전체를 찾거나(정규식·공용 파일·같은 글자의 다른 목록 항목) 다른 종류면 기억한 모양과 디코드한 모양을 `allow`에 넣어 같은 저장 경로(`saveConfig`)로 저장한다. LITERAL과 겹친 구간 값(`learnOverlaps`가 다시 만듦, 부분 값을 먼저 풀어야 함. 부분은 저장 뒤에도 남을 기억한 값 + 새 탐지기가 찾는 값)은 거부. DICT·DOMAIN 값을 아무 항목도 찾지 않으면(정규식 단어가 없을 때) 설정은 두고 `forgetLabels`로 기억만 잊는다(`dropped`). learn.ts는 자격증명 파일 값도 `allows`로 거른다(탐지기를 거치지 않아서). `/api/preview`는 vault 사본과 새 Ledger로 `maskRequest`를 돌려 기억에 남기지 않는다.
- [src/learn.ts](src/learn.ts): 설정 `learn`(절대·`~/` 경로, glob)의 파일을 시작할 때와 대시보드 저장 때, 대시보드 버튼(`POST /api/learn`)을 누르면 `~/.claude.json` 프로젝트마다 `.env`·`.env.local`도 함께 훑어 값을 미리 배운다. 프로젝트 파일은 버튼을 누를 때만 읽는다. 배운 값은 어디서나 문자열 일치로 가려지므로 오탐을 막는 거름망이 핵심이다: 문맥이 필요한 종류(`SECRET`, `AWS_ACCOUNT`)만, 값 혼자서는 탐지되지 않는 것만(혼자 탐지되면 나올 때 어차피 가려짐), `strongEnough`를 넘는 것만 배운다. proxy.ts `learn()`이 파일 저장 → `vault.add` → 새 `Ledger`(진행 중인 대화의 기록에도 새 값을 가리도록, 추가가 있을 때만) 순으로 넣고 잊지는 않는다. 파일은 실제 경로로 중복을 거른다. 로그·대시보드에는 개수만, 못 찾은 경로는 `?values=1`일 때만. 설정 `learnCredentials`(기본 꺼짐, 대시보드 설정에서도 켬)를 켜면 `CREDENTIAL_FILES`(`~/.aws/credentials`·gh `hosts.yml`·`~/.npmrc`·`~/.docker/config.json`·`~/.netrc`·`~/.pgpass`·`~/.git-credentials`·`~/.config/git/credentials`)를 `learn`과 같은 때에 읽되, 탐지기 대신 파일 형식별 파서가 비밀 칸의 값을 꺼내고(문맥이 있는 것으로 침) 그 뒤 거름망은 같다. 없는 파일은 조용히 넘기고 `missing`에 넣지 않는다. 테스트는 `io.home`을 임시 폴더로 준다(실제 홈을 읽지 않게).
- [src/machine.ts](src/machine.ts): 이 컴퓨터의 사용자명(`USERNAME`, 로그인 이름·홈 폴더 이름을 한 묶음)과 PC 이름(`HOSTNAME`, 그대로·로컬 접미사 뗀 것·숫자나 하이픈이 든 첫 부분, 소문자 모양 포함)을 proxy.ts `learnMachine()`이 시작할 때와 대시보드 저장 때(시작 때 읽은 이름으로) vault에 넣는다. 이 두 종류는 vault.ts `BOUNDED_KINDS`라 값이 ASCII 영숫자로 끝나면 뒤에 영숫자가 이어질 때 맞추지 않는다(가림·출구 검사·겹침 찾기가 같은 규칙. 출구 검사만 이름표를 바꾼 NUL도 낱말로 친다: 원시 NUL은 출구 검사에서 `\u0000`로 보이므로 가림과 어긋나지 않는다). 앞쪽은 보지 않는다: 이스케이프(`%2F`)·색 코드 뒤의 이름을 놓치지 않게. 겹친 구간 종류 순서는 그 밖 다음, 호스트 앞(`restoredReach` 1.5). 4자 미만·글자 없는 값·흔한 계정/모델 이름은 넣지 않는다. 설정 키는 없고 `allow`가 끄는 수단이다. 한 이름의 모양 묶음 중 하나라도 `allow`에 맞으면 묶음 전체를 빼고(`held`), `forgetAllowed`가 기억한 것도 잊는다. 복원은 다른 종류와 같되, 경로가 시작하는 곳의 홈 폴더(`/Users/`·`/home/` 바로 뒤, restore.ts `atHome`)의 `USERNAME`과, 앞에 ASCII 영숫자가 붙은(낱말 끝이라 가려진) 두 종류는 모든 도구에서 복원한다(restore.ts `inWord`, 모델이 절대 경로나 그 낱말을 쓰는 도구 호출이 훅에 막히지 않게). server.ts만 `machine: machineNames()`를 넘기고 테스트는 넘기지 않는다(실제 PC 이름이 테스트에 섞이지 않게).
- [src/forget.ts](src/forget.ts): 종류 통째로(`forgetKind`, 번호가 1부터 다시) 또는 이름표 하나씩(`forgetLabels`) 잊는다. 하나씩 잊으면 그 자리에 `{ kind, gone: true }`(vault.ts `Slot`)를 남겨 번호를 비워 둔다. 뒤 번호가 당겨지면 대화에 남은 예전 이름표가 다른 값을 가리키게 되기 때문이다. 그래서 저장·사본에는 `vault.entries()`가 아니라 `vault.slots()`를 쓴다(`entries()`는 아는 값만이라 빈 자리가 빠져 번호가 밀린다). 대시보드(`POST /_trustbutmask/api/forget`에 `{kind}`, 전부는 `forget-all`로 proxy.ts `forgetAll()`. 개별 잊기는 없고 이름표 하나는 **가리지 않기**가 설정 저장으로 잊음)가 실행 중에 부르고, proxy.ts `forgetAllowed()`가 시작할 때와 설정 저장 때 `allow`에 맞는 기억한 값을 하나씩 잊는다(`Detector.allows`, 탐지와 같은 검사). `forgetUnlisted()`는 대시보드 저장 때 뺀 `dictionary`·`domains` 항목으로만 찾던 값(새 설정이 여전히 값 전체로 찾는 것은 제외)을 하나씩 잊는다. 모두 파일 저장 → `vault.reset` → 새 `Ledger` → 통계 순으로 바꾼다. 응답 중인 요청이 바뀐 번호로 잘못 복원되지 않게 복원은 요청 시점의 사본(`restoreView`)을 본다.

## 작업 흐름 (git)

여러 세션이 동시에 작업하므로 main 작업 폴더(`git worktree list`의 첫 줄, 저장소 루트)에서 바로 고치거나 커밋하지 않는다.

- 시작: `git worktree add .claude/worktrees/<이름> -b <이름> main`으로 로컬 main에서 같은 이름의 브랜치와 워크트리를 만들고, `EnterWorktree`에 `path`로 넘겨 들어가 그 안에서 고치고 커밋한다. `EnterWorktree`에 `name`을 주어 만들지 않는다: 기본 설정(`worktree.baseRef: fresh`)은 `origin/main`에서 시작해 푸시하지 않은 커밋이 빠진다. 이름이 이미 있으면 거절되니 다른 이름을 쓴다.
- 머지 준비: 테스트 통과·리뷰 반영 뒤 워크트리에서 `git rebase main`(로컬 main이다. fetch·pull하지 않는다)을 하고 `npm test`를 다시 돌린다. 충돌은 여기서 푼다.
- 머지: `ExitWorktree`(`action: "keep"`. `path`로 들어간 워크트리는 `remove`를 받지 않는다)로 main 작업 폴더에 돌아온다. 워크트리 안에 있는 세션은 `git -C`로 main 작업 폴더를 건드리지 못한다. `git branch --show-current`가 `main`인지 확인한 뒤 `git merge --ff-only <이름>`. 한 작업의 커밋이 main 로그에 이어 붙는다.
  - 거절되면(그사이 다른 세션이 머지함) `EnterWorktree`에 `path`로 다시 들어가 머지 준비부터 다시 한다. `index.lock` 오류면 잠시 뒤 다시 한다.
  - 커밋 안 된 변경을 덮어쓴다며 멈추면 그 파일을 건드리지 말고 사용자에게 알린다.
- 정리: `git worktree remove .claude/worktrees/<이름>`, `git branch -d <이름>`. 다른 세션의 워크트리·브랜치는 건드리지 않는다.
- 서버·훅 코드를 머지했고 이 저장소를 가리키는 서비스를 쓰고 있으면 다시 시작한다(위 서비스 문단).
- main 작업 폴더에 커밋 안 된 변경이 있으면 다른 세션 것일 수 있으니 add·stash·reset·checkout하지 않는다.
- 푸시는 사용자가 요청할 때만 한다(아래 릴리스의 한 줄 확인 포함).
- 샌드박스에서는 `git worktree add`·`remove`와 main 작업 폴더의 git 쓰기가 막힐 수 있다. 그 명령만 샌드박스 밖에서 실행한다(`path`로 들어간 워크트리 안의 커밋은 샌드박스에서 된다).

## 릴리스

사용자는 main을 클론하고 `git pull`로 업데이트한다(docs/operations.md "업데이트"). 그래서 main에 푸시하는 것이 곧 배포이고, 태그·GitHub Release는 바뀐 점과 할 일을 알리는 표지이자 되돌아갈 지점이다. main에는 언제 내보내도 되는 것(테스트·리뷰·비밀값 검사를 마친 것)만 올린다.

- 머지할 때마다 릴리스가 필요한지 판단한다:
  - 보안 수정(값이 새던 문제): 바로 패치
  - 설정·값 기억 파일 형식이 바뀌어 업데이트할 때 할 일이 생김: 푸시와 함께 반드시
  - 사용자가 체감하는 묶음이 끝남(새 탐지, 화면 용어, 막히는 명령이 늘어남): 묶음이 끝날 때
  - 문서·내부 정리만: 릴리스하지 않고 CHANGELOG `[Unreleased]`에만 쌓는다
- 1.0 전 버전: 새 기능·체감 변경·형식 변경은 `0.X.0`, 수정만은 `0.x.Y`. 1.0은 사용자에게 묻는다.
- 준비는 묻지 않고 한다: 워크트리에서 CHANGELOG `[Unreleased]`를 `[X.Y.Z] - 날짜`로 바꾸고(할 일이 있으면 **할 일**에, 맨 아래 링크 줄도), `chore: X.Y.Z 릴리스`로 커밋해 머지한 뒤 main에 주석 태그 `vX.Y.Z`(메시지 `vX.Y.Z <한 줄 요약>`)를 단다. 태그가 이미 있으면(다른 세션이 먼저 함) 다음 번호로.
- 푸시와 GitHub Release는 사용자에게 한 줄로 확인받고 한다: `git push origin main`, `git push origin vX.Y.Z`. Release 제목은 `vX.Y.Z`만 쓰고, 본문은 CHANGELOG의 그 절(첫 줄이 요약)을 그대로 쓴다. `gh`가 없으면 사용자가 웹에서 만들도록 제목·본문을 건넨다.
- 다른 세션이 같은 묶음을 아직 작업 중이거나 판단이 애매하면 준비하기 전에 묻는다.

## 작업 시 주의

- 실패는 막는 쪽으로 한다. 가림 오류는 400, 업스트림·복원 오류는 502, 스트림 복원 오류는 SSE `error`를 보내고 종료한다. 검사 없이 통과시키는 경로를 만들지 않는다.
- 이름표 형식은 여러 곳에 있다: 만드는 곳([src/vault.ts](src/vault.ts) `add`), `LABEL_RE`([src/detect.ts](src/detect.ts)), 훅이 .ts를 import할 수 없어 둔 복사본([hooks/label-guard.mjs](hooks/label-guard.mjs)), 종류별 이름표 정규식([src/forget.ts](src/forget.ts) `forgetKind`), 괄호 글자를 직접 쓰는 곳([src/restore.ts](src/restore.ts), [src/mask.ts](src/mask.ts)의 `LITERAL` 처리), 도구 이름 자리의 ASCII 모양 `-KIND_N-`([src/detect.ts](src/detect.ts) `TOOL_NAME_LABEL_RE`·`toolNameLabels`, API가 도구 이름에 `[a-zA-Z0-9_-]`만 받아서 mask.ts `safeToolNames`가 바꾸고 restore.ts `restoreToolName`이 되돌림). 호스트 종류는 [src/detect.ts](src/detect.ts)의 `IP_KINDS`(restore.ts의 `HOST_LABEL`·`TRUSTED_HOST`가 여기서 IP 종류를 가져온다)와, `DOMAIN`·`EMAIL`을 직접 쓰는 곳([src/restore.ts](src/restore.ts)의 두 정규식과 네트워크 복원 조건, [src/mask.ts](src/mask.ts)의 `HOST_KINDS`)에 있다. 형식을 바꾸면 `grep -rn '\\u27e6\|⟦' src hooks`로 모두 찾아 고치고, 호스트 종류를 추가하면 앞의 호스트 종류 자리도 고친다. 이 컴퓨터의 이름 종류는 vault.ts `BOUNDED_KINDS`(proxy.ts·mask.ts가 가져다 씀), restore.ts의 `'USERNAME'` 경로 복원, 대시보드 app.js `MACHINE_KINDS`(브라우저라 import 못 함)에 있다.
- 새 `Kind`를 추가하거나 없앨 때 기존 vault 항목이 계속 로드되어야 한다(`ADDRESS`, `IP`는 탐지는 없지만 레거시로 남아 있다). 이름 규칙: 여러 나라 공통 개념은 개념 이름 하나(`PASSPORT`)에 나라별 규칙, 한 나라 제도 번호는 나라별 종류(`RRN`, 이후 `SSN` 등). 영어권·중국어권 확장 예정이라 `NATIONAL_ID` 같은 묶음 종류를 만들지 않는다. `RRN`·`BRN`·`HEALTH_INS`·`ECOM_REG`는 이름과 달리 한국 제도 종류라 다른 나라 번호(EIN 등)를 넣지 않는다(CONTRIBUTING "탐지 규칙을 고칠 때").
- TrustButMask를 설치한 컴퓨터라면 이 저장소에서 작업하는 Claude Code 세션도 이 프록시를 거친다. 그때 대화에 보이는 `⟦KIND_N⟧`는 실제 값의 자리표시자이고, 이름표 모양 텍스트가 든 파일은 훅 때문에 수정이 막힐 수 있다. 설치하지 않은 환경이면 해당 없다.
- 테스트 픽스처에는 가짜 값을 쓴다. 도메인은 `example.com`·`.example`·`.test`처럼 예약된 것만 쓴다(실제로 등록할 수 있는 도메인은 남의 것일 수 있다). 단 `example.com`·`.org`·`.net` 자체와 `.example`·`.test`·`.invalid` 최상위 도메인의 이메일은 문서 예시로 보고 탐지하지 않으므로(detect.ts `EMAIL_ALLOW`), 이메일로 잡혀야 하는 픽스처는 `alice@corp.example.com`처럼 `example.com`의 하위 도메인을 쓴다.
- 문구: 값을 이름표로 바꾸는 일은 "가리다"(가릴 단어·가릴 도메인·가리지 않을 값), 대시보드 화면에 보여 줄지는 "숨기다/보기"로 나눠 쓴다. 대시보드에서 센 것을 처음으로 되돌리는 일(통계, 최근 요청 기록)은 "초기화", 기억한 값을 버리는 일은 "잊기"(지우다·삭제·초기화 쓰지 않음)로 쓴다. "지우다"는 파일·키(`vault.bin`·키·토큰)를 없애거나 비밀을 화면·주소창에서 없앨 때만, 설정 항목은 "빼다".
- 말투: 문서(README, docs/, CONTRIBUTING, SECURITY, CHANGELOG, 이슈 양식)는 해라체 평서문(`~다`), 한국어 화면 문구(대시보드·세션 시작 상태 훅·오류 메시지)는 존댓말. 문서에서 `~주세요`·`~음.` 끝맺음·`나/내` 호칭을 쓰지 않는다. 세부와 예외는 [CONTRIBUTING.md](CONTRIBUTING.md) "문서 말투", 대시보드 문구(문장·조각·확인 창·마침표·괄호)는 "화면 문구 말투". CLAUDE.md 자체는 개조식이라 대상이 아니다.
- 알려진 한계를 바꾸는 변경이면 docs/how-it-works.md "알려진 한계"도 함께 고친다(README의 요약도 해당되면).
- 커밋 메시지는 한국어 Conventional Commits(`<타입>(<범위>): <요약>`)로 쓴다. 타입·범위·요약·본문 규칙은 [CONTRIBUTING.md](CONTRIBUTING.md) "커밋 메시지"를 따른다.
