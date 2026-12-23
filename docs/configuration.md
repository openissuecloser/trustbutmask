# 설정

설정 파일(`~/.config/trustbutmask/config.json`)의 키와 환경변수를 정리한다. 설치와 빠른 시작은 [README](../README.ko.md)를 본다.

## 흔한 작업

| 하려는 일 | 키 |
|---|---|
| 사람 이름·코드명·고객사명 마스킹하기 | [`dictionary`](#dictionary) |
| 회사 도메인 마스킹하기 | [`domains`](#domains) |
| 잘못 마스킹된 값(오탐) 빼기 | [`allow`](#allow) |
| Claude가 비밀번호처럼 한 유형의 값을 직접 읽어야 하는 작업 | [`skipKinds`](#보호할-유형-skipkinds) |
| 팀이 같은 목록 쓰기 | [`include`](#팀-공용-설정-include) |
| 문맥 없이 나오는 비밀을 파일에서 가져오기 | [`learnProjects`·`learnCredentials`·`learn`](#파일에서-가져오기-learn) |
| 이미지·PDF를 보낼지, 어떻게 검사할지 | [이미지·PDF 키](#이미지pdf) |
| 사내 LLM 게이트웨이를 거치기 | [`upstream`](#upstream) |

## 설정 파일

보통은 대시보드에서 고친다(아래 [대시보드에서 고치기](#대시보드에서-고치기)). 위치는 `TRUSTBUTMASK_CONFIG`로 바꿀 수 있다. 직접 쓰려면 TrustButMask 폴더에서 예시 [config.example.json](../config.example.json)을 복사한다.

```sh
mkdir -p ~/.config/trustbutmask && cp config.example.json ~/.config/trustbutmask/config.json
```

예시 항목(`홍길동`, 예시 도메인 등)은 그대로 두면 실제로 마스킹하므로 모두 빼고 회사 값으로 바꾼다. 고친 뒤에는 TrustButMask를 다시 시작하거나 대시보드 개요 경고의 **파일 내용 적용**을 누른다.

```json
{
  "port": 9608,
  "dictionary": ["Project Falcon", "홍길동"],
  "domains": ["acme-internal.example.com"],
  "allow": ["public@company.example.com"]
}
```

### 키 한눈에 보기

| 키 | 기본값 | 대시보드에서 고침 | 뜻 |
|---|---|---|---|
| `dictionary` | 없음 | 예 | 마스킹할 단어 |
| `domains` | 없음 | 예 | 마스킹할 도메인 |
| `allow` | 없음(따로 넣지 않아도 빼는 값은 [아래](#allow)) | 예 | 마스킹 예외 |
| `skipKinds` | 없음(모두 보호) | 예 | 보호하지 않는 유형 |
| `allowBinary` | OCR 검사가 켜져 있으면 `true`, 아니면 `false` | 예(OCR 검사기를 설치했을 때만 켬) | 이미지·PDF를 보낼지 |
| `inspectBinary` | `"strip"` | `"strip"`과 `"redact"` 사이만 예(그 밖은 바꾸면 재시작) | OCR 검사(이미지·PDF 속 글자) |
| `inspectFail` | `"block"` | 아니요(바꾸면 재시작) | 글자를 읽지 못한 파일 처리 |
| `binaryCleanFail` | `"send"` | 아니요 | 메타데이터를 정리하지 못한 파일 처리 |
| `learnProjects` | `false` | 예 | 프로젝트마다 `.env` 같은 비밀 파일에서 가져오기 |
| `learnCredentials` | `false` | 예 | 잘 알려진 자격증명 파일에서 가져오기 |
| `learn` | 없음 | 아니요 | 그 밖에 가져올 비밀 파일 경로 |
| `include` | 없음 | 아니요 | 팀 공용 설정 파일 경로 |
| `shadowMode` | `false` | 예(탐지 모델을 설치했을 때만 켬) | AI 관찰 모드: 놓친 값 찾기 |
| `port` | `9608` | 보기만 | TrustButMask가 여는 포트 |
| `upstream` | `https://api.anthropic.com` | 보기만 | 요청을 넘길 주소 |
| `requireRequestToken` | `true` | 아니요(바꾸면 재시작) | 요청 토큰이 없는 요청을 차단할지 |

`learn*`은 [파일에서 가져오기](#파일에서-가져오기-learn), `include`는 [팀 공용 설정](#팀-공용-설정-include)에 자세히 있다.

### `dictionary`

마스킹할 단어. 자동으로 못 찾는 기밀(코드명, 고객사명, 사람 이름)을 넣는다.

- 대소문자와 한글 자모 분리(NFD) 형태에 상관없이 마스킹한다(`ACME_URL`, `src/acme/`). 표기마다 다른 자리표시자로 마스킹해 원래 표기 그대로 복원된다.
- 너무 짧거나 흔한 단어는 일반 문장까지 마스킹되니 피한다. 1글자 항목은 무시한다.
- 한 낱말 항목은 다른 낱말 안에서도 마스킹한다(`zentrox_api`·`ZentroxClient`).
- 여러 낱말 항목은 코드에서 쓰는 모양도 마스킹한다. 낱말 사이가 `_`·`-`·`.`·`+`(URL 쿼리의 공백)·공백인 것과 붙여 쓴 것이다(`Zentrox Labs` → `zentrox_labs`·`Zentrox.Labs`·`Zentrox+Labs`·`ZentroxLabs`).
  - 붙여 쓴 모양은 홀로 선 낱말일 때만 마스킹한다. 그래서 `New York`은 `newyorker` 안에서 걸리지 않는다. 다만 붙이면 흔한 낱말이 되는 항목은 그 낱말이 혼자 쓰인 곳도 마스킹한다(`In Sight` → `insight`).
  - 낱말 순서가 다르면 잡지 않고 한 글자 낱말이 든 항목(`A Team`)은 넓히지 않는다.
- `domains`에도 있는 값은 도메인으로 마스킹한다(네트워크 명령에서 신뢰 호스트로 복원되도록).
- 정규식 항목: `{ "pattern": "CUST-\\d{6}", "regex": true }`. 회원번호·주문번호·티켓 ID처럼 형식만 정해진 ID용이다. 자리표시자의 유형은 `DICT`다.
  - 쓴 그대로 대소문자를 구분한다. 무시하려면 `(?i:cust)-\\d{6}`처럼 쓴다.
  - 정규식 수식자 버그가 고쳐지지 않은 Node(26.14 전 등)는 `(?i:…)`의 대소문자 처리를 가끔 틀려 그 항목이 값을 놓칠 수 있다. 안에 `|`나 반복이 있으면(`(?i:cust|cli)`, `(?i:custs?)`) 특히 그렇고, TrustButMask가 오래 돌수록 잘 생긴다([nodejs/node#66277](https://github.com/nodejs/node/issues/66277)). 그런 Node에서는 설치 스크립트가 경고하고, TrustButMask는 시작할 때 로그에 남긴다. Node를 올리는 것이 확실하고, 올리기 전에는 대안마다 따로 쓰고 반복은 그룹 밖에 두면(`(?:(?i:cust)|(?i:cli))-\\d{6}`) 위험이 줄어든다.
  - 너무 넓은 패턴(`\\d+`)은 모든 숫자를 마스킹한다.
  - 글이 길어질수록 시간이 길이보다 훨씬 빨리 느는 패턴이 있으면 TrustButMask가 시작하지 않고 대시보드 저장도 거부된다. 요청의 새 문자열마다 글의 모든 위치에서 찾으므로, 이런 패턴 하나가 긴 글 하나에 TrustButMask를 몇 시간 넘게 멈출 수 있어서다. 반복 안의 반복(`(a+)+b`), 앞에 고정 글자 없이 끝이 없는 반복 뒤에 글자가 오는 것(`\\w+-test`, `.*-dev`, `[\\w.+-]+@corp\\.example`)이 그렇다. `\\w{1,64}-test`처럼 길이 상한을 두거나, `test-\\w+`처럼 고정 글자를, `\\b\\w+-test`·`(?<![\\w.+-])[\\w.+-]+@corp\\.example`처럼 시작 경계를 앞에 두면 된다. 이메일·호스트 이름은 [`domains`](#domains)에 넣는 방법도 있다.
  - 이 검사는 늘어나는 비율로 판정하므로 놓치는 패턴이 있다. 그래서 탐지에는 시간 상한도 둔다. 요청 하나에서 값을 찾는 데 2초에 글 1만 자마다 50ms를 더한 시간(1.6MB 요청이면 10초, 아무리 커도 30초)을 넘기면 그 요청을 차단하고, 그때 돌던 항목이 오래 걸렸으면 오류 문구에 몇 번째 항목인지 적는다(패턴과 글은 적지 않는다). 그 패턴을 고치기 전까지 그 패턴이 느려지는 글이 든 요청은 매번 상한만큼 기다린 뒤 차단된다. 대시보드의 **마스킹하지 않기**도 같은 이유로 거부될 수 있다. 설정 저장은 거부하지 않으므로 그 항목은 대시보드에서 빼면 된다. 이때 판정이 끊긴 기억한 값은 잊지 않고 계속 마스킹하며 저장 결과에 경고가 뜬다.
  - 값 바깥 앞뒤를 보는 패턴(`(?<=ID:)\\d+`)은 기억한 값만 보고는 그 패턴이 찾은 값인지 알 수 없다. 그래서 설정 탭에 `아직 안 나옴` 표시가 붙지 않는다. 값 안쪽만 보는 것(`(?!test)\\w+`)은 제대로 판정하고, 앞뒤 보기를 다른 대안과 섞은 것(`(?<=ID:)\\d+|CUST-\\d+`)은 다른 대안이 찾은 것으로만 판정한다.
  - 잘못된 정규식, `regex`가 `true`/`false`가 아닌 항목, `pattern`·`regex` 밖의 키(`comment` 등)가 있는 항목이면 TrustButMask가 시작하지 않는다.
- 기본으로 잡지 않는 플랫폼의 계정 주소(GitHub·GitLab 등)를 마스킹하려면:
  - 권장: 마스킹할 조직·사용자만 호스트째 맞춘다. `{ "pattern": "github\\.com/(?:my-org|my-user)\\b", "regex": true }`
  - 이유: 걸린 값은 어디에 나와도 마스킹한다. 아이디만 맞추면(`(?<=github\\.com/)…`) 같은 이름의 패키지·폴더 이름까지 마스킹한다([메신저·SNS 계정](detection.md#탐지하는-것)을 호스트째 기억하는 것과 같은 이유). 모든 계정을 맞추면(`github\\.com/[A-Za-z0-9-]{1,39}`) 의존성 저장소 주소(`github.com/nodejs/…`)까지 마스킹해 기억한다.

### `domains`

마스킹할 도메인. 대소문자 무관하게 마스킹하고, 하위 도메인이 붙은 호스트(`admin.acme-internal.example.com`)는 하위 도메인까지 호스트째 자리표시자 하나로 마스킹한다. 흔하지 않은 하위 도메인 이름 하나만 보여도 인증서 공개 기록에서 그 이름으로 원래 도메인을 찾을 수 있어서다. 그래서 호스트마다 자리표시자가 달라, Claude는 두 호스트가 같은 도메인 아래에 있는지 알지 못한다. 하위 도메인 이름은 보여도 되는 호스트(`www.…`)는 그 호스트를 `allow`에 넣으면(대시보드의 **마스킹하지 않기**도 같다) 하위 도메인 이름만 그대로 보내고 도메인 부분은 계속 마스킹한다. 하위 도메인 이름을 놓치는 모양은 [잡지 않는 것](detection.md#잡지-않는-것)에 있다. 도메인 앞뒤의 경계는 보지 않으므로 `notacme-internal.example.com`처럼 그 문자열을 포함하는 다른 도메인도 그 부분이 마스킹된다(복원되므로 결과는 같다).

- 한글 도메인(`회사.example.com`)도 넣을 수 있다. 한글 표기와 `xn--` 표기를 둘 다 마스킹하고, 각각 다른 자리표시자로 기억해 쓴 그대로 복원한다(자모가 분리된 NFD 표기도 마스킹한다). 어느 쪽 표기로 넣어도 같다.
- 점을 다르게 쓴 모양도 마스킹한다: 보고서·메일의 우회 표기(`acme-internal[.]example[.]com`, `(dot)`, ` dot `), 점으로 쓰이는 유니코드 글자(`。`), 파일·리소스 이름의 `_`·`-`(`STAR_acme-internal_example_com.crt`). `-`·`_` 모양은 코드 이름 속에서도 마스킹한다: GitHub 조직(`github.com:acme-internal-example-com/app`), npm 스코프, 환경변수(`ACME_INTERNAL_EXAMPLE_COM_TOKEN`). 그래서 이런 이름이 든 `git clone`·`ssh`는 신뢰 호스트에만 접속하는 명령으로 보지 않아, 자리표시자를 복원하지 않고 훅이 막는다. 역순 표기(`com.example.app` 같은 앱 패키지 이름)는 잡지 않는다.

### `allow`

마스킹 예외(오탐을 빼는 값).

- 이 컴퓨터의 사용자명·PC 이름과 git에 적힌 이름을 마스킹하지 않으려면 여기에 넣는다. 보이는 모양 하나만 넣어도 그 이름의 다른 모양(`.local`·소문자, 사용자명이면 홈 폴더 이름)까지 뺀다([탐지 규칙](detection.md#탐지하는-것)).
- 이메일은 보통 주소를 넣으면 그 주소의 우회 표기(`[at]`·`[.]`)도 마스킹하지 않는다(정규식 항목도 보통 표기로 되돌려 맞춘다).
- 값 단위라서, 허용한 이메일이라도 그 도메인이 `domains`에 있으면 도메인 부분은 마스킹된다(`support@⟦DOMAIN_1⟧`).
- 메신저·SNS 계정과 낱말일 수 있는 링크 코드는 호스트째(`x.com/vitejs`) 기억하지만, 아이디·코드만(`vitejs`) 넣어도 뺀다. 회사 공식 계정이나 공개 영상처럼 마스킹할 필요가 없는 것에 쓴다. 호스트째 넣으면 그 주소만 빼므로 `twitter.com/vitejs`는 계속 마스킹한다.
- 숫자 묶음으로 쓴 번호(9자리 이상, 묶음 사이에 `-`·`.`·공백. IPv4 주소는 빼고)는 구분자와 상관없이 같은 번호로 본다: `110-123-456789`를 넣으면 `110123456789`·`110 123 456789`도 마스킹하지 않고, 이미 기억한 그런 모양도 잊는다.
- 인코딩된 모양(`%40`, `&#64;` 등)에만 맞는 항목이면, 풀어 쓴 값은 계속 마스킹해도 그 인코딩된 모양은 그대로 보낸다([인코딩된 값](detection.md#인코딩된-값)).
- 이미 기억한 값을 넣으면 그 값도 잊는다. 대시보드에서 저장할 때와 TrustButMask가 시작할 때 한다(파일을 직접 고쳤다면 재시작이나 대시보드 개요 경고의 **파일 내용 적용**). 그 값만 잊고 다른 자리표시자 번호는 그대로다([값 잊기](operations.md#값-잊기)).
- 정규식 항목: `{ "pattern": "qa\\d+@corp\\.example\\.com", "regex": true }`. 탐지된 값 **전체**가 패턴과 맞을 때만 예외로 둔다(`test`라는 패턴이 `test`를 포함한 비밀번호·키까지 빼 주지 않도록). 값만 놓고 검사하므로 앞뒤 보기는 값 안쪽만 본다. `(?!qa-admin)qa[\\w-]+@corp\\.example\\.com`(이 접두어만 빼고 허용)은 쓸 수 있고 값 바깥 글을 보는 `(?<=ID:)\\d+`는 어떤 값과도 맞지 않는다(시작할 때 경고). 값 처음부터 한 번만 맞춰 보므로 `\\w+-test`도 쓸 수 있지만, 반복 안의 반복(`([a-z0-9]+_?)+test`)은 기억한 값마다 돌다 시작이 멈출 수 있어 TrustButMask가 시작하지 않는다. 그 검사가 놓친 항목이 요청의 시간 상한(위 `dictionary` 정규식 항목)을 다 쓰면 그 요청은 차단하고, 시작할 때처럼 요청 밖에서 값 하나에 0.5초를 넘기면 그 값은 예외로 두지 않는다. 어느 쪽이든 그 뒤로 그 항목은 건너뛰고(그 예외에 해당하는 값도 마스킹한다) 로그에 몇 번째 항목인지 한 번 남긴다. 설정을 저장하거나 다시 시작하면 다시 쓴다.
- 여러 유형의 값에 한꺼번에 맞는 정규식 항목은 TrustButMask가 시작하지 않고 대시보드에서도 저장되지 않는다. 그런 항목이 있으면 그 값들을 마스킹하지 않을 뿐 아니라, 시작하거나 저장할 때 이미 기억한 값까지 잊고 항목을 빼도 돌아오지 않기 때문이다. 판정은 탐지 규칙이 모양으로 찾는 유형마다 그 규칙이 잡는 가짜 값(주민번호·카드번호·전화번호·IP 주소·이메일, 서비스별 키 형식 등)에 돌려 본다. 빈 값에도 맞거나(`.*`, `(dev)?`) 세 가지 이상의 유형이나 키 형식에 맞으면(`.+`, `\\w+`, `\\d+`, `[A-Za-z0-9]{20,}`, 길이 없는 `[0-9a-f]+`) 몇 번째 항목인지와 맞는 유형·키 형식을 알린다(패턴은 싣지 않는다). 한 유형이나 한 서비스의 키만 일부러 빼는 것(`[^@]+@[^@]+`로 이메일 전부)과 모양 하나만 맞는 것(`[0-9a-f]{40}`, `test-.*`)은 된다. 실수를 막는 검사라서 가짜 값만 피하게 쓴 정규식은 막지 못한다.
- 따로 넣지 않아도 마스킹하지 않는 이메일: `example.com`·`.org`·`.net`, `.test`·`.invalid`·`.example` 도메인, `git@github.com`, `git@gitlab.com`, `noreply@anthropic.com`. GitHub noreply 주소(`숫자ID+사용자명@users.noreply.github.com`)는 계정을 가리키므로 마스킹한다. 마스킹된 주소는 `git push`·`gh`처럼 제3자에게 보내는 명령에 복원되지 않아 훅이 막는다. 마스킹할 필요가 없으면 그 주소를 넣거나 `{ "pattern": "[^@]+@users\\.noreply\\.github\\.com", "regex": true }`로 전부 뺀다.
- 따로 넣지 않아도 마스킹하지 않는 IP: 잘 알려진 공개 DNS(Google, Cloudflare, Quad9, OpenDNS의 IPv4·IPv6 주소). 정확히 그 주소일 때만 빼고, 0을 덧붙인 표기 등은 마스킹한다. `dictionary`에 넣으면 마스킹한다.
  - 마스킹하지 않은 공개 DNS 주소는 신뢰 호스트가 아니라서, 그 주소가 든 네트워크 명령(`dig @<공개 DNS> <마스킹할 도메인>`)에서는 마스킹할 도메인을 복원하지 않는다. 그 도메인 이름을 외부 리졸버에 묻지 않게 하려는 것이다([복원 정책](how-it-works.md#복원-정책)). 주소가 마스킹되는 리졸버(사설 IP 등. 루프백 `127.0.0.1`은 안 된다)를 쓰거나 `@`를 빼면 된다.

### 보호할 유형 (skipKinds)

대시보드 **설정** 탭의 **보호할 유형**에서 유형마다 스위치로 보호를 끄고 켠다. 기본은 모두 켜져 있고, 끈 유형은 설정 파일에 `"skipKinds": ["SECRET"]`처럼 저장된다. 끌 때 확인 창이 나오고, 바로 적용되어 다시 시작하지 않아도 된다.

- 끈 유형의 값은 실제 값으로 Anthropic에 보낸다. 그 값이 보이는 이미지·PDF도 빼지 않고, 그 값 때문에 요청을 차단하지도 않는다. Claude가 그 값을 직접 읽어야 하는 작업(비밀번호 목록 점검처럼 값마다 마스킹 예외를 넣기 어려운 일)에만 끄고, 끝나면 다시 켠다. [프록시 연결 끊기](operations.md#프록시-연결-잠깐-끊기)와 달리 다른 유형은 계속 보호한다.
- 끌 수 있는 유형과 설정 파일의 이름: 비밀번호·키 `SECRET`(API 키·토큰·쿠키·개인 키·시드 문구·접속 문자열의 비밀번호 포함), 주민번호 `RRN`, 운전면허번호 `DRIVER_LICENSE`, 여권번호 `PASSPORT`, 건강보험증번호 `HEALTH_INS`, 계좌번호 `BANK_ACCOUNT`, 카드번호 `CARD`, 사업자번호 `BRN`, 통신판매업 신고번호 `ECOM_REG`, 미국 사회보장번호 `SSN`, 미국 개인납세자번호 `ITIN`, 미국 사업자번호 `EIN`, Medicare 번호 `MBI`, 전화번호 `PHONE`, 이메일 `EMAIL`, 주소 `ADDRESS`, 차량 번호 `PLATE`, IP 주소 `IP`(사설·공인 함께), MAC 주소 `MAC`, AWS 계정 `AWS_ACCOUNT`, 지갑 주소 `WALLET`(주소만. 지갑의 개인 키·시드 문구는 비밀번호·키), 메신저·SNS 계정 `HANDLE`, 링크 ID `LINK_ID`. 다른 이름을 넣으면 TrustButMask가 시작하지 않는다.
- 끌 수 없는 것: 마스킹할 단어·도메인(목록에서 뺀다), AI 관찰 모드에서 마스킹한 사람 이름·조직 이름·내부 번호(값마다 잊는다), 이 컴퓨터의 사용자명·PC 이름(마스킹 예외에 넣는다), 자리표시자처럼 쓴 글자.
- 끈 유형의 값이라도 값 전체가 마스킹할 단어·도메인에 맞으면 계속 마스킹한다. 마스킹 예외가 가장 앞서고, 그다음이 마스킹할 단어·도메인, 그다음이 보호할 유형이다.
- 한 값이 여러 유형으로 보이면 켠 유형이 하나라도 있는 동안 마스킹한다. 비밀번호·키를 꺼도 비밀번호 자리에 쓴 전화번호나 하이픈으로 쓴 미국 SSN·ITIN은 그 유형 때문에 계속 마스킹하고, 전에 비밀번호로 기억한 값이 전화번호로 다시 보이면 그때부터 둘 다로 친다.
- 인코딩된 값(base64·16진 등)의 자리표시자는 늘 비밀번호·키지만, 끄고 켜는 것은 풀었을 때 든 값의 유형을 따른다. 이메일을 base64로 쓴 것은 이메일을 끄면 실제 값으로 보내고, 비밀번호·키만 끄면 계속 마스킹한다. 이 기능이 생기기 전에 기억한 인코딩된 값은 무엇이 들었는지 몰라, 다시 보여 풀어 읽기 전까지는 비밀번호·키로만 치고 그 뒤로는 비밀번호·키와 든 값의 유형을 둘 다 꺼야 보낸다. 반대로 끈 유형의 값 안에 켠 유형의 값이 있으면(이메일이 든 JWT) 그 부분은 마스킹한다.
- 끄면 진행 중인 대화에서 앞서 마스킹한 그 유형의 값도 다음 요청부터 실제 값으로 다시 나간다. 설정을 저장하면 다음 요청 한 번은 프롬프트 캐시를 다시 만든다. 기억한 값은 잊지 않으므로 다시 켜면 다시 마스킹한다. 끈 동안 처음 본 값은 기억하지 않아서, 다시 켜면 탐지 규칙이 다시 찾는 자리에서만 마스킹한다(문맥 없이 다시 나오면 그대로 나간다).
- 끈 동안 실제 값으로 보낸 비밀번호·키는 **노출된 비밀** 목록에 오르지 않는다. AI 관찰 모드는 끈 유형의 후보(주소, 비밀번호·키)를 목록에서 빼고, **마스킹하기**로 옮기지 않는다.
- 끈 유형이 있는 동안 대시보드 개요에 경고가, 맨 위 상태에 **보호 중 · 일부 유형 제외**가, Claude Code 세션을 시작할 때 상태 줄에 끈 유형이 보인다. 진단 요약에도 이름이 들어간다. 팀 공용 파일([`include`](#팀-공용-설정-include))에는 넣을 수 없다.

### 이미지·PDF

이미지·PDF(base64)는 안의 글자만 바꿔 보낼 수 없다. 그래서 보낼 때는 안의 글자를 읽어 마스킹할 값이 보이는 파일을 빼거나 요청을 차단하고(이미지는 값이 든 자리를 검게 덮어 보낼 수도 있다), 보내는 파일의 메타데이터는 정리한다([메타데이터 정리](how-it-works.md#이미지pdf-메타데이터-정리)). 쓰는 흐름은 [이미지·PDF 보내기](guide.md#이미지pdf-보내기), 놓치는 정도는 [알려진 한계](how-it-works.md#이미지pdf), 글자 인식 엔진은 [엔진 선택 기록](binary-inspect.md)에 있다.

`allowBinary`를 빼 두면 `inspectBinary`에 따라 정해진다.

| `inspectBinary` | `allowBinary` 기본값 |
|---|---|
| `"strip"`(기본), `"block"`, `"redact"` | `true`(검사하고 보낸다) |
| `"off"` | `false`(이미지·PDF가 든 요청을 차단한다) |

검사 없이 보내는 것은 `"inspectBinary": "off"`와 `"allowBinary": true`를 둘 다 적었을 때뿐이다.

- `allowBinary`: 이미지·PDF를 보낼지. `false`면 이미지·PDF가 든 요청을 차단한다. 대시보드에서는 OCR 검사기가 파일을 읽을 수 있을 때만 보내는 쪽으로 바꿀 수 있다. 설치하지 않았거나 `inspectBinary`가 `"off"`면 그 선택지가 흐려지고 아래에 설치 방법이 나온다(보내지 않기로 바꾸는 것은 언제나 된다).
- `inspectBinary`: 이미지·PDF 속 글자와 QR 코드 내용을 읽어 탐지기와 기억한 값에 비춰 본다. `"strip"`과 `"redact"` 사이는 대시보드 **설정** 탭의 **이미지·PDF**에서 고르면 다시 시작하지 않고 다음 요청부터 바뀐다. `"off"`·`"block"`으로 바꾸거나 거기서 되돌릴 때는 시작할 때만 읽으므로 TrustButMask를 다시 시작한다.
  - `"strip"`(기본): 마스킹할 값이 보인 파일만 빼고 보낸다. 빠진 자리에는 모델에게 뺐다고 알리는 영어 안내 글이 들어가고 대화는 그대로 이어진다. 그 파일이 대화에 남아 있는 동안 매 턴 같은 안내로 바뀌어 나간다(Claude Code 화면의 대화에는 이미지가 그대로 남는다).
  - `"block"`: 그 요청 전체를 차단하고 Claude Code에 찾은 값의 유형만 알린다. 그 파일이 대화에 남아 있는 동안 다음 요청도 차단된다.
  - `"redact"`: 마스킹할 값이 보인 이미지는 값이 든 글자 칸만 검게 덮은 PNG로 보내고, 그 뒤에 모델에게 덮었다고 알리는 영어 안내 글을 붙인다. 글자 인식이 놓친 값은 덮이지 않고 그대로 나가므로 기본값이 아니다. 덮을 수 없으면 `"strip"`처럼 그 파일을 뺀다. PDF, 값의 자리를 모를 때(돌려 읽은 글, EXIF 회전 정보가 있는 사진, QR 코드에 든 값), 덮은 PNG가 API의 이미지 한 장 상한(base64 1,000만 자)을 넘을 때, 덮기에 실패했을 때가 그렇다. 이번 요청의 글에서 처음 알게 된 값 때문에 덮을 칸이 달라졌을 때는 그 요청에서만 빼고 다음 요청부터 덮는다. 다만 그 이미지가 앞서 나간 적이 있고 새 값이 그때 덮지 않은 자리에 있었다면 그 값은 이미 나갔으므로, 그 값을 기억하는 동안 이미지를 빼고 모델에게 한 번 나갔다고 알린다. 측정과 결정은 [값만 덮어 보내기](binary-inspect.md#값만-덮어-보내기)에 있다.
  - `"off"`: 읽지 않고 보낸다.
  - 글자는 별도 Python 프로세스가 읽으므로 먼저 `trustbutmask inspector-setup`(명령이 없으면 TrustButMask 폴더에서 `npm run inspector-setup`)으로 설치한다. 설치하지 않으면 이미지·PDF는 모두 읽지 못한 파일이 된다(`inspectFail`).
  - `"redact"`로 덮는 이미지 말고는 파일 안의 글자를 바꾸지 않는다(감지만). 오탐이면 그 값을 `allow`에 넣는다(이미지·PDF 속 글자도 같은 탐지기를 거친다).
  - 기억한 값에는 이 컴퓨터의 사용자명·PC 이름도 있어서, 터미널 프롬프트가 보이는 스크린샷은 빠진다(`"block"`이면 요청이 차단되고, `"redact"`면 그 이름이 든 칸을 덮어 보낸다).
- `inspectFail`: 글자를 읽지 못한 파일을 어떻게 다룰지.
  - `"block"`(기본): 마스킹할 값이 보인 파일과 똑같이 다룬다. `inspectBinary`가 `"strip"`·`"redact"`이면 빼고 보내고(읽지 못한 글은 덮을 자리도 모른다), `"block"`이면 차단한다.
  - `"send"`: 그대로 보낸다.
  - 읽지 못한 파일: OCR 검사기를 설치하지 않음, 시간 초과, 열 수 없는 파일, 움직이는 이미지, 암호화된 PDF, 20쪽 넘는 PDF(`TRUSTBUTMASK_INSPECT_MAX_PAGES`), 읽을 수 없는 첨부 파일(이미지·압축 파일, UTF-8·UTF-16이 아닌 글 파일, 8MB 초과)이나 소리·영상이 든 PDF, 그림 데이터를 담은 XFA 전용 양식 등([목록](how-it-works.md#이미지pdf)).
  - 검사가 오래 걸리면 그 요청에서는 "아직 검사 중"인 파일로 쳐서 위 값대로 다룬다. 검사는 계속되어 Claude Code가 다시 보낸 요청부터 결과를 쓴다(값이 없으면 실려 나가고, `"send"`로 한 번 나간 파일도 값이 보이면 빼거나 차단한다). 한 요청은 파일 전부를 60초까지 기다리고, OCR 검사기는 파일 하나를 2분까지 읽는다. 같은 파일이 두 번 연달아 2분을 넘기면 TrustButMask가 그 결과를 기억하는 동안 다시 읽지 않는다. 시간 초과·설치 없음 같은 일시 실패는 기억하지 않고 다음 요청에서 다시 읽는다(OCR 검사기 시작에 실패하거나 설치 안 됨으로 답하면 30초 동안은 다시 띄우지 않는다).
- `binaryCleanFail`: 메타데이터를 정리하지 못한 파일을 `"send"`(기본)면 그대로 보내고 `"block"`이면 그 요청을 차단한다. 주로 암호화된 PDF, 메타데이터가 압축된 객체 스트림 안에 있는 PDF, 형식을 모르거나 구조가 깨진 파일이다([목록](how-it-works.md#이미지pdf-메타데이터-정리)). 대시보드 화면에서는 바꾸지 않는다.

### AI 관찰 모드 (shadowMode)

**기본은 꺼져 있다.** 켜면 요청을 보낸 뒤 이 컴퓨터에서 도는 탐지 모델이 보낸 글을 읽어(글을 바깥으로 보내지 않는다), 마스킹되지 않은 채 나간 것 같은 한글 사람 이름(3~4음절), 주소(띄어쓰기나 숫자가 든 한 줄, 한 낱말 지명은 뺌), 조직 이름(3~40자 한 줄)을 대시보드 **통계** 탭의 **놓친 값 후보**에 보인다. 두 번째 탐지 모델을 함께 설치하면 비밀번호·키(공백 없는 8~64자)와 내부 번호(고객·사원·환자 번호처럼 숫자가 4개 이상 든 5~40자)도 보인다. 이 모델은 한글이 없는 글(코드·설정·영어)도 읽는다. 요청은 켜기 전과 똑같이 나간다(바꾸거나 기다리게 하지 않는다). **실제 값 보기**를 켜면 판정 버튼과 **마스킹하기**가 나온다. **마스킹하기**를 누르면 그 값을 기억한 값(사람 이름, 주소, 조직 이름, 비밀번호·키 또는 내부 번호)으로 옮겨 다음 요청부터 마스킹한다. 이미 보낸 요청에 들어간 값은 되돌릴 수 없다. 비밀번호·키는 **노출된 비밀** 목록에도 오르니 키나 비밀번호를 교체한다. 판정(**맞음**·**아님**·**모르겠음**)은 모델이 맞혔는지 유형마다 따로 세는 데 쓰고, **아님**으로 판정한 값은 목록에서 빠져 다시 오르지 않는다. 화면은 [운영](operations.md#화면-구성)에 있다. 설계와 측정은 [AI 관찰 모드](model-shadow.md)에 있다.

1. OCR 검사기를 먼저 설치한다: `trustbutmask inspector-setup`(탐지 모델도 같은 Python 환경과 샌드박스를 쓴다).
2. 탐지 모델을 설치한다: `trustbutmask shadow-setup`(명령이 없으면 TrustButMask 폴더에서 `npm run shadow-setup`). Hugging Face에서 두 모델을 고정한 버전으로 받아 해시를 확인한다. 사람 이름·주소·조직 이름을 찾는 veil-pii-ko-small-3(약 32MB, Apache-2.0)과 비밀번호·키·내부 번호를 찾는 Horizon pii-redactor-small(약 300MB, Apache-2.0)이다. 하나만 받으려면 `--model veil-small`처럼 이름을 준다(npm 형식은 `npm run shadow-setup -- --model veil-small`). 모델 주소·제작자·바탕 모델은 [쓰는 모델](model-shadow.md#쓰는-모델)에 있다. veil-small이 바탕으로 삼은 KoELECTRA-v3에는 사전학습 말뭉치의 공개 승인이 확인되지 않은 쟁점이 있다([말뭉치 라이선스](pii-models.md#말뭉치-라이선스)).
3. 대시보드 **설정** 탭의 **AI 관찰 모드**에서 **놓친 값 찾기** 스위치를 켠다. 바로 켜지고 다시 시작하지 않아도 된다(설정 파일에 `"shadowMode": true`가 저장된다). 탐지 모델을 설치하기 전에는 스위치가 흐려져 있고 아래에 설치 방법이 나온다. 대시보드가 열려 있는 동안 설치하면 새로 고치지 않아도 스위치를 켤 수 있게 된다.

- 측정에서 모델은 대화 속 3음절 이상 한글 이름의 약 9할을 찾았고, 찾은 것 가운데 이름이 아닌 것이 섞였다(데이터·문서 파일에서는 후보의 절반 안팎이 진짜, 코드에서는 이름이 아닌 후보가 더 많다). 조직 이름은 대부분 공개된 회사·기관이라, 마스킹해야 할 조직인지는 사용자가 판정한다(고객사명처럼 미리 아는 이름은 [`dictionary`](#dictionary)에 넣는다). 두 번째 모델은 합성 자료에서 규칙이 놓친 비밀값의 약 7할(찾은 것의 9할 넘게 진짜)과 내부 번호의 약 7할(거의 모두 진짜)을 찾았다. 코드 파일과 명령 출력은 맥락으로 표시만 하고 거르지 않는다. 두 음절 이름은 후보로 두지 않는다. 읽는 것은 system과 사용자·어시스턴트의 텍스트, 도구 결과(`tool_result`)의 텍스트뿐이다. Claude Code의 도구 결과(MCP·WebSearch·WebFetch 포함)는 여기에 든다. 도구 입력과 그 밖의 블록(문서, API의 웹 검색·MCP 결과 등)은 읽지 않는다.
- 후보는 값 기억 파일 옆 `shadow.bin`에 암호화해 둔다(값 기억 파일 키에서 따로 만든 키. 값 기억이 메모리 전용이면 메모리에만). **모두 잊기**를 하면 후보도 잊고 파일을 지운다. 90일 동안 다시 보지 못한 후보는 버린다.
- 탐지 모델은 CPU를 낮은 우선순위로 쓰고 메모리를 200MB 안팎 더 쓴다(측정할 때의 프로세스 기준). 두 번째 모델을 설치했으면 프로세스가 하나 더 떠서 950MB 안팎을 더 쓰고, 새 글을 모두 읽으므로(1,000자당 약 0.1초) 긴 대화를 다시 보낼 때는 CPU를 한동안 더 쓴다.
- 끄면 탐지 모델 프로세스를 닫고 새로 찾지 않지만 `shadow.bin`은 남는다. 다시 켜면 남은 후보와 판정이 그대로 보인다. 값 기억이 메모리 전용이면 끌 때 후보와 판정도 버린다. 기억한 값이 있을 때의 **모두 잊기**나, 값 기억 파일을 지우고 다시 시작하면 지워진다(꺼 둔 동안에는 대시보드가 후보를 모르므로, 기억한 값이 없으면 **모두 잊기**를 누를 수 없다).
- 설정 파일에 직접 `"shadowMode": true`를 넣어 모델 없이 켜면 TrustButMask 로그에 경고가 남고, 설정 탭에 탐지 모델을 띄우지 못했다는 문구가, 통계 탭에 노란 경고가 보인다. 설치하면 다시 시작하지 않아도 읽기 시작한다. 두 번째 모델은 AI 관찰 모드를 켤 때 설치돼 있어야 쓴다(없으면 로그에 한 줄 남기고 첫 모델만 쓴다). 설치한 뒤 설정 탭에서 껐다 켜거나 TrustButMask를 다시 시작한다. 설정 탭은 두 번째 모델이 없으면 설치를, 켠 뒤에 설치했으면 껐다 켜기를 안내한다.
- 개발용 환경변수 `TRUSTBUTMASK_SHADOW_MODEL`로 켰으면 설정 탭의 스위치는 켜진 채 흐려져 있고 끌 수 없다.

### `port`

기본 9608. 바꾸면 Claude Code의 `ANTHROPIC_BASE_URL`도 바뀌어야 하므로 설치 스크립트를 다시 실행한다([운영](operations.md#trustbutmask-다시-시작멈추기) 참고). 환경변수 `TRUSTBUTMASK_PORT`가 있으면 그것이 우선한다(설치할 때 있었으면 서비스도 그 값으로 뜨므로 파일의 `port`는 쓰이지 않는다).

- 대시보드 **관리** 탭의 **프록시 주소(ANTHROPIC_BASE_URL)** 줄에 실행 중인 포트가 보인다. 파일에서 바꾸거나 빼고 아직 적용하지 않았으면 다음 시작이 쓸 포트를 함께 보이고 개요에도 경고가 뜬다.

### `upstream`

요청을 넘길 주소. 기본 `https://api.anthropic.com`. 사내 LLM 게이트웨이를 거쳐야 하면 그 주소(경로 포함)를 넣는다.

- 업스트림에는 Claude 로그인 정보도 함께 간다. 그래서 대시보드에서는 바꿀 수 없고 설정 파일을 고친 뒤 TrustButMask를 다시 시작해야 적용된다. 대시보드 토큰을 손에 넣은 프로그램(프롬프트 인젝션에 속은 Claude가 실행한 명령 포함)이 요청과 로그인 정보를 다른 서버로 돌리지 못하게 하려는 것이다. 설치 스크립트는 Claude가 이 설정 파일을 고치지 못하게 하는 규칙도 넣는다([바꾸는 것](operations.md#바꾸는-것)).
- 대시보드 **관리** 탭의 **API 주소** 줄에 보인다. 기본값이 아니면 대시보드 **개요** 탭에 계속 경고가 뜬다. 파일에서 바꾸고 아직 다시 시작하지 않았으면 다시 시작한 뒤 보낼 주소도 따로 알린다. 직접 바꾼 게 아니면 다시 시작하기 전에 되돌린다.
- 설정 파일에 쓴 값은 검사하지 않는다(사내망의 http 주소도 넣을 수 있다).

### `requireRequestToken`

기본 `true`. TrustButMask는 요청 토큰(`x-trustbutmask-auth` 헤더)이 없거나 틀린 요청을 차단한다(400, 본문을 읽기 전에). 이 컴퓨터의 다른 OS 사용자가 `127.0.0.1`로 요청을 보내 값을 기억시키거나 이미 기억한 값인지 알아보지 못하게 하려는 것이다([알려진 한계](how-it-works.md#알려진-한계)).

- 토큰은 값 기억 파일 옆 `request.token`(본인만 읽기)에 있다. 설치 스크립트가 Claude Code settings.json의 `env.ANTHROPIC_CUSTOM_HEADERS`에 `x-trustbutmask-auth: <토큰>` 줄을 넣고, 그 settings.json을 본인만 읽게 바꾼다. Claude 데스크톱 앱의 Cowork는 앱 연결 설정에 직접 넣는다([사용 설명서](guide.md#claude-데스크톱-앱-cowork에서-쓰기)).
- 검사하는 요청(`POST /v1/messages`, `/v1/messages/count_tokens`)에만 요구한다. GET·HEAD와 세션 시작 상태 훅의 확인 요청은 토큰 없이 받는다.
- `false`로 하면 토큰 없는 요청도 받고, 맞음·없음·틀림 개수만 진단 요약에 남긴다. 다른 프로그램이 TrustButMask를 거쳐 보내는데 헤더를 넣을 수 없을 때 쓴다. 대시보드에서는 바꿀 수 없고, 파일을 고친 뒤 다시 시작해야 적용된다.

### 시작할 때 하는 검사

설정이 틀리면 TrustButMask가 시작하지 않는다. 로그에서 원인을 확인한다([운영](operations.md#trustbutmask-다시-시작멈추기)).

- JSON 문법 오류, 값 형식이 틀린 키(`"allowBinary": "false"`처럼 문자열로 쓴 불리언 등), 1~65535 밖의 `port`. JSON 문법 오류는 마스킹할 단어가 로그에 남지 않게 틀린 곳 주변 글을 싣지 않고 줄·글자 위치만 알린다
- 모르는 최상위 키(`dictonary` 같은 오타, `$schema`·`comment`도)
- 잘못된 정규식이나 도메인(253자 넘는 도메인 포함), 너무 커서 정규식으로 돌릴 수 없는 항목(3만 2천 자 남짓 넘는 마스킹할 단어, `.`나 `\p{L}`을 길게 이은 정규식 등. 길이 한도는 Apple Silicon Mac이 1400번 남짓이고 x64 컴퓨터는 그보다 길다. 몇 번째 항목인지 알린다). 예전에는 그런 항목 하나로 모든 요청이 차단됐다
- 글이 길어질수록 아주 느려지는 정규식([`dictionary`](#dictionary)·[`allow`](#allow)의 정규식 항목, 공용 파일 포함). 패턴이 쓰는 글자를 길게 이은 글에 돌려 보고 시간이 길이보다 훨씬 빨리 늘면 몇 번째 항목인지 알린다(패턴은 싣지 않는다). 반복 모양만 시험하므로 통과했다고 느려지지 않는다는 보장은 아니다
- 여러 유형의 값에 한꺼번에 맞는 [`allow`](#allow) 정규식 항목(공용 파일 포함). 몇 번째 항목인지와 맞는 유형·키 형식을 알린다
- `include`의 파일이 없거나 틀렸을 때(팀 단어 없이 돌면 그 단어가 그대로 나가므로)
- `install.mjs`도 같은 검사를 먼저 하고, 틀리면 아무것도 바꾸지 않고 멈춘다(설정만 Claude Code를 죽은 포트로 돌려놓지 않도록).
- `TRUSTBUTMASK_PORT`는 10진수만 받고, 빈 값이면 설정 파일의 `port`를 쓴다.
- 예전 키 `ipRanges`는 거부하지 않고 경고만 낸다. 지금은 모든 IP를 마스킹하므로 설정에서 뺀다.

### 대시보드에서 고치기

대시보드([운영](operations.md#통계-대시보드))의 **설정** 탭에서 `dictionary`(마스킹할 단어), `domains`(마스킹할 도메인), `allow`(마스킹 예외), `skipKinds`(보호할 유형), `allowBinary`·`inspectBinary`(이미지·PDF. 검사 방식은 `"strip"`과 `"redact"` 사이만), `learnCredentials`·`learnProjects`(파일에서 가져오기의 자격증명 파일·프로젝트 비밀 파일), `shadowMode`(AI 관찰 모드)를 바꿀 수 있다. 설치해야 쓸 수 있는 것(이미지·PDF 보내기, AI 관찰 모드)은 설치하기 전에는 켜는 쪽이 흐려지고 설치 방법이 나오며, 끄는 쪽은 언제나 된다. `port`와 `upstream`(API 주소)은 **관리** 탭에서 보여 주기만 한다. `port`는 바꾸면 Claude Code의 `ANTHROPIC_BASE_URL`도 바꿔야 해서 설치 스크립트로 하고 `upstream`은 로그인 정보가 함께 가서 파일에서 고치고 다시 시작한다([`upstream`](#upstream)). 나머지 키(`learn`, `include`, `inspectFail`, `binaryCleanFail`, `requireRequestToken`)와 `inspectBinary`의 `"off"`·`"block"`은 파일에서 고치고, 대시보드에서 저장해도 그대로 남는다.

- 넣거나 뺄 때마다 저장하고 **바로 적용**한다. 재시작은 필요 없다. 이미 보내는 중인 요청은 바뀌기 전 설정으로 끝난다.
- 적용하면 전송 기록을 비워서, 다음 요청은 대화 전체를 새 설정으로 다시 마스킹한다(재시작했을 때와 같다). 그래서 지금 넣은 단어는 대화의 앞부분에서도 마스킹되고, 대신 프롬프트 캐시가 한 번 깨지고 통계도 한 번 더 센다(이미 보낸 이미지·PDF는 다시 세지 않는다).
- 덜 마스킹하게 되는 변경(단어·도메인 빼기, 마스킹 예외 넣기, 보호할 유형 끄기, 이미지·PDF 켜기, 값이 보이는 이미지를 그 자리만 덮어 보내기로 바꾸기)은 확인 창을 거친다.
- 저장할 때 기억한 값도 잊는다. 단어·도메인을 빼면 남은 설정으로는 더 찾지 않는 값을, 마스킹 예외를 넣으면 그 값을 잊는다(앞뒤 문맥을 보는 정규식 단어로 찾은 값은 예외. [값 잊기](operations.md#값-잊기)).
- 저장 전에 시작할 때와 같은 검사를 하고 틀리면 아무것도 바꾸지 않는다. 1글자 단어도 여기서는 거부한다(파일에서는 무시된다). 도메인 칸에는 주소를 통째로 붙여 넣어도 도메인만 남긴다(`https://Admin.Acme.example.net/login` → `admin.acme.example.net`).
- 저장은 파일을 통째로 다시 쓴다. 기본값과 같은 키는 빼되 `"allowBinary": false`는 남긴다(빼 두면 OCR 검사가 켜졌을 때 보내기로 바뀌므로. OCR 검사가 꺼져 있고 처음부터 그 키가 없던 파일은 예외). 권한은 0600이고 심볼릭 링크면 가리키는 파일에 쓴다. 페이지가 읽은 뒤 누가 파일을 고쳤으면 저장을 거부하고 다시 읽는다.
- 파일을 직접 고치고 재시작하지 않았다면 개요에 "설정 파일이 직접 수정되었고 아직 적용되지 않았습니다." 경고가 바뀐 설정 이름과 함께 뜬다(적용하면 덜 마스킹하게 되면 그것도 적는다). 설정 탭에는 경고 대신 맨 위에 흐린 한 줄과 같은 **파일 내용 적용** 버튼이 있고, 아래 목록은 파일 내용이다. 경고의 **파일 내용 적용**을 누르면 바뀐 항목을 확인 창에 보여 주고 적용한다. 설정 탭에서 무엇이든 바꿔도 파일 내용이 함께 적용된다. 그중 덜 마스킹하게 되는 것(단어 빠짐, `binaryCleanFail`을 `"send"`로 바꾼 것 등)이 있으면 적용 전에 목록을 보여 주고 묻는다. `upstream`은 이렇게 적용되지 않고 따로 경고로 알리며, 다시 시작할 때 적용된다. `inspectFail`과 `inspectBinary`의 `"off"`·`"block"`은 시작할 때만 읽어서 여기 표시되지 않으니, 바꾸면 TrustButMask를 다시 시작한다.
- 대시보드의 **마스킹 미리보기**에 문장을 넣으면 입력하는 대로 지금 설정과 기억한 값으로 실제로 마스킹한 결과를 보여 준다. 사본으로 마스킹하므로 기억에 남지 않고, 요청은 이 컴퓨터의 TrustButMask에서 끝난다. 설정을 저장하거나 값을 잊으면 입력칸의 문장을 다시 마스킹해 보여 주므로, 단어를 넣은 효과를 곧바로 확인할 수 있다.

## 팀 공용 설정 (include)

회사 코드명·고객사명·사내 도메인처럼 팀원 모두가 마스킹해야 하는 목록은 파일 하나로 나눠 쓸 수 있다. 공유 드라이브나 사내 저장소에 두고, 각자 설정 파일의 `include`에 경로를 적는다.

```json
{ "include": ["~/work/security/trustbutmask-team.json"] }
```

공용 파일에는 `dictionary`, `domains`, `allow`만 쓸 수 있다.

```json
{
  "dictionary": ["Project Falcon", { "pattern": "CUST-\\d{6}", "regex": true }],
  "domains": ["corp.example"],
  "allow": ["build-bot@corp.example"]
}
```

- 공용 파일의 항목은 각자의 목록 뒤에 더해진다. 같은 항목이 양쪽에 있어도 한 번만 쓴다.
- 공용 파일에 `upstream`·`allowBinary`·`port` 같은 다른 키가 있으면 시작을 거부한다. 공용 파일을 고칠 수 있는 사람이 모든 요청을 다른 서버로 돌리거나 이미지 검사를 끄지 못하게 하기 위해서다.
- 공용 파일이 없거나(드라이브가 연결되지 않음 등) 틀리면 시작하지 않는다. 팀 단어 없이 도는 것보다 Claude Code 요청이 실패하는 쪽이 안전하다.
- 대시보드 **설정**에는 공용 항목이 읽기 전용으로 보인다. 대시보드에서는 각자의 목록만 고친다.
- 공용 파일이 바뀌면 재시작하거나 대시보드 개요 경고의 **파일 내용 적용**을 누른다. 공용 파일에서 뺀 단어·도메인으로 기억한 값은 적용할 때 잊는다(각자의 목록에 남아 있으면 계속 마스킹한다). 실행 중에 공용 파일을 읽을 수 없게 되면 마지막으로 읽은 내용으로 계속 마스킹하고, 고치기 전까지 설정을 저장할 수 없다.
- 경로는 `/`나 `~/`로 시작해야 한다.

## 프록시를 거치게 강제하기 (관리 설정)

설치 스크립트는 각자의 `~/.claude/settings.json`에 `ANTHROPIC_BASE_URL`을 넣을 뿐이라, 사용자가 이 항목을 빼면 프록시를 건너뛴다. 회사 PC를 관리하는 관리자는 Claude Code의 [관리 설정](https://code.claude.com/docs/en/managed-settings)으로 이것을 막을 수 있다. 관리 설정은 사용자·프로젝트 설정과 셸 환경변수보다 우선한다.

관리자 권한으로 아래 위치에 파일을 둔다. 이 폴더의 `*.json`은 `managed-settings.json` 뒤에 이름순으로 합쳐진다.

- macOS: `/Library/Application Support/ClaudeCode/managed-settings.d/50-trustbutmask.json`
- Linux: `/etc/claude-code/managed-settings.d/50-trustbutmask.json`

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:9608",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    "DISABLE_FEEDBACK_COMMAND": "1",
    "ENABLE_CLAUDEAI_MCP_SERVERS": "false"
  },
  "allowedProviders": ["customEndpoint"],
  "disableRemoteControl": true,
  "enableArtifact": false,
  "disableClaudeAiConnectors": true,
  "permissions": { "deny": ["RemoteTrigger"] }
}
```

- `ANTHROPIC_BASE_URL`은 설치 스크립트가 쓰는 값과 글자까지 같게 쓴다(`port`를 바꿨으면 그 포트).
- 회사 프록시(`HTTPS_PROXY`·`HTTP_PROXY`·`ALL_PROXY`)를 쓰는 PC가 있으면 `env`에 `"NO_PROXY": "127.0.0.1,localhost"`도 넣는다. 셸·사용자 설정·저장소의 프로젝트 설정 어디에 프록시 환경변수가 있어도 TrustButMask로 가는 요청이 그 프록시로 평문 전송되지 않는다. 관리 설정의 값이 원래 쓰던 `NO_PROXY`를 덮어쓰므로 사내 호스트처럼 프록시를 거치지 않던 것도 함께 적는다.
- `allowedProviders: ["customEndpoint"]`가 있으면 Claude Code는 관리 설정의 `env`가 고정한 주소로만 접속하고 다른 주소나 Anthropic API 직접 접속은 시작할 때 거부한다. Claude Code v2.1.285 이상이 필요하다.
- 나머지는 프록시를 거치지 않는 Claude Code 통신(`/feedback`, Remote Control, Artifact, 클라우드 예약 작업, claude.ai 커넥터 등)을 끈다. 관리 설정 없이 각자 끄려면 설치 스크립트에 `--harden`을 붙인다([보안 검토용 요약](security-review.md#claude-code가-프록시를-거치지-않고-보내는-것)).
- Claude 데스크톱 앱은 이 주소 고정을 따르지 않는다. 앱의 Code 탭은 관리 설정 `env`에 주소를 넣어도 앱의 연결 설정이 정한 곳으로 보낸다(앱 18.57950.2에서 `env`만 넣어 확인. `allowedProviders`를 함께 넣었을 때는 확인하지 않았다). Cowork도 앱의 연결 설정을 따른다. 앱을 쓰는 PC는 앱에서 Gateway로 TrustButMask에 연결해야 하고, 그 설정은 각자 앱에서 바꿀 수 있다([사용 설명서](guide.md#claude-데스크톱-앱-cowork에서-쓰기)).
- TrustButMask는 여전히 PC마다 설치 스크립트로 띄워야 한다. 꺼져 있으면 Claude Code 요청이 실패할 뿐 마스킹되지 않은 채 나가지는 않는다.
- 관리 설정은 따로 읽는 파일이라, 개인 `~/.claude/settings.json`에 Claude Code가 거부하는 값이 있어 그 파일이 통째로 적용되지 않아도 이 주소는 남는다(관리 설정 자체에 잘못된 항목이 있으면 그 항목만 빼고 나머지를 계속 적용한다). 설치 스크립트가 개인 settings.json에 넣는 주소만으로는 이 경우 프록시를 거치지 않는다([알려진 한계](how-it-works.md#알려진-한계)). 다만 [요청 토큰](#requirerequesttoken) 줄은 개인 settings.json에 있으므로 그 파일이 적용되지 않으면 요청이 보호 없이 나가지 않고 TrustButMask에서 차단된다.
- 요청 토큰은 PC마다 달라 관리 설정에 넣지 않는다. 관리 설정의 `env`에 `ANTHROPIC_CUSTOM_HEADERS`를 넣으면 개인 settings.json의 토큰 줄을 대신해 요청이 차단되므로, 넣어야 한다면 PC마다 토큰 줄도 함께 적는다. 주소를 관리 설정으로 고정한 PC에서 `trustbutmask disconnect`(대시보드의 프록시 연결 끊기)를 하면 토큰 줄만 빠져 요청이 모두 차단된다. 다시 연결하면 풀린다.
- 이미 다른 경로로 관리 설정을 배포하고 있다면:
  - **MDM 프로파일(macOS plist)이 있으면** 기본 동작(`managedSourcesBehavior: "first-wins"`)에서는 그 소스 하나만 쓰고 이 파일의 `allowedProviders`·`disableRemoteControl`은 무시한다. `env`만은 소스마다 변수 단위로 합쳐진다. 같은 키를 MDM 프로파일에 넣는다.
  - **claude.ai 관리 콘솔(서버 관리 설정)은** 기본값이 아닌 `ANTHROPIC_BASE_URL`을 쓰는 세션에 적용되지 않는다. TrustButMask를 쓰면 콘솔로 배포하던 정책이 빠지므로, 그 정책을 MDM이나 이 파일로 옮긴다.
- 이 예시는 주소만 고정하고 [자리표시자 잔존 검사 훅](operations.md#자리표시자-잔존-검사-훅)은 강제하지 않는다. 사용자가 각자의 설정에서 훅을 빼면 복원 정책이 완성되지 않는다.
  - 훅까지 강제하려면 관리 설정의 `hooks`에 넣는다. 형식은 설치 스크립트가 `~/.claude/settings.json`에 쓰는 것과 같다.
  - 설치 스크립트의 훅 명령은 그 PC의 node 절대 경로와 저장소 경로를 쓰므로, 모든 PC에 node와 저장소를 같은 위치에 둔다.
  - `allowManagedHooksOnly`를 켜면 각자 설치한 훅은 돌지 않으므로, 이때는 관리 설정에 훅이 반드시 있어야 한다.
  - 각자 설치한 훅은 프로젝트 설정의 `disableAllHooks: true` 한 줄로도 꺼지고, 관리 설정의 `hooks`에 넣은 훅만 꺼지지 않는다([자리표시자 잔존 검사 훅](operations.md#자리표시자-잔존-검사-훅)).
- 관리자 권한이 있는 사용자는 이 파일도 고칠 수 있다(MDM으로 다시 배포하는 이유). WSL의 `/etc/claude-code`는 일반 사용자도 고칠 수 있다.
- 적용되었는지는 Claude Code의 `/status`(Setting sources 줄)나 `claude doctor`로 확인한다.

### 네트워크 명령 확인받기

TrustButMask는 네트워크 명령에 비밀번호·키를 복원하지 않지만, 복원은 실수를 막는 장치이지 보안 경계가 아니다([보안 경계](how-it-works.md#보안-경계)). 밖으로 보내는 흔한 명령은 실행 전에 확인을 거치게 해 두면 사람이 한 번 더 본다. Claude Code 설정(`~/.claude/settings.json` 또는 위의 관리 설정)의 `permissions.ask`에 넣는다.

```json
{
  "permissions": {
    "ask": ["Bash(curl:*)", "Bash(wget:*)", "Bash(ssh:*)", "Bash(scp:*)", "Bash(rsync:*)", "Bash(nc:*)", "WebFetch"]
  }
}
```

- 설치 스크립트는 이 설정을 넣지 않는다. 기본 설치는 사용자가 쓰던 기능을 말없이 바꾸지 않는다.
- 이 확인은 명령 글에 적힌 이름만 본다. 스크립트 파일(`bash deploy.sh`, `python sync.py`)이나 목록에 없는 런타임이 안에서 하는 통신은 확인 없이 나간다.

#### 샌드박스로 나가는 곳 줄이기

스크립트 안의 통신까지 줄이는 것은 Claude Code 샌드박스다. 켜면 Bash 명령과 그 명령이 띄운 프로세스는 허용한 호스트로만 접속한다. 세션에서 `/sandbox`로 켜면 그 프로젝트(`.claude/settings.local.json`)에만 적용되니, 모든 프로젝트에 쓰려면 `~/.claude/settings.json`이나 관리 설정에 넣는다([Claude Code 문서](https://code.claude.com/docs/en/sandboxing)).

```json
{
  "sandbox": {
    "enabled": true,
    "allowUnsandboxedCommands": false,
    "network": { "allowedDomains": ["github.com", "registry.npmjs.org"] }
  }
}
```

- `allowedDomains`에는 작업에 필요한 호스트만 넣는다. 허용한 호스트로는 여전히 보낼 수 있으니, 막는 것이 아니라 나갈 수 있는 곳을 줄이는 것이다. 프록시 변수를 따르는 도구만 허용한 호스트에 닿으므로 `ssh`(SSH로 하는 `git push` 포함)는 허용해도 막힌다.
- `allowUnsandboxedCommands: false`가 없으면 Claude가 막힌 명령을 샌드박스 밖에서 다시 실행할 수 있다. 그 명령이 `permissions.allow`에 맞거나 권한을 묻지 않는 모드면 확인 없이 실행된다. `excludedCommands`에 넣은 명령과 `!`로 직접 친 명령도 샌드박스 밖에서 돈다.
- 샌드박스는 셸 명령에만 걸린다. WebFetch·MCP 서버·훅은 권한 설정을 따르거나 제한 없이 돈다. Claude Code가 보내는 API 요청은 셸 명령이 아니어서 샌드박스와 상관없이 TrustButMask를 거친다.
- macOS는 바로 쓸 수 있고, Linux·WSL2는 `bubblewrap`·`socat`이 있어야 한다. WSL1처럼 지원하지 않는 환경에서는 샌드박스 없이 돈다(`sandbox.failIfUnavailable: true`로 막는다).

### 비밀 파일 읽기 막기

Claude가 `.env`를 읽으면 TrustButMask가 그 안의 비밀값을 마스킹해 보내지만, 알아보지 못한 값(비밀 이름 옆이라도 짧거나 흔한 비밀번호 등)은 그대로 나간다([잡지 않는 것](detection.md#잡지-않는-것)). Claude가 비밀 파일을 읽을 일이 없으면 Claude Code 설정(`~/.claude/settings.json` 또는 위의 관리 설정)의 `permissions.deny`로 읽기 자체를 막는다([Claude Code 문서](https://code.claude.com/docs/en/permissions#read-and-edit)).

```json
{
  "permissions": {
    "deny": ["Read(//**/.env)", "Read(//**/.env.*)"]
  }
}
```

- `//`로 시작하는 규칙은 이 컴퓨터 어디에 있는 `.env`든 막는다. `Read(.env)`처럼 쓰면 세션을 시작한 폴더(와 추가한 작업 폴더) 아래만 막는다.
- `.env.example` 같은 예시 파일도 함께 막힌다. 예시 파일은 읽게 하려면 주 예시 대신 `"Read(.env)", "Read(.env.*)", "Read(!.env.example)"`처럼 `//` 없이 쓴다. 그러면 막는 범위가 세션을 시작한 폴더 아래로 좁아진다. `!` 예외는 같은 설정 파일에서 앞에 쓴 `//`·`~/`·`/` 없는 규칙에만 듣는다.
- 읽기를 막은 파일은 Claude가 고치거나 새로 만들 수도 없다. Claude에게 `.env`를 만들게 하려면 그동안 규칙을 뺀다.
- 설치 스크립트는 이 설정을 넣지 않는다. 기본 설치는 사용자가 쓰던 기능을 말없이 바꾸지 않는다.
- Bash에서는 `cat`·`head`처럼 Claude Code가 알아보는 명령만 막는다. 스크립트가 안에서 직접 여는 파일은 macOS에서 샌드박스를 켜야 OS 수준에서 막힌다(Claude Code가 `Read` 거부 규칙을 샌드박스 설정에 합친다. 샌드박스 밖 재시도는 [위](#샌드박스로-나가는-곳-줄이기)처럼 끈다). Linux·WSL2의 샌드박스는 맨 앞 `//**`처럼 첫 폴더 이름 앞에 있는 와일드카드를 따르지 않아 이 예시로는 막지 못한다([Claude Code 문서](https://code.claude.com/docs/en/settings-reference#where-wildcards-work-in-sandbox-paths)). Linux·WSL2에서는 `Read(~/**/.env)`·`Read(~/**/.env.*)`도 함께 넣으면 샌드박스가 홈 폴더 아래의 비밀 파일을 막는다(파일 도구는 `//**` 규칙대로 컴퓨터 전체를 막는다). 이 규칙도 `~/`로 시작해 위의 `!` 예외가 듣지 않으므로, 함께 쓰면 홈 폴더 아래의 `.env.example`도 막힌다.
- 샌드박스를 켜면 샌드박스 안의 명령도 막은 파일을 읽지 못해, `.env`를 스스로 읽는 테스트·개발 서버 같은 명령이 실패할 수 있다.
- 로그·명령 출력·붙여 넣은 글에 섞인 값은 이 규칙으로 막지 못한다. 그런 값은 TrustButMask가 마스킹하므로 [파일에서 가져오기](#파일에서-가져오기-learn)를 함께 켜 둔다. 비밀 파일의 값을 미리 기억해 두면 문맥 없이 나와도 마스킹한다(강한 비밀번호·키만 가져오므로 짧거나 흔한 비밀번호는 여기서도 빠진다). TrustButMask가 파일을 읽는 것은 이 규칙에 걸리지 않는다.

## 파일에서 가져오기 (learn)

비밀번호(`DB_PASSWORD=…`)나 AWS 계정 ID(ARN 속)는 주변 문맥이 있어야 알아본다. 그 값이 문맥 없이 먼저 나오면(로그, 메모리 파일) 한 번은 나간다. 문맥이 있는 파일에서 값을 먼저 가져와 두면 처음부터 마스킹된다. TrustButMask가 파일을 읽을 뿐 내용은 보내지 않는다. 읽기에 실패해도 경고만 남기고 평소처럼 마스킹한다.

### 무엇을 읽나

- **프로젝트 비밀 파일:** 설정 `learnProjects`(대시보드 **설정**의 **파일에서 가져오기**에서 **프로젝트 비밀 파일**, 기본 꺼짐)를 켜면 Claude Code가 작업한 프로젝트 폴더(`~/.claude.json`의 프로젝트 목록. `CLAUDE_CONFIG_DIR`가 있으면 그 폴더의 것)마다 바로 아래의 다음 파일을 읽는다.
  - `.env`와 `.env.`로 시작하는 파일(`.env.local`·`.env.production`·`.env.staging.local` 등)
  - direnv의 `.envrc`, Cloudflare Wrangler의 `.dev.vars`·`.dev.vars.<환경>`
  - Terraform이 저절로 읽는 `terraform.tfvars`·`terraform.tfvars.json`·`*.auto.tfvars`·`*.auto.tfvars.json`. 루트 모듈이 하위 폴더(`infra/` 등)에 있으면 그 파일은 읽지 않으므로 `learn`에 적는다.
  - Rails 키 `config/master.key`·`config/credentials/<환경>.key`: 하위 폴더 중 이 둘만 본다. 파일 전체가 16진수 32자(aes-256-gcm이면 64자)일 때만 그 값을 가져온다. 이름 없이 값만 든 파일이라 다른 파일과 달리 키 이름 대신 형식으로 읽는다.
  - 이름이 예시·테스트처럼 보이는 것(`.env.example`·`.env.sample`·`.env.template`·`.env.test`·`.dev.vars.example`·`test.key`·`defaults.auto.tfvars` 등, 아래 `learn`의 패턴과 같은 기준)은 가짜 값이 들어 있어서 읽지 않는다.
  - 모든 프로젝트의 `.env`·`.env.local`·Rails 키를 먼저 읽고, 나머지는 프로젝트마다 `.env.*`를 이름순으로, 그다음 다른 파일을 이름순으로 읽는다. 파일이 많아 아래 500개 한도에 닿으면 덧붙은 파일부터 잘린다. 한 프로젝트에서는 20개까지만 읽고 넘는 파일은 건너뛴 파일로 센다. 켜 두면 새 프로젝트도 다음에 읽을 때(아래 읽는 때) 들어간다.
- **`learn`에 적은 파일:** 늘 읽는다. 비밀이 모인 파일만 적는다. 소스 폴더 전체를 적으면 테스트용 가짜 비밀번호까지 가져온다.
- **자격증명 파일:** 설정 `learnCredentials`를 켜면 아래 [자격증명 파일](#자격증명-파일-learncredentials)도 읽는다.
- 읽는 때는 셋 다 같다: TrustButMask가 시작할 때, 대시보드에서 설정을 저장할 때, 대시보드의 **지금 가져오기**를 누를 때. `learn`은 파일에서만 고치므로, 고친 뒤 재시작하거나 대시보드에서 무엇이든 저장하거나 **지금 가져오기**를 누르면 반영된다.
- 새로 가져온 값이 있으면 진행 중인 대화도 다음 요청부터 그 값을 마스킹한다(프롬프트 캐시가 한 번 깨진다).
- [무엇을 가져오나](#무엇을-가져오나)의 거름망은 프로젝트 비밀 파일과 `learn`에 똑같이 적용된다(Rails 키는 키 이름 대신 형식으로 읽고, 강한 값 거름은 같다).

### 경로 규칙

대부분은 `learnProjects`만 켜면 되고, `learn`에 경로를 적을 일은 드물다. 적는다면 소스 폴더 전체가 아니라 비밀이 모인 파일이나 폴더를 직접 적는다. 그때의 규칙이다.

- 경로는 `/`나 `~/`로 시작해야 한다(서비스는 작업 폴더가 정해져 있지 않다).
- `*`·`**`·`{a,b}` 패턴을 쓸 수 있고 `node_modules`·`.git` 안은 보지 않는다. `*`·`**`는 숨김 폴더(`.cache` 등)를 찾지 않으므로, 숨김 폴더는 패턴에 이름을 적었을 때만 들어간다.
- 심볼릭 링크는 파일이면 읽고 폴더면 따라가지 않는다. 한 파일을 여러 경로로 찾아도(링크, 같은 프로젝트가 두 번, 패턴과 프로젝트가 겹침) 한 번만 읽는다.
- 패턴으로 찾은 파일 중 샘플·테스트처럼 보이는 것(`.env.example`, `.env.sample`, `.env.test`, `tests/`·`fixtures/` 안 등)은 가짜 값이 들어 있어서 읽지 않는다. 그런 파일도 읽히려면 패턴 없이 경로를 그대로 적는다.
- 1MB가 넘는 파일, 바이너리, 500번째 이후 파일은 건너뛴다. `learn`에 적은 파일을 프로젝트 파일보다 먼저 읽으므로, 프로젝트가 많아도 직접 적은 파일은 한도에 밀리지 않는다.
- 훑는 동안 TrustButMask는 요청을 받지 못한다. 그래서 패턴 하나는 폴더 항목 2만 개까지만 훑고 멈춘다(`~/**/.env`처럼 넓은 패턴이면 일부만 훑고 대시보드에 경고가 뜬다. 다른 패턴은 영향을 받지 않는다).

### 무엇을 가져오나

가져온 값은 그 뒤 어디서나 문자열 일치로 마스킹되므로, 요청을 마스킹할 때보다 훨씬 적게 가져온다(오탐 방지).

- 문맥이 있어야 알아보는 유형(비밀번호·키 대입값, AWS 계정 ID)만 가져온다. 이메일이나 `sk-ant-…` 키처럼 값만 봐도 알아보는 것은 나올 때 어차피 마스킹되므로 가져오지 않는다.
- 비밀번호·키는 키 이름이 비밀 낱말로 **끝나야** 한다(`DB_PASSWORD`, `client_secret`, `GITHUB_TOKEN`, `apiKey`, `PGPASSWORD`).
  - 요청을 마스킹할 때는 이름에 들어가기만 해도 잡지만, `SECRETS_MANAGER_REGION`, `DB_SECRET_NAME`, `PASSWORD_CHANGED_AT`의 값은 비밀이 아니라 설정이라 가져오지 않는다.
  - 비밀 낱말로 끝나도 이름이나 페이지를 가리키는 키(`existingSecret`, `NextToken`, `page_token`, `csrf_token`)와 ARN 값은 가져오지 않는다. 같은 값이 다른 파일에서 비밀 키에 대입되어 있으면 가져온다.
  - 접속 주소의 비밀번호(`scheme://user:비밀번호@`), 한국어 비밀번호 메모, `Bearer`·`Basic` 토큰, Docker 설정의 `"auth"` 값도 가져온다.
- 값도 비밀처럼 생겨야 한다. 10자 이상이고 글자가 고르게 섞여야 하며(한 글자만 되풀이하면 안 됨), 20자 미만이면 대문자·소문자·숫자·기호 중 세 가지 이상이 섞이고 흔한 낱말(`pass`, `admin`, `test`, `1234` 등)이 없어야 한다. 리전, 버전, 날짜, `이미지:태그`, 알고리즘 이름, 낱말을 이은 이름(`prod-db-credentials-v2`)은 가져오지 않는다.
- AWS 계정 ID는 문서 예시처럼 보이는 것을 뺀다. 쓰인 숫자가 세 종류 이하이거나, 숫자가 차례로 이어지거나, 같은 묶음이 되풀이되는(`123412341234`) 것이다.
- `allow`에 넣은 값은 가져오지 않는다.

### 자격증명 파일 (learnCredentials)

AWS 비밀 액세스 키처럼 접두어가 없는 비밀은 값만 봐서는 알아보지 못해, 문맥 없이 먼저 나오면 한 번은 나간다. `"learnCredentials": true`(또는 대시보드 설정 **파일에서 가져오기**의 **자격증명 파일**)를 켜면 홈 폴더의 잘 알려진 자격증명 파일을 파일마다 형식에 맞춰 읽고, 그 형식이 비밀이라고 정한 칸의 값만 꺼낸다. 꺼낸 값도 위 [무엇을 가져오나](#무엇을-가져오나)의 거름망(값만 봐도 알아보는 것 제외, 강한 값만)을 그대로 거친다. 파일이 없으면 조용히 넘어가고(경고 없음) 읽지 못한 파일은 건너뛴다. 환경변수로 옮긴 위치(`AWS_SHARED_CREDENTIALS_FILE`, `DOCKER_CONFIG`, `COMPOSER_HOME`, `KUBECONFIG` 등)는 보지 않는다. 그런 파일은 `learn`에 적는다(이때는 형식이 아니라 위 키 이름 규칙으로 읽는다).

| 파일 | 꺼내는 값 |
|---|---|
| `~/.aws/credentials`, `~/.aws/config` | `aws_secret_access_key`, `aws_session_token`(`aws_security_token`). 키 ID(`AKIA…`)는 값만 봐도 알아본다. `#`·`;`로 시작하는 줄과 따옴표 밖의 ` #`·` ;`부터 줄 끝까지는 주석으로 뺀다. |
| `~/.config/gh/hosts.yml` | `oauth_token`. `gho_…` 토큰은 원래 알아보므로, 실제로는 접두어 없는 옛 토큰만 가져온다. 키링에 둔 토큰은 파일에 없다. 주석 줄과 따옴표 밖의 ` #`부터는 뺀다. |
| `~/.npmrc` | `_authToken`, `_auth`(base64 `사용자:비밀번호`: 그 값과 풀어 낸 비밀번호), `_password`(base64: 그 값과 풀어 낸 비밀번호). `${NPM_TOKEN}` 같은 참조는 뺀다. 주석 줄(`#`·`;`)과 따옴표 밖의 ` #`·` ;`부터는 뺀다. |
| `~/.docker/config.json` | `auths`의 레지스트리마다 `auth`(base64 `사용자:비밀번호`: 그 값과 풀어 낸 비밀번호), `identitytoken`, `registrytoken`. 자격증명 도우미(`credsStore`)를 쓰면 파일에 값이 없다. |
| `~/.netrc` | 키워드 `password` 바로 다음 낱말(줄을 넘어도 되고, `"a b"`처럼 따옴표로 감싸면 `\"`로 따옴표를 넣을 수 있다). `#` 줄과 `macdef`부터 다음 빈 줄까지(매크로 본문)는 보지 않는다. |
| `~/.pgpass` | 줄마다 다섯 번째 칸(`호스트:포트:DB:사용자:비밀번호`, `\:`·`\\`를 푼 값). `#` 줄은 뺀다. |
| `~/.git-credentials`, `~/.config/git/credentials` | 줄마다 URL의 비밀번호(퍼센트 인코딩을 푼 값, 다르면 인코딩된 모양도). 뒤의 것은 git credential-store가 함께 읽는 XDG 위치다. |
| `~/.composer/auth.json`, `~/.config/composer/auth.json` | `http-basic`의 `password`(Laravel Nova 라이선스 키, Private Packagist 비밀번호 등), `bearer`·`github-oauth`·`gitlab-oauth`·`gitlab-token`의 토큰, `forgejo-token`의 `token`, `bitbucket-oauth`의 `consumer-secret`·`access-token`, `client-certificate`의 `passphrase`, `custom-headers` 중 비밀 이름 헤더(`API-TOKEN: …`)의 값과 `Authorization`의 자격증명(`Basic`이면 그 값과 풀어 낸 비밀번호). 뒤의 것은 Composer가 XDG를 따를 때의 위치다. |
| `~/.ncloud/configure` | 프로필마다 `ncloud_secret_access_key`(네이버 클라우드 CLI와 NKS의 `ncp-iam-authenticator`가 읽는 파일). 액세스 키 ID는 비밀로 보지 않는다. 주석은 AWS INI와 같이 뺀다. |
| `~/.kube/config` | `token`, `password`, `refresh-token`, `client-secret`(고정 토큰, 기본 인증, OIDC 인증 제공자). 서비스 계정 토큰(JWT)과 `client-key-data`(base64 개인키)는 값만 봐도 알아보므로, 실제로는 Rancher 같은 사내 클러스터의 고정 토큰과 OIDC 값을 가져온다. Rancher 토큰(`이름:비밀`, 소문자·숫자)은 통째로는 `이미지:태그`처럼 보여 약한 값으로 빠지므로 `:` 뒤의 비밀 부분도 가져온다. EKS·GKE·AKS·NKS처럼 `exec` 인증 도우미를 쓰면 파일에 값이 없다. 주석 줄과 따옴표 밖의 ` #`부터는 빼고, `|`·`>` 여러 줄 값은 보지 않는다. |
| `~/.config/containers/auth.json` | Docker 설정과 같은 칸(podman·buildah·skopeo). macOS의 기본 위치다. 리눅스의 `podman login`은 `$XDG_RUNTIME_DIR/containers/auth.json`에 써서 환경변수 위치라 읽지 않으므로 그 파일은 `learn`에 적는다. |
| `~/.s3cfg` | `secret_key`, `access_token`, `gpg_passphrase`(s3cmd. AWS 말고 S3 호환 저장소에도 쓴다). s3cmd처럼 줄 끝 주석은 없다고 보고(` #` 뒤도 값이라, 공백이 든 값은 가져오지 않는다), 값 전체를 감싼 `"`만 벗긴다. |
| `~/.my.cnf` | `password`, 다중 인증의 `password1`~`password3`. 값 없이 `password`만 적힌 줄은 비밀번호를 묻는 설정이라 뺀다. MySQL처럼 따옴표 밖의 `#`부터(앞에 공백이 없어도) 줄 끝 주석으로 빼고, 값 전체를 감싼 따옴표를 벗기고, `\s`(공백)·`\\`·`\"` 같은 이스케이프를 푼 값도(다르면 둘 다) 가져온다. |
| `~/.pypirc` | 섹션마다 `password`. PyPI 토큰(`pypi-…`)은 값만 봐도 알아보므로, 실제로는 사설 패키지 저장소의 비밀번호를 가져온다. twine(configparser)처럼 줄 끝 주석은 없다고 보고 따옴표도 값의 일부로 본다. |
| `~/.cargo/credentials.toml`, `~/.cargo/credentials` | `[registry]`·`[registries.<이름>]`의 `token`(crates.io 토큰 `cio…`는 값만 봐서는 못 알아본다). 뒤의 것은 Cargo가 함께 읽는 옛 이름이다. |
| `~/.config/gcloud/application_default_credentials.json` | 사용자 로그인(`authorized_user`·`external_account_authorized_user`)의 `refresh_token`, 서비스 계정 가장(`impersonated_service_account`)이면 `source_credentials`의 `refresh_token`. 옆의 `client_secret`은 gcloud에 들어 있는 모든 사용자 공통의 공개값이라 가져오지 않는다. 서비스 계정 키 파일의 `private_key`는 값만 봐도 알아본다. |

`~/.mylogin.cnf`(MySQL이 파일 안의 키로 난독화한 바이너리), gcloud `credentials.db`(SQLite), `~/.gradle/gradle.properties`(형식이 비밀 칸을 정하지 않음), `~/.m2/settings.xml`(`{…}`로 암호화한 값이 흔함)는 읽지 않는다. 필요하면 `learn`에 적는다(키 이름 규칙으로 읽는다).

- Docker `auth`가 `사용자:`(빈 비밀번호)로 풀리면 비밀번호는 가져오지 않는다.
- Docker `auth`는 `"auth": "…"` 문맥이 있으면 요청에서도 잡지만(탐지 규칙), base64 값만 따로 나오거나 풀어 낸 비밀번호가 나오면 못 잡는다. 이 기능은 둘 다 가져와 둔다.
- 꺼도 이미 가져온 값은 잊지 않는다.

### 결과와 잘못 가져온 값

- 결과는 개수만 남긴다. 로그에 `[learn] 파일 3개: SECRET+2 (가져오지 않음: 나올 때 어차피 잡힘 4개, 너무 약함 1개)` 꼴로(프로젝트 비밀 파일·자격증명 파일을 켰으면 앞에 `프로젝트 5개, `·`자격증명 파일 2개, `) 남고 대시보드 **설정** 탭 **파일에서 가져오기**의 **지금 가져오기** 아래에도 나온다. 파일을 하나도 찾지 못한 경로가 있으면 대시보드 **개요** 탭에 경고가 뜬다(경로는 **실제 값 보기**를 켜야 보인다).
- 잘못 가져온 값은 `allow`에 넣는다. 넣으면 기억한 값을 잊고, 다음에 훑을 때도 다시 가져오지 않는다. `allow`에 넣지 않고 잊기만 하면 파일에 그대로 있는 값을 다음에 훑을 때 다시 가져온다.
- 설정이나 파일에서 빠져도 가져온 값은 잊지 않는다(잊으려면 [값 잊기](operations.md#값-잊기)).

## 환경변수

| 변수 | 뜻 |
|---|---|
| `TRUSTBUTMASK_CONFIG` | 설정 파일 경로 |
| `TRUSTBUTMASK_PORT` | 포트. `config.json`의 `port`보다 우선 |
| `TRUSTBUTMASK_VAULT_FILE` | 값 기억 파일 위치(기본 `~/.local/state/trustbutmask/vault.bin`) |
| `TRUSTBUTMASK_VAULT=memory` | 파일·키 저장소 없이 메모리에만 기억 |
| `TRUSTBUTMASK_VAULT=file` | 키를 OS 키 저장소 대신 값 기억 파일 옆 `vault.key`(권한 0600)에 둔다. [키 보관 위치](operations.md#키-보관-위치) 참고 |
| `TRUSTBUTMASK_DUMP_DIR` | 디버그용. 실제로 내보낸(마스킹한) 본문(`…_v1_messages.json`)과, 복원하기 전 업스트림 응답(`….reply.sse`·`….reply.json`, 성공한 `/v1/messages`만)을 이 폴더에 쓴다. 응답에는 원래 값 대신 자리표시자가 있지만, 탐지하지 못한 값이나 서버 도구(웹 검색 등) 결과는 원문 그대로일 수 있다. 파일은 기본 권한으로 쓰이니 다 보면 지운다. 헤더는 쓰지 않는다 |
| `TRUSTBUTMASK_INSPECTOR_PYTHON` | `inspectBinary`의 OCR 검사기를 돌릴 python(기본 `trustbutmask inspector-setup`이 만든 `~/.local/state/trustbutmask/inspector/bin/python`) |
| `TRUSTBUTMASK_INSPECT_MAX_PAGES` | OCR 검사기가 읽는 PDF 쪽수 상한(기본 20). 넘으면 읽지 못한 파일로 친다 |
| `TRUSTBUTMASK_SHADOW_MODEL` | 개발용. AI 관찰 모드를 이 폴더의 탐지 모델로 켠다(`shadowMode`와 상관없이). 서비스에는 전달되지 않는다 |

설치 스크립트로 등록한 서비스(launchd·systemd)에는 설치할 때 셸에 설정돼 있던 `TRUSTBUTMASK_CONFIG`·`TRUSTBUTMASK_PORT`·`TRUSTBUTMASK_VAULT_FILE`·`TRUSTBUTMASK_VAULT`와 `CLAUDE_CONFIG_DIR`(`learnProjects`가 프로젝트 목록을 찾는 곳)만 전달된다. `TRUSTBUTMASK_INSPECTOR_PYTHON`·`TRUSTBUTMASK_INSPECT_MAX_PAGES`도 전달되지 않으므로 서비스는 기본 venv와 20쪽 상한을 쓴다. `TRUSTBUTMASK_DUMP_DIR`은 `npm start`로 직접 띄울 때만 쓴다. `TRUSTBUTMASK_VAULT`에 `memory`·`file` 말고 다른 값을 넣으면 TrustButMask가 시작하지 않고 install도 멈춘다(아무것도 쓰지 않는다).

무엇을 어떻게 탐지하는지(IP 구분 포함)는 [탐지 규칙](detection.md)에 있다.
