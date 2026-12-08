# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 개요

Claude Code → Anthropic API 요청에서 개인정보·비밀번호·키·기밀(코드명·고객사·도메인)을 로컬에서 자리표시자(`⟦KIND_N⟧`)로 가리고, 응답에서 복원하는 프록시. 의존성 없는 Node 단일 프로세스(검사 프로그램의 `inspector/requirements.txt`와 그림자 모드의 `inspector/requirements-shadow.txt`만 예외. Node ≥ 24.12, 25는 ≥ 25.4. `.ts`를 타입 제거로 직접 실행, 빌드 단계 없음. 22는 정규식 수식자 `(?-i:)`가 없어 안 되고, 23·24.11 이하·25.3 이하는 V8 버그로 수식자 그룹 안에 대안(`|`)이 있으면 수식자가 일부 빠져(`(?i:name|url)`이 `NAME`에 안 맞음) 탐지가 조용히 달라진다. 버전 검사(버전 + 실제 정규식 동작 확인)는 [scripts/check-node.mjs](scripts/check-node.mjs)가 `.ts`를 불러오기 전에 한다: npm `pre*` 스크립트, install.mjs는 검사 뒤 `.ts`를 동적 import, 서비스가 직접 띄우는 server.ts도 시작할 때 `checkNode()`. install이 서비스용 node를 고를 때는 `tooOld`(버전만)). 그래서 지울 수 있는 TS 문법만 쓴다(`enum`·`namespace`·생성자 매개변수 프로퍼티 불가). import에는 `.ts` 확장자를 붙인다.

사용자 문서는 한국어다. [README.md](README.md)는 소개·설치만 담고, 현재 동작은 [docs/guide.md](docs/guide.md)(사용 설명서: 할 일 순서·막혔을 때), [docs/configuration.md](docs/configuration.md)(설정 키·환경변수), [docs/detection.md](docs/detection.md)(탐지하는 유형과 찾는 방식 요약·잡지 않는 것·인코딩된 값·IP 가림. 형식별 세부 조건은 쓰지 않고 코드 주석·테스트에 둔다. 서비스·플랫폼 이름 목록은 README "무엇을 가리나"에만 두고, 탐지를 더하거나 빼면 거기를 고친다), [docs/operations.md](docs/operations.md)(서비스·통계 대시보드·값 잊기), [docs/how-it-works.md](docs/how-it-works.md)(처리 흐름·복원 정책·알려진 한계)에 있다. 개발자용 모듈 설명은 [docs/architecture.md](docs/architecture.md)(아래 "구조"의 세부)에 있다. [docs/README.md](docs/README.md)는 docs 폴더 목록이라 문서를 더하거나 빼면 함께 고친다. [docs/binary-inspect.md](docs/binary-inspect.md)는 이미지·PDF 글자 감지의 엔진 측정·선택 이유·기각한 대안(엔진을 바꾸거나 측정을 다시 하면 고친다)이다. [docs/pii-models.md](docs/pii-models.md)는 사람 이름·주소 탐지 모델(PII NER)의 평가 기준·측정·방식별 판정이다(측정 도구 `scripts/ner-eval/`, Python, 의존성 아님. 모델을 넣거나 이름·주소 탐지를 바꾸면 고친다). [docs/model-shadow.md](docs/model-shadow.md)는 이름·주소·조직(두 번째 모델로 비밀값·내부 번호) 탐지 모델을 보낸 뒤 관찰에만 쓰는 그림자 모드의 설계와 진행 상황이다(기본 모델 veil-small과 그 라이선스 판단, 모델에 맡기는 범위와 모델 필수화를 다시 볼 조건 포함. 구현하거나 측정 결과로 다음 단계를 정하면 고친다). [docs/security-review.md](docs/security-review.md)는 보안 담당자용 한 장 요약이라 보장·한계·저장 위치가 바뀌면 함께 고친다(측정 절차는 [docs/measurement.md](docs/measurement.md), 결과 표만 security-review에). 탐지 유형마다 놓치는 것은 detection.md "잡지 않는 것"이 정본이고, how-it-works.md "알려진 한계"는 시스템 차원의 한계만 둔다. 공개 저장소(MIT)이므로 커밋하는 파일에 실제 개인정보·기밀 값을 넣지 않는다. 사람 기여자용 규칙(의존성, 탐지 규칙의 오탐 시험, 문서·화면 문구 말투, 커밋 메시지)은 [CONTRIBUTING.md](CONTRIBUTING.md)에 있고, 이 파일은 그중 작업에 필요한 것을 줄여 담는다. 둘이 어긋나면 CONTRIBUTING.md를 따르고 이 파일을 고친다.

## 명령

