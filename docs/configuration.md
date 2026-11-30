# 설정

설치와 빠른 시작은 [README](../README.md)를 본다.

## 설정 파일

위치는 `~/.config/trustbutmask/config.json`이다(`TRUSTBUTMASK_CONFIG`로 바꿀 수 있다). 보통은 대시보드에서 고친다(아래 "대시보드에서 고치기"). 직접 쓰려면 TrustButMask 폴더에서 예시 [config.example.json](../config.example.json)을 복사한다.

```sh
mkdir -p ~/.config/trustbutmask && cp config.example.json ~/.config/trustbutmask/config.json
```

예시 항목(`홍길동`, 예시 도메인 등)은 그대로 두면 실제로 가리므로 모두 빼고 회사 값으로 바꾼다. 고친 뒤에는 프록시를 다시 시작하거나 대시보드의 **파일 내용 적용**을 누른다.

```json
{
  "port": 8787,
  "dictionary": ["Project Falcon", "홍길동"],
  "domains": ["acme-internal.example.com"],
  "allow": ["public@company.example.com"]
}
```

- `port`: 기본 8787. 바꾸면 설치 스크립트를 다시 실행한다([운영](operations.md#프록시-다시-시작멈추기) 참고).
- `upstream`: 요청을 넘길 주소. 기본 `https://api.anthropic.com`. 사내 LLM 게이트웨이를 거쳐야 하면 그 주소(경로 포함)를 넣는다. 대시보드에서 바꿀 때의 제한은 아래 [대시보드에서 고치기](#대시보드에서-고치기)에 있다(설정 파일에는 http 주소도 넣을 수 있다).
- `dictionary`: 가릴 단어. 자동으로 못 찾는 기밀(코드명, 고객사명, 사람 이름)을 넣는다.
  - 대소문자와 한글 자모 분리(NFD) 형태에 상관없이 가린다(`ACME_URL`, `src/acme/`). 표기마다 이름표가 따로 붙어 원래 표기 그대로 복원된다.
  - 너무 짧거나 흔한 단어는 일반 문장까지 가려지니 피한다. 1글자 항목은 무시한다.
  - 한 낱말 항목은 다른 낱말 안에서도 가린다(`zentrox_api`·`ZentroxClient`).
  - 여러 낱말 항목은 코드에서 쓰는 모양도 가린다. 낱말 사이가 `_`·`-`·`.`·`+`(URL 쿼리의 공백)·공백인 것과 붙여 쓴 것이다(`Zentrox Labs` → `zentrox_labs`·`Zentrox.Labs`·`Zentrox+Labs`·`ZentroxLabs`).
    - 붙여 쓴 모양은 홀로 선 낱말일 때만 가린다. 그래서 `New York`은 `newyorker` 안에서 걸리지 않는다. 다만 붙이면 흔한 낱말이 되는 항목은 그 낱말이 혼자 쓰인 곳도 가린다(`In Sight` → `insight`).
    - 낱말 순서가 다르면 잡지 않고, 한 글자 낱말이 든 항목(`A Team`)은 넓히지 않는다.
  - `domains`에도 있는 값은 도메인으로 가린다(네트워크 명령에서 신뢰 호스트로 복원되도록).
  - 정규식 항목: `{ "pattern": "CUST-\\d{6}", "regex": true }`. 회원번호·주문번호·티켓 ID처럼 형식만 정해진 ID용이다. 이름표는 `DICT`로 붙는다.
    - 쓴 그대로 대소문자를 구분한다. 무시하려면 `(?i:cust)-\\d{6}`처럼 쓴다.
    - 너무 넓은 패턴(`\\d+`)은 모든 숫자를 가린다. 요청의 새 문자열마다 돌리므로 역추적이 폭발하는 패턴(`(a+)+`)도 피한다.
    - 앞뒤를 보는 패턴(`(?<=ID:)\\d+`)은 걸린 값이 없으면 대시보드가 사용 여부를 판단할 수 없어 설정 카드의 `아직 안 나옴` 표시가 붙지 않는다.
    - 잘못된 정규식, `regex`가 `true`/`false`가 아닌 항목, `pattern`·`regex` 밖의 키(`comment` 등)가 있는 항목이면 프록시가 시작하지 않는다.
    - 기본으로 잡지 않는 플랫폼의 계정 주소(GitHub·GitLab 등)를 가리려면 아이디만이 아니라 호스트째 맞추는 패턴을 쓴다: `{ "pattern": "github\\.com/[A-Za-z0-9-]{1,39}", "regex": true }`. 걸린 값은 어디에 나와도 가리므로, 아이디만 맞추면(`(?<=github\\.com/)…`) 같은 이름의 패키지·폴더 이름까지 가린다([메신저·SNS 계정](detection.md#탐지하는-것)을 호스트째 기억하는 것과 같은 이유). 이 패턴은 의존성 저장소 주소(`github.com/nodejs/…`)까지 모두 가려 기억하므로, 가릴 조직·사용자만 맞추는 편이 낫다(`github\\.com/(?:my-org|my-user)\\b`).
- `domains`: 가릴 도메인. 하위 도메인까지, 대소문자 무관하게 기반 도메인 부분을 가린다(`admin.⟦DOMAIN_1⟧`). 경계를 보지 않으므로 `notacme-internal.example.com`처럼 그 문자열을 포함하는 다른 도메인도 그 부분이 가려진다(복원되므로 결과는 같다).
  - 한글 도메인(`회사.example.com`)도 넣을 수 있다. 한글 표기와 `xn--` 표기를 둘 다 가리고, 각각 다른 이름표로 기억해 쓴 그대로 복원한다(자모가 분리된 NFD 표기도 가린다). 어느 쪽 표기로 넣어도 같다.
  - 점을 다르게 쓴 모양도 가린다: 보고서·메일의 우회 표기(`acme-internal[.]example[.]com`, `(dot)`, ` dot `), 점으로 쓰이는 유니코드 글자(`。`), 파일·리소스 이름의 `_`·`-`(`STAR_acme-internal_example_com.crt`). `-`·`_` 모양은 코드 이름 속에서도 가린다: GitHub 조직(`github.com:acme-internal-example-com/app`), npm 스코프, 환경변수(`ACME_INTERNAL_EXAMPLE_COM_TOKEN`). 그래서 이런 이름이 든 `git clone`·`ssh`는 신뢰 호스트에만 접속하는 명령이 아니어서 복원하지 않고 훅이 막는다. 역순 표기(`com.example.app` 같은 앱 패키지 이름)는 잡지 않는다.
- `allow`: 가리지 않을 값(오탐 예외). 이 컴퓨터의 사용자명·PC 이름을 가리지 않으려면 여기에 넣는다. 보이는 모양 하나만 넣어도 그 이름의 다른 모양(`.local`·소문자, 사용자명이면 홈 폴더 이름)까지 뺀다([탐지 규칙](detection.md#탐지하는-것)). 이메일은 보통 주소를 넣으면 그 주소의 우회 표기(`[at]`·`[.]`)도 가리지 않는다(정규식 항목도 보통 표기로 되돌려 맞춘다).
  - 값 단위라서, 허용한 이메일이라도 그 도메인이 `domains`에 있으면 도메인 부분은 가려진다(`support@⟦DOMAIN_1⟧`).
  - 메신저·SNS 계정과 낱말일 수 있는 링크 코드는 호스트째(`x.com/vitejs`) 기억하지만, 아이디·코드만(`vitejs`) 넣어도 뺀다. 회사 공식 계정이나 공개 영상처럼 가릴 필요가 없는 것에 쓴다. 호스트째 넣으면 그 주소만 빼므로 `twitter.com/vitejs`는 계속 가린다.
  - 인코딩된 모양(`%40`, `&#64;` 등)에만 맞는 항목이면, 풀어 쓴 값은 계속 가려도 그 인코딩된 모양은 그대로 보낸다([인코딩된 값](detection.md#인코딩된-값)).
  - 이미 기억한 값을 넣으면 그 값도 잊는다. 대시보드에서 저장할 때와 프록시가 시작할 때 한다(파일을 직접 고쳤다면 재시작이나 대시보드의 **파일 내용 적용**). 그 값만 잊고 다른 이름표 번호는 그대로다([값 잊기](operations.md#값-잊기)).
  - 정규식 항목: `{ "pattern": "qa\\d+@corp\\.example\\.com", "regex": true }`. 탐지된 값 **전체**가 패턴과 맞을 때만 예외로 둔다(`test`라는 패턴이 `test`를 포함한 비밀번호·키까지 빼 주지 않도록). 값만 놓고 검사하므로 앞뒤 보기는 값 안쪽만 본다. `(?!qa-admin)qa[\\w-]+@corp\\.example\\.com`(이 접두어만 빼고 허용)는 되고, 값 바깥 글을 보는 `(?<=ID:)\\d+`는 어떤 값과도 맞지 않는다(시작할 때 경고).
  - 따로 넣지 않아도 가리지 않는 이메일: `example.com`·`.org`·`.net`, `.test`·`.invalid`·`.example` 도메인, `git@github.com`, `git@gitlab.com`, `noreply@anthropic.com`. GitHub noreply 주소(`숫자ID+사용자명@users.noreply.github.com`)는 계정을 가리키므로 가린다. 가려진 주소는 `git push`·`gh`처럼 제3자에게 보내는 명령에 복원되지 않아 훅이 막는다. 숨길 필요가 없으면 그 주소를 넣거나 `{ "pattern": "[^@]+@users\\.noreply\\.github\\.com", "regex": true }`로 전부 뺀다.
  - 따로 넣지 않아도 가리지 않는 IP: 잘 알려진 공개 DNS(Google, Cloudflare, Quad9, OpenDNS의 IPv4·IPv6 주소). 정확히 그 주소일 때만 빼고, 0을 덧붙인 표기 등은 가린다. `dictionary`에 넣으면 가린다.
    - 가리지 않은 공개 DNS 주소는 신뢰 호스트가 아니므로, `dig @<공개 DNS> <가릴 도메인>` 같은 명령에서는 가릴 도메인을 복원하지 않는다(그 도메인 이름을 외부 리졸버에 묻지 않도록). 주소가 가려지는 리졸버(사설 IP 등. 루프백 `127.0.0.1`은 안 된다)를 쓰거나 `@`를 빼면 된다.
- `allowBinary`: 이미지·PDF(base64)를 보낼지. 안을 가릴 수는 없어서, 보낼 때는 안의 글자를 읽어 가릴 값이 보이면 그 파일을 빼고 보내고(`inspectBinary`) 메타데이터는 뺀다([메타데이터 정리](how-it-works.md#이미지pdf-메타데이터-정리)). 빼 두면 글자 검사가 켜져 있을 때(`inspectBinary`가 `"strip"`(기본)이나 `"block"`) `true`, `"off"`일 때 `false`다. 검사 없이 보내는 것은 `"inspectBinary": "off"`와 `"allowBinary": true`를 둘 다 적었을 때뿐이다. `false`면 이미지·PDF가 든 요청을 막는다.
- `binaryCleanFail`: `allowBinary`일 때 메타데이터를 정리하지 못한 파일(정리하지 못하는 형식이나 해석하지 못한 구조)을 `"send"`(기본)면 그대로 보내고, `"block"`이면 그 요청을 막는다. 정리하지 못하는 것은 주로 암호화된 PDF, 메타데이터가 압축된 객체 스트림 안에 있는 PDF, 형식을 모르거나(media type과 달리 BMP·HEIC인 파일 등) 구조가 깨지거나 예상과 다른 파일, 표준 형식이 아닌 base64다. 자세한 목록은 [처리 흐름](how-it-works.md#이미지pdf-메타데이터-정리)에 있다. 대시보드에서는 바꾸지 않는다.
- `inspectBinary`: `allowBinary`일 때 이미지·PDF 속 글자를 읽어 탐지기와 기억한 값에 비춰 본다. `"strip"`(기본)은 가릴 값이 보이면 그 파일만 빼고 보낸다. 빠진 자리에는 모델에게 "이 이미지(PDF)는 가릴 값(찾은 종류)이 보여 빼고 보냈으니 사용자에게 알리라"는 영어 안내 글이 들어가고, 대화는 그대로 이어진다(Claude Code 화면의 대화에는 이미지가 그대로 남는다). 대화에 남은 그 파일은 매 턴 같은 안내로 바뀌어 나간다. `"block"`은 그 요청 전체를 막고(Claude Code에 찾은 값의 종류만 알린다), 그 파일이 대화에 남아 있는 동안 다음 요청도 막힌다. `"off"`는 읽지 않고 보낸다. 검사 프로그램을 설치하지 않았으면 이미지·PDF는 읽지 못한 파일이 되어 빠지거나 막힌다(`inspectFail`). 파일 안을 가리지는 않는다(감지만). 오탐이면 그 값을 `allow`에 넣는다(이미지·PDF 속 글자도 같은 탐지기를 거친다). 글자는 별도 Python 프로세스(`inspector/`, OCR은 PP-OCRv5 한국어 모델, PDF는 PDFium의 텍스트 층과 쪽마다 그린 그림의 OCR. 고른 이유는 [엔진 선택 기록](binary-inspect.md))가 읽으므로 먼저 `npm run inspector-setup`으로 설치한다(Python 3.11 이상 또는 uv, 패키지는 `inspector/requirements.txt`의 버전·해시 그대로, 처음 한 번 OCR 모델을 내려받음). 실행 중에는 모델을 내려받지 않으므로, TrustButMask를 업데이트한 뒤 프록시 로그나 세션 시작 줄에 OCR 모델이 없다고 나오면 `npm run inspector-setup`을 다시 실행한다(프록시는 다시 시작하지 않아도 된다). 같은 파일은 매 턴 다시 실려도 한 번만 읽는다(시간 초과·검사 프로그램이 멈추거나 오류가 난 경우, 설치·모델이 없는 경우는 기억하지 않아 다음 요청에서 다시 읽는다). 시작할 때만 읽고 대시보드에서는 아직 바꾸지 못한다. 기억한 값에는 이 컴퓨터의 사용자명·PC 이름도 있어서, 터미널 프롬프트가 보이는 스크린샷은 빠진다(`"block"`이면 막힌다). OCR은 완전하지 않다: 이미지에서 값의 약 80%를 찾고(비밀키는 약 70%), 회전 표시 없이 옆으로 누운 글자는 거의 읽지 못한다([엔진 선택 기록](binary-inspect.md)).
- `inspectFail`: 글자를 읽지 못한 파일(검사 프로그램을 설치하지 않음, 시간 초과, 열 수 없는 파일, 움직이는 이미지, 암호화된 PDF, 20쪽 넘는 PDF 등)을 `"send"`면 보내고, `"block"`(기본)이면 가릴 값이 보인 파일과 똑같이 다룬다(`inspectBinary`가 `"strip"`이면 빼고 보내고, `"block"`이면 막는다). 요청 하나는 파일 전부를 합쳐 60초까지만 기다리고, 그때까지 못 읽은 파일은 "아직 검사 중"으로 친다. 검사는 그 뒤에도 계속되어 Claude Code가 다시 보낸 요청은 그 결과로 판단한다(아직 검사 중이라 뺀 파일은 검사가 끝나 값이 없으면 다음 요청부터 실려 나가고, `"send"`로 한 번 나간 파일도 나중에 값이 보이면 다음 요청부터 빠지거나 막힌다). Claude Code가 기다리다 연결을 끊어도 같다. 검사 프로그램이 파일 하나를 2분 안에 끝내지 못하면 그 파일은 시간 초과이고, 다음 요청에서 처음부터 한 번 더 읽는다. 두 번 모두 넘기면 프록시를 다시 시작할 때까지 다시 읽지 않고 실패로 친다.
- `learn`: 프로젝트 폴더 바로 아래가 아니라 `learnProjects`가 읽지 않는 비밀 파일. 예: `["~/work/*/.env.local"]`. 대부분은 적을 필요가 없다. 아래 [미리 기억하기](#미리-기억하기-learn)를 본다.
- `learnCredentials`: `true`면 잘 알려진 자격증명 파일(`~/.aws/credentials` 등)도 형식에 맞춰 읽어 미리 배운다. 기본은 꺼져 있다. 아래 [자격증명 파일](#자격증명-파일-learncredentials)을 본다.
- `learnProjects`: `true`면 Claude Code가 작업한 프로젝트마다 `.env`·`.env.local`도 읽어 미리 배운다. 기본은 꺼져 있다. 아래 [미리 기억하기](#미리-기억하기-learn)를 본다.
- `include`: 팀 공용 설정 파일. 예: `["~/work/security/trustbutmask-team.json"]`. 아래 [팀 공용 설정](#팀-공용-설정-include)을 본다.

### 시작할 때 하는 검사

설정이 틀리면 프록시가 시작하지 않는다. 로그에서 원인을 확인한다([운영](operations.md#프록시-다시-시작멈추기)).

- JSON 문법 오류, 값 형식이 틀린 키(`"allowBinary": "false"`처럼 문자열로 쓴 불리언 등), 1~65535 밖의 `port`
- 모르는 최상위 키(`dictonary` 같은 오타, `$schema`·`comment`도)
- 잘못된 정규식이나 도메인
- `include`의 파일이 없거나 틀렸을 때(팀 단어 없이 돌면 그 단어가 그대로 나가므로)
- `install.mjs`도 같은 검사를 먼저 하고, 틀리면 아무것도 바꾸지 않고 멈춘다(설정만 Claude Code를 죽은 포트로 돌려놓지 않도록).
- `TRUSTBUTMASK_PORT`는 10진수만 받고, 빈 값이면 설정 파일의 `port`를 쓴다.

### 대시보드에서 고치기

대시보드([운영](operations.md#통계-대시보드))의 **설정**을 펼치면 `dictionary`(가릴 단어), `domains`(가릴 도메인), `allow`(가리지 않을 값), `allowBinary`(이미지·PDF), `learnCredentials`·`learnProjects`(미리 기억하기의 자격증명 파일·프로젝트 .env), `upstream`(API 주소)을 바꿀 수 있다. `port`는 보여 주기만 한다. 바꾸면 Claude Code의 `ANTHROPIC_BASE_URL`도 바꿔야 해서 설치 스크립트로 한다.

- 넣거나 뺄 때마다 저장하고 **바로 적용**한다. 재시작은 필요 없다. 이미 보내는 중인 요청은 바뀌기 전 설정으로 끝난다.
- 적용하면 전송 기록을 비워서, 다음 요청은 대화 전체를 새 설정으로 다시 가린다(재시작했을 때와 같다). 그래서 지금 넣은 단어는 대화의 앞부분에서도 가려지고, 대신 프롬프트 캐시가 한 번 깨지고 통계도 한 번 더 센다.
- 덜 가리게 되는 변경(단어·도메인 빼기, 가리지 않을 값 넣기, 이미지·PDF 켜기, API 주소 바꾸기. 설정 파일에서 직접 고친 `binaryCleanFail`을 `"send"`로 바꾼 것도 적용할 때)은 확인 창을 거친다. 단어·도메인을 빼면 남은 설정이 더는 찾지 않는 기억한 값도 저장할 때 잊고(앞뒤 문맥을 보는 정규식 단어는 예외), 가리지 않을 값에 넣은 값도 저장할 때 잊는다([값 잊기](operations.md#값-잊기)).
- 저장 전에 시작할 때와 같은 검사를 하고, 틀리면 아무것도 바꾸지 않는다. 1글자 단어도 여기서는 거부한다(파일에서는 무시된다). 도메인 칸에는 주소를 통째로 붙여 넣어도 도메인만 남긴다(`https://Admin.Acme.example.net/login` → `admin.acme.example.net`).
- 파일은 통째로 다시 쓴다(들여쓰기 2칸, 본인만 읽기 0600). 심볼릭 링크면 링크는 두고 가리키는 파일에 쓴다(그 파일이 아직 없어도). 기본값과 같은 키는 빼고(대시보드에서 고른 `"allowBinary": false`는 남긴다. 빼 두면 글자 검사를 켰을 때 보내기로 바뀌어서다), 대시보드가 고치지 않는 키(`port`, `learn`, `include`, `inspectBinary`, `inspectFail`)는 그대로 둔다. 페이지가 읽은 뒤 누가 파일을 고쳤다면 저장을 거부하고 다시 읽는다.
- 파일을 직접 고치고 재시작하지 않았다면 설정 위에 "아직 적용되지 않았습니다"와 무엇이 바뀌었는지가 뜬다(`inspectBinary`·`inspectFail`은 시작할 때만 읽어서 표시되지 않고, 바꾸면 프록시를 다시 시작해야 한다). **파일 내용 적용**을 누르거나, 대시보드에서 무엇이든 바꾸면 함께 적용된다. 그중 덜 가리게 되는 것(단어 빠짐, API 주소 변경 등)이 있으면 적용 전에 목록을 보여 주고 묻는다. 대시보드에서 바꾸던 중이면 취소할 때 그 변경도 저장하지 않는다.
- 대시보드의 **미리 가려 보기**에 문장을 넣으면 입력하는 대로 지금 설정과 기억한 값으로 실제로 가린 결과를 보여 준다. 사본으로 가리므로 기억에 남지 않고, 요청은 이 컴퓨터의 프록시에서 끝난다. 설정을 저장하거나 값을 잊으면 입력칸의 문장을 다시 가려 보여 주므로, 단어를 넣은 효과를 곧바로 확인할 수 있다.
- API 주소(업스트림)를 바꿀 때는 `https://`만 받는다. `http://`는 이 컴퓨터(localhost, 127.0.0.1, ::1)의 게이트웨이일 때만 되고, 프록시 자기 주소는 요청이 끝없이 돌아오므로 거부한다. 주소에 사용자 이름·비밀번호, `?`, `#`가 있어도 거부한다(요청이 모두 실패한다). 파일에 직접 쓴 값은 시작할 때 이 검사를 하지 않고, 대시보드도 업스트림을 바꾸지 않는 저장에서는 그 값을 문제 삼지 않는다. 업스트림이 기본값이 아니면 대시보드 맨 위에 계속 경고가 뜬다. 업스트림에는 Claude 로그인 정보도 함께 가므로, 직접 바꾼 게 아니면 되돌린다.

## 팀 공용 설정 (include)

회사 코드명·고객사명·사내 도메인처럼 팀원 모두가 가려야 하는 목록은 파일 하나로 나눠 쓸 수 있다. 공유 드라이브나 사내 저장소에 두고, 각자 설정 파일의 `include`에 경로를 적는다.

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
- 공용 파일이 바뀌면 재시작하거나 대시보드의 **파일 내용 적용**을 누른다. 공용 파일에서 뺀 단어·도메인으로 기억한 값은 적용할 때 잊는다(각자의 목록에 남아 있으면 계속 가린다). 실행 중에 공용 파일을 읽을 수 없게 되면 마지막으로 읽은 내용으로 계속 가리고, 고치기 전까지 설정을 저장할 수 없다.
- 경로는 `/`나 `~/`로 시작해야 한다.

### 프록시를 거치게 강제하기 (관리 설정)

설치 스크립트는 각자의 `~/.claude/settings.json`에 `ANTHROPIC_BASE_URL`을 넣을 뿐이라, 사용자가 이 항목을 빼면 프록시를 건너뛴다. 회사 PC를 관리하는 관리자는 Claude Code의 [관리 설정](https://code.claude.com/docs/en/managed-settings)으로 이것을 막을 수 있다. 관리 설정은 사용자·프로젝트 설정과 셸 환경변수보다 우선한다.

관리자 권한으로 아래 위치에 파일을 둔다. 이 폴더의 `*.json`은 `managed-settings.json` 뒤에 이름순으로 합쳐진다.

- macOS: `/Library/Application Support/ClaudeCode/managed-settings.d/50-trustbutmask.json`
- Linux: `/etc/claude-code/managed-settings.d/50-trustbutmask.json`

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8787",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
    "DISABLE_FEEDBACK_COMMAND": "1",
    "ENABLE_CLAUDEAI_MCP_SERVERS": "false"
  },
  "allowedProviders": ["customEndpoint"],
  "disableRemoteControl": true,
  "enableArtifact": false,
  "permissions": { "deny": ["RemoteTrigger"] }
}
```

- `ANTHROPIC_BASE_URL`은 설치 스크립트가 쓰는 값과 글자까지 같게 쓴다(`port`를 바꿨으면 그 포트).
- `allowedProviders: ["customEndpoint"]`가 있으면 Claude Code는 관리 설정의 `env`가 고정한 주소로만 접속하고, 다른 주소나 Anthropic API 직접 접속은 시작할 때 거부한다. Claude Code v2.1.285 이상이 필요하다.
- 나머지는 프록시를 거치지 않는 Claude Code 통신(`/feedback`, Remote Control, Artifact, 클라우드 예약 작업, claude.ai 커넥터 등)을 끈다. 관리 설정 없이 각자 끄려면 설치 스크립트에 `--harden`을 붙인다([보안 검토용 요약](security-review.md#claude-code가-프록시를-거치지-않고-보내는-것)).
- 프록시는 여전히 PC마다 설치 스크립트로 띄워야 한다. 프록시가 꺼져 있으면 Claude Code 요청이 실패할 뿐 가리지 않은 채 나가지는 않는다.
- 이미 다른 경로로 관리 설정을 배포하고 있다면:
  - **MDM 프로파일(macOS plist)이 있으면** 기본 동작(`managedSourcesBehavior: "first-wins"`)에서는 그 소스 하나만 쓰고 이 파일의 `allowedProviders`·`disableRemoteControl`은 무시한다. `env`만은 소스마다 변수 단위로 합쳐진다. 같은 키를 MDM 프로파일에 넣는다.
  - **claude.ai 관리 콘솔(서버 관리 설정)은** 기본값이 아닌 `ANTHROPIC_BASE_URL`을 쓰는 세션에 적용되지 않는다. TrustButMask를 쓰면 콘솔로 배포하던 정책이 빠지므로, 그 정책을 MDM이나 이 파일로 옮긴다.
- 이 예시는 주소만 고정하고 [이름표 잔존 검사 훅](operations.md#이름표-잔존-검사-훅)은 강제하지 않는다. 사용자가 각자의 설정에서 훅을 빼면 복원 정책이 완성되지 않는다. 훅까지 강제하려면 관리 설정의 `hooks`에 넣는다(형식은 설치 스크립트가 `~/.claude/settings.json`에 쓰는 것과 같다). 설치 스크립트의 훅 명령은 그 PC의 node 절대 경로와 저장소 경로를 쓰므로, 모든 PC에 node와 저장소를 같은 위치에 두어야 한다. `allowManagedHooksOnly`를 켜면 각자 설치한 훅은 돌지 않으므로 이때는 관리 설정에 훅이 반드시 있어야 한다.
- 관리자 권한이 있는 사용자는 이 파일도 고칠 수 있다(MDM으로 다시 배포하는 이유). WSL의 `/etc/claude-code`는 일반 사용자도 고칠 수 있다.
- 적용되었는지는 Claude Code의 `/status`(Setting sources 줄)나 `claude doctor`로 확인한다.

## 미리 기억하기 (learn)

비밀번호(`DB_PASSWORD=…`)나 AWS 계정 ID(ARN 속)는 주변 문맥이 있어야 알아본다. 그 값이 문맥 없이 먼저 나오면(로그, 메모리 파일) 한 번은 나간다. 문맥이 있는 파일을 먼저 훑어 두면 처음부터 가려진다. 프록시가 파일을 읽을 뿐 내용은 보내지 않는다. 읽기에 실패해도 경고만 남기고 평소처럼 가린다.

### 무엇을 읽나

- **프로젝트 .env:** 설정 `learnProjects`(대시보드 **설정**의 **미리 기억하기**에서 **프로젝트 .env 파일**, 기본 꺼짐)를 켜면 Claude Code가 작업한 프로젝트 폴더(`~/.claude.json`의 프로젝트 목록. `CLAUDE_CONFIG_DIR`가 있으면 그 폴더의 것)마다 `.env`와 `.env.local`만 읽고, 하위 폴더는 보지 않는다. 켜 두면 새 프로젝트도 다음에 읽을 때(아래 읽는 때) 들어간다.
- **`learn`에 적은 파일:** 늘 읽는다. 비밀이 모인 파일만 적는다. 소스 폴더 전체를 적으면 테스트용 가짜 비밀번호까지 배운다.
- **자격증명 파일:** 설정 `learnCredentials`를 켜면 아래 [자격증명 파일](#자격증명-파일-learncredentials)도 읽는다.
- 읽는 때는 셋 다 같다: 프록시가 시작할 때, 대시보드에서 설정을 저장할 때, 대시보드의 **지금 읽기**를 누를 때. `learn`은 파일에서만 고치므로, 고친 뒤 재시작하거나 대시보드에서 무엇이든 저장하거나 **지금 읽기**를 누르면 반영된다.
- 새로 배운 값이 있으면 진행 중인 대화도 다음 요청부터 그 값을 가린다(프롬프트 캐시가 한 번 깨진다).
- 아래 규칙은 프로젝트 .env와 `learn`에 똑같이 적용된다.

### 경로 규칙

- 경로는 `/`나 `~/`로 시작해야 한다(서비스는 작업 폴더가 정해져 있지 않다).
- `*`·`**`·`{a,b}` 패턴을 쓸 수 있고, `node_modules`·`.git` 안은 보지 않는다. `*`·`**`는 숨김 폴더(`.cache` 등)를 찾지 않으므로, 숨김 폴더는 패턴에 이름을 적었을 때만 들어간다.
- 심볼릭 링크는 파일이면 읽고 폴더면 따라가지 않는다. 한 파일을 여러 경로로 찾아도(링크, 같은 프로젝트가 두 번, 패턴과 프로젝트가 겹침) 한 번만 읽는다.
- 패턴으로 찾은 파일 중 샘플·테스트처럼 보이는 것(`.env.example`, `.env.sample`, `.env.test`, `tests/`·`fixtures/` 안 등)은 가짜 값이 들어 있어서 읽지 않는다. 그런 파일도 읽히려면 패턴 없이 경로를 그대로 적는다.
- 1MB가 넘는 파일, 바이너리, 500번째 이후 파일은 건너뛴다. `learn`에 적은 파일을 프로젝트 파일보다 먼저 읽으므로, 프로젝트가 많아도 직접 적은 파일은 한도에 밀리지 않는다.
- 훑는 동안 프록시는 요청을 받지 못한다. 그래서 패턴 하나는 폴더 항목 2만 개까지만 훑고 멈춘다(`~/**/.env`처럼 넓은 패턴이면 일부만 훑고 대시보드에 경고가 뜬다. 다른 패턴은 영향을 받지 않는다). 비밀이 모인 파일이나 폴더를 직접 적는다.

### 무엇을 배우나

배운 값은 그 뒤 어디서나 문자열 일치로 가려지므로, 요청을 가릴 때보다 훨씬 적게 배운다(오탐 방지).

- 문맥이 있어야 알아보는 종류(비밀번호·키 대입값, AWS 계정 ID)만 배운다. 이메일이나 `sk-ant-…` 키처럼 값만 봐도 알아보는 것은 나올 때 어차피 가려지므로 배우지 않는다.
- 비밀번호·키는 키 이름이 비밀 낱말로 **끝나야** 한다(`DB_PASSWORD`, `client_secret`, `GITHUB_TOKEN`, `apiKey`, `PGPASSWORD`).
  - 요청을 가릴 때는 이름에 들어가기만 해도 잡지만, `SECRETS_MANAGER_REGION`, `DB_SECRET_NAME`, `PASSWORD_CHANGED_AT`의 값은 비밀이 아니라 설정이라 배우지 않는다.
  - 비밀 낱말로 끝나도 이름이나 페이지를 가리키는 키(`existingSecret`, `NextToken`, `page_token`, `csrf_token`)와 ARN 값은 배우지 않는다. 같은 값이 다른 파일에서 비밀 키에 대입되어 있으면 배운다.
  - 접속 주소의 비밀번호(`scheme://user:비밀번호@`), 한국어 비밀번호 메모, `Bearer`·`Basic` 토큰, Docker 설정의 `"auth"` 값도 배운다.
- 값도 비밀처럼 생겨야 한다. 10자 이상이고 글자가 고르게 섞여야 하며(한 글자만 되풀이하면 안 됨), 20자 미만이면 대문자·소문자·숫자·기호 중 세 가지 이상이 섞이고 흔한 낱말(`pass`, `admin`, `test`, `1234` 등)이 없어야 한다. 리전, 버전, 날짜, `이미지:태그`, 알고리즘 이름, 낱말을 이은 이름(`prod-db-credentials-v2`)은 배우지 않는다.
- AWS 계정 ID는 문서 예시처럼 숫자가 세 가지 이하이거나, 차례로 이어지거나, 같은 묶음이 되풀이되는(`123412341234`) 것을 뺀다.
- `allow`에 넣은 값은 배우지 않는다.

### 자격증명 파일 (learnCredentials)

AWS 비밀 액세스 키처럼 접두어가 없는 비밀은 값만 봐서는 알아보지 못해, 문맥 없이 먼저 나오면 한 번은 나간다. `"learnCredentials": true`(또는 대시보드 설정 **미리 기억하기**의 **자격증명 파일**)를 켜면 홈 폴더의 잘 알려진 자격증명 파일을 파일마다 형식에 맞춰 읽고, 그 형식이 비밀이라고 정한 칸의 값만 꺼낸다. 꺼낸 값도 위 [무엇을 배우나](#무엇을-배우나)의 거름망(값만 봐도 알아보는 것 제외, 강한 값만)을 그대로 거친다. 파일이 없으면 조용히 넘어가고(경고 없음), 읽지 못한 파일은 건너뛴다. 환경변수로 옮긴 위치(`AWS_SHARED_CREDENTIALS_FILE`, `DOCKER_CONFIG` 등)는 보지 않는다. 그런 파일은 `learn`에 적는다(이때는 형식이 아니라 위 키 이름 규칙으로 읽는다).

| 파일 | 꺼내는 값 |
|---|---|
| `~/.aws/credentials`, `~/.aws/config` | `aws_secret_access_key`, `aws_session_token`(`aws_security_token`). 키 ID(`AKIA…`)는 값만 봐도 알아본다. `#`·`;`로 시작하는 줄과 따옴표 밖의 ` #`·` ;`부터 줄 끝까지는 주석으로 뺀다. |
| `~/.config/gh/hosts.yml` | `oauth_token`. `gho_…` 토큰은 원래 알아보므로, 실제로는 접두어 없는 옛 토큰만 배운다. 키링에 둔 토큰은 파일에 없다. 주석 줄과 따옴표 밖의 ` #`부터는 뺀다. |
| `~/.npmrc` | `_authToken`, `_auth`(base64 `사용자:비밀번호`: 그 값과 풀어 낸 비밀번호), `_password`(base64: 그 값과 풀어 낸 비밀번호). `${NPM_TOKEN}` 같은 참조는 뺀다. 주석 줄(`#`·`;`)과 따옴표 밖의 ` #`·` ;`부터는 뺀다. |
| `~/.docker/config.json` | `auths`의 레지스트리마다 `auth`(base64 `사용자:비밀번호`: 그 값과 풀어 낸 비밀번호), `identitytoken`, `registrytoken`. 자격증명 도우미(`credsStore`)를 쓰면 파일에 값이 없다. |
| `~/.netrc` | 키워드 `password` 바로 다음 낱말(줄을 넘어도 되고, `"a b"`처럼 따옴표로 감싸면 `\"`로 따옴표를 넣을 수 있다). `#` 줄과 `macdef`부터 다음 빈 줄까지(매크로 본문)는 보지 않는다. |
| `~/.pgpass` | 줄마다 다섯 번째 칸(`호스트:포트:DB:사용자:비밀번호`, `\:`·`\\`를 푼 값). `#` 줄은 뺀다. |
| `~/.git-credentials`, `~/.config/git/credentials` | 줄마다 URL의 비밀번호(퍼센트 인코딩을 푼 값, 다르면 인코딩된 모양도). 뒤의 것은 git credential-store가 함께 읽는 XDG 위치다. |

podman `auth.json`, `~/.pypirc`, cargo `credentials.toml`, kube `config`, gcloud ADC(`application_default_credentials.json`)는 읽지 않는다. 필요하면 `learn`에 적는다(키 이름 규칙으로 읽는다).

- Docker `auth`가 `사용자:`(빈 비밀번호)로 풀리면 비밀번호는 배우지 않는다.
- Docker `auth`는 `"auth": "…"` 문맥이 있으면 요청에서도 잡지만(탐지 규칙), base64 값만 따로 나오거나 풀어 낸 비밀번호가 나오면 못 잡는다. 이 기능은 둘 다 미리 배운다.
- 꺼도 이미 배운 값은 잊지 않는다.

### 결과와 잘못 배운 값

- 결과는 개수만 남긴다. 로그에 `[learn] 파일 3개: SECRET+2 (배우지 않음: 나올 때 어차피 잡힘 4개, 너무 약함 1개)` 꼴로(자격증명 파일을 켰으면 앞에 `자격증명 파일 2개, `) 남고, 대시보드 맨 위 요약에도 나온다. 파일을 하나도 찾지 못한 경로가 있으면 대시보드에 경고가 뜬다(경로는 **실제 값 보기**를 켜야 보인다).
- 잘못 배운 값은 `allow`에 넣는다. 기억한 값은 잊고 다음에 훑을 때 다시 배우지 않는다. 잊기만 하면 파일에 그대로 있는 값을 다음에 훑을 때 다시 배운다.
- 설정이나 파일에서 빠져도 배운 값은 잊지 않는다(잊으려면 [값 잊기](operations.md#값-잊기)).

## 환경변수

| 변수 | 뜻 |
|---|---|
| `TRUSTBUTMASK_CONFIG` | 설정 파일 경로 |
| `TRUSTBUTMASK_PORT` | 포트. `config.json`의 `port`보다 우선 |
| `TRUSTBUTMASK_VAULT_FILE` | 값 기억 파일 위치(기본 `~/.local/state/trustbutmask/vault.bin`) |
| `TRUSTBUTMASK_VAULT=memory` | 파일·키 저장소 없이 메모리에만 기억 |
| `TRUSTBUTMASK_VAULT=file` | 키를 OS 키 저장소 대신 값 기억 파일 옆 `vault.key`(권한 0600)에 둔다. 아래 참고 |
| `TRUSTBUTMASK_DUMP_DIR` | 디버그용. 실제로 내보낸(가린) 본문(`…_v1_messages.json`)과, 복원하기 전 업스트림 응답(`….reply.sse`·`….reply.json`, 성공한 `/v1/messages`만)을 이 폴더에 쓴다. 응답에는 가린 값 대신 이름표가 있지만, 탐지하지 못한 값이나 서버 도구(웹 검색 등) 결과는 원문 그대로일 수 있다. 파일은 기본 권한으로 쓰이니 다 보면 지운다. 헤더는 쓰지 않는다 |
| `TRUSTBUTMASK_INSPECTOR_PYTHON` | `inspectBinary`의 검사 프로그램을 돌릴 python(기본 `npm run inspector-setup`이 만든 `~/.local/state/trustbutmask/inspector/bin/python`) |
| `TRUSTBUTMASK_INSPECT_MAX_PAGES` | 검사 프로그램이 읽는 PDF 쪽수 상한(기본 20). 넘으면 읽지 못한 파일로 친다 |

설치 스크립트로 등록한 서비스(launchd·systemd)에는 설치할 때 셸에 설정돼 있던 `TRUSTBUTMASK_CONFIG`·`TRUSTBUTMASK_PORT`·`TRUSTBUTMASK_VAULT_FILE`·`TRUSTBUTMASK_VAULT`만 전달된다. `TRUSTBUTMASK_INSPECTOR_PYTHON`·`TRUSTBUTMASK_INSPECT_MAX_PAGES`도 전달되지 않으므로 서비스는 기본 venv와 20쪽 상한을 쓴다. `TRUSTBUTMASK_DUMP_DIR`은 `npm start`로 직접 띄울 때만 쓴다. `TRUSTBUTMASK_VAULT`에 `memory`·`file` 말고 다른 값을 넣으면 프록시가 시작하지 않고, install도 멈춘다(아무것도 쓰지 않는다).

키 보관 위치:
- 기본은 OS 키 저장소다. macOS는 키체인 `trustbutmask` 항목, Linux는 Secret Service(`secret-tool`, GNOME Keyring·KWallet)의 `service=trustbutmask account=vault-key vault=<값 기억 파일 절대 경로>` 항목이다. Linux는 `secret-tool store`가 같은 항목을 덮어쓰므로 값 기억 파일마다 항목을 따로 둔다. 그래서 값 기억 파일을 옮기면 키를 찾지 못한다.
- WSL에서 Secret Service가 없으면 Windows DPAPI를 쓴다. `powershell.exe`(WSL interop)로 키를 현재 Windows 사용자에게 묶어 암호화하고, 그 결과를 값 기억 파일 옆 `vault.dpapi`(권한 0600)에 둔다.
  - 보호 수준: 폴더나 배포판 디스크가 통째로 새도 그 Windows 계정 밖에서는 풀지 못한다. 같은 Windows 사용자로 도는 프로그램은 풀 수 있다(GNOME Keyring과 같은 수준).
  - 우선순위: Secret Service가 있으면 그것을 먼저 쓴다. `vault.dpapi`가 한 번 생기면 그 뒤로는 키링이 생겨도 그 파일을 쓴다.
  - PowerShell을 쓸 수 없을 때: interop이 꺼져 있거나(`/etc/wsl.conf`의 `[interop] enabled=false`), 회사 정책으로 PowerShell이 막혀 있거나, 30초 안에 답이 없는 경우다. `vault.dpapi`를 만들기 전이면 키 저장소가 없는 것으로 치고(메모리 전용), 만든 뒤면 시작하지 않는다.
  - `powershell.exe`는 PATH와 `/mnt/c/Windows/System32/WindowsPowerShell/v1.0/`에서 찾는다. 드라이브를 다른 곳에 붙이고(`automount` `root`) Windows 경로를 PATH에서 뺐다면(`appendWindowsPath=false`) systemd 서비스가 찾지 못한다.
- `vault.dpapi`는 만든 Windows 사용자로만 풀린다. 배포판을 다른 PC로 옮기거나(`wsl --export`·`--import`) 관리자가 Windows 암호를 재설정하면 풀 수 없고, 기억한 값을 잃는다. 그때는 `vault.bin`과 `vault.dpapi`를 함께 지우고 새로 시작한다.
- 키 저장소 자체가 없으면(`security`·`secret-tool`이 없거나, 서버처럼 Secret Service가 없는 곳, interop이 꺼진 WSL, Windows) 값 기억 파일이 아직 없을 때만 경고를 내고 메모리 전용으로 돈다. 재시작하면 이름표 번호가 처음부터 다시 매겨지고 통계도 꺼진다.
- 키 저장소는 있는데 실패하면(잠김, 접근 거부) 시작하지 않는다. 대개 일시적이라, 서비스가 다시 띄울 때 풀려 있으면 정상으로 돈다. 메모리 전용으로 계속 돌면 값 기억 없이 조용히 실행 내내 돌기 때문이다. 잠금 해제·허용 창이 뜨면 답할 때까지 시작이 멈춰 있다.
- 값 기억 파일이 이미 있는데 키를 못 열면 시작하지 않는다(새 키를 만들면 기존 파일을 영영 못 풀기 때문).
- `TRUSTBUTMASK_VAULT=file`은 키를 `vault.key` 파일로 만든다. 값 기억 파일과 같은 폴더에 있으므로, 폴더째 복사되거나 백업이 새면 둘 다 함께 새어 암호화가 의미 없어진다. 키 저장소가 없는 곳에서 재시작 후에도 기억이 필요할 때만 켠다. 시작할 때마다 경고를 낸다.
- `vault.key`가 한 번 생기면 환경변수가 없어도 그 파일을 쓴다(설치 스크립트·대시보드도 같다). OS 키 저장소(WSL은 DPAPI 포함)로 돌아가려면 프록시를 멈추고 `vault.bin`과 `vault.key`를 함께 지운다(기억한 값은 사라진다).

무엇을 어떻게 탐지하는지(IP 구분 포함)는 [탐지 규칙](detection.md)에 있다.
