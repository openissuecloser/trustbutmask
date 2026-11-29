# 탐지 규칙

자동으로 찾아 가리는 값의 종류, 찾는 방식, 잡지 않는 것을 정리한다. 어떤 값이 가려지는지는 대시보드의 **미리 가려 보기**에 붙여 넣어 확인한다. 설정은 [설정](configuration.md), 사용법은 [사용 설명서](guide.md)를 본다.

## 탐지하는 것

아래 표의 **근처 낱말**은 번호 앞 40자 안이나 같은 줄 바로 뒤에 있는 `여권`·`계좌` 같은 말이다.

| 종류 | 이름표 | 찾는 방식 |
|---|---|---|
| 비밀번호·키 | `SECRET` | [서비스 키 형식](#서비스-키-형식), 비밀 이름의 키 옆 값(`.env`·YAML·JSON·XML·코드의 `password=`·`API_KEY:` 등, Kubernetes `env`처럼 이름과 값이 두 칸에 나뉜 것 포함), 인증 헤더(`Bearer`·`Basic`·`Authorization:`), URL·`curl -u`·SQL `IDENTIFIED BY`의 비밀번호, 개인키 블록 |
| 한국어 비밀번호 메모 | `SECRET` | `비밀번호`·`비번`·`패스워드` 뒤의 값(`비번: …`, `아이디/비번: bob / …`) |
| 암호화폐 개인키·시드 문구 | `SECRET` | 체크섬. 12~21단어 시드 문구는 `mnemonic`·`시드 문구` 같은 표시나 번호 목록이 있을 때 |
| 주민·외국인등록번호 | `RRN` | 앞 6자리가 실제 날짜인 것. 하이픈으로 붙여 쓰지 않으면(공백·점으로 나눈 것 포함) 끝자리 검증 숫자도 맞아야 하고, 맞지 않는 번호(2020년 10월 뒤 발급분 등)는 근처 낱말이 있을 때만 |
| 사업자번호 | `BRN` | 검증 숫자. 하이픈이 없으면 근처 낱말이 있을 때 |
| 운전면허번호 | `DRIVER_LICENSE` | 하이픈으로 나눈 모양과 지역 코드. 하이픈이 없으면 근처 낱말이 있을 때 |
| 여권·건강보험증·계좌·통신판매업신고번호 | `PASSPORT`·`HEALTH_INS`·`BANK_ACCOUNT`·`ECOM_REG` | 모양에 근처 낱말(`여권`·`passport`, `건강보험`, `계좌`·`입금`·은행 이름, `통신판매`)이 있을 때 |
| 전화번호 | `PHONE` | 국내 휴대전화·유선, `+국가번호`, `0082`로 적은 한국 번호 |
| 이메일 | `EMAIL` | 주소 모양. `[at]`·`[.]`·`(dot)` 같은 우회 표기도 |
| 카드번호 | `CARD` | Luhn 검증 |
| 암호화폐 지갑 주소 | `WALLET` | 체크섬(메인넷만, 코인 이름은 [README](../README.md#무엇을-가리나)). EVM `0x` 주소는 체크섬이 없어 모양만 |
| AWS 계정 ID | `AWS_ACCOUNT` | ARN·ECR 호스트·`account_id` 같은 키·`--owners` 같은 옵션 뒤 |
| IP·MAC 주소 | `PRIVATE_IP`·`PUBLIC_IP`·`MAC` | 모양. [IP 가림](#ip-가림) 참고 |
| 메신저·SNS 계정과 링크 | `HANDLE`·`LINK_ID` | 플랫폼 주소 안(플랫폼 이름은 [README](../README.md#무엇을-가리나)) |
| 이 컴퓨터의 사용자명·PC 이름 | `USERNAME`·`HOSTNAME` | 프록시가 시작할 때 OS에서 읽어 미리 기억 |
| 가릴 단어·도메인 | `DICT`·`DOMAIN` | [설정](configuration.md#설정-파일)에 등록한 것. 코드에서 쓰는 모양(`Zentrox Labs` → `zentrox_labs`·`ZentroxLabs`)과 도메인의 우회 표기(`example[.]com`)도. 넓히는 규칙은 [설정](configuration.md#설정-파일)의 `dictionary`·`domains`에 있다 |

그 밖에 Claude Code가 비밀을 물은 질문 창(`AskUserQuestion`)에 직접 써 넣은 강한 값을 `SECRET`으로, 요청에 원래 있던 이름표 모양 글자를 `LITERAL`로 가린다.

공통 동작:

- 한 번 가린 값은 이후 어디에 나와도 문자열 일치로 가린다(문맥 없이 혼자 나와도). 예외는 둘이다: 이 컴퓨터의 이름은 뒤에 영숫자가 이어지면, IP는 앞뒤에 숫자가 붙으면 더 긴 낱말·숫자의 일부로 보고 가리지 않는다.
- CSV·TSV·마크다운 표에서는 열 이름이 근처 낱말이나 비밀 키 이름이면 그 열의 칸마다 본다.
- 비밀번호·키는 문서 예시를 건너뛴다: 채움 문자로 채운 값(`ghp_xxxx…`, `sk_live_0000…`), `EXAMPLE`로 끝나는 값, 자리표시자(`${VAR}`, `<your-key>`, `your_api_key_here`).

종류별로 알아 둘 동작:

- **메신저·SNS**: 계정과 낱말일 수 있는 코드는 주소째(`x.com/아이디` 통째로), 무작위 ID(영상·게시물 번호)만 ID 하나로 기억한다. 아이디만 기억하면 같은 이름의 패키지·폴더까지 가려지기 때문이다. 회사 공식 계정을 가리지 않으려면 [가리지 않을 값(`allow`)](configuration.md#설정-파일)에 넣거나 대시보드의 **가리지 않기**를 누른다. 기억한 계정이 다른 호스트 이름 끝에 붙어 나와도 가리고, 그 주소를 쓰는 네트워크 명령은 훅이 막는다.
- **이 컴퓨터의 이름**: 로그인 이름·홈 폴더 이름과 PC 이름(`.local` 같은 로컬 접미사를 뗀 것, 소문자 모양 포함)을 기억한다. 다른 값과 달리 뒤에 영문자·숫자가 이어지면 다른 낱말로 보고 둔다(`mark`라도 `markdown`은 그대로). 앞쪽은 보지 않아서 `benchmark`의 `mark`는 가리고, 이렇게 낱말 끝에 붙어 가려진 이름은 어느 도구에서나 복원한다. 흔한 이름(`user`·`admin`·`MacBook-Pro` 등)과 4자 미만은 기억하지 않는다. 끄려면 보이는 모양 하나를 `allow`에 넣는다. 그 이름의 다른 모양도 모두 빠진다.
- **질문 창의 답**: 10자 이상에 글자 분포가 고르고, 경로·파일 이름·설정 모양이 아닌 값만 기억한다. 약한 비밀번호는 잡지 않는다.

## 서비스 키 형식

키 이름이 없어도 값의 모양으로, 또는 그 서비스에만 쓰는 헤더·URL 안의 자리로 알아보는 형식이다(카카오·포트원은 인증 헤더, Azure SAS는 `sig=`, 예전 Functions 키는 함수 URL의 `code=`). 대부분 [gitleaks](https://github.com/gitleaks/gitleaks)·[betterleaks](https://github.com/betterleaks/betterleaks)·[Microsoft security-utilities](https://github.com/microsoft/security-utilities)의 규칙을 따르고, 주로 GitHub 비밀 검사가 지원하는 서비스와 국내 서비스에서 골랐다.

서비스 이름 목록은 [README "무엇을 가리나" 표의 서비스 키 행](../README.md#무엇을-가리나)에 있다. 목록에 있는 서비스의 키는 키 이름이 없어도 잡는다. 목록에 없는 키(접두어가 없는 키 포함)는 `NAVER_CLIENT_SECRET=`·`api_key:`처럼 비밀 이름 옆에 있을 때만 잡는다.

알아 둘 것:

- AWS: 액세스 키 ID(`AKIA…`·임시 키 `ASIA…`)와 Bedrock API 키는 모양으로 잡는다. 비밀 액세스 키는 접두어가 없어 `aws_secret_access_key=`처럼 비밀 이름 옆이나, [미리 기억하기](configuration.md#자격증명-파일-learncredentials)로 읽은 `~/.aws/credentials`에서만 잡는다.
- Alibaba Cloud는 AccessKey ID(`LTAI…`)만 모양으로 잡고, AccessKey Secret은 비밀 이름 옆에 있을 때만 잡는다.
- 원래 공개하는 키는 모양만으로는 잡지 않는다(비밀 이름 옆에 있으면 잡을 수 있다): Stripe publishable 키, Mapbox `pk.`, Langfuse `pk-lf-`, 토스페이먼츠 클라이언트 키, 카카오 JavaScript 키.

## 잡지 않는 것

- 사람 이름·주소·회사 이름: 형식이 없어 오탐이 많다. 필요하면 가릴 단어로 등록한다.
- 문서 예시용 이메일·도메인(`example.com`·`.test` 등. [가리지 않는 이메일](configuration.md#설정-파일)): 시험 삼아 넣은 `a@example.com`이 가려지지 않는 이유다.
- 비밀 이름 옆이라도 짧거나 낱말 같은 값: 8자 미만인 값(`password=hunter2`), 숫자가 없는 값 중 20자 미만이거나 대소문자가 섞이지 않은 값(`password=CorrectHorseBattery`). `=`·`:` 없이 띄어 쓴 옵션(`--password 값`)도 잡지 않는다.
- 접두어가 없는 키(Cohere·Mistral·Datadog 등)와 체크섬이 없는 지갑 값(솔라나·Sui·Aptos 주소, EVM·솔라나 개인키): 값만으로는 해시와 구별되지 않아서, 비밀 이름의 키 옆에 있을 때만 잡는다.
- 근처 낱말이 필요한 번호를 낱말 없이 쓴 것(여권·계좌·건강보험증·통신판매업신고번호 등).
- 원래 공개하는 값: 공개 키(`public_key`. 서비스별 공개 키는 위 [서비스 키 형식](#서비스-키-형식)), 인증서, 검증자 주소, 테스트넷 주소.
- GitHub·GitLab 프로필 주소(`github.com/아이디`. 토큰은 잡는다), 범용 단축 주소(`bit.ly` 등), 아무 URL이나 감싸는 `t.co`.
- 두 번 인코딩한 값, base64로 감싼 값(Basic 인증 값, Docker 레지스트리 로그인, base64로 인코딩한 개인키 블록은 예외).

그 밖의 한계는 [알려진 한계](how-it-works.md#알려진-한계)에 있다.

형식마다의 세부 조건(길이·글자 종류·거르는 예외)은 코드가 기준이다. 규칙은 [src/detect.ts](../src/detect.ts)와 분야별 파일([korea.ts](../src/korea.ts)·[social.ts](../src/social.ts)·[wallets.ts](../src/wallets.ts)·[mnemonic.ts](../src/mnemonic.ts)·[table.ts](../src/table.ts))에, 잡는 예와 잡지 않는 예는 [test/](../test/)에 있다.

## 인코딩된 값

위 값이 인코딩되거나 이스케이프되어 있어도 잡는다. 문자열을 풀어 쓴 사본에서 찾고, 원문에 쓰인 모양 그대로 가린다.

- URL 인코딩(`alice%40…`, 한글 `%ED%9A%8C…`)
- `\xNN`·8진 `\NNN`(git이 한글 경로를 쓰는 모양)·`\uNNNN`·`\u{N…}`·`\UNNNNNNNN` 이스케이프, JSON의 `\/`(PHP `json_encode` 기본 출력)
- HTML 엔티티(`&#64;`, `&#x40;`, `&amp;` 등)
- quoted-printable(`=40`): `Content-Transfer-Encoding: quoted-printable` 헤더 줄이 있는 메일 원문에서만
- 보이지 않는 글자(zero-width space 등 유니코드 Default_Ignorable_Code_Point 전부)는 빼고, 전각 영숫자(`Ｂｌｕｅ`)는 반각으로 본다

인코딩된 모양은 풀어 쓴 값과 다른 이름표로 기억한다. 그래서 복원하면 원문의 인코딩된 모양 그대로 돌아간다(`alice%40…`가 `alice@…`로 바뀌어 URL이 깨지지 않게). 풀어 쓴 값도 함께 기억해, 나중에 그 값이 그대로 나와도 가린다. 그 인코딩된 모양이나 풀어 쓴 값이 `allow`에 맞으면 그대로 보낸다. 인코딩된 모양의 도메인·IP는 네트워크 명령에 복원하지 않는다(`corp&#46;example`의 `&`를 셸이 명령 구분자로 읽으므로).

## IP 가림

설정 없이 IPv4·IPv6를 모두 가린다. 더 빼고 싶은 주소는 `allow`에 넣는다.

| 구분 | IPv4 | IPv6 | 이름표 |
|---|---|---|---|
| 그대로 둠 (어느 컴퓨터에서나 뜻이 같은 주소) | `0.0.0.0/8`, 루프백 `127.x`, 클라우드 메타데이터 `169.254.169.254`, 멀티캐스트·예약·브로드캐스트(`224.x` 이상), 잘 알려진 공개 DNS(`8.8.8.8`, `1.1.1.1` 등. [설정](configuration.md#설정-파일)의 `allow` 참고) | `::`, `::1`, 멀티캐스트 `ff00::/8`, 공개 DNS | 없음 |
| 사설 | 사설망(RFC 1918), CGNAT·Tailscale, 링크 로컬 | `fc00::/7`, `fe80::/10` | `PRIVATE_IP_n` |
| 공인 | 나머지 | 나머지 | `PUBLIC_IP_n` |

- 사설·공인 이름표가 나뉘어 있어서, 가려진 상태에서도 Claude가 내부 주소인지 외부 주소인지 알 수 있다.
- 점 표기 말고도 숫자가 더 이어진 묶음(`a.b.c.d.8080`, 묶음 전체를 가림), AWS 호스트 이름(`ip-10-0-1-23.ec2.internal`의 숫자 부분), URL 호스트 자리의 정수·16진 표기, IPv6(`::ffff:` IPv4 매핑 포함)를 잡는다. 숫자 네 개짜리 버전 번호도 IP로 보고 가린다(복원되므로 결과는 같다).