```sh
npm start                                  # 127.0.0.1:9608 (TRUSTBUTMASK_PORT 또는 config.port)
npm test                                   # node --test 'test/*.test.ts' (Node 24는 디렉터리 인자를 못 받는다)
node --test test/restore.test.ts           # 파일 하나
node --test --test-name-pattern='IPv6' 'test/*.test.ts'   # 테스트 이름으로 골라 실행
npm run dashboard [-- --open]              # 대시보드 주소(토큰 포함) 출력. 기록 초기화·유형별 값 잊기도 대시보드에서
npm run disconnect | npm run connect       # 프록시 연결 끊기·연결(src/switch.ts, 예전 이름 off·on도 됨): settings.json의 ANTHROPIC_BASE_URL만 빼고 넣음, 설치한 프로필 모두. 가리기만 끄는 게 아니라 프록시를 거치지 않게 됨. 대시보드 관리 탭과 같음. 상태만은 node scripts/switch.ts status
npm run fp-scan -- [--base HEAD~3] [--json] [폴더...]   # 탐지 규칙 오탐 회귀 점검: 기준 ref 대비 새로 잡힘/사라짐(값은 가린 문맥만). 폴더 기본은 npm root -g, 새로 잡힘이 있으면 exit 1
npm run redos-scan -- [--quick] [--json]              # 탐지 규칙 느린 정규식 점검: 규칙 문자열 조각·여러 부분 머리 뒤에 조각 반복을 늘려 Detector.detect 시간이 길이보다 빨리 늘면 나열(작업 스레드, 혼자 돌리면 전체 20분 안팎, --quick 30초 안팎. 시간 판정이라 무거운 작업과 함께 돌리면 두 배 넘게 길어지고 가짜 느림이 나올 수 있어 혼자 돌린다), 있으면 exit 1, 점검 실패 2
npm run regex-check -- [--json]                       # 탐지 규칙 정적 ReDoS 점검: ruleRegexes()의 조립된 정규식마다 recheck(.cache/regex-check에 버전 고정으로 받아 둠, 의존성 아님) 판정. 안전하지 않은데 REVIEWED(정규식 해시 → 이유)에 없으면 exit 1, recheck 없음·점검 실패 2. 1분 남짓, redos-scan을 대신하지 않음
npm run secret-scan -- [--all | <ref>... | --install-hook]   # 푸시 전 비밀값 검사: ref(기본 HEAD)에서 어느 원격에도 없는 커밋이 더한 줄(머지는 첫 부모 기준, 바이너리 파일·커밋 메시지·gitleaks 기본 허용 경로(.svg·lockfile·node_modules 등)는 안 봄. 원격에서 받아 둔 커밋은 푸시한 것으로 치므로 원격 주소를 바꾼 뒤엔 --all)을 gitleaks(brew로 설치, 의존성 아님)로, 값은 가려서(--redact) 출력. --all은 전체 기록(.gitleaksignore의 푸시된 가짜 값 지문은 건너뜀). --install-hook(클론마다 한 번, git 2.41 이상)이 .git/hooks/pre-push를 써 모든 워크트리의 git push마다 푸시할 ref를 돌림(main 작업 폴더의 스크립트를 부르고, 없거나 훅의 HOOK_VERSION보다 오래됐으면 푸시를 막음. 검사를 우회하던 구멍을 막으면 secret-scan.mjs의 HOOK_VERSION을 올림. 설치된 훅은 다음 푸시 때 새 스크립트가 올려 씀. 결과 줄 없이 exit 0이면 훅이 막음). 설치 뒤 core.hooksPath가 생기면 훅이 조용히 꺼지므로 --pre-push 없이 돌리면 그 사실을 알림. 검사용 git은 모두 git 폴더와 빈 임시 작업 폴더로 돌아(core.worktree도 무시) 작업 폴더의 .gitattributes는 적용되지 않음. 푸시 때는 .gitleaksignore 중 이미 원격에 있는 커밋의 지문만 적용. 찾으면 exit 1, gitleaks 없음·커밋 아닌 대상·gitleaks가 읽은 커밋 수가 텍스트 줄을 더한 커밋 수와 다름(git 오류) 등 점검 실패 2(둘 다 푸시를 막음). 가짜 값·테스트 벡터는 그 줄에 gitleaks:allow
npm run verify -- [--json] [--seed <n>] [--variants]  # --variants: 값을 다른 모양(인코딩·색 코드·구분자 바꿈 등)으로 바꿔 처음 봄·기억한 뒤 두 상황에 넣고, 새거나 요청이 막히거나 값 변형이 바꾼 값이 0개면 실패. 알려진 한계는 scripts/variants.ts KNOWN(detection.md 항목 문구와 함께, 테스트가 문구 존재 확인)이고 표에 적은 유형·값 이름이 더는 새지 않아도 실패(표·문서 고치라는 뜻, 한 유형 안의 일부 값, 값 이름 없이 덮는 항목(base64·16진)의 일부 값, `maybe` 값만 고쳐진 것은 못 봄. 일부 시드에서만 해당하는 `when` 항목은 그 시드로 돌려야 봄). 시드 1~5가 npm test에 있음. 옵션 없이는 API 없이 유출 점검: leak-test 가짜 파일을 system·메시지·도구 입력·도구 결과(문자열·블록, 오류 결과)·count_tokens × 그대로·URL 인코딩·JSON 문자열 속으로 넣어 가짜 업스트림에 보낸 본문에서 값 검색(leak-test 판정기, 가림 코드와 별개) + SSE 복원 왕복(5자씩 끊음) + 복원된 응답을 담은 두 번째 요청. 문제 있으면 exit 1. npm test에도 있음
npm run leak-test -- [--json] [--keep] [--model haiku]   # 수동 유출 측정: 가짜 프로젝트 + 임시 프록시(메모리 vault) + 실제 claude -p, dump에서 심은 값 검색. 실제 API 호출(비용)이라 npm test에 없음
npm run binary-eval -- [--seeds 1,2] [--engine a,b] [--only image|pdf|qr] [--quick] [--regen] [--json]   # 이미지·PDF 글자 감지 측정: 가짜 파일을 Chrome으로 그린 말뭉치(.cache/binary-eval, QR 코드 샘플은 검사 프로그램 venv의 OpenCV로 만들어 따로 셈) × 엔진(oracle·macOS Vision/PDFKit, 설치돼 있으면 tesseract·pdftotext·RapidOCR·PDFium·pdf.js: engines.ts 머리 주석) → 글자 그대로/이어붙임/헷갈림허용·탐지·오탐·시간, 틀린 글자 쌍. 측정이라 npm test에 없음, Chrome은 샌드박스 밖에서
npm run inspector-setup [-- --python <py>]  # 이미지·PDF 글자 감지(inspectBinary)의 검사 프로그램: ~/.local/state/trustbutmask/inspector에 venv(uv 있으면 uv, 없으면 python3.11+ -m venv) + inspector/requirements.txt(해시 고정, wheel만) + 한 번 띄워 OCR 모델 받기 + 프록시와 같은 샌드박스로 한 번 띄워 확인. 실제 홈에 쓰고 sandbox-exec는 겹쳐 걸 수 없으므로 샌드박스 밖에서
npm run shadow-setup [-- --model <이름>]   # 그림자 모드(개발 중)의 탐지 모델: 검사 프로그램 venv에 tokenizers(inspector/requirements-shadow.txt, 해시 고정, 의존성 없이) + 모델 파일을 Hugging Face 고정 커밋에서 받아 해시 확인(src/shadow-models.ts, 기본은 두 모델 veil-small·horizon-small, `--model`이면 하나) + 샌드박스로 한 번 띄워 확인. 실제 홈에 쓰므로 샌드박스 밖에서
# fp-scan·redos-scan·regex-check·verify·leak-test·binary-eval은 `-- --help`로 머리 주석(사용법·종료 코드)을 출력한다
node scripts/install.mjs [uninstall [--purge [--yes]]] [--no-service] [--no-settings] [--harden | --unharden] [--dev]   # --purge: 제거 뒤 프록시가 남긴 것(상태 폴더·설정 파일·로그·키 저장소의 키, src/purge.ts·keystore.ts deleteKey)도 지움, 다른 프로필이 남아 있거나 프록시가 아직 응답하면 거부, 묻고 지움(--yes면 묻지 않음). --harden: 프록시를 거치지 않는 통신을 끄는 키도 병합, --unharden: 그 키만 뺌(서비스·훅·URL은 그대로), --dev: 파일 보호에서 저장소 폴더를 뺌(이 저장소 개발용)
node scripts/ci-linux-service.mjs          # CI 전용(GitHub Actions의 Linux): 실제 systemd --user·gnome-keyring으로 설치 → 가린 요청 → 재시작 뒤 같은 자리표시자 → 제거. 실제 홈에 설치하므로 로컬에서 돌리지 않는다
node scripts/build-icons.mjs               # assets/icon/icon.svg → PNG·ICO, 대시보드 파비콘 갱신(headless Chrome 필요)
```

