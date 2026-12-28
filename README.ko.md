<div align="center">

[English](README.md)

<img src="assets/icon/icon.svg" width="96" height="96" alt="">

# TrustButMask

**Claude Code가 Anthropic으로 보내는 요청에서<br>개인정보·비밀번호·회사 기밀을 나가기 전에 마스킹하는 로컬 프록시.**

[![test](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml/badge.svg)](https://github.com/openissuecloser/trustbutmask/actions/workflows/test.yml)
[![version](https://img.shields.io/github/v/tag/openissuecloser/trustbutmask?sort=semver&label=version)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A524.12-339933.svg)](package.json)
[![npm dependencies](https://img.shields.io/badge/npm%20dependencies-0-brightgreen.svg)](package.json)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20WSL%20(experimental)-lightgrey.svg)

[설치](#설치) · [사용 설명서](docs/guide.md) · [무엇을 마스킹하나](#무엇을-마스킹하나) · [알려진 한계](#알려진-한계) · [자주 묻는 질문](#자주-묻는-질문) · [보안 검토용 요약](docs/security-review.md) · [변경 기록](CHANGELOG.md)

</div>

요청이 이 컴퓨터를 떠나기 직전에 값을 자리표시자로 바꾸고, 돌아온 답에서는 원래 값으로 되돌린다. 이 문서에서 마스킹은 값을 `*`로 덮어 없애는 것이 아니라, 이렇게 자리표시자로 바꿔 보내고 응답에서는 [정한 범위](docs/how-it-works.md#복원-정책)만 원래 값으로 복원하는 것을 말한다. 설치 스크립트 하나로 설정 없이 바로 동작하고, Claude Code를 쓰는 방식은 그대로다. 완벽한 차단이 아니라 **유출을 줄이는 도구**이고, 못 하는 것은 [알려진 한계](#알려진-한계)에 밝혀 두었다.

> Claude Code(터미널·IDE 확장)가 Anthropic API로 직접 보내는 설정(구독 로그인·API 키)에서 동작한다. Claude 데스크톱 앱은 앱에서 연결을 바꾸면 Cowork와 Code 탭을 쓸 수 있다([Cowork에서 쓰기](docs/guide.md#claude-데스크톱-앱-cowork에서-쓰기)). Bedrock·Vertex AI·Foundry 같은 클라우드 제공자를 거치는 설정과 웹 앱은 대상이 아니다.

**① Claude Code에 붙여 넣은 내용**

```text
프로젝트 팔콘 배포가 실패해요. 로그:
DB_PASSWORD=hunter2-prod 로 db.acme-internal.example.com 접속 시 타임아웃
담당 고객 연락처 010-1234-5678
```

**② Anthropic이 받는 내용** (비밀번호·전화번호는 설정 없이, 프로젝트 팔콘은 마스킹할 단어로, 회사 도메인은 마스킹할 도메인으로 등록해서 마스킹)

```text
⟦DICT_1⟧ 배포가 실패해요. 로그:
DB_PASSWORD=⟦SECRET_1⟧ 로 ⟦DOMAIN_2⟧ 접속 시 타임아웃
담당 고객 연락처 ⟦PHONE_1⟧
```

**③ 화면에 보이는 답** (원래 값으로 되돌림)

```text
db.acme-internal.example.com의 5432 포트가 방화벽에서 열려 있는지 먼저 확인해 보세요.
```

같은 값은 늘 같은 자리표시자로 바뀌므로, Claude는 원래 값을 몰라도 어느 값이 어디에 쓰였는지 따라가며 답한다.

```mermaid
flowchart LR
    CC["Claude Code"] -- "원래 값이 든 요청" --> P
    subgraph PC["이 컴퓨터"]
        P["TrustButMask<br>127.0.0.1:9608"]
        V[("기억한 값<br>암호화 저장")]
        P <--> V
    end
    P -- "자리표시자로 마스킹한 요청" --> A["Anthropic API"]
    A -- "자리표시자가 든 답" --> P
    P -- "원래 값으로 되돌린 답" --> CC
```

자세한 처리 순서와 복원 범위는 [동작 방식](docs/how-it-works.md)에 있다.

<p align="center">
  <img src="assets/screenshot.png" width="720" alt="TrustButMask 대시보드 개요: 마스킹한 값, 제외한 파일에서 보인 값, 놓친 값 후보, 차단·오류를 유형·종류별로 센 카드"><br>
  <sub>로컬 대시보드: 무엇을 마스킹하고 무엇을 보내지 않았는지 보고, 마스킹할 단어와 마스킹 예외를 바로 고친다.</sub>
</p>

## 왜 필요한가

- Claude Code는 붙여 넣은 내용만 보내지 않는다. 작업하며 읽은 `.env`·설정 파일·로그·명령 출력·스크린샷도 그대로 요청에 실린다.
- 그 내용을 사람이 매번 확인하고 거를 수는 없다.
- 권한 설정으로 `.env` 읽기를 막아도 로그·명령 출력·붙여 넣은 글에 섞인 값은 막지 못한다. TrustButMask는 어디서 온 내용이든 요청이 나가는 길목에서 마스킹한다(이미지·PDF는 안의 글자만 바꿔 보낼 수 없어, 값이 보이는 파일을 빼고 보낸다).

## 무엇을 해 주나

### 알아서 찾는 것

- **설정하지 않아도**: 서비스 키 100여 종, 주민등록번호·전화번호·카드·계좌, 이메일·주소, IP, 암호화폐 지갑, 메신저·SNS 계정 주소를 찾는다. 코드명·고객사명은 마스킹할 단어로, 회사 도메인은 마스킹할 도메인으로 등록하면 된다([전체 목록](#무엇을-마스킹하나)).
- **스크린샷·PDF·QR 코드까지**: OCR 검사기를 한 번 설치해 두면(`trustbutmask inspector-setup`) 이미지와 PDF 속 글자를 읽고 QR 코드도 풀어 본다. 2단계 인증 설정 화면의 QR 코드에 든 비밀 키처럼 마스킹할 값이 보이면 그 파일만 빼고 보낸다(설정하면 이미지는 값이 든 자리만 검게 덮어 보낸다). 촬영 위치(GPS)·작성자 같은 보이지 않는 메타데이터도 대부분 뺀다.
- **인코딩된 값도**: URL 인코딩·이스케이프·HTML 엔티티·터미널 색 코드가 섞인 값도 풀어서 찾는다.
- **한 번 마스킹한 값은 계속**: 다음부터 문맥 없이 혼자 나와도 마스킹한다(모양을 바꿔 다시 나온 것은 놓칠 수 있다).
- **프로젝트·자격증명 파일에서 가져오기**: 켜 두면 프로젝트의 `.env` 같은 비밀 파일과 `~/.aws/credentials` 같은 자격증명 파일에서 비밀처럼 생긴 강한 값을 가져와 기억해 두므로, 로그에 이름 없이 처음 나와도 마스킹한다(짧거나 흔한 비밀번호는 가져오지 않는다).

### 하던 대로 일하기

- **답에는 원래 값**: 화면에 보이는 답과 파일 쓰기·고치기에는 원래 값이 돌아온다. 마스킹한 회사 도메인에만 접속하는 `ssh`·`curl` 명령에도 원래 주소를 돌려줘 서버 작업이 이어진다.
- **비밀번호는 명령에 넣지 않는다**: Claude가 비밀번호를 넣은 명령을 실행하려 하면 막는다. Claude는 보통 환경변수나 파일에서 읽는 방식으로 스스로 바꾼다.
- **캐시가 유지된다**: 같은 내용은 매 턴 똑같이 마스킹해 보내서 프롬프트 캐시가 그대로 쓰인다.

### 대시보드

무엇을 몇 번 마스킹했는지, 어떤 문장이 어떻게 마스킹되는지 로컬 대시보드(위 화면)에서 보고, 마스킹할 단어와 마스킹 예외를 바로 고친다. `trustbutmask dashboard --open`으로 연다.

### 믿고 쓸 수 있는 이유

- **실패하면 막는다**: 오류가 나거나 TrustButMask가 꺼져 있으면 요청이 실패할 뿐, 마스킹되지 않은 채 나가지 않는다. 새로 마스킹해 보내는 부분을 내보내기 직전에 한 번 더 훑어(최종 검사), 아는 값이 남아 있으면 요청을 차단한다.
- **이 컴퓨터에만 둔다**: 기억한 값은 암호화해 이 컴퓨터에만 저장하고, 키는 기본으로 OS의 키 저장소(macOS 키체인·Linux 키링 등)에 둔다([데이터는 어디에 있나](docs/security-review.md#데이터는-어디에-있나)). 업데이트 확인이나 사용 통계를 보내지 않는다.
- **읽어 볼 수 있다**: npm 의존성이 없는 Node 프로그램이고 MIT 라이선스다. `git clone`으로 설치하므로 무엇이 돌아가는지 그대로 볼 수 있다. OCR 검사기와 AI 관찰 모드(기본 꺼짐)만 예외로, 버전과 해시를 고정한 Python 패키지와 내려받은 모델을 쓴다. AI 관찰 모드는 이 컴퓨터에서 도는 탐지 모델이 보낸 글을 다시 읽는 기능이라, 글을 바깥으로 보내지 않는다(모델 출처는 [쓰는 모델](docs/model-shadow.md#쓰는-모델)).
- **측정했다**: 가짜 값을 심은 프로젝트를 실제 Claude Code 세션이 읽게 했을 때 탐지 대상 53개가 하나도 나가지 않았다. API를 부르지 않는 같은 종류의 유출 점검은 `npm test`(CI 포함)에 들어 있다. 외부에서 만든 한국어·영어·인도 언어(힌디어 등) 개인정보 말뭉치와 공개 코드의 비밀값 자료로 잰 탐지율과 놓치는 것도 공개한다([유출 측정 결과](docs/benchmark.md)).

쓰기 전에 [알려진 한계](#알려진-한계)를 먼저 본다. 팀에 들이려는 보안 담당자는 [보안 검토용 요약](docs/security-review.md)과 [팀·회사에서 쓰기](#팀회사에서-쓰기)부터.

## 설치

macOS·Linux(WSL 포함), Node 24.12 이상(25는 25.4 이상).

```sh
git clone https://github.com/openissuecloser/trustbutmask.git && cd trustbutmask
node scripts/install.mjs
```

열려 있던 Claude Code 세션을 다시 시작하면 끝이다. 세션을 시작할 때 이 줄이 보이면 된다. 설치 스크립트는 어느 폴더에서든 쓰는 `trustbutmask` 명령도 만든다(`~/.local/bin`, 명령 목록은 `trustbutmask help`).

```text
🟢 TrustButMask 보호 중: 개인정보·비밀을 마스킹해서 보냅니다 (127.0.0.1:9608)
```

- **이미지·PDF를 다룬다면** `trustbutmask inspector-setup`도 실행한다(Python 3.11 이상 또는 [uv](https://docs.astral.sh/uv/), Linux는 bubblewrap도). 파일 속 글자와 QR 코드를 읽어 마스킹할 값이 보이는 파일만 빼고 보낸다. 설치하지 않으면 이미지·PDF는 모두 빼고 보내고, 세션 시작 줄 아래에 안내가 뜬다([이미지·PDF 보내기](docs/guide.md#이미지pdf-보내기)).
- VS Code 확장은 위 줄을 보여 주지 않는다. `trustbutmask dashboard --open`으로 대시보드를 열어 확인한다([작동 확인](docs/guide.md#작동하는지-확인하기)).
- **업데이트**: `trustbutmask update`. 새 버전과 따로 할 일을 보이고, 받은 뒤 설치할 때와 같은 옵션으로 다시 설치한다. 0.8.0 이하로 설치해 이 명령이 없으면 이번 한 번은 클론한 폴더에서 `git pull` 뒤 설치 스크립트를 설치할 때와 같은 옵션·환경변수로 다시 실행한다(그때 명령이 생긴다, [업데이트](docs/operations.md#업데이트)).
- **잠깐 끊기**: 제거하지 않고 대시보드 **관리** 탭이나 `trustbutmask disconnect`로 Claude Code와 프록시의 연결을 끊는다. 새로 여는 세션부터는 요청이 프록시를 거치지 않고 보호 없이 나간다. `trustbutmask connect`로 다시 연결한다([프록시 연결 잠깐 끊기](docs/operations.md#프록시-연결-잠깐-끊기)).
- **제거**: `trustbutmask uninstall` 뒤 Claude Code 세션을 다시 시작한다. 기억한 값과 설정 파일은 남는다. 값 기억 파일·키·설정 파일까지 모두 지우려면 `uninstall --purge`로 제거한다([값 기억 파일과 키 지우기](docs/operations.md#값-기억-파일과-키-지우기)).

<details>
<summary><b>필요한 것 자세히</b></summary>

- Node 24.12 이상(25는 25.4 이상). nvm·fnm으로 설치한 것도 된다. 더 낮은 버전은 이 컴퓨터에 있는 설치 도구(nvm·fnm·Homebrew)의 설치 명령을 보이고 멈춘다. 셋 다 없으면 nodejs.org를 안내한다. Linux 배포판 패키지(apt 등)의 nodejs는 대개 너무 오래돼 쓸 수 없다. 24.12 이상이어도 정규식 수식자 버그가 고쳐지지 않은 Node(26.14 전 등)는 마스킹할 단어 정규식의 `(?i:…)`를 가끔 틀리게 처리하므로 설치 스크립트가 경고한다([설치 스크립트](docs/operations.md#설치-스크립트)).
- Linux는 키 보관에 `secret-tool`(패키지 `libsecret-tools`)이 있어야 한다. 없으면 메모리 전용으로 돌고 설치 스크립트와 세션 시작 줄이 알린다(WSL은 키링이 없으면 Windows DPAPI로 대신한다).
- 사내 LLM 게이트웨이를 이미 쓰고 있다면 그 주소를 설정의 `upstream`에 넣는다([설정](docs/configuration.md#설정-파일)). settings.json의 `ANTHROPIC_BASE_URL`이 이미 다른 주소면 설치 스크립트는 바꾸지 않고 경고만 한다. 그 주소를 `upstream`으로 옮기고 settings.json에서 뺀 뒤 설치 스크립트를 다시 실행한다.
- 설치 스크립트와 `trustbutmask update`·`connect`·`disconnect`처럼 설치를 바꾸는 명령은 sudo 없이 Claude Code를 쓰는 사용자로 실행한다. sudo로 실행하면 그 사용자의 Claude Code를 보호하지 못하므로 멈춘다([설치 스크립트](docs/operations.md#설치-스크립트)).
- 설치 스크립트는 이 폴더와 지금 쓰는 node의 절대 경로를 등록한다. 나중에 지울 폴더에 두지 않는다. 폴더를 옮겼다면 설치 스크립트를 다시 실행한다. 폴더나 그 node가 없어지면 세션 시작 줄과 `trustbutmask` 명령이 그렇다고 알린다.
- OCR 검사기는 처음 한 번 OCR 모델을 내려받는다. 실행 중인 TrustButMask는 다시 시작하지 않아도 다음 파일부터 읽는다. OCR 검사기와 AI 관찰 모드(같은 Python 환경을 쓴다)만 버전과 해시를 고정한 Python 패키지를 쓴다(OCR 검사기는 [이유와 가둔 방법](docs/binary-inspect.md#의존성-예외를-둔-이유와-가둔-방법), AI 관찰 모드는 [가둔 방법](docs/model-shadow.md#모델-프로세스)).
- 확인한 범위: macOS는 실제 기기, Linux는 CI의 실제 systemd·키링, WSL은 단위 테스트만(실험적).
- 설치 스크립트가 바꾸는 것, 옵션, 플랫폼별 차이는 [운영](docs/operations.md#설치-스크립트)에 있다.

</details>

<details>
<summary><b>설치하지 않고 잠깐 써 보기</b></summary>

```sh
npm start    # 터미널 1: TrustButMask (닫지 않는다)
# 터미널 2: 요청 토큰(TrustButMask가 처음 시작할 때 만든다)을 붙여 연결한다
ANTHROPIC_CUSTOM_HEADERS="x-trustbutmask-auth: $(cat ~/.local/state/trustbutmask/request.token)" ANTHROPIC_BASE_URL=http://127.0.0.1:9608 claude
```

- 이 방법에는 [자리표시자 잔존 검사 훅](docs/operations.md#자리표시자-잔존-검사-훅)이 없어 복원 정책이 완성되지 않는다. 계속 쓸 거라면 설치한다.
- 체험만 해도 키, 값 기억 파일, 대시보드 토큰은 만들어진다([지우는 법](docs/operations.md#값-기억-파일과-키-지우기)).

</details>

## 설치한 다음

설정은 선택이다. 아무것도 넣지 않아도 자동 탐지는 동작한다. 설정·통계·마스킹 미리보기는 대시보드(`trustbutmask dashboard --open`)에서 한다.

| 할 일 | 안내 |
|---|---|
| 코드명·고객사명·도메인 등록 | [회사 기밀 넣기](docs/guide.md#회사-기밀-넣기) |
| `.env`·자격증명 파일에서 비밀번호 가져오기 | [비밀 파일에서 비밀번호 가져오기](docs/guide.md#비밀-파일에서-비밀번호-가져오기) |
| 스크린샷·PDF를 보내야 할 때 | [이미지·PDF 보내기](docs/guide.md#이미지pdf-보내기) |
| 마스킹하지 않아도 될 값이 마스킹될 때 | [잘못 마스킹될 때](docs/guide.md#잘못-마스킹될-때) |
| 요청이 차단되거나 실패할 때 | [막혔을 때](docs/guide.md#막혔을-때) |
| 설정 파일로 관리하기 | [설정](docs/configuration.md) |

## 팀·회사에서 쓰기

- **보안 검토**: 보장하는 것과 못 하는 것, 데이터 위치, 공격 표면을 [보안 검토용 요약](docs/security-review.md) 한 장에 모았다.
- **공용 단어 목록**: 회사 코드명·고객사명·사내 도메인을 공용 파일 하나에 두고 각자 불러온다. 공용 파일은 목록만 담을 수 있어 API 주소 같은 설정을 바꾸지 못한다([팀 공용 설정](docs/configuration.md#팀-공용-설정-include)).
- **모든 PC에 적용**: 관리 설정으로 모든 PC의 Claude Code가 프록시를 거치게 하고(데스크톱 앱은 앱의 연결 설정으로 따로), `/feedback`처럼 프록시를 거치지 않는 통신을 끈다. TrustButMask는 PC마다 설치 스크립트로 띄운다([관리 설정](docs/configuration.md#프록시를-거치게-강제하기-관리-설정)).
- 도입 순서와 단계별 확인 방법은 [도입할 때 권하는 설정](docs/security-review.md#도입할-때-권하는-설정).

## 무엇을 마스킹하나

신분증·사업자 번호는 한국 형식과 미국 사회보장번호(SSN)·개인납세자번호(ITIN)·사업자번호(EIN)·여권번호·Medicare 번호(MBI), 인도 Aadhaar 번호·PAN·GSTIN·선거인증 번호·여권번호, 영국 국민보험번호(NINO)·NHS 번호·VAT 번호·운전면허번호·납세자 번호(UTR)·여권번호, 호주 납세자 번호(TFN)·사업자번호(ABN)·Medicare 번호·개인 의료 식별번호(IHI), 캐나다 사회보험번호(SIN)·사업자번호(BN)·건강카드 번호(온타리오·브리티시컬럼비아·퀘벡)·여권번호이고, 계좌번호는 한국 형식과 미국·인도·영국·호주·캐나다 계좌번호(근처 낱말이나 sort code 같은 은행 지점 번호가 있을 때), 국제 계좌번호(IBAN)를 찾는다(카드번호는 나라와 상관없음). 형식이 없는 기밀(코드명·고객사명·사람 이름·회사 도메인)은 직접 등록한다. 어떤 값이 마스킹되는지는 대시보드의 **마스킹 미리보기**로 확인한다.

<details>
<summary><b>자동으로 찾는 것 전체 목록</b></summary>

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
| | 목록에 없는 서비스 | `API_KEY=`·`client_secret:`처럼 비밀 이름 옆에 있으면 마스킹한다(위 서비스는 키 이름이 없어도 값의 모양으로 알아본다) |
| **비밀번호·인증 값** | 비밀 이름 옆의 값 | `.env`·YAML·JSON·XML·코드, Kubernetes·ECS·CloudFormation·Terraform·Postman·`aws ssm`처럼 이름과 값이 나뉜 것, CSV·마크다운 표의 비밀번호 열 |
| | 인증 헤더·URL·SQL | 인증 헤더(`Bearer`·`Basic`·`Authorization:`), 세션 쿠키, URL·`curl -u`·SQL(`CREATE USER … PASSWORD`·`IDENTIFIED BY`)·와이파이 공유 코드(`WIFI:…;P:…;;`)·`.netrc`의 비밀번호, npm `_auth`, S3·Cloud Storage 서명 URL의 서명 |
| | 키·토큰 | 개인키 블록(PEM·PGP·SSH2·PuTTY), JWT, Docker 레지스트리 로그인, 인증 앱 내보내기(Google Authenticator `otpauth-migration://`) |
| | 직접 쓴 비밀 | 한국어 비밀번호 메모(`비번: …`·`비밀번호는 …`), Claude Code 질문 창에 직접 써 넣은 비밀 |
| **신분** | | 주민등록번호, 외국인등록번호, 운전면허번호, 여권번호, 건강보험증번호, 차량 번호, 미국 사회보장번호(SSN)·개인납세자번호(ITIN)·여권번호·Medicare 번호(MBI), 인도 Aadhaar 번호·PAN·선거인증 번호·여권번호, 영국 국민보험번호(NINO)·NHS 번호·운전면허번호·납세자 번호(UTR)·여권번호, 호주 납세자 번호(TFN)·Medicare 번호·개인 의료 식별번호(IHI), 캐나다 사회보험번호(SIN)·건강카드 번호·여권번호 |
| **연락처** | 전화번호 | 국내 휴대전화·유선, `+국가번호`로 쓴 해외 번호, 미국·캐나다 번호(`(415) 555-…`·`415-555-…`), 인도 휴대전화(`mobile` 같은 낱말 근처), 영국 휴대전화(`07911 …`), 호주 휴대전화(`0412 …`), WhatsApp 채팅 링크의 번호 |
| | 이메일 | 이메일 주소(`[at]`·`[.]` 우회 표기 포함) |
| | 주소 | 시·군·구 정식 이름(`강남구`)이 붙은 국내 도로명·지번 주소와 뒤의 동·층·호 |
| **금융·사업** | | 카드번호, 계좌번호(국내, 미국, 인도, 영국, 호주, 캐나다, IBAN), 인도 UPI 결제 주소, 사업자등록번호, 통신판매업신고번호, 미국 사업자번호(EIN), 인도 GSTIN, 영국 VAT 번호, 호주 사업자번호(ABN), 캐나다 사업자번호(BN) |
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
| **이 컴퓨터** | | 사용자명(홈 폴더 경로), PC 이름, git에 적힌 이름(`user.name`) |
| **직접 등록** | | 코드명·고객사명은 **마스킹할 단어**, 회사 도메인은 **마스킹할 도메인** |

한 번 마스킹한 값은 이후 문맥 없이 혼자 나와도 마스킹한다(지원하지 않는 인코딩으로 감싸는 등 다른 모양으로 바꿔 다시 나온 것은 놓칠 수 있다). URL 인코딩·이스케이프·HTML 엔티티로 쓴 값과 터미널 색 코드가 섞인 값도 풀어서 찾는다. 유형별로 찾는 방식은 [탐지 규칙](docs/detection.md#탐지하는-것), 잡지 않는 것은 [잡지 않는 것](docs/detection.md#잡지-않는-것).

</details>

## 알려진 한계

- **형식 없는 기밀**: 사람 이름·코드명은 마스킹할 단어로 등록해야 마스킹한다. [AI 관찰 모드](docs/configuration.md#ai-관찰-모드-shadowmode)를 켜면 등록하지 않은 한글 이름(3~4음절)·조직 이름이 나간 것을 뒤늦게 알 수는 있다.
- **처음 보는 값**: 문맥 없이 처음 나온 비밀번호는 한 번은 그대로 나갈 수 있다.
- **변형된 값**: 다섯 번 이상 URL 인코딩한 값, base64를 다시 base64로 감싼 것처럼 지원하지 않는 인코딩·겹침, 쪼갠 값은 대부분 못 잡는다. base64·16진은 풀어서 글이 되는 것만 찾는다.
- **이미지·PDF**: 안의 글자만 바꿔 보내지는 못한다. 글자와 QR 코드를 읽어 마스킹할 값이 보이는 파일은 빼고 보내지만(설정하면 이미지는 그 자리만 검게 덮어 보낸다), 글자 인식이나 QR 읽기가 놓친 값은 파일째 나간다(이미지에서 약 80%, 비밀번호·키는 약 70%를 찾는다).
- **이 컴퓨터 안에서 일어나는 일**: 지키는 것은 Anthropic으로 나가는 요청뿐이다. 프롬프트 인젝션에 속은 Claude가 이 컴퓨터에서 값을 밖으로 보내는 일은 막지 못한다([보안 경계](docs/how-it-works.md#보안-경계)).
- **프록시를 거치지 않는 통신**: `/feedback`·Remote Control·claude.ai 커넥터 등은 설치 옵션 `--harden`으로 끈다. Bedrock·Vertex AI·Foundry 같은 클라우드 제공자를 거치는 설정은 요청 전체가 프록시를 거치지 않는다. `~/.claude/settings.json`에 Claude Code가 거부하는 값이 있어 파일이 통째로 적용되지 않을 때와, 셸이나 settings.json의 `env`에 `HTTPS_PROXY` 같은 프록시 환경변수가 있고 `NO_PROXY`가 `127.0.0.1`을 빼 주지 않을 때, 클론한 저장소의 `.claude/settings.json`이 이 주소나 프록시 환경변수를 바꿀 때도 거치지 않는다. Claude 데스크톱 앱의 Code 탭은 앱에서 Gateway로 연결해야 거친다(관리 설정으로 주소를 고정해도 따르지 않는다).

전체 목록은 [동작 방식](docs/how-it-works.md#알려진-한계)에 있다.

## 자주 묻는 질문

<details>
<summary><b>마스킹한 채로 보내면 Claude의 답이 나빠지지 않나?</b></summary>

같은 값은 늘 같은 자리표시자로 바뀌고 system 프롬프트 끝에 "자리표시자를 원래 값처럼 그대로 쓰라"는 안내문이 붙는다. 그래서 Claude는 값이 어디서 와서 어디에 쓰이는지 따라가며 코드를 고치고 명령을 짠다. 값 자체를 읽어야 하는 일(비밀번호가 맞는지, 키가 어느 계정 것인지 맞히기)은 할 수 없다.

</details>

<details>
<summary><b>AI 모델로 찾나?</b></summary>

마스킹하는 데는 쓰지 않는다. 마스킹할 값은 규칙과 사전으로 찾아서, 같은 글에서는 늘 같은 값을 찾는다. 모델은 낱말을 이름으로 잘못 보는 일이 많아 바로 마스킹하는 데 쓰기에는 정확하지 않다([측정](docs/pii-models.md)).

값을 찾는 데 모델을 쓰는 것은 **AI 관찰 모드**(기본 꺼짐)뿐이다(OCR 검사의 글자 인식 모델은 글자를 읽기만 하고, 읽은 글에서 값을 찾는 것은 규칙과 사전이다). AI 관찰 모드는 요청을 보낸 뒤 보낸 글을 이 컴퓨터에서 도는 모델이 읽어 **놓친 값 후보**를 대시보드에 보이고, 사용자가 고른 값만 다음 요청부터 마스킹한다. 이름·주소·조직은 [veil-pii-ko-small-3](https://huggingface.co/kakao1513/veil-pii-ko-small-3), 비밀값·내부 번호는 [Horizon pii-redactor-small](https://huggingface.co/Horizon-Labs/pii-redactor-small)이 찾는다(둘 다 Apache-2.0). 출처와 크기는 [쓰는 모델](docs/model-shadow.md#쓰는-모델), 켜는 법은 [설정](docs/configuration.md#ai-관찰-모드-shadowmode).

</details>

<details>
<summary><b>느려지거나 비용이 늘지 않나?</b></summary>

마스킹과 복원은 이 컴퓨터 안에서만 하고 다른 곳에 묻지 않는다. 요청마다 system 끝에 고정 안내문이 붙어 입력 토큰이 수백 개 늘지만 매번 같은 글이라 프롬프트 캐시에 함께 실린다. 같은 내용은 매 턴 똑같이 마스킹해 보내므로 캐시가 그대로 쓰이고, TrustButMask를 다시 시작하거나 설정 저장·잊기를 한 직후에만 그 사이 마스킹이 달라진 부분부터 캐시가 깨질 수 있다. OCR 검사기를 설치해 이미지·PDF를 보내면 파일마다 글자를 읽는 시간이 더 든다.

</details>

<details>
<summary><b>Claude가 파일을 쓰거나 명령을 실행할 때 자리표시자가 들어가지 않나?</b></summary>

파일 쓰기·고치기처럼 이 컴퓨터 안에서 끝나는 도구에는 원래 값을 돌려준다. 명령·파일 읽기에는 비밀번호·키를 돌려주지 않는다. 외부로 접속하는 명령은 마스킹한 호스트에만 접속할 때 그 호스트(회사 도메인·IP)만 돌려주고, 그 밖의 외부 전송(`gh`·`aws`·`git push` 등)·웹·MCP 도구에는 돌려주지 않는다. 되돌리지 못한 자리표시자가 든 도구 실행은 훅이 막는다. 범위는 [복원 정책](docs/how-it-works.md#복원-정책)에 있다.

</details>

<details>
<summary><b>평범한 값이 마스킹돼서 일이 안 된다면?</b></summary>

대시보드에서 그 값을 **마스킹 예외**에 넣으면 바로 풀린다([잘못 마스킹될 때](docs/guide.md#잘못-마스킹될-때)). 규칙을 고쳐야 할 모양이면 이슈 양식 **오탐**으로 알린다. 코드를 몰라도 된다.

</details>

<details>
<summary><b>업데이트는 어떻게 하나?</b></summary>

`trustbutmask update`를 실행한다. 새 버전과 버전마다 따로 할 일([CHANGELOG](CHANGELOG.md)의 **할 일**)을 보인 뒤, 받은 코드로 설치할 때와 같은 옵션·환경변수를 붙여 설치 스크립트를 다시 실행한다. 0.8.0 이하로 설치해 `trustbutmask` 명령이 없으면 이번 한 번은 직접 한다(`git pull` 뒤 설치 스크립트를 설치할 때와 같은 옵션·환경변수로 다시 실행하면 명령이 생긴다). 멈추는 경우와 직접 하는 법은 [업데이트](docs/operations.md#업데이트)에 있다.

</details>

## 문서

| 문서 | 내용 |
|---|---|
| [사용 설명서](docs/guide.md) | 설치한 뒤 할 일과 막혔을 때 |
| [설정](docs/configuration.md) | 설정 키, 팀 공용 설정, 파일에서 가져오기, 환경변수 |
| [탐지 규칙](docs/detection.md) | 무엇을 어떻게 찾는지 |
| [운영](docs/operations.md) | 다시 시작·멈추기, 프록시 연결 잠깐 끊기, 업데이트, 훅, 대시보드, 값 잊기, 값 기억 파일 지우기 |
| [동작 방식](docs/how-it-works.md) | 처리 흐름, 복원 정책, 알려진 한계 |
| [보안 검토용 요약](docs/security-review.md) | 보장하는 것과 못 하는 것, 데이터 위치, 공격 표면 |
| [유출 측정 결과](docs/benchmark.md) | 유출 점검과 외부 자료로 잰 탐지율·오탐, 놓치는 것 |
| [측정](docs/measurement.md) | 유출 점검(`verify`·`leak-test`) 방법과 판정 기준 |

개발자용 문서(구조, 글자 인식 엔진 선택, 이름·주소 탐지 모델 평가)까지 모은 목록은 [docs/](docs/README.md)에 있다. 영어 문서는 [README](README.md)와 [사용 설명서](docs/en/guide.md)다.

## 개발과 기여

이슈와 PR 모두 환영한다. 설치할 패키지도 빌드 단계도 없어서 Node 24.12 이상(25는 25.4 이상)만 있으면 클론하자마자 테스트가 돈다. 타입 검사는 타입 검사기를 따로 받아 돌린다([CONTRIBUTING](CONTRIBUTING.md#pr-전-확인)).

```sh
git clone https://github.com/openissuecloser/trustbutmask.git && cd trustbutmask
npm test
```

- **평범한 값이 잘못 마스킹된다면**: 이슈 양식 **오탐**으로 알린다. 코드를 몰라도 된다.
- **마스킹해야 할 값이 그대로 나간다면**: 공개 이슈 말고 [SECURITY.md](SECURITY.md)의 비공개 신고로 알린다.
- **코드를 고친다면**: [CONTRIBUTING.md](CONTRIBUTING.md)에 탐지 규칙을 고칠 때의 기준과 PR 전에 돌릴 점검이 있다.

## 라이선스

[MIT](LICENSE)
