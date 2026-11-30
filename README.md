<img src="assets/icon/icon.svg" width="96" height="96" alt="">

# TrustButMask

[![test](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml/badge.svg)](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A524.12-339933.svg)](package.json)

Claude Code가 Anthropic으로 보내는 요청에서 **개인정보·비밀번호·회사 기밀을 나가기 전에 가리는** 로컬 프록시.

Claude Code는 사용자가 붙여 넣은 내용만 보내는 것이 아니다. 작업하며 읽은 `.env`·설정 파일·로그·명령 출력과 `CLAUDE.md`도 그대로 요청에 실린다. 사람이 미리 거를 틈이 없으므로, API 요청이 나가는 길목에서 가린다. 붙여 넣은 내용으로 보면 이렇다.

**① Claude Code에 붙여 넣은 내용**

```text
블루문 배포가 실패해요. 로그:
DB_PASSWORD=hunter2-prod 로 db.acme-internal.example.com 접속 시 타임아웃
담당 고객 연락처 010-1234-5678
```

**② TrustButMask가 Anthropic으로 보내는 내용**

```text
⟦DICT_1⟧ 배포가 실패해요. 로그:
DB_PASSWORD=⟦SECRET_1⟧ 로 db.⟦DOMAIN_1⟧ 접속 시 타임아웃
담당 고객 연락처 ⟦PHONE_1⟧
```

**③ Claude의 답이 화면에 보일 때** (TrustButMask가 되돌림)

```text
db.acme-internal.example.com의 5432 포트가 방화벽에서 열려 있는지 먼저 확인해 보세요.
```