macOS·Linux를 지원한다. OS별 부분은 두 모듈에만 있다: 키 보관 [src/keystore.ts](src/keystore.ts)(키체인 / `secret-tool` / WSL은 키링이 없으면 `powershell.exe` DPAPI로 감싼 `vault.dpapi` / opt-in 키 파일), 상시 실행 [src/service.ts](src/service.ts)(launchd / systemd `--user` / 없음). install·dashboard는 이 모듈을 거치고 `launchctl`·`systemctl`을 직접 부르지 않는다. 테스트는 두 모듈에 가짜 `exec`·`platform`을 넣어 OS와 무관하게 돈다([test/platform.test.ts](test/platform.test.ts)).

작업하는 컴퓨터에 install로 서비스(launchd `com.trustbutmask` / systemd `trustbutmask`)를 등록해 쓰고 있다면, 코드·config를 고친 뒤 다시 시작해야 반영된다. 서비스가 이 저장소를 가리키지 않거나 설치하지 않았다면 해당 없다. 다시 시작·멈춤 명령은 [docs/operations.md](docs/operations.md)에 있다.

install.mjs는 `~/.claude/settings.json`(`CLAUDE_CONFIG_DIR`가 있으면 그 폴더의 `settings.json`, Claude Code가 읽는 곳)에 `env.ANTHROPIC_BASE_URL`과 label-guard 훅(PreToolUse, matcher `*`), session-status 훅(SessionStart, [hooks/session-status.mjs](hooks/session-status.mjs): `GET /_trustbutmask/health`로 프록시 응답 여부를 `systemMessage` 한 줄로 보임, 로컬 주소만 확인. `CLAUDE_CODE_USE_*` 클라우드 제공자 스위치(`PROVIDERS`)가 켜져 있거나, 프록시 환경변수가 있는데 `NO_PROXY`가 주소의 호스트를 빼 주지 않으면(`proxyBypass`, Claude Code가 루프백 요청도 그 프록시로 평문 전송) 묻지 않고 🔴), prompt-notice 훅(UserPromptSubmit, [hooks/prompt-notice.mjs](hooks/prompt-notice.mjs): health의 `x-trustbutmask-exposed`로 세션 도중 새로 찾은 이미 나간 비밀을 세션마다 한 번 알림, 알린 시각은 [hooks/notice.mjs](hooks/notice.mjs)가 세션 ID별 파일에. 실패하면 아무 말 없이 통과)을 병합하고, 늘 `guardRules`(`permissions.deny`의 `Read(//…)`: 대시보드 토큰·키 파일, `Edit(//…)`: 값 기억 파일 폴더·설치 기록 폴더·설정 파일·서비스 정의 파일·저장소 폴더(`--dev`면 뺌, 이 저장소를 고치는 세션은 `--dev`로 설치). 심볼릭 링크면 링크와 대상 둘 다. `//`가 절대 경로이고 실제 경로로 넣음. Claude Code가 자기 도구와 샌드박스 Bash에 적용하고 훅에는 적용하지 않음)를, `--harden`이면 `HARDEN`의 env·설정 키와 `permissions.deny` `RemoteTrigger`도 넣는다. 자기가 쓴 것만 `~/.local/state/trustbutmask/`의 `installed-base-url`·`installed-guard.json`·`installed-harden.json`·`installed-off`(프록시 연결을 끊은 동안. 있으면 다시 설치해도 URL을 넣지 않음)(모두 `CLAUDE_CONFIG_DIR`가 기본 폴더가 아니면 폴더 실제 경로의 해시를 붙인 이름으로 프로필마다 따로, 그 settings 경로는 `installed-settings-<해시>`에 적어 서비스 uninstall 때 아직 프록시를 가리키는 다른 프로필을 알림)에 기록해 uninstall·`--unharden`(harden만)이 그것만 뺀다(사용자가 같은 값으로 둔 키, 원래 있던 빈 `permissions`는 남김). 기록 파일 쓰기·지우기는 settings 파일 rename이 성공한 뒤에만 한다(스위치의 `installed-off`는 예외: 먼저 쓰고 settings를 못 쓰면 지운다. 기록 없이 꺼진 settings는 install 재실행이 다시 켜서).

