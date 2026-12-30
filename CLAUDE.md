# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

여기에는 지도와 늘 지킬 규칙만 둔다. 모듈 세부와 그렇게 한 이유(기각한 대안)는 [docs/architecture.md](docs/architecture.md), 기여 규칙(의존성, 탐지 규칙, 문서·화면 문구, 커밋 메시지)의 정본은 [CONTRIBUTING.md](CONTRIBUTING.md)(이 파일과 어긋나면 그쪽을 따르고 이 파일을 고친다), 명령의 옵션·종료 코드는 스크립트 머리 주석(`-- --help`)에 있다.

## 개요

Claude Code → Anthropic API 요청에서 개인정보·비밀번호·키·기밀(코드명·고객사·도메인)을 로컬에서 자리표시자(`⟦KIND_N⟧`)로 마스킹하고, 응답에서 복원하는 프록시. 공개 저장소(MIT)라 커밋하는 파일에 실제 개인정보·기밀 값을 넣지 않는다.

- 의존성 없는 Node 단일 프로세스. 예외는 OCR 검사기의 `inspector/requirements.txt`와 AI 관찰 모드의 `inspector/requirements-shadow.txt`(Python, 해시 고정), 정의한 비밀 판정 서버의 llama.cpp 빌드와 모델(src/judge-files.ts에 크기·해시 고정)뿐이다.
- Node ≥ 24.12(25는 ≥ 25.4). `.ts`를 타입 제거로 직접 실행하고 빌드 단계가 없다. 그래서 지울 수 있는 TS 문법만 쓰고(`enum`·`namespace`·생성자 매개변수 프로퍼티 불가), import에는 `.ts` 확장자를 붙인다. 버전 검사는 [scripts/check-node.mjs](scripts/check-node.mjs)가 `.ts`를 불러오기 전에 한다(낮은 버전이 왜 안 되는지는 architecture.md의 그 항목).
- 고쳐지지 않은 V8(Node 26.14.0 전 등)은 정규식 수식자 그룹의 대소문자를 틀리게 컴파일한다([nodejs/node#66277](https://github.com/nodejs/node/issues/66277), 오래 돈 프로세스에서). 그래서 src·hooks의 정규식은 수식자 그룹 안에 `|`와 반복을 두지 않고, 그룹 안 앞보기·뒤보기에는 낱글자 대신 글자 모음을 쓴다(대안마다 `(?:(?i:url)|(?i:id))`, 선택은 그룹 밖 `(?i:pub)(?:(?i:lic))?`, 앞보기는 `(?=[A-Z])`). [test/regex-modifiers.test.ts](test/regex-modifiers.test.ts)가 확인하고, CI `regex-bug` 작업이 고쳐지지 않은 Node 24.24에서 `--no-regexp-optimization`으로 테스트를 다시 돌린다.
- macOS·Linux를 지원한다. OS별 부분은 키 보관 [src/keystore.ts](src/keystore.ts)(키체인 / `secret-tool` / WSL은 키링이 없으면 DPAPI로 감싼 `vault.dpapi` / opt-in 키 파일)와 상시 실행 [src/service.ts](src/service.ts)(launchd / systemd `--user` / 없음)에만 있다. install·dashboard는 이 모듈을 거치고 `launchctl`·`systemctl`을 직접 부르지 않는다. 테스트는 두 모듈에 가짜 `exec`·`platform`을 넣는다([test/platform.test.ts](test/platform.test.ts)).
- install로 등록한 서비스(launchd `com.trustbutmask` / systemd `trustbutmask`)가 이 저장소를 가리키면 코드·config를 고친 뒤 다시 시작해야 반영된다. 명령은 [docs/operations.md](docs/operations.md).
- 린터는 없다. 타입 검사는 `npm run typecheck`(`strict`, `erasableSyntaxOnly`). `.mjs`는 검사하지 않는다(`hooks/label-guard.mjs`와 문구 표 `hooks/i18n.mjs`·`text-ko.mjs`·`text-en.mjs`만 `// @ts-check`). 일부러 틀린 값을 넣는 테스트 줄에만 `// @ts-expect-error <이유>`. test/tsconfig.json은 아직 `lib: dom`을 더한다(`res.json()`이 `any`).

## 문서

사용자 문서는 한국어가 원본이고, 영어 문서는 README.md와 docs/en/guide.md 둘뿐이다(SECURITY.md·이슈·PR 양식은 한 파일에 두 언어: 한쪽을 고치면 다른 쪽도). 동작을 바꾸면 해당 문서를 함께 고치고, 영어 문서가 옮긴 절이면 영어도 고친다(아래 docs/en/guide.md 줄).

- [README.ko.md](README.ko.md)(한국어)·[README.md](README.md)(영어): 소개·설치만. 서비스·플랫폼 이름 목록은 "무엇을 마스킹하나"에만 두고, 탐지를 더하거나 빼면 거기를 고친다. 영어 README는 README.ko.md 전체와 detection·security-review의 몇 절을 옮긴 것이라 아래 해시 검사를 받는다.
- [docs/guide.md](docs/guide.md)(사용 설명서), [docs/configuration.md](docs/configuration.md)(설정 키·환경변수), [docs/operations.md](docs/operations.md)(서비스·대시보드·값 잊기).
- [docs/detection.md](docs/detection.md): 탐지 유형과 찾는 방식 요약. 유형마다 놓치는 것은 "잡지 않는 것"이 정본이다. 형식별 세부 조건은 쓰지 않고 코드 주석·테스트에 둔다.
- [docs/how-it-works.md](docs/how-it-works.md): 처리 흐름·복원 정책·"알려진 한계"(시스템 차원만). 알려진 한계를 바꾸면 여기와 README의 요약을 고친다.
- [docs/security-review.md](docs/security-review.md): 보안 담당자용 한 장 요약. 보장·한계·저장 위치가 바뀌면 고친다. 측정 절차는 [docs/measurement.md](docs/measurement.md), 결과 표는 [docs/benchmark.md](docs/benchmark.md)(다시 재면 날짜·버전과 함께 고침)에 두고 security-review·README에는 요약 한 줄만.
- 설계 기록: [docs/binary-inspect.md](docs/binary-inspect.md)(OCR 엔진 측정·선택과 이미지 덮어 보내기 측정·결정. 엔진이나 덮어 보내기를 바꾸거나 다시 재면 고침), [docs/pii-models.md](docs/pii-models.md)(이름·주소 모델 평가, 측정 도구 `scripts/ner-eval/`. 모델이나 이름·주소 탐지를 바꾸면 고침), [docs/model-shadow.md](docs/model-shadow.md)(AI 관찰 모드 설계·진행. 구현하거나 다음 단계를 정하면 고침), [docs/context-block.md](docs/context-block.md)(맥락 기밀 판정 측정, 정의한 비밀 판정, 기록만 하는 단계 설계, 측정 도구 `scripts/ctx-eval/`. 구현하거나 다시 재거나 다음 단계를 정하면 고침), [docs/i18n.md](docs/i18n.md)(영어판 설계·진행과 나라별 탐지 묶음의 결정·근거·측정. 단계를 마치거나 정한 것을 바꾸거나 나라를 더하면 고침).
- [docs/architecture.md](docs/architecture.md): 개발자용 모듈 설명(개조식). 모듈을 고치기 전에 그 항목을 읽고, 동작을 바꾸면 고친다. 코드에 흔적이 없는 기각·보류 결정은 끝의 "하지 않기로 한 것·보류한 것" 절에 둔다(새 안을 내기 전에 본다).
- [docs/dashboard-design.md](docs/dashboard-design.md): 대시보드 화면 원칙(색·글자·경고·숫자·좁은 화면·화면끼리 맞춰 쓰는 말). 화면을 고치기 전에 읽고, 원칙을 바꾸면 고친다.
- [docs/README.md](docs/README.md): docs 폴더 목록. 문서를 더하거나 빼면 고친다.
- [docs/en/guide.md](docs/en/guide.md): 영어 사용 설명서(guide.md에 operations·configuration의 일부 절을 더함). 영어 문서(README.md 포함)의 머리 주석에 적은 한국어 절을 고치면(guide.md·README.ko.md는 절을 더하거나 옮기거나 제목을 바꿔도) `npm test`(test/en-docs.test.ts)가 실패한다: 영어 절을 고치고(고칠 것이 없으면 그대로) `npm run en-docs -- --update`로 해시를 새로 적는다. 제목을 바꿨으면 머리 주석의 그 줄도 먼저 고친다.

## 명령

```sh
npm start                                  # 127.0.0.1:9608 (TRUSTBUTMASK_PORT 또는 config.port)
npm test                                   # node --test 'test/*.test.ts' (Node 24는 디렉터리 인자를 못 받는다)
node --test test/restore.test.ts           # 파일 하나
node --test --test-name-pattern='IPv6' 'test/*.test.ts'   # 테스트 이름으로 골라 실행
npm run typecheck                          # tsc. 검사기는 main 작업 폴더 .cache/typecheck에 버전 고정(없으면 받는 명령을 알리고 exit 2). 받아 두면 npm test도 돌림
npm run dashboard [-- --open]              # 대시보드 주소(토큰 포함)
npm run disconnect | npm run connect       # settings.json의 ANTHROPIC_BASE_URL만 빼고 넣음(설치한 프로필 모두). 상태는 node scripts/switch.ts status
npm run fp-scan -- [--base HEAD~3] [폴더...]   # 탐지 규칙 오탐 회귀: 기준 ref 대비 새로 잡힘/사라짐
npm run redos-scan -- [--quick]            # 느린 정규식(시간 판정): 전체 20분 안팎, --quick 30초 안팎. 무거운 작업과 함께 돌리면 가짜 느림이 나오니 혼자 돌린다
npm run regex-check                        # 정적 ReDoS 점검(recheck, main 작업 폴더 .cache/regex-check). redos-scan을 대신하지 않음
npm run secret-scan -- [--all | <ref>... | --install-hook]   # 푸시 전 비밀값 검사(betterleaks). pre-push 훅이 푸시마다 돌림
npm run verify -- [--variants] [--seed <n>]   # API 없는 유출 점검(npm test에도 있음). --variants는 값을 다른 모양으로 바꿔 넣음
npm run benchmark -- [--only ...]          # docs/benchmark.md의 API 없는 측정(자료는 main 작업 폴더 .cache)
npm run leak-test -- [--model haiku]       # 가짜 프로젝트 + 실제 claude -p로 유출 측정. 실제 API 호출(비용)이라 npm test에 없음
npm run binary-eval -- [...]               # 이미지·PDF OCR 측정. Chrome은 샌드박스 밖에서
npm run en-docs -- [--update]              # 영어 문서의 한국어 원본 절이 그대로인지(npm test에도 있음). --update는 해시를 새로 적음
npm run language -- [ko|en]                # 화면 언어 보기·바꾸기(상태 폴더의 language 파일. trustbutmask language와 같음)
npm run inspector-setup | shadow-setup     # OCR 검사기·AI 관찰 모드 모델 설치. 실제 홈에 쓰므로 샌드박스 밖에서
npm run judge-setup [-- --model <이름>]   # 정의한 비밀 판정 서버(llama.cpp·Gemma 4) 설치. 만드는 중, 실제 홈에 씀
node scripts/install.mjs [uninstall [--purge [--yes]]] [--no-service] [--no-settings] [--harden | --unharden] [--dev]
node scripts/ci-linux-service.mjs          # CI 전용(실제 홈에 설치). 로컬에서 돌리지 않는다
node scripts/build-icons.mjs               # 아이콘 PNG·ICO와 대시보드 파비콘(headless Chrome)
trustbutmask <명령>                        # install이 ~/.local/bin에 만드는 명령: status·dashboard·connect·disconnect·update·install·uninstall·inspector-setup·shadow-setup·cowork-plugin·language
```

- fp-scan·redos-scan·regex-check·typecheck·verify·benchmark·leak-test·binary-eval·en-docs는 `-- --help`로 머리 주석(무엇을 보고 언제 실패하는지, 종료 코드)을 출력한다. secret-scan은 [scripts/secret-scan.mjs](scripts/secret-scan.mjs) 머리 주석에 있다. 검사를 우회하던 구멍을 막으면 그 파일의 `HOOK_VERSION`을 올린다.
- install은 settings.json에 `ANTHROPIC_BASE_URL`·요청 토큰 헤더·훅(label-guard·session-status·prompt-notice)·`permissions.deny`(`guardRules`: 키·토큰 파일 읽기와 상태 폴더·설정·저장소 폴더 고치기)를 병합하고, 자기가 쓴 것만 `~/.local/state/trustbutmask/installed-*`에 기록해 uninstall이 그것만 뺀다. 이 저장소를 고치는 세션은 `--dev`로 설치한다(저장소 폴더를 막는 규칙만 뺌). 세부는 architecture.md의 install.mjs 항목.
- 환경변수(표는 docs/configuration.md): `TRUSTBUTMASK_CONFIG`(설정 파일. 키 검사는 [src/config.ts](src/config.ts) `checkConfig`), `TRUSTBUTMASK_PORT`, `TRUSTBUTMASK_VAULT=memory|file`, `TRUSTBUTMASK_VAULT_FILE`, `TRUSTBUTMASK_INSPECTOR_PYTHON`·`TRUSTBUTMASK_INSPECT_MAX_PAGES`, `TRUSTBUTMASK_SHADOW_MODEL`(개발용: AI 관찰 모드를 그 모델 폴더로 켬). **`TRUSTBUTMASK_DUMP_DIR`**은 실제로 내보낸(마스킹한) 본문과 복원 전 업스트림 응답(`.reply.sse`·`.reply.json`)을 그 폴더에 쓴다. 디버깅의 주 수단이다.

## 테스트

- 소켓 없이 `createProxy({ upstream, fetch, log: () => {} })`에 가짜 `fetch`를 넣어 돌린다([test/proxy.test.ts](test/proxy.test.ts)의 `makeProxy`). `store`를 빼면 메모리 vault를 쓴다.
- 파일 저장을 시험할 때는 키 저장소를 쓰지 않도록 `VaultFile(path, key)`에 키를 직접 넘긴다.
- 느린 입력을 막는 시험은 시간 상한 대신 [test/linear.ts](test/linear.ts) `assertLinear`(입력 n/4와 n의 CPU 시간 비)를 쓴다. 고정 시간 상한은 느린 CI 러너에서 정상 코드도 넘었다. 두 크기의 곱으로 느려지던 것(기억한 값 수 × 본문)은 둘을 함께 늘린다.
- 자리표시자 모양 문자열은 소스에 그대로 쓰지 않고 `L(kind, n)` 같은 도우미로 조립한다(`String.fromCodePoint`, [test/stats.test.ts](test/stats.test.ts)). 프록시를 거치는 세션에서는 자리표시자 글자가 든 도구 입력이 label-guard 훅에 막힌다.
- 화면 문구에 닿는 시험 파일은 맨 앞에서 [test/language.ts](test/language.ts)를 불러와 한국어로 고정한다(실제 홈의 언어 파일·설치 기록이나 OS 언어를 읽지 않게. 영어는 `inLanguage('en', fn)`). 자식 프로세스에 `env`를 통째로 넘기면 `TRUSTBUTMASK_TEST_LANGUAGE: 'ko'`를 넣고 가짜 HOME을 쓴다.

## 구조 (요청 → 응답 흐름)

모듈마다의 세부는 architecture.md. 여기에는 지도와 바꾸면 안 되는 결정만 둔다.

- [src/server.ts](src/server.ts): Node http 어댑터(127.0.0.1만, Host 검사, 본문 64MB). 설정은 [src/config.ts](src/config.ts).
- [src/proxy.ts](src/proxy.ts): Web 표준 핸들러. `POST /v1/messages`·`/count_tokens`만 검사해 전달, GET/HEAD 통과, 그 밖 404, 브라우저 요청 403, `/_trustbutmask/*`는 대시보드.
  - 값 기억 파일 저장 실패는 성공할 때까지 요청을 차단한다.
  - 요청은 본문을 다 읽은 뒤 `live`·`detector`·`ledger`를 한꺼번에 잡는다. 설정·vault를 바꾸는 경로(설정 저장·잊기·파일에서 가져오기)는 파일 저장 → 메모리 교체 → 새 `Ledger` 순으로, 사이에 await 없이 바꾼다(요청이 전부 옛것이나 전부 새것을 보게). 복원은 요청 시점의 사본을 본다.
  - `allowBinary`가 설정에 없을 때의 기본값은 proxy.ts `binDefault`·server.ts·`settingsOf`·`mergeSettings`가 같은 규칙이라 함께 고친다.
- [src/detect.ts](src/detect.ts): 규칙 + 사전 탐지(값·`Kind`·근거만, 자리표시자 없음). 나라·분야별 규칙 파일(korea·kr-address·social·wallets·mnemonic·iban·table 등)은 detect.ts를 `import type`으로만 가져온다. `RULES` 순서도 동작이다(먼저 잡은 유형이 남음). 탐지는 [src/deadline.ts](src/deadline.ts)의 시간 상한 안에서 돈다. social.ts 규칙을 고치면 `GATE`·`ADDRESS`도 고친다.
- [src/protect.ts](src/protect.ts): 보호할 유형(`skipKinds`). 판정은 `Detector.protects`, 기억한 값은 `Detector.keep`으로 vault 정규식 자체를 거른다(일치한 뒤 거르면 긴 값 안의 켠 유형 값이 샘). `detect()`는 거르지 않고 부르는 쪽이 거른다.
- [src/vault.ts](src/vault.ts): `Vault`(값 ↔ 자리표시자. 번호는 유형별 삽입 순이고 재시작해도 고정, 기억한 값은 어디서나 문자열 일치로 마스킹)와 `Ledger`(문자열마다 실제 보낸 형태를 기억해 다음 턴에 바이트 그대로 다시 보냄: 프롬프트 캐시와 과거 블록 불변의 핵심). 저장은 [src/store.ts](src/store.ts)(AES-256-GCM). vault를 저장하거나 사본을 만들 때는 `vault.entries()`가 아니라 `vault.slots()`를 쓴다(하나씩 잊은 빈 번호 자리가 빠지면 뒤 번호가 밀려 예전 자리표시자가 다른 값을 가리킨다).
- [src/mask.ts](src/mask.ts): 요청 쪽. 탐지 → 기억 → 문자열 일치로 마스킹 → 최종 검사(새로 만든 부분에 아는 값이 남으면 `BlockedError`). system 끝에 `SYSTEM_NOTE`를 붙인다(없으면 모델이 답을 거부한다). 마스킹하지 않는 위치(프로토콜 필드 등)는 architecture.md.
  - 이미지·PDF OCR 검사([src/inspect.ts](src/inspect.ts)·[inspector/inspector.py](inspector/inspector.py))는 늘 OS 샌드박스 안에서 돈다([src/sandbox.ts](src/sandbox.ts): macOS `sandbox-exec`·Linux `bwrap`, 없으면 `unavailable`). 샌드박스 없이 띄우는 경로를 만들지 않는다. AI 관찰 모드의 모델 프로세스([src/shadow.ts](src/shadow.ts))도 같은 샌드박스다. 정의한 비밀 판정 서버(llama-server, [src/judge-server.ts](src/judge-server.ts))는 네트워크 대신 소켓 폴더만 연 다른 프로필(`judgeLaunch`)이다.
- [src/restore.ts](src/restore.ts): 응답 쪽. 이번 요청에서 마스킹한 자리표시자만, `sinkFor`가 정한 범위로 복원한다:
  - 어시스턴트 텍스트·로컬 도구(Write·Edit·Agent 등): 전부
  - Read·Grep·네트워크 아닌 Bash: 비밀번호·키만 빼고
  - 신뢰 호스트에만 접속하는 네트워크 Bash: 신뢰 호스트(`DOMAIN`, IP 유형, 학습한 도메인의 `EMAIL`)만. `THIRD_PARTY`(`gh`·`aws`·`git push`·`python -c` 등)는 제외
  - 그 밖의 네트워크 Bash·WebFetch·MCP·모르는 도구: 복원 안 함(`LITERAL`만 예외)
  - Cowork 요청(`clientOf`: system 첫 줄의 `cc_entrypoint=local-agent`)에서만 앱의 화면·파일 도구는 전부, `mcp__workspace__bash`는 Bash 규칙. 도구 이름만으로 정하지 않는다(CLI의 다른 MCP 서버가 같은 이름일 수 있다).

  복원은 실수 방지용이고 프롬프트 인젝션 경계가 아니다. 보장하는 것은 Anthropic으로 나가는 요청뿐이다. Bash 정규식을 더 촘촘하게 해서 이 한계를 메우려 하지 않는다. 다른 호스트 이름 끝에 붙어 마스킹된 계정 자리표시자를 어느 호스트인지 짐작해 복원하는 예외는 다시 넣지 않는다(리뷰마다 구멍이 나왔다).
- [hooks/label-guard.mjs](hooks/label-guard.mjs): 복원되지 않은 자리표시자가 든 도구 입력을 막는다(exit 2). 복원 정책은 이 훅이 있어야 완성된다. Cowork에는 `trustbutmask cowork-plugin`이 만드는 앱 플러그인으로 붙는다.
- 대시보드([src/dashboard.ts](src/dashboard.ts)·[src/dashboard/](src/dashboard/))와 통계·설정·잊기·파일에서 가져오기·AI 관찰 모드·프록시 연결 등 나머지 모듈은 architecture.md에 있다. 대시보드 API는 토큰 헤더 필수다.
- 기억한 값의 경계: 대부분의 유형은 vault에서 경계 없이 어디서나 마스킹한다(앞쪽 경계를 허용 목록으로 둔 적이 있는데 목록 밖 이스케이프 뒤의 값이 새고 느려져 뺐다). 예외는 architecture.md의 vault.ts 항목.

## 작업 흐름 (git)

여러 세션이 동시에 작업하므로 main 작업 폴더(`git worktree list`의 첫 줄, 저장소 루트)에서 바로 고치거나 커밋하지 않는다.

- 시작: `git worktree add .claude/worktrees/<이름> -b <이름> main`으로 로컬 main에서 같은 이름의 브랜치와 워크트리를 만들고, `EnterWorktree`에 `path`로 넘겨 들어가 그 안에서 고치고 커밋한다. `EnterWorktree`에 `name`을 주어 만들지 않는다: 기본 설정(`worktree.baseRef: fresh`)은 `origin/main`에서 시작해 푸시하지 않은 커밋이 빠진다. 이름이 이미 있으면 거절되니 다른 이름을 쓴다.
- 머지 준비: 테스트 통과·리뷰 반영 뒤 워크트리에서 `git rebase main`(로컬 main이다. fetch·pull하지 않는다)을 하고 `npm test`를 다시 돌린다. 충돌은 여기서 푼다.
- 머지: `ExitWorktree`(`action: "keep"`. `path`로 들어간 워크트리는 `remove`를 받지 않는다)로 main 작업 폴더에 돌아온다. 워크트리 안에 있는 세션은 `git -C`로 main 작업 폴더를 건드리지 못한다. `git branch --show-current`가 `main`인지 확인한 뒤 `git merge --ff-only <이름>`.
  - 거절되면(그사이 다른 세션이 머지함) `EnterWorktree`에 `path`로 다시 들어가 머지 준비부터 다시 한다. `index.lock` 오류면 잠시 뒤 다시 한다.
  - 커밋 안 된 변경을 덮어쓴다며 멈추면 그 파일을 건드리지 말고 사용자에게 알린다.
- 정리: `git worktree remove .claude/worktrees/<이름>`, `git branch -d <이름>`. 다른 세션의 워크트리·브랜치는 건드리지 않는다.
- 서버·훅 코드를 머지했고 이 저장소를 가리키는 서비스를 쓰고 있으면 다시 시작한다.
- main 작업 폴더에 커밋 안 된 변경이 있으면 다른 세션 것일 수 있으니 add·stash·reset·checkout하지 않는다.
- 푸시는 사용자가 요청할 때만 한다(아래 릴리스의 한 줄 확인 포함).
- 샌드박스에서는 `git worktree add`·`remove`와 main 작업 폴더의 git 쓰기가 막힐 수 있다. 그 명령만 샌드박스 밖에서 실행한다(`path`로 들어간 워크트리 안의 커밋은 샌드박스에서 된다).

## 릴리스

사용자는 main을 클론하고 `git pull`(또는 `trustbutmask update`)로 업데이트한다. 그래서 main에 푸시하는 것이 곧 배포이고, 태그·GitHub Release는 바뀐 점과 할 일을 알리는 표지이자 되돌아갈 지점이다. main에는 언제 내보내도 되는 것(테스트·리뷰·비밀값 검사를 마친 것)만 올린다.

- 릴리스는 사용자가 요청할 때만 한다. 머지한 변경은 CHANGELOG `[Unreleased]`에 쌓고, 버전·CHANGELOG 절·릴리스 커밋·태그를 묻지 않고 만들지 않는다(보안 수정이어도).
- 머지할 때마다 릴리스가 필요해 보이는지 판단해, 필요해 보이면 버전 번호와 이유를 한 줄로 제안만 한다:
  - 보안 수정(값이 새던 문제): 바로 패치를 제안
  - 설정·값 기억 파일 형식이 바뀌어 업데이트할 때 할 일이 생김: 푸시 전에 반드시 제안
  - 사용자가 체감하는 묶음이 끝남(새 탐지, 화면 용어, 막히는 명령이 늘어남): 묶음이 끝날 때 제안
  - 문서·내부 정리만: 제안하지 않는다
- 1.0 전 버전: 새 기능·체감 변경·형식 변경은 `0.X.0`, 수정만은 `0.x.Y`. 1.0은 사용자에게 묻는다.
- 사용자가 릴리스하라고 하면 워크트리에서 준비한다: CHANGELOG `[Unreleased]`를 `[X.Y.Z] - 날짜`로 바꾸고(첫 줄은 요약, 할 일이 있으면 **할 일**에 적고 그 바로 앞에 같은 내용의 영어 **To do:** 블록을 통째로 둔다(**할 일** 뒤에는 영어를 두지 않음): `trustbutmask update`가 영어 사용자에게 그것을 보인다. 맨 아래 링크 줄도), package.json `version`을 X.Y.Z로 올리고(진단 요약이 이 값을 보인다), `chore: X.Y.Z 릴리스`로 커밋해 머지한 뒤 main에 주석 태그 `vX.Y.Z`(메시지 `vX.Y.Z <한 줄 요약>`)를 단다. 태그가 이미 있으면(다른 세션이 먼저 함) 다음 번호로. 다른 세션이 같은 묶음을 아직 작업 중이면 준비하기 전에 알린다.
- 준비를 마쳐도 푸시와 GitHub Release는 사용자에게 한 줄로 따로 확인받는다: `git push origin main`, `git push origin vX.Y.Z`.
  - 비밀값 검사는 pre-push 훅(`npm run secret-scan`)이 한다. 훅이 꺼져 있으면(`.git/hooks/pre-push`가 없거나 `core.hooksPath`가 다른 폴더를 가리킴) 푸시 전에 `npm run secret-scan -- main vX.Y.Z`로 직접 돌리고, 걸리면 푸시하지 않고 사용자에게 알린다.
  - Release 제목은 `vX.Y.Z`만, 본문은 CHANGELOG의 그 절 그대로이되 상대 링크(`docs/…`)는 그 태그의 절대 주소(`https://github.com/<저장소>/blob/vX.Y.Z/docs/…`)로 바꾼다. `gh`가 없으면 사용자가 웹에서 만들도록 제목·본문을 건넨다.

## 작업 시 주의

- **실패는 막는 쪽으로.** 마스킹 오류는 400, 업스트림·복원 오류는 502, 스트림 복원 오류는 SSE `error`를 보내고 종료한다. 검사 없이 통과시키는 경로를 만들지 않는다. `Detector.detect`는 시간 상한에 끊기면 `DetectTimeout`을 던지고 `allows`는 거짓을 돌려준다. 새로 부르는 쪽도 막는 쪽으로 처리하고(요청은 차단, 마스킹하지 않기는 거부, 잊기 판정은 계속 마스킹), 여러 번 부르는 일은 `withinDeadline`으로 감싸 상한을 함께 쓴다.
- **값을 남기지 않는다.** 활동 기록(사유는 고정 문구)·진단 요약·`BlockedError.diag`·통계에는 값을 넣지 않는다. 대시보드는 값 전체를 `?values=1`일 때만 싣는다. 마스킹하는 쪽(요청 처리·잊기·파일에서 가져오기·마스킹 미리보기)의 예상 못 한 오류를 로그나 응답에 넣을 때는 `errorText`([src/error-text.ts](src/error-text.ts))를 쓴다(오류 메시지에 요청 내용이나 기억한 값이 섞인다. V8의 정규식 오류는 패턴 전체를 담는다). 설정 JSON 문법 오류는 `jsonErrorText`, OCR 검사기의 예상 못 한 오류는 이름만. 응답 복원 실패는 마스킹한 쪽 글만 다뤄 메시지를 그대로 둔다.
- **탐지 규칙 고침**: 놓침은 회귀만 늘 고치고, 나머지는 실제 보고·실제 자료 같은 출처가 있을 때만 고친다. 넓히지 않는 규칙(와이파이·표 판정·공백 계좌·근처 낱말 판정·Bearer·한국어 비밀번호 메모)에는 출처가 있어도 새 모양을 더하지 않는다(실제로 되풀이해 샐 때만 예외). 이미 있는 규칙의 오탐도 출처가 있을 때만 고친다. 리뷰의 오탐·놓침 지적도 같은 기준으로 고르고, 떠올린 반례는 한 줄 적고 끝낸다. 오탐 거름을 더하거나 정규식을 넓히면 경계 옆의 잡혀야 할 값을 같은 커밋 테스트에 넣는다. 정본은 CONTRIBUTING "탐지 규칙을 고칠 때"이고, 탐지 규칙 리뷰를 맡길 때 그 절의 기준을 지시문에 넣는다.
- **선형 시간**: 탐지 규칙·vault 일치는 본문 길이와 기억한 값 수에 선형이어야 한다. 기억한 값마다 붙인 lookahead·lookbehind(이 컴퓨터 이름 `BOUNDED_KINDS`의 뒤쪽 부정 lookahead는 예외: 값이 몇 개뿐)와 문자열·값마다 새로 만드는 정규식은 쓰지 않는다(경계는 코드로 본다). 고정 호스트 이름 목록으로 시작하는 큰 규칙(social.ts)도 앞 경계를 lookbehind가 아니라 코드(`hostStart`)로 본다. 정규식은 하나마다 본문을 한 번 더 훑으므로, 한 인코딩을 공유하는 여러 형식은 정규식 하나와 `Rule.classify`로, 고정 낱말 없이는 맞지 않는 규칙 묶음은 `Rule.gate`로 건너뛸 수 있게 한다. 고치면 redos-scan·regex-check를 돌린다.
- **자리표시자 형식이 있는 곳**: 만드는 곳(vault.ts `add`), `LABEL_RE`(detect.ts), 훅의 복사본(hooks/label-guard.mjs, .ts를 import할 수 없어서), forget.ts `forgetKind`, 괄호 글자를 직접 쓰는 곳(restore.ts, mask.ts의 `LITERAL` 처리, shadow-watch.ts `ADDRESS_FORM`·`ORG_FORM`, src/dashboard/app.js `PLACEHOLDER_SPLIT`), 도구 이름 자리의 ASCII 모양 `-KIND_N-`(API가 도구 이름에 `[a-zA-Z0-9_-]`만 받아서. detect.ts `TOOL_NAME_LABEL_RE`·`toolNameLabels`, mask.ts `safeToolNames`, restore.ts `restoreToolName`). 바꾸면 `grep -rn '\\u27e6\|⟦' src hooks`로 모두 찾는다.
  - 호스트 유형: detect.ts `IP_KINDS`(restore.ts `HOST_LABEL`·`TRUSTED_HOST`가 가져다 씀)와 `DOMAIN`·`EMAIL`을 직접 쓰는 곳(restore.ts의 두 정규식과 네트워크 복원 조건, vault.ts `HOST_KINDS`). 호스트 유형을 더하면 이곳들도 고친다.
  - 이 컴퓨터의 이름 유형: vault.ts `BOUNDED_KINDS`(proxy.ts·restore.ts가 가져다 씀), restore.ts의 `'USERNAME'` 경로 복원, app.js `MACHINE_KINDS`(브라우저라 import 못 함).
- **`Kind` 더하기·없애기**: 기존 vault 항목이 계속 로드되어야 한다(`IP`는 탐지는 없지만 레거시로 남아 있다). 여러 나라 공통 개념은 개념 이름 하나(`PASSPORT`)에 나라별 규칙, 한 나라 제도 번호는 나라별 유형(`RRN`, 이후 `SSN` 등). `NATIONAL_ID` 같은 묶음 유형을 만들지 않는다. `RRN`·`BRN`·`HEALTH_INS`·`ECOM_REG`는 한국 제도 유형이라 다른 나라 번호를 넣지 않는다.
- **이 세션도 프록시를 거칠 수 있다**: TrustButMask를 설치한 컴퓨터라면 대화에 보이는 `⟦KIND_N⟧`는 원래 값의 자리표시자이고, 자리표시자 모양 글자가 든 파일은 훅 때문에 수정이 막힐 수 있다.
- **테스트 픽스처는 가짜 값**: 도메인은 `example.com`·`.example`·`.test`처럼 예약된 것만 쓴다(공개 서비스와 그 하위 도메인은 예외). `example.com`·`.org`·`.net` 자체와 `.example`·`.test`·`.invalid` 최상위 도메인의 이메일은 문서 예시로 보고 탐지하지 않으므로(detect.ts `EMAIL_ALLOW`), 이메일로 잡혀야 하는 픽스처는 `example.com`의 하위 도메인을 쓴다(CONTRIBUTING "지킬 것").
- **문구**: `⟦KIND_N⟧`는 "자리표시자", 맞세운 값은 "원래 값", 바꾸는 일은 "마스킹하다", 되돌리는 일은 "복원", 이미지·PDF는 "빼다/제외하다", 이미지에서 값이 든 자리를 검게 덮어 보내는 일은 "덮다"(redact), 요청은 "차단하다", 훅이 도구 실행을 멈추는 일은 "막다", 기억한 값을 버리는 일은 "잊기", 센 것을 되돌리는 일은 "초기화". 이 프로그램은 "TrustButMask"로 부르고 "프록시"는 요청이 거쳐 가는 단계가 요점일 때만 쓴다. 대시보드 화면 이름은 화면 그대로. 정본은 CONTRIBUTING "문서 문구"(화면 이름 표 포함). 화면 문구는 코드에 쓰지 않고 hooks/text-ko.mjs 표에 넣어 `t()`로 부른다(대시보드 표는 따로 둔다: docs/i18n.md "문구 표". test/i18n.test.ts가 표 밖 한글을 잡는다. 아직 옮기지 않은 파일은 그 시험의 `PENDING`). 키를 더하거나 고치면 영어 표(`text-en.mjs`·`text-en.js`)도 함께 고친다(같은 시험이 키·모양을 맞춰 본다. 영어 용어는 CONTRIBUTING 표의 "영어" 열). 언어는 상태 폴더의 `language` 파일 → 설치 기록이 있으면 한국어 → OS 언어 순(hooks/i18n.mjs, docs/i18n.md).
- **말투**: 한국어 문서(README.ko.md, docs/(docs/en/ 제외), CONTRIBUTING, SECURITY, CHANGELOG, 이슈 양식의 한국어)는 해라체 평서문(`~다`), 한국어 화면 문구(대시보드·세션 시작 상태 훅·오류 메시지)는 존댓말. CLAUDE.md와 docs/architecture.md는 개조식이라 대상이 아니다. 세부는 CONTRIBUTING "문서 말투"·"화면 문구 말투".
- **커밋 메시지**: 한국어 Conventional Commits(`<타입>(<범위>): <요약>`). 규칙은 CONTRIBUTING "커밋 메시지".
