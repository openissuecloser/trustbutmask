# 변경 기록

버전마다 바뀐 점과, 업데이트할 때 따로 할 일을 적는다. 업데이트 방법은 [운영](docs/operations.md#업데이트)에 있다.

형식은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)를 따르고, 버전은 [유의적 버전](https://semver.org/lang/ko/)을 따른다. 1.0 전에는 마이너 버전에서도 설정이나 값 기억 파일 형식이 바뀔 수 있고, 그런 변경은 **할 일**에 적는다.

## [Unreleased]

이미지·PDF를 기본으로 보내되 글자를 읽어 가릴 값이 보이는 파일은 빼고, 국내 주소를 가린다.

**할 일:**

- 모두: [업데이트](docs/operations.md#업데이트) 절차대로 받은 뒤 `npm run inspector-setup`으로 글자 검사 프로그램을 설치한다. 설치하지 않으면 이미지·PDF가 모두 빠진 채 나간다(세션 시작 줄 아래에 안내가 뜬다).
- 이런 경우만:
  - 예전처럼 이미지·PDF가 든 요청을 막으려면: 대시보드 설정의 이미지·PDF에서 **요청을 보내지 않음**을 고르거나 설정에 `"allowBinary": false`를 넣는다.
  - `allowBinary`를 켜 두었고 예전처럼 검사 없이 보내려면: `"inspectBinary": "off"`를 넣는다.
  - `"inspectFail": "send"`를 넣어 두었다면: 검사 프로그램이 없거나 멈춘 동안 이미지·PDF가 검사 없이 나가니 확인한다.
  - `--harden`으로 설치했다면: claude.ai 커넥터도 끄도록 `node scripts/install.mjs --harden`을 다시 실행한다. 커넥터를 계속 쓰려면 하지 않는다.
  - 대시보드의 **프로젝트 .env 읽기** 버튼을 써 왔다면: 설정의 **미리 기억하기**에서 **프로젝트 .env 파일**을 켠다. 이제 **지금 읽기**는 켜 둔 것만 읽는다. 이미 배운 값은 그대로 남는다.

### 추가

- 국내 주소(`ADDRESS`): 시·군·구 이름이 붙은 도로명·지번 주소를 뒤의 동·층·호까지 가린다
- 이미지·PDF 속 글자 검사(`inspectBinary`, 기본 켜짐): 스크린샷·PDF의 글자를 읽어 가릴 값이 보이면 그 파일만 빼고 보낸다. PDF는 양식 칸을 그려 읽고, 쪽에 그려지지 않는 양식 칸 값·주석 메모·링크 주소·북마크·스크립트·첨부한 글 파일도 읽는다. XFA 양식은 채운 값을 XML로 읽는다. 메타데이터를 정리하지 못해 그대로 나가는 PDF는 문서 정보와 XMP도 읽는다. 읽을 수 없는 첨부 파일이나 소리·영상이 든 PDF는 읽지 못한 파일로 친다. 모델에는 뺐다는 안내가 가고 대화는 이어진다. 별도 Python 프로그램이라 `npm run inspector-setup`으로 설치한다([엔진 선택 기록](docs/binary-inspect.md))
- 이미지·PDF 속 QR 코드도 읽는다. 2단계 인증 설정 화면의 QR 코드(`otpauth://…?secret=…`)처럼 내용에 가릴 값이 있으면 글자에서 보인 것과 똑같이 그 파일을 빼거나 막는다. 이미 설치한 검사 프로그램에 들어 있는 OpenCV를 쓰므로 다시 설치하지 않아도 된다
- 인증 앱 내보내기 링크(Google Authenticator `otpauth-migration://`)의 데이터와 와이파이 공유 코드(`WIFI:…;P:…;;`)의 비밀번호를 비밀번호·키로 가린다. 글에서도 이미지·PDF 속 QR 코드에서도 잡는다
- 방향 표시 없이 옆으로 눕거나 뒤집힌 이미지·PDF 쪽도 돌려서 읽는다(태그를 잃은 휴대폰 사진, 옆으로 스캔한 쪽). 글자 줄 모양과 인식 점수, 이미 설치된 방향 분류 모델로 알아보므로 똑바른 화면은 거의 느려지지 않고(실제 스크린샷 평균 3~6%), 다시 설치하지 않아도 된다. 돌아간 그림은 2~4번 읽어 느리다
- `--harden`이 claude.ai 커넥터(Google Drive 등)도 끈다. 이 커넥터가 돌려준 결과는 프록시보다 먼저 원문으로 Anthropic의 중계를 지난다
- 대시보드 설정의 가릴 단어·도메인 옆에 그 항목으로 가린 횟수(`12번`)가 붙는다. 대소문자·코드식 표기·이메일 속 도메인까지 합친 대략의 규모다([운영](docs/operations.md#화면-구성))
- 설치를 마쳤는데 claude.ai 커넥터가 켜진 채로 남으면 설치 끝에 그 사실과 끄는 방법(`--harden`, 또는 settings.json에 이미 둔 값을 `"false"`로 바꾸기)을 한 줄로 알린다
- 여러 낱말로 된 가릴 단어를 `Zentrox+Labs`처럼 공백을 `+`로 쓴 모양으로도 가린다
- Hugging Face 조직 토큰(`api_org_`)과 Amazon Bedrock 단기 API 키(`bedrock-api-key-`)를 키 이름 없이도 가린다

### 변경

- 이미지·PDF 기본값을 막기에서 **값이 보이는 파일만 빼고 요청을 보냄**으로 바꿨다(위 할 일)
- 대시보드에 **이미지·PDF** 칸을 새로 두었다. 파일이 어떻게 됐는지(보냄·뺌·막음)를 세고, 뺀·막은 파일과 거기 보인 값을 볼 수 있다([운영](docs/operations.md#화면-구성))
- 대시보드 설정을 단순하게 했다. 이미지·PDF는 결과를 이름으로 쓴 선택지에서 고르고, 미리 기억하기 결과는 한 줄로 보인다. 메타데이터를 정리하지 못한 파일을 막을지는 설정 파일(`binaryCleanFail`)에서만 바꾼다
- 프로젝트 .env 미리 기억하기를 버튼 대신 켜고 끄는 설정(`learnProjects`, 기본 꺼짐)으로 바꿨다. 켜 둔 것은 프록시를 시작할 때와 설정을 저장할 때 읽는다
- README를 처음 보는 사람 기준으로 다시 짰다. 설치 스크립트 세부는 [운영](docs/operations.md#설치-스크립트)으로 옮겼다
- 다른 문서도 독자별로 정리했다. 사용 설명서의 막혔을 때에 오류 문구를 보강하고, 설정 문서 맨 위에 키 요약표를 두고, 보안 검토용 요약을 한 장으로 줄이고 측정 절차를 [측정](docs/measurement.md)으로 나눴다. 종류별로 놓치는 것은 [잡지 않는 것](docs/detection.md#잡지-않는-것)에 모았다
- 대시보드 **진단 요약 복사**에 보내기 직전 검사로 막은 요청의 진단(값 없이 종류·위치, 최근 것부터 3가지)과 이미지·PDF 글자 검사 방식, 검사 프로그램이 준비되지 않은 이유를 담는다. 그 오류를 알릴 때 로그를 찾지 않고 요약만 붙이면 된다
- 사람 이름·주소를 잡는 공개 모델 11개를 지금 탐지와 함께 쓰는 방식별로 재고 기록했다([모델 검토](docs/pii-models.md)). 도입은 보류했고 동작은 바뀌지 않는다

### 수정

- 터미널 색 코드가 값 중간이나 앞에 끼면 놓치던 문제. `grep --color`는 검색어 부분만 칠하므로 이미 기억한 비밀번호·주민번호·가릴 단어도 색 코드에 끊긴 채 그대로 나갔고, `password: ` 뒤 값이 색 코드로 시작하면 처음 보는 값도 놓쳤다. 이제 색 코드를 빼고 찾는다([인코딩된 값](docs/detection.md#인코딩된-값))
- 계좌번호를 공백으로 끊어 쓴 것(`계좌 NNN NNNNNN NN NNN`, 대화에서 흔한 모양), 새마을금고처럼 마지막 묶음이 한 자리인 것(4-4-4-1), `토스뱅킹`·`카뱅` 옆의 번호를 놓치던 문제. 공개 대화 개인정보 말뭉치(KDPII)에서 계좌번호를 45%에서 83%로 잡는다([KDPII로 규칙 점검](docs/pii-models.md#kdpii로-규칙-점검)). 공백으로 쓴 번호는 묶음 길이가 모두 같거나(4-4-4) 뒤에 단위·다른 숫자가 이어지면 잡지 않는다
- 열 이름을 `API Key`·`Client Key`·`Owner ID`처럼 띄어 쓴 표에서 그 열을 키 열로 보지 못해 아래 값을 놓치던 문제(`API_Key`·`Access Token`은 전에도 잡았다)
- 설정 문서 표(`| Option | Description |`) 안의 `| api_key | … |` 같은 행을 표의 열 이름 줄로 읽어, 아래 행의 설정 이름을 비밀번호로 가리던 문제. `|`·탭으로 나눈 이름 표가 열려 있으면 그 안의 열 이름 줄은 표 안의 한 행으로 본다. 함께, 키 열의 알고리즘·키 파일 이름(`AES-256`, `id_ed25519`)은 값으로 보지 않는다
- 줄 번호가 붙은 grep 결과(`customers.csv:3:id,여권번호,…`, Grep 도구)에서 표의 열 이름을 읽지 못해, 열 이름 줄이 함께 나와도 여권·계좌번호 같은 근처 낱말이 필요한 값과 비밀번호 열을 놓치던 문제
- 이름 목록(규칙·설정 이름, 측정 보고서)의 한 행을 표의 열 이름 줄로 읽어, 아래 행의 `…-api-token`·`SlackBotToken` 같은 이름을 비밀번호로 가리던 문제. 분수가 든 줄, 첫 칸이 짧은 번호인 줄, 첫 행이 키 열 밖의 칸 둘 이상을 되풀이하고 비밀 열에 이름을 둔 줄은 열 이름 줄로 보지 않고, 키 낱말이 든 이름 모양의 칸(마디 뒤에 숫자가 없는 것)은 값으로 보지 않는다. Markdown 표에서 백틱으로 감싼 값은 백틱 안쪽만 가린다(백틱 안의 여권·계좌번호는 이제 잡는다)
- 버전 번호(`Firefox/…`, `v…` 등)를 IP로 가리던 문제. 이미지·PDF에서는 그 파일이 빠졌다
- 특정한 긴 입력(JWT가 여러 번 섞인 base64url 글, 긴 YAML 주석 줄)에서 탐지가 느려져 프록시가 멈출 수 있던 문제 2건. JWT는 이제 base64url 글자 묶음이 시작하는 곳에서만 찾아, `x-eyJ…`처럼 글자 뒤 하이픈에 붙은 것은 잡지 않는다
- 바이너리 파일을 grep한 출력이 든 도구 결과에서 요청이 잘못 막히던 문제(값이 새는 문제는 아니었다)

## [0.2.0] - 2026-11-30

가리는 서비스 키 형식을 크게 늘리고, 대시보드 용어와 문서를 처음 보는 사람 기준으로 정리했다.

**할 일:** [업데이트](docs/operations.md#업데이트) 절차대로 받은 뒤 설치 스크립트로 서비스를 다시 시작한다. 설정·값 기억 파일 형식은 바뀌지 않았다. 새로 가리는 값이 늘어서, 그 값을 넣은 명령(예: Discord 봇 토큰이 든 `curl`)은 다른 비밀번호·키처럼 훅이 막는다.

### 추가

- 서비스 키 형식 30여 개 탐지: GitHub 비밀 검사 목록에서 고른 서비스(Docker Hub 조직 토큰·Docker Swarm·Bitbucket Data Center·Buildkite·CircleCI·Cloudflare API 토큰·Deno·Figma·Gemini·Langfuse·Mapbox·Neon·NuGet·Pinecone·Polar·PostHog·Render·Rootly·RunPod·Tavily·NVIDIA·MiniMax·Clojars·Adobe·Infracost·Octopus Deploy·JFrog 참조 토큰·Terraform Cloud·MaxMind)
- Azure 식별 가능한 키(새 형식 Azure DevOps PAT·Azure OpenAI·Storage·Cosmos DB·Service Bus·Event Hubs·Redis·Search·Container Registry·Functions 등)와 NAVER Cloud 서브 계정 키(`ncp_iam_`) 탐지
- Azure 공유 액세스 서명 탐지: Storage SAS URL·`az … generate-sas` 출력·연결 문자열, Logic Apps·Power Automate 트리거 URL, Service Bus·Event Hubs SAS 토큰의 `sig=` 값을 가린다(URL의 나머지는 그대로)
- Discord 봇 토큰 탐지(키 이름 없이도, `DISCORD_TOKEN=` 같은 키 이름 옆에서도)
- Azure Functions 함수 URL(`….azurewebsites.net/api/…?code=`)의 예전 형식 키 탐지

### 변경

- 대시보드 용어: 가려 보기 → 미리 가려 보기, 미리 학습 → 미리 기억하기, 잊게 하기 → 잊기, 비밀키 → 비밀번호·키(비밀번호와 토큰도 이 종류라서)
- README "무엇을 가리나"에 가리는 서비스·플랫폼·코인·번호 종류를 이름으로 모두 적고, 탐지 규칙 문서를 요약 중심으로 다시 썼다

### 수정

- PHP `json_encode`처럼 `/`를 `\/`로 쓴 JSON 속 값(Slack 웹훅 URL, `/`가 든 base64 키 등)을 놓치던 문제: `\/`도 풀어 쓴 사본에서 찾는다
- JSON 문자열 속 `\n`·`\r`·`\t` 바로 뒤의 키(값만 한 줄씩 적은 목록, 탭으로 나눈 표의 줄·칸 첫머리)를 접두어 형식과 `Bearer`·`Basic` 규칙이 놓치던 문제

## [0.1.0] - 2026-11-29

첫 공개.

- Claude Code → Anthropic API 요청에서 비밀키, 주민·외국인등록번호, 운전면허번호, 여권번호, 건강보험증번호, 계좌번호, 사업자번호, 전화번호, 이메일, 카드번호, IP, 암호화폐 지갑 주소·개인키·시드 문구(체크섬으로 판정, 비트코인·이더리움·트론·라이트코인·도지코인·XRP·비트코인 캐시·코스모스 계열·카르다노·테조스·알고랜드·스텔라·모네로·폴카닷·TON 등), AWS 계정 ID, MAC 주소, 통신판매업신고번호, 메신저·SNS 계정 주소와 게시물·영상·초대 링크, 가릴 단어·도메인을 가리고 응답에서 복원
- URL 인코딩·이스케이프·HTML 엔티티로 쓴 값 탐지
- 이 컴퓨터의 사용자명·PC 이름을 시작할 때 미리 기억해 가림(흔한 이름 제외, 뒤에 영숫자가 이어진 낱말은 둠, `allow`로 뺌)
- 근처 낱말이 있어야 잡는 값과 비밀번호를 표(CSV·TSV·마크다운·psql 출력)에서는 열 이름으로 판단, 이름·값이 두 칸으로 나뉜 객체(Kubernetes `env`·ECS 작업 정의·`aws ssm` 출력·Terraform `set` 블록)에서는 이름 칸으로 판단
- 값 기억(AES-256-GCM, 키는 macOS 키체인 / Linux Secret Service)
- 도구별 복원 범위와 이름표 잔존 검사 훅, 세션을 시작할 때 프록시 상태를 알려 주는 상태 훅(Bedrock·Vertex AI·Foundry 같은 클라우드 경유 세션은 프록시를 거치지 않는다고 알림)
- 로컬 대시보드: 통계, 최근 요청, 설정 편집, 가려 보기, 미리 학습, 값 잊게 하기
- 팀 공용 설정(`include`): 가릴 단어·도메인·가리지 않을 값을 공용 파일로 나눠 쓰기
- macOS(launchd)·Linux(systemd `--user`) 상시 실행 설치 스크립트. `--harden`으로 프록시를 거치지 않는 Claude Code 통신을 끄는 설정도 넣기
- 개발용 점검 도구: 탐지 규칙 오탐 회귀 점검(`npm run fp-scan`), 느린 정규식 점검(`npm run redos-scan`), API 없는 유출 점검(`npm run verify`), 실제 세션 유출 측정(`npm run leak-test`)

[Unreleased]: https://github.com/openissuecloser/trustbutmask/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/openissuecloser/trustbutmask/releases/tag/v0.2.0
[0.1.0]: https://github.com/openissuecloser/trustbutmask/releases/tag/v0.1.0