환경변수:
- `TRUSTBUTMASK_CONFIG`: 설정 파일 경로(기본 `~/.config/trustbutmask/config.json`). 키는 `port`, `upstream`, `dictionary`, `domains`, `allow`, `allowBinary`, `binaryCleanFail`, `inspectBinary`, `inspectFail`, `learn`, `learnCredentials`, `learnProjects`, `include`, `shadowMode`이고(`dictionary`·`allow` 항목은 문자열 또는 `{ pattern, regex? }`(`regex`가 `false`이거나 없으면 문자열과 같다)이고 다른 모양은 시작 시 거부. 정규식 `allow`는 `compileWholeRegex`로 값 전체 일치라 앞뒤 보기는 값 안쪽만 본다. 모르는 최상위 키·값 형식·port 범위는 [src/config.ts](src/config.ts)의 `checkConfig`가 시작 시 거부. 서버·install·dashboard가 같은 `readConfig`·`resolvePort`를 쓴다. `TRUSTBUTMASK_PORT`·`TRUSTBUTMASK_CONFIG`·`TRUSTBUTMASK_VAULT_FILE`이 빈 값이면 미설정. install은 서버처럼 `Detector`까지 만들어 잘못된 정규식·도메인과 돌릴 수 없을 만큼 큰 정규식(`Detector`가 만들 때 한 번씩 돌려 봄)도 시작 전에 거부. 사용자에게 보일 설정 거부는 `ConfigError`), `ipRanges`는 폐기되어 경고만 낸다. `include`(팀 공용 파일)는 `readTeamFiles`가 읽고 `dictionary`·`domains`·`allow`만 허용(업스트림을 바꾸지 못하게), 없거나 틀리면 시작 거부. proxy.ts는 개인 설정 `live`와 공용 `team`을 따로 들고 `withTeam`으로 합쳐 `Detector`를 만든다. 대시보드는 `live`만 고치고(`upstream`은 빼고: 로그인 정보가 가는 곳이라 파일과 다시 시작으로만), 저장할 때 공용 파일을 다시 읽는다(읽지 못하면 저장 거부).
- `TRUSTBUTMASK_VAULT=memory`: 키 저장소·파일 없이 메모리에서만 기억한다. `TRUSTBUTMASK_VAULT=file`: 키를 값 기억 파일 옆 `vault.key`(0600)에 둔다(키 저장소 없는 서버용, 보호가 약함). `vault.key`가 있으면 환경변수 없이도 그것을 쓴다. 다른 값이면 시작 거부. 키 저장소가 아예 없고(`KeyStoreUnavailable`) vault 파일도 없으면 경고 후 메모리 전용. 키 저장소가 실패하거나(잠김) vault 파일이 있는데 키를 못 열면 시작 거부.
- `TRUSTBUTMASK_VAULT_FILE`: 값 기억 파일 경로.
- `TRUSTBUTMASK_INSPECTOR_PYTHON`: 검사 프로그램을 돌릴 python(기본 위 venv). `TRUSTBUTMASK_INSPECT_MAX_PAGES`: 검사할 PDF 쪽수 상한(기본 20, inspector.py가 읽음). 서비스에는 전달되지 않는다.
- `TRUSTBUTMASK_DUMP_DIR`: 실제로 내보낸(가린) 본문과 복원 전 업스트림 응답(`.reply.sse`·`.reply.json`)을 이 폴더에 쓴다. 디버깅의 주 수단이다.
- `TRUSTBUTMASK_SHADOW_MODEL`: 개발용. 그림자 모드를 이 모델 폴더로 켠다(설정 `shadowMode`와 상관없이). 사용자는 `"shadowMode": true` + `npm run shadow-setup`.

린터·타입체커 설정은 없다.

테스트:
- 소켓 없이 `createProxy({ upstream, fetch, log: () => {} })`에 가짜 `fetch`를 넣어 돌린다([test/proxy.test.ts](test/proxy.test.ts)의 `makeProxy`). `store`를 빼면 메모리 vault를 쓴다.
- 파일 저장을 시험할 때는 키 저장소를 쓰지 않도록 `VaultFile(path, key)`에 키를 직접 넘긴다.
- 느린 입력(정규식·반복이 제곱으로 느려지는 것)을 막는 시험은 시간 상한 대신 [test/linear.ts](test/linear.ts) `assertLinear`(입력 n/4와 n의 CPU 시간 비가 10 미만, 큰 입력이 50ms 미만이면 통과)를 쓴다. 고정 시간 상한은 Intel macOS 러너에서 정상 코드도 넘었다. 기억한 값이 많을 때처럼 두 크기의 곱으로 느려지던 것은 둘을 함께 늘린다.
- 자리표시자 모양 문자열은 소스에 그대로 쓰지 않고 `L(kind, n)` 같은 도우미로 조립한다(`String.fromCodePoint`, [test/stats.test.ts](test/stats.test.ts) 참고). 프록시를 거치는 세션에서는 자리표시자 글자가 든 도구 입력이 label-guard 훅에 막히기 때문이다.

## 구조 (요청 → 응답 흐름)

모듈별 세부 동작과 그렇게 한 이유(기각한 대안)는 [docs/architecture.md](docs/architecture.md)에 있다. 모듈을 고치기 전에 그 항목을 읽고, 동작을 바꾸면 거기를 고친다. 여기에는 지도와 늘 지킬 결정만 둔다.