- 보낼 때 이름표로 가리고, 받은 답은 원래 값으로 되돌린다. 사용자는 실제 값을 보며 평소처럼 일한다.
- 비밀번호·전화번호 같은 값은 자동으로 찾고, 코드명·도메인은 등록해 둔다(위 예시의 `블루문`, `acme-internal.example.com`).
- 완벽한 차단이 아니라 **유출을 줄이는 도구**다. 쓰기 전에 [알려진 한계](#알려진-한계)를 본다.
- 보안 담당자라면 [보안 검토용 요약](docs/security-review.md)(보장하는 것·못 하는 것·저장 위치) 한 장부터.

<img src="assets/screenshot.png" width="720" alt="TrustButMask 대시보드: 가린 횟수와 종류별 기억한 값">

## 무엇을 가리나

자동으로 찾는 것은 아래에 이름을 모두 적었다. 번호 종류는 한국 형식이다(카드번호는 나라와 상관없다). 여기 없는 기밀(코드명·고객사명·사람 이름·회사 도메인)은 설정에 직접 등록한다.

| 분류 | 세부 | 대상 |
|---|---|---|
| **서비스 키** | 클라우드·인프라 | AWS, Google Cloud(API 키(Firebase·Google Maps 포함), OAuth, Gemini), Alibaba Cloud, 네이버 클라우드, DigitalOcean, Cloudflare, Heroku, Fly.io, Vercel, Render, Deno, Supabase, PlanetScale, Neon, Pinecone, Databricks, RunPod, Terraform Cloud, HashiCorp Vault, Pulumi, Tailscale, Doppler, 1Password, OpenShift, Docker Hub, Docker Swarm |
| | Azure | Entra ID, DevOps, OpenAI, AI 서비스, Maps, Communication Services, Storage, Cosmos DB, Service Bus, Event Hubs, Event Grid, Relay, IoT Hub, Redis, Search, Container Registry, API Management, Batch, Machine Learning, Functions, Logic Apps·Power Automate, SAS 서명 |
| | AI | Anthropic, OpenAI, Groq, xAI, OpenRouter, Perplexity, Replicate, Hugging Face, LangSmith, Langfuse, NVIDIA, MiniMax, Tavily |
| | 코드·CI·패키지 | GitHub, GitLab, Bitbucket Data Center, Atlassian(Jira·Confluence), Buildkite, CircleCI, npm, PyPI, RubyGems, NuGet, Clojars, JFrog Artifactory, Sourcegraph, Postman, Octopus Deploy, Infracost |
| | 결제·커머스 | Stripe, Svix, Square, Shopify, 토스페이먼츠, 포트원, Polar, EasyPost, Shippo, Duffel |
| | 메시징·웹훅 | Slack, Discord, Telegram 봇, Microsoft Teams 웹훅, Twilio, SendGrid, Brevo, Resend, 카카오(REST API·어드민 키) |
| | 모니터링·운영 | Sentry, Grafana, New Relic, Dynatrace, PostHog, Rootly, Prefect, MaxMind |
| | 업무·디자인 | Linear, Notion, Airtable, Figma, ReadMe, Adobe, Mapbox, Facebook 페이지 |
| | 그 밖의 형식 | age 비밀 키 |
| | 목록에 없는 서비스 | `API_KEY=`·`client_secret:`처럼 비밀 이름 옆에 있으면 가린다(위 서비스는 키 이름이 없어도 값의 모양으로 알아본다) |
| **비밀번호·인증 값** | 비밀 이름 옆의 값 | `.env`·YAML·JSON·XML·코드, Kubernetes·ECS·CloudFormation·Terraform·Postman·`aws ssm`처럼 이름과 값이 나뉜 것, CSV·마크다운 표의 비밀번호 열 |
| | 인증 헤더·URL·SQL | 인증 헤더(`Bearer`·`Basic`·`Authorization:`), URL·`curl -u`·SQL(`CREATE USER … PASSWORD`·`IDENTIFIED BY`)의 비밀번호 |
| | 키·토큰 | 개인키 블록(PEM·PGP·SSH2·PuTTY), JWT, Docker 레지스트리 로그인 |
| | 직접 쓴 비밀 | 한국어 비밀번호 메모(`비번: …`·`비밀번호는 …`), Claude Code 질문 창에 직접 써 넣은 비밀 |
| **신분** | | 주민등록번호, 외국인등록번호, 운전면허번호, 여권번호, 건강보험증번호 |
| **연락처** | 전화번호 | 국내 휴대전화·유선, `+국가번호`로 쓴 해외 번호, WhatsApp 채팅 링크의 번호 |
| | 이메일 | 이메일 주소(`[at]`·`[.]` 우회 표기 포함) |
| | 주소 | 시·군·구 이름이 붙은 국내 도로명·지번 주소와 뒤의 동·층·호 |
| **금융·사업** | | 카드번호, 계좌번호, 사업자등록번호, 통신판매업신고번호 |
| **암호화폐** | 지갑 주소 | Bitcoin, Bitcoin Cash, Ethereum과 EVM 체인, TRON, Litecoin, Dogecoin, XRP, Cardano, Tezos, Monero, Algorand, Stellar, TON, Polkadot·Kusama·Substrate 공통 주소, 확장 공개키(xpub) |
| | Cosmos 계열 주소 | Cosmos Hub, Akash, Axelar, Band, Celestia, Crypto.org, dYdX, Dymension, Evmos, Initia, Injective, Juno, Kava, Kujira, Neutron, Noble, Osmosis, Persistence, Regen, Secret, Sei, Stargaze, Stride, Terra, THORChain |
| | 개인키 | WIF(Bitcoin·Litecoin·Dogecoin), BIP32 확장 개인키, BIP38, Nostr `nsec`, Cardano, XRP 시드, Tezos, Stellar 시드 |
| | 시드 문구 | BIP39 영어 단어 12~24단어, Algorand 25단어 |
| **클라우드 계정** | | AWS 계정 ID |
| **네트워크** | | IPv4·IPv6 주소(사설·공인 구분), MAC 주소 |
| **메신저·SNS** | 계정 | Telegram, 카카오톡 오픈프로필, LINE, Facebook Messenger, Discord, X(Twitter), Instagram, Threads, Facebook, TikTok, YouTube, LinkedIn, 네이버 블로그, Bluesky |
| | 게시물·영상 링크 | YouTube, X, Instagram, Threads, TikTok, Facebook, LinkedIn, Bluesky, 네이버 블로그 |
| | 초대·채널 링크 | 초대 링크(Telegram, 카카오톡 오픈채팅, LINE, Discord, WhatsApp), Telegram 비공개 채널 |
| | 단축 주소 | `naver.me`·`me2.do`·`kko.to` |
| **이 컴퓨터** | | 사용자명(홈 폴더 경로), PC 이름 |
| **직접 등록** | | 코드명·고객사명은 **가릴 단어**, 회사 도메인은 **가릴 도메인** |

한 번 가린 값은 이후 문맥 없이 혼자 나와도 가린다(사용자명·PC 이름은 뒤에 영숫자가 이어질 때, IP는 앞뒤에 숫자가 붙을 때, 번호로 끝나는 주소는 뒤에 숫자나 하이픈 다음 숫자가 이어질 때는 예외). URL 인코딩·이스케이프·HTML 엔티티로 쓴 값도 풀어서 찾는다. 어떤 값이 가려지는지는 대시보드의 **미리 가려 보기**에 붙여 넣어 확인한다. 종류별로 찾는 방식은 [탐지 규칙](docs/detection.md#탐지하는-것), 잡지 않는 것은 [잡지 않는 것](docs/detection.md#잡지-않는-것).

## 안전장치

- **실패하면 막는다**: 오류가 나거나 프록시가 꺼져 있으면 요청이 실패할 뿐, 가리지 않고 나가지 않는다. 이미지·PDF는 안의 글자를 가릴 수 없어서, 글자를 읽어 가릴 값이 보이는 파일은 빼고 보낸다(검사 프로그램이 없으면 모두 뺀다).
- **되돌리는 곳을 제한한다**: 도구마다 복원 범위를 정해 둔다. 비밀번호·키는 화면의 답과 파일 쓰기(Write·Edit)에는 되돌리지만 Bash 명령·Read·Grep에는 넣지 않는다. 되돌리지 못한 이름표가 남은 도구 실행은 훅(Claude Code가 도구를 실행하기 전에 부르는 검사)이 막는다. 그래서 Claude가 비밀번호를 넣은 명령(`mysql -p…`, 인증 헤더를 넣은 `curl`)을 실행하려 하면 막히고, 그런 명령은 직접 실행하게 된다.
- **기억은 로컬에, 암호화해서**: 원래 값과 이름표의 대응표는 이 컴퓨터에 암호화해 저장하고, 키는 OS 키 저장소(macOS 키체인, Linux Secret Service, WSL은 Windows DPAPI)에 둔다.
- **의존성 없음**: 외부 npm 패키지 없이 Node만으로 돈다. npm 패키지로 들어올 코드가 없다. 선택으로 설치하는 이미지·PDF 검사 프로그램만 버전과 해시를 고정한 Python 패키지를 쓴다([이유](docs/binary-inspect.md#의존성-예외를-둔-이유와-가둔-방법)).
- **측정했다**: 가짜 값을 심은 프로젝트를 실제 Claude Code 세션이 읽게 한 측정(2026-11-27, 한 번 실행)에서, 심어 둔 탐지 대상 34개는 하나도 나가지 않았다. 사람 이름·주소 6개는 탐지 대상이 아니라 그대로 나갔다. 결과는 심은 형식에 한한다([측정 방법과 결과](docs/security-review.md#측정-방법)).
- **쓰는 느낌은 그대로**: 보낸 내용을 매 턴 똑같이 보내 프롬프트 캐시가 유지된다.

## 설치

**필요한 것**

- macOS 또는 Linux(WSL 포함).
- Node 24.12 이상(25는 25.4 이상). `node -v`로 확인한다. LTS 최신판을 권장하고, nvm·fnm으로 설치한 것도 된다. 더 낮은 버전은 버전 안내를 내고 멈춘다(Node 23, 24.11 이하, 25.3 이하는 정규식 처리 차이로 일부 값을 놓치기 때문이다).
- Claude Code가 Anthropic API로 직접 보내는 설정(구독 로그인 또는 API 키). Bedrock·Vertex AI·Foundry 같은 클라우드 경유(`CLAUDE_CODE_USE_BEDROCK` 등)는 `ANTHROPIC_BASE_URL`을 쓰지 않아 이 프록시를 거치지 않는다(세션 시작 때 🔴로 알린다). Claude 데스크톱·웹 앱의 대화도 대상이 아니다. 사내 LLM 게이트웨이를 이미 쓰고 있다면 그 주소를 설정의 `upstream`에 넣는다([설정](docs/configuration.md#설정-파일)).
- 이미지·PDF 파일을 다룬다면(붙이지 않아도 Claude가 그 파일을 읽으면 보낸다) Python 3.11 이상 또는 [uv](https://docs.astral.sh/uv/). 이미지·PDF 속 글자를 읽는 검사 프로그램에 쓴다(아래 설치의 선택 단계).
- Linux는 키 보관에 `secret-tool`(패키지 `libsecret-tools`)이 있어야 한다. 없으면 메모리 전용으로 돈다. WSL은 키링이 없으면 Windows DPAPI에 키를 둔다(아래 **플랫폼별 차이**).

```sh
git clone https://github.com/openissuecloser/trustbutmask.git && cd trustbutmask   # npm install 필요 없음
npm run inspector-setup                         # 선택: 스크린샷·PDF를 보낼 때(아래)
node scripts/install.mjs                        # 상시 실행 등록 + Claude Code 설정 병합
```

`npm run inspector-setup`은 스크린샷·PDF 속 글자를 읽는 검사 프로그램을 설치한다. 처음 한 번 OCR 모델을 내려받는다. 프록시는 이 프로그램으로 글자를 읽어 가릴 값이 보이는 파일만 빼고 보낸다. 설치하지 않으면 이미지·PDF는 모두 빼고 보내고, Claude가 받지 못했다고 알린다. 나중에 설치했다면 프록시를 다시 시작한다([이미지·PDF 보내기](docs/guide.md#이미지pdf-보내기)).

설치 스크립트는 이 폴더와 지금 쓰는 node의 절대 경로를 등록한다. 내려받기 폴더처럼 나중에 지울 곳에 두지 않는다. 폴더를 지우면 프록시가 뜨지 않아 Claude Code 요청이 모두 실패한다. 옮겼다면 설치 스크립트를 다시 실행한다.

열려 있던 Claude Code 세션을 다시 시작하면 끝이다. 세션을 시작할 때 이 줄이 보이면 된다.

```text
🟢 TrustButMask 보호 중: 개인정보·비밀을 가려서 보냅니다 (127.0.0.1:8787)
```

VS Code 확장은 이 줄을 보여 주지 않는다(v2.1.332 기준). 대신 이 폴더에서 `npm run dashboard -- --open`으로 대시보드를 열어 확인한다([작동 확인](docs/guide.md#작동하는지-확인하기)).

<details>
<summary><b>설치 스크립트가 바꾸는 것</b></summary>

| | macOS | Linux |
|---|---|---|
| 상시 실행 | launchd `~/Library/LaunchAgents/com.trustbutmask.plist` | systemd `~/.config/systemd/user/trustbutmask.service` |
| 로그 | `~/Library/Logs/trustbutmask.log` | `journalctl --user -u trustbutmask` |

- 로그인하면 프록시가 시작되고, 꺼지면 다시 뜬다. Linux에서 로그아웃 뒤에도 돌리려면 `loginctl enable-linger`.
- 상시 실행할 수단이 없으면(systemd를 켜지 않은 WSL 등) 경고만 내고 건너뛴다. 그때는 `npm start`로 띄운다.
- `~/.claude/settings.json`(`CLAUDE_CONFIG_DIR`가 있으면 그 폴더의 `settings.json`)에 `env.ANTHROPIC_BASE_URL`, [이름표 잔존 검사 훅](docs/operations.md#이름표-잔존-검사-훅), [세션 시작 상태 훅](docs/operations.md#세션-시작-상태-훅)을 병합한다.
  - `CLAUDE_CONFIG_DIR`로 프로필을 나눠 쓴다면(alias 등) 프로필마다 `CLAUDE_CONFIG_DIR=<절대 경로> node scripts/install.mjs`로 실행한다. 설치 스크립트는 실행한 셸의 환경변수만 본다. 상시 실행은 하나라 미리 기억하기의 프로젝트 .env(`learnProjects`)는 마지막으로 설치한 프로필의 프로젝트만 읽는다.
  - 제거도 프로필마다 `CLAUDE_CONFIG_DIR=<절대 경로> node scripts/install.mjs uninstall`로 한다. 상시 실행은 처음 제거할 때 함께 멈추므로, 다른 프로필을 계속 쓰려면 `uninstall --no-service`로 그 프로필의 설정만 뺀다.
  - 기존 설정은 덮어쓰지 않는다. 처음 실행할 때만 원래 파일을 `settings.json.bak`으로 남긴다(다시 실행해도 설치 전 상태 그대로).
  - `ANTHROPIC_BASE_URL`이 이미 다른 주소(사내 게이트웨이 등)면 바꾸지 않고 경고만 한다. 이대로는 프록시를 거치지 않는다. 그 주소를 설정의 `upstream`으로 옮기고 settings.json에서 그 값을 뺀 뒤 설치 스크립트를 다시 실행한다.
  - `hooks`·`env` 모양이 잘못된 파일이면 아무것도 바꾸지 않고 멈춘다.

</details>

<details>
<summary><b>제거(uninstall)와 옵션</b></summary>

| 명령 | 하는 일 |
|---|---|
| `node scripts/install.mjs uninstall` | 상시 실행, 훅, `ANTHROPIC_BASE_URL`, `--harden` 키를 뺀다. 값 기억 파일·키·대시보드 토큰·설정 파일(`~/.config/trustbutmask/`)은 남는다([지우는 법](docs/operations.md#값-기억-파일과-키-지우기)) |
| `--no-service` / `--no-settings` | 상시 실행 등록 / settings.json 병합을 건너뛴다 |
| `--harden` | 프록시를 거치지 않는 통신(`/feedback`, Remote Control, 사용 지표·오류 보고, Artifact, claude.ai 커넥터 등)과 자동 업데이트를 끄는 설정도 넣는다([목록](docs/security-review.md#claude-code가-프록시를-거치지-않고-보내는-것)). 그 뒤 Claude Code는 `claude update`로 직접 업데이트한다 |
| `--unharden` | `--harden`으로 넣은 키만 뺀다(훅·`ANTHROPIC_BASE_URL`·상시 실행은 그대로) |

- 제거한 뒤 열려 있던 Claude Code 세션을 다시 시작한다. 그대로 두면 멈춘 프록시로 요청해 모두 실패한다. 그 뒤 이 폴더는 지워도 된다. `settings.json.bak`은 설치 전 사본일 뿐이라 되돌리지 않아도 된다.
- `--harden`으로 넣은 키는 `uninstall`·`--unharden`으로만 빠진다. `--harden` 없이 다시 설치해도 남는다.
- `--harden`·`--unharden`은 settings만 고치므로 `--no-settings`와 함께 쓰면 거부한다.
- 업데이트는 [운영 문서](docs/operations.md#업데이트), 바뀐 내용은 [CHANGELOG.md](CHANGELOG.md).

</details>

<details>
<summary><b>플랫폼별 차이</b></summary>

| 플랫폼 | 키 보관 | 상시 실행 | 확인한 범위 |
|---|---|---|---|
| macOS | 키체인 | launchd | 실제 기기 |
| Linux | Secret Service(`secret-tool`, 패키지 `libsecret-tools`) | systemd `--user` | CI(Ubuntu)의 실제 systemd·키링으로 설치·재시작·제거 |
| WSL | 키링이 없으면 Windows DPAPI(`powershell.exe`) | systemd가 없으면 `npm start` | 단위 테스트만(실험적) |
| 서버 | 키링이 없으면 메모리 전용* | systemd가 없으면 `npm start` | 단위 테스트만(실험적) |
| Windows | 메모리 전용* | 없음 | 단위 테스트만(실제 기기 확인 안 함). WSL로 쓴다 |

\* 기억한 값은 재시작하면 잊고, 통계는 처음부터 없다. `TRUSTBUTMASK_VAULT=file`로 키를 파일에 두면 유지되지만 보호가 약해진다([설정](docs/configuration.md#환경변수)).

</details>

<details>
<summary><b>설치하지 않고 잠깐 써 보기</b></summary>

```sh
npm start                                         # 터미널 1: 프록시 (닫지 않는다)
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude   # 터미널 2
```

- 이 방법에는 [이름표 잔존 검사 훅](docs/operations.md#이름표-잔존-검사-훅)이 없어 복원 정책이 완성되지 않는다. 계속 쓸 거라면 설치한다.
- 체험만 해도 키, 값 기억 파일, 대시보드 토큰은 만들어진다([지우는 법](docs/operations.md#값-기억-파일과-키-지우기)).

</details>

## 설치한 다음

설정은 선택이다. 아무것도 넣지 않아도 자동 탐지는 동작한다. 가릴 단어·도메인 같은 대부분의 설정과 통계, 미리 가려 보기, 값 잊기는 대시보드에서 한다. 대시보드는 이 폴더에서 `npm run dashboard -- --open`으로 연다(다른 폴더에서는 `npm --prefix <이 폴더> run dashboard -- --open`). 대시보드에서 저장하면 다시 시작하지 않아도 바로 적용된다.

| 할 일 | 안내 |
|---|---|
| 코드명·고객사명·도메인 등록 | [회사 기밀 넣기](docs/guide.md#회사-기밀-넣기) |
| `.env` 비밀번호를 미리 기억시키기 | [.env 미리 배워 두기](docs/guide.md#env-비밀번호를-미리-배워-두기) |
| 스크린샷·PDF를 보내야 할 때 | [이미지·PDF 보내기](docs/guide.md#이미지pdf-보내기) |
| 가리지 않아도 될 값이 가려질 때 | [잘못 가려질 때](docs/guide.md#잘못-가려질-때) |
| 요청이 막히거나 실패할 때 | [막혔을 때](docs/guide.md#막혔을-때) |

설정은 파일(`~/.config/trustbutmask/config.json`, 예시 [config.example.json](config.example.json))로 관리해도 된다. `port`·`learn`·`include`는 파일로만 바꾼다. 파일을 직접 고쳤다면 재시작하거나 대시보드의 **파일 내용 적용**을 누른다([설정 문서](docs/configuration.md)).

## 알려진 한계

- **형식 없는 기밀**: 사람 이름·코드명, 시·군·구가 빠진 주소는 가릴 단어에 넣지 않으면 못 잡는다.
- **처음 보는 값**: 문맥 없이 처음 나온 비밀번호는 한 번은 그대로 나갈 수 있다.
- **변형된 값**: base64(Basic 인증 값, Docker 레지스트리 로그인, base64로 인코딩한 개인키 블록은 예외), 두 번 인코딩한 값, 쪼개진 값은 못 잡는다.
- **이미지·PDF**: 안의 글자는 가리지 못한다. 글자를 읽어 가릴 값이 보이는 파일은 빼고 보내지만, 글자 인식이 완전하지 않아 놓친 값은 파일째 그대로 나간다. 이미지에서는 약 80%를 찾고, 이미지와 스캔한 PDF 속 한자·가나는 읽지 못한다. 메타데이터(위치·기기·작성자 등)는 대부분 빼지만, 정리하지 못한 파일(암호화된 PDF 등)은 기본으로 그대로 나간다.
- **이 컴퓨터 안에서 일어나는 일**: 지키는 것은 Anthropic으로 나가는 요청뿐이다. 프롬프트 인젝션에 속은 Claude가 이 컴퓨터에서 값을 밖으로 보내는 일은 **막지 못한다**. Claude Code의 권한 설정·샌드박스로 따로 막아야 한다([보안 경계](docs/how-it-works.md#보안-경계)).
- **프록시를 거치지 않는 통신**: `/feedback`·Remote Control·claude.ai 커넥터(Google Drive 등, 결과가 Anthropic 중계를 원문으로 지난다) 등은 기본 설치로는 꺼지지 않으니 설치 옵션 `--harden`으로 끈다([목록](docs/security-review.md#claude-code가-프록시를-거치지-않고-보내는-것)).
- **클라우드 경유 설정**: Bedrock·Vertex AI 같은 클라우드로 보내는 설정은 요청 전체가 프록시를 거치지 않는다. `--harden`으로도 바뀌지 않는다.

전체 목록은 [동작 방식](docs/how-it-works.md#알려진-한계)에 있다.

## 문서

| 문서 | 내용 |
|---|---|
| [사용 설명서](docs/guide.md) | 설치한 뒤 할 일과 막혔을 때 |
| [설정](docs/configuration.md) | 설정 키, 팀 공용 설정, 미리 기억하기, 환경변수 |
| [탐지 규칙](docs/detection.md) | 무엇을 어떻게 찾는지 |
| [운영](docs/operations.md) | 다시 시작·멈추기, 업데이트, 훅, 대시보드, 값 잊기, 값 기억 파일 지우기 |
| [동작 방식](docs/how-it-works.md) | 처리 흐름, 복원 정책, 알려진 한계 |
| [보안 검토용 요약](docs/security-review.md) | 보장하는 것과 못 하는 것, 데이터 위치, 공격 표면 |

## 개발과 기여

`npm test`로 테스트한다. 의존성·빌드 단계가 없고 Node가 `.ts`를 바로 실행한다. 기여 방법은 [CONTRIBUTING.md](CONTRIBUTING.md). 가림을 우회하는 버그는 공개 이슈 말고 [SECURITY.md](SECURITY.md)의 방법으로 알린다.

## 라이선스

[MIT](LICENSE)