- [src/server.ts](src/server.ts): Node http 어댑터(127.0.0.1만, Host 검사, 본문 64MB). 설정은 [src/config.ts](src/config.ts).
- [src/proxy.ts](src/proxy.ts): Web 표준 핸들러. `POST /v1/messages`·`/count_tokens`만 검사해 전달, GET/HEAD 통과, 그 밖 404, 브라우저 요청 403. `/_trustbutmask/*`는 대시보드, `/_trustbutmask/health`는 전달 없이 200(검사 프로그램 안내·다시 시작 알림 헤더). 값 기억 파일 저장 실패는 성공할 때까지 요청을 막는다. 요청은 본문을 다 읽은 뒤 `live`·`detector`·`ledger`를 한꺼번에 잡는다. 설정 저장·잊기·미리 기억하기처럼 설정·vault를 바꾸는 경로는 파일 저장 → 메모리 교체(`live`·`detector`·vault) → 새 `Ledger` 순으로, 사이에 await 없이 동기적으로 바꾼다(요청이 전부 옛것이나 전부 새것을 보게). 복원은 요청 시점의 사본을 본다. `allowBinary`가 설정에 없을 때의 기본값(글자 검사가 켜져 있으면 켜짐)은 proxy.ts `binDefault`·server.ts·`settingsOf`·`mergeSettings`가 같은 규칙이라 함께 고친다.
- [src/detect.ts](src/detect.ts): 규칙 + 사전 탐지(값과 `Kind`만, 자리표시자 없음). 나라별 규칙 [src/korea.ts](src/korea.ts)·[src/kr-address.ts](src/kr-address.ts), 도우미 `rule-util`·`defang`·`ip`·`patterns`, 표·이름-값 짝 `table`, 지갑 `wallets`, 시드 문구 `mnemonic`, 국제 계좌번호 `iban`, 메신저·SNS [src/social.ts](src/social.ts). 아래쪽 파일은 detect.ts를 `import type`으로만 가져온다. `RULES` 순서도 동작이다(먼저 잡은 유형이 남음). social.ts 규칙을 고치면 `GATE`·`ADDRESS`도 함께 고친다.
- [src/vault.ts](src/vault.ts): `Vault`(값 ↔ 자리표시자. 번호는 유형별 삽입 순이고 재시작해도 고정, 기억한 값은 어디서나 문자열 일치로 가림)와 `Ledger`(문자열마다 실제 보낸 형태를 기억해 다음 턴에 바이트 그대로 다시 보냄: 프롬프트 캐시와 과거 블록 불변의 핵심, 메모리 전용). 저장은 [src/store.ts](src/store.ts)(AES-256-GCM)·[src/keystore.ts](src/keystore.ts). vault를 저장하거나 사본을 만들 때는 `vault.entries()`가 아니라 `vault.slots()`를 쓴다(하나씩 잊은 빈 번호 자리가 빠지면 뒤 번호가 밀려 예전 자리표시자가 다른 값을 가리킨다).
- [src/mask.ts](src/mask.ts): 요청 쪽. 탐지 → 기억 → 문자열 일치로 가림 → 출구 검사(새로 만든 부분에 아는 값이 남으면 `BlockedError`). 인코딩된 값 [src/decode.ts](src/decode.ts), `AskUserQuestion` 답 [src/ask.ts](src/ask.ts), 이미지·PDF 글자 검사 [src/inspect.ts](src/inspect.ts)·[inspector/inspector.py](inspector/inspector.py)(늘 OS 샌드박스 안에서: [src/sandbox.ts](src/sandbox.ts), macOS `sandbox-exec`·Linux `bwrap`, 없으면 `unavailable`. inspector.py가 시작할 때 네트워크·쓰기·읽기가 막혔는지 확인. 샌드박스 없이 띄우는 경로를 만들지 않는다), 메타데이터 정리 [src/binmeta.ts](src/binmeta.ts)·[src/pdfmeta.ts](src/pdfmeta.ts). system 끝에 `SYSTEM_NOTE`를 붙인다(없으면 모델이 답을 거부한다).
  - `walk`가 가리지 않는 것: `thinking`·base64 블록, 구조 위치의 `tool_use.id`·`tool_use_id`, `PROTOCOL_KEYS`의 키 이름, 도구 입력 밖의 `type`/`role`/`media_type` 열거값, 최상위의 숫자·참거짓·null과 문자열을 받는 최상위 키(shape.ts `TOP_FORMS`에 `string`, `system` 제외)의 문자열(그 밖의 최상위 문자열은 가림). JSON 숫자는 `tool_use` 입력 안에서 값 전체가 탐지되거나 아는 값일 때만 바꾼다(그 밖은 프로토콜이라 가리면 요청이 깨짐).
- [src/restore.ts](src/restore.ts): 응답 쪽(`restoreStream`·`restoreMessage`). 이번 요청에서 가린 자리표시자만, `sinkFor`가 정한 범위로 복원한다:
  - 어시스턴트 텍스트·로컬 도구(Write·Edit·Agent 등): 전부
  - Read·Grep·네트워크 아닌 Bash: 비밀번호·키만 빼고
  - 신뢰 호스트에만 접속하는 네트워크 Bash: 신뢰 호스트(`DOMAIN`, IP 유형, 학습한 도메인의 `EMAIL`)만. `THIRD_PARTY`(`gh`·`aws`·`git push`·`python -c` 등)는 제외
  - 그 밖의 네트워크 Bash·WebFetch·MCP·모르는 도구: 복원 안 함(`LITERAL`만 예외)

  복원은 실수 방지용이고 프롬프트 인젝션 경계가 아니다. 보장하는 것은 Anthropic으로 나가는 요청뿐이다. Bash 정규식을 더 촘촘하게 해서 이 한계를 메우려 하지 않는다. 다른 호스트 이름 끝에 붙어 가려진 계정 자리표시자를 어느 호스트인지 짐작해 복원하는 예외는 다시 넣지 않는다(리뷰마다 구멍이 나왔다).
- [hooks/label-guard.mjs](hooks/label-guard.mjs): 복원되지 않은 자리표시자가 든 도구 입력을 막는다(exit 2). 복원 정책은 이 훅이 있어야 완성된다.
- 대시보드 쪽: [src/stats.ts](src/stats.ts)(자리표시자별 히트 수, Claude Code 세션 ID별 히트 `sessions`, 출처별 히트 `hitSources`, 이미 나간 비밀 `exposed`)·[src/sources.ts](src/sources.ts)(요청 속 자리로 문자열의 출처 정하기)·[src/sessions.ts](src/sessions.ts)(세션 ID로 대화 기록 파일에서 폴더·제목 읽기, 저장 안 함), [src/report.ts](src/report.ts)(집계, 값은 일부만), [src/dashboard.ts](src/dashboard.ts)·[src/dashboard/](src/dashboard/)(로컬 대시보드, API는 토큰 헤더 필수, 활동 기록 사유는 고정 문구만), [src/sent-files.ts](src/sent-files.ts)(보내지 않은 이미지·PDF: 바이트는 메모리, 값 없는 기록은 [src/held-store.ts](src/held-store.ts)가 `held-files.json`에), [src/diagnostics.ts](src/diagnostics.ts)(값 없는 진단 요약).
- 그 밖: [src/shadow.ts](src/shadow.ts)·[inspector/shadow.py](inspector/shadow.py)(그림자 모드의 탐지 모델 프로세스, 검사 프로그램과 같은 샌드박스)와 [src/shadow-watch.ts](src/shadow-watch.ts)(가린 새 문자열을 읽는 대기열, 요청을 바꾸거나 기다리게 하지 않음)·[src/shadow-store.ts](src/shadow-store.ts)(후보 파일 `shadow.bin`, vault 키에서 HKDF로 따로 만든 키. 모두 잊기·새 vault와 함께 지움). 대시보드 통계 탭의 후보 목록에서 판정하고, 가리기는 새 유형 `NAME`(사람 이름, 규칙으로는 찾지 않음)으로, 주소 후보는 `ADDRESS`, 조직 후보는 새 유형 `ORG`(조직 이름)로, 두 번째 모델(시작 때 설치돼 있으면 따로 프로세스, 한글 거름 없이 읽음)의 비밀값 후보는 `SECRET`, 내부 번호 후보는 새 유형 `INTERNAL_ID`로 기억한다(설정 `shadowMode`로 켬, 기본 꺼짐: docs/model-shadow.md), [src/settings.ts](src/settings.ts)(대시보드 설정 저장·가리지 않기), [src/switch.ts](src/switch.ts)(프록시 연결 끊기·연결: 프록시 통과 모드가 아니라 settings.json의 주소를 빼고 넣음. 설치 기록 경로·settings 쓰기를 install.mjs와 같이 씀), [src/learn.ts](src/learn.ts)(파일에서 값 미리 배우기, 거름망이 핵심), [src/machine.ts](src/machine.ts)(이 컴퓨터의 사용자명·PC 이름, git 설정의 이름), [src/forget.ts](src/forget.ts)(잊기, 하나씩 잊으면 번호 자리를 비워 둠), [src/code-version.ts](src/code-version.ts)(다시 시작 알림), [src/shape.ts](src/shape.ts)(처음 보는 요청 형식 알림: 최상위 키와 값 형태·블록 `type`을 알려진 목록과 비교해 실행마다 처음 한 번 로그·진단 요약에 이름과 값 형태만. API·Claude Code가 새 필드를 쓰면 목록에 더한다. `TOP_FORMS`는 가리기도 정한다: `string`을 넣은 키의 최상위 문자열은 가리지 않으므로 프로토콜 열거값·id 필드에만).
- 기억한 값의 경계: 호스트째 기억한 계정·링크(social.ts)를 비롯해 대부분의 유형은 vault에서 경계 없이 어디서나 가린다. 앞쪽 경계를 허용 목록으로 둔 적이 있는데 목록 밖 이스케이프 뒤의 값이 새고 느려져 뺐다. 예외(이 컴퓨터 이름 뒤쪽의 영숫자, IP·내부 번호(`INTERNAL_ID`) 앞뒤의 숫자, 숫자로 끝나는 주소 뒤쪽의 숫자)는 architecture.md의 vault.ts 항목에 있다.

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

- 릴리스는 사용자가 요청할 때만 한다. 머지한 변경은 CHANGELOG `[Unreleased]`에 쌓고, 버전·CHANGELOG 절·릴리스 커밋·태그를 묻지 않고 만들지 않는다(보안 수정이어도).
- 머지할 때마다 릴리스가 필요해 보이는지 판단해, 필요해 보이면 버전 번호와 이유를 한 줄로 제안만 한다:
  - 보안 수정(값이 새던 문제): 바로 패치를 제안
  - 설정·값 기억 파일 형식이 바뀌어 업데이트할 때 할 일이 생김: 푸시 전에 반드시 제안
  - 사용자가 체감하는 묶음이 끝남(새 탐지, 화면 용어, 막히는 명령이 늘어남): 묶음이 끝날 때 제안
  - 문서·내부 정리만: 제안하지 않는다
- 1.0 전 버전: 새 기능·체감 변경·형식 변경은 `0.X.0`, 수정만은 `0.x.Y`. 1.0은 사용자에게 묻는다.
- 사용자가 릴리스하라고 하면 준비한다: 워크트리에서 CHANGELOG `[Unreleased]`를 `[X.Y.Z] - 날짜`로 바꾸고(할 일이 있으면 **할 일**에, 맨 아래 링크 줄도), package.json `version`을 X.Y.Z로 올리고(진단 요약이 이 값을 보인다), `chore: X.Y.Z 릴리스`로 커밋해 머지한 뒤 main에 주석 태그 `vX.Y.Z`(메시지 `vX.Y.Z <한 줄 요약>`)를 단다. 태그가 이미 있으면(다른 세션이 먼저 함) 다음 번호로.
- 준비를 마쳐도 푸시와 GitHub Release는 사용자에게 한 줄로 따로 확인받고 한다: `git push origin main`, `git push origin vX.Y.Z`. 푸시 전 비밀값 검사는 pre-push 훅(`npm run secret-scan`)이 한다. 훅이 꺼져 있으면(`.git/hooks/pre-push`가 없거나 `core.hooksPath`가 다른 폴더를 가리킴) 푸시 전에 `npm run secret-scan -- main vX.Y.Z`로 직접 돌리고, 걸리면 푸시하지 않고 사용자에게 알린다. Release 제목은 `vX.Y.Z`만 쓰고, 본문은 CHANGELOG의 그 절(첫 줄이 요약)을 그대로 쓰되, 상대 링크(`docs/…`)는 Release 페이지에서 깨지므로 그 태그의 절대 주소(`https://github.com/<저장소>/blob/vX.Y.Z/docs/…`)로 바꾼다. `gh`가 없으면 사용자가 웹에서 만들도록 제목·본문을 건넨다.
- 다른 세션이 같은 묶음을 아직 작업 중이면 요청을 받았어도 준비하기 전에 알린다.

## 작업 시 주의

- 탐지 규칙 고침: 놓침은 회귀만 늘 고치고, 나머지는 실제 보고·실제 자료 같은 출처가 있을 때만 고친다. 넓히지 않는 규칙(와이파이·표 판정·공백 계좌·근처 낱말 판정·Bearer·한국어 비밀번호 메모)에는 출처가 있어도 새 모양을 더하지 않는다(실제로 되풀이해 샐 때만 예외). 인코딩 처리의 지원 범위는 detection.md "인코딩된 값"에 적은 것이다. 이미 있는 규칙의 오탐도 출처가 있을 때만 고친다. 리뷰의 오탐·놓침 지적도 같은 기준으로 골라 떠올린 반례는 한 줄 적고 끝낸다(다른 결함은 평소대로). 오탐 거름을 더하거나 기존 정규식을 넓히면 경계 옆의 잡혀야 할 값을 같은 커밋 테스트에 넣는다. 세부는 CONTRIBUTING "탐지 규칙을 고칠 때"가 정본이다. 탐지 규칙 리뷰를 맡길 때 그 절의 기준을 지시문에 넣는다.
- 탐지 규칙·vault 일치는 본문 길이와 기억한 값 수에 선형이어야 한다. 기억한 값마다 붙인 lookahead·lookbehind(이 컴퓨터 이름 `BOUNDED_KINDS`의 뒤쪽 부정 lookahead는 예외: 값이 몇 개뿐이다)와 문자열·값마다 새로 만드는 정규식은 쓰지 않는다(경계는 코드로 본다). 고정 호스트 이름 목록으로 시작하는 큰 규칙(social.ts)도 앞 경계를 lookbehind가 아니라 코드(`hostStart`)로 본다(앞에 lookbehind를 두면 V8이 고정 낱말로 빠르게 훑지 못하고 모든 위치에서 시도한다). 고치면 redos-scan·regex-check를 돌린다.
- 정규식은 하나마다 본문을 한 번 더 훑는다. 그래서 지갑 주소처럼 한 인코딩을 공유하는 여러 형식은 정규식 하나로 찾고 `Rule.classify`로 형식을 판정하며(detect.ts 지갑 규칙), 고정 낱말 없이는 맞지 않는 규칙 묶음은 `Rule.gate`로 건너뛸 수 있게 한다.
- 활동 기록(사유는 고정 문구)·진단 요약·`BlockedError.diag`(유형·구조 경로·길이 구간·위치·앞뒤 분류)·통계에는 값을 넣지 않는다. 대시보드는 값 전체를 `?values=1`일 때만 싣는다. 가리는 쪽(요청 처리·잊기·미리 기억하기, 대시보드의 미리 보기 포함)의 예상 못 한 오류를 로그나 Claude Code·대시보드에 돌려주는 오류 문구에 넣을 때는 `errorText`([src/error-text.ts](src/error-text.ts))(시스템 오류만 메시지, 나머지는 이름)를 쓴다: 오류 메시지에는 요청 내용이나 기억한 값이 섞인다(V8의 정규식 오류는 패턴 전체를 담는다). 설정·공용 파일의 JSON 문법 오류는 `jsonErrorText`(Node가 붙이는 앞뒤 글 대신 위치만), 검사 프로그램(inspector.py)의 예상 못 한 오류는 이름만 stderr에 쓴다. 응답 복원 실패(proxy.ts 비스트림 502, restore.ts SSE `error`)는 가린 쪽 글만 다뤄 메시지를 그대로 둔다.
- 실패는 막는 쪽으로 한다. 가림 오류는 400, 업스트림·복원 오류는 502, 스트림 복원 오류는 SSE `error`를 보내고 종료한다. 검사 없이 통과시키는 경로를 만들지 않는다.
- 자리표시자 형식은 여러 곳에 있다: 만드는 곳([src/vault.ts](src/vault.ts) `add`), `LABEL_RE`([src/detect.ts](src/detect.ts)), 훅이 .ts를 import할 수 없어 둔 복사본([hooks/label-guard.mjs](hooks/label-guard.mjs)), 유형별 자리표시자 정규식([src/forget.ts](src/forget.ts) `forgetKind`), 괄호 글자를 직접 쓰는 곳([src/restore.ts](src/restore.ts), [src/mask.ts](src/mask.ts)의 `LITERAL` 처리, [src/shadow-watch.ts](src/shadow-watch.ts) `ADDRESS_FORM`·`ORG_FORM`), 도구 이름 자리의 ASCII 모양 `-KIND_N-`([src/detect.ts](src/detect.ts) `TOOL_NAME_LABEL_RE`·`toolNameLabels`, API가 도구 이름에 `[a-zA-Z0-9_-]`만 받아서 mask.ts `safeToolNames`가 바꾸고 restore.ts `restoreToolName`이 되돌림). 호스트 유형은 [src/detect.ts](src/detect.ts)의 `IP_KINDS`(restore.ts의 `HOST_LABEL`·`TRUSTED_HOST`가 여기서 IP 유형을 가져온다)와, `DOMAIN`·`EMAIL`을 직접 쓰는 곳([src/restore.ts](src/restore.ts)의 두 정규식과 네트워크 복원 조건, [src/vault.ts](src/vault.ts)의 `HOST_KINDS`)에 있다. 형식을 바꾸면 `grep -rn '\\u27e6\|⟦' src hooks`로 모두 찾아 고치고, 호스트 유형을 추가하면 앞의 호스트 유형 자리도 고친다. 이 컴퓨터의 이름 유형은 vault.ts `BOUNDED_KINDS`(proxy.ts·restore.ts가 가져다 씀), restore.ts의 `'USERNAME'` 경로 복원, 대시보드 app.js `MACHINE_KINDS`(브라우저라 import 못 함)에 있다.
- 새 `Kind`를 추가하거나 없앨 때 기존 vault 항목이 계속 로드되어야 한다(`IP`는 탐지는 없지만 레거시로 남아 있다). 이름 규칙: 여러 나라 공통 개념은 개념 이름 하나(`PASSPORT`)에 나라별 규칙, 한 나라 제도 번호는 나라별 유형(`RRN`, 이후 `SSN` 등). 영어권·중국어권 확장 예정이라 `NATIONAL_ID` 같은 묶음 유형을 만들지 않는다. `RRN`·`BRN`·`HEALTH_INS`·`ECOM_REG`는 이름과 달리 한국 제도 유형이라 다른 나라 번호(EIN 등)를 넣지 않는다(CONTRIBUTING "탐지 규칙을 고칠 때").
- TrustButMask를 설치한 컴퓨터라면 이 저장소에서 작업하는 Claude Code 세션도 이 프록시를 거친다. 그때 대화에 보이는 `⟦KIND_N⟧`는 원래 값의 자리표시자이고, 자리표시자 모양 텍스트가 든 파일은 훅 때문에 수정이 막힐 수 있다. 설치하지 않은 환경이면 해당 없다.
- 테스트 픽스처에는 가짜 값을 쓴다. 도메인은 `example.com`·`.example`·`.test`처럼 예약된 것만 쓴다(실제로 등록할 수 있는 도메인은 남의 것일 수 있다. 공개 서비스와 그 하위 도메인은 예외). 단 `example.com`·`.org`·`.net` 자체와 `.example`·`.test`·`.invalid` 최상위 도메인의 이메일은 문서 예시로 보고 탐지하지 않으므로(detect.ts `EMAIL_ALLOW`), 이메일로 잡혀야 하는 픽스처는 `alice@corp.example.com`처럼 `example.com`의 하위 도메인을 쓴다.
- 문구: `⟦KIND_N⟧`는 "자리표시자"(이름표·플레이스홀더·태그·토큰 쓰지 않음), 자리표시자와 맞세운 값은 "원래 값"(원문·원본 쓰지 않음), 진짜 민감한 값이 남거나 보인다는 강조는 "실제 값", 프록시가 가린 것(통계·로그)은 "가린 값", 값 기억 파일에 있다는 것이 요점이면 "기억한 값", 바꾸기 전(탐지 대상·설정)은 "가릴 값", 구분하기 어려우면 "값". 가리기 전의 글 전체는 "원문", 탐지 대상의 갈래(`Kind`)는 문서·화면에서 "유형", 설치를 되돌리는 일은 "제거". 문자 종류·파일 지우기처럼 다른 뜻은 그대로 쓰고, 대시보드 화면 이름(**가린 값**·**기억한 값**·**실제 값 보기**)은 화면 그대로 부른다. 세부는 CONTRIBUTING "문서 문구"가 정본. 값을 자리표시자로 바꾸는 일은 "가리다"(가릴 단어·가릴 도메인·가리지 않을 값), 대시보드 화면에 보여 줄지는 "숨기다/보기"로 나눠 쓴다. 대시보드에서 센 것을 처음으로 되돌리는 일(통계, 요청 기록)은 "초기화", 기억한 값을 버리는 일은 "잊기"(지우다·삭제·초기화 쓰지 않음)로 쓴다. "지우다"는 파일·키(`vault.bin`·키·토큰)를 없애거나 비밀을 화면·주소창에서 없앨 때만, 설정 항목은 "빼다".
- 말투: 문서(README, docs/, CONTRIBUTING, SECURITY, CHANGELOG, 이슈 양식)는 해라체 평서문(`~다`), 한국어 화면 문구(대시보드·세션 시작 상태 훅·오류 메시지)는 존댓말. 문서에서 `~주세요`·`~음.` 끝맺음·`나/내` 호칭을 쓰지 않는다. 세부와 예외는 [CONTRIBUTING.md](CONTRIBUTING.md) "문서 말투", 대시보드 문구(문장·조각·확인 창·마침표·괄호)는 "화면 문구 말투". CLAUDE.md 자체와 docs/architecture.md는 개조식이라 대상이 아니다.
- 알려진 한계를 바꾸는 변경이면 docs/how-it-works.md "알려진 한계"도 함께 고친다(README의 요약도 해당되면).
- 커밋 메시지는 한국어 Conventional Commits(`<타입>(<범위>): <요약>`)로 쓴다. 타입·범위·요약·본문 규칙은 [CONTRIBUTING.md](CONTRIBUTING.md) "커밋 메시지"를 따른다.
