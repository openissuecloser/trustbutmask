# Windows 지원

**현재 상태: Windows의 Claude 데스크톱 앱(Cowork)을 WSL에서 도는 TrustButMask에 붙이는 방식을 준비하고 있다. 실제 기기에서는 아직 확인하지 않았다(2026-12-17).** Windows 사용자 이름 마스킹, WSL에서 플러그인 만들기, WSL 깨워 두기, 대시보드 세션 이름은 했다. 기기는 잠깐씩만 빌릴 수 있어, 한 번 빌릴 때 모두 확인하도록 먼저 만들었다. 네이티브 Windows(WSL 없이 Windows 프로그램으로 돌리기)는 보류했다.

Windows 쪽 수요는 Claude 데스크톱 앱이다. Windows에서 Claude Code를 쓰는 사람은 대개 WSL 안에서 쓰고, 그쪽은 지금 설치로 동작한다(단위 테스트로만 확인한 실험적 지원). 이 문서는 데스크톱 앱을 어떻게 붙이는지, 왜 그렇게 정했는지, 실제 기기에서 무엇을 확인해야 하는지 적는다.

## 방식: WSL 안의 TrustButMask에 Windows 앱이 붙는다

```
Windows                                  WSL(Linux)
┌──────────────────────────┐            ┌──────────────────────────────┐
│ Claude 데스크톱 앱         │  요청       │ TrustButMask(systemd 서비스)   │ ──→ Anthropic
│  Cowork 에이전트 ──────────┼──────────→ │ 127.0.0.1:9608               │
│   (Gateway 연결)          │            │                              │
│  플러그인 훅 ──────────────┼─ wsl.exe ─→ │ hooks/label-guard.mjs        │
│                          │            │                              │
│ Cowork VM(셸만)           │            │ WSL의 Claude Code(같은 설치)   │
└──────────────────────────┘            └──────────────────────────────┘
```

- **요청:** 앱의 Gateway 주소를 `http://127.0.0.1:9608`로 둔다. WSL2는 기본 네트워크(NAT)에서도 WSL 안의 서버를 Windows의 `localhost`로 열어 준다([Microsoft](https://learn.microsoft.com/en-us/windows/wsl/networking)).
- **훅:** Cowork 플러그인 훅은 VM이 아니라 Windows 호스트에서 돈다([Claude 데스크톱 훅](https://claude.com/docs/third-party/claude-desktop/hooks)). 훅은 `wsl.exe -d <배포판> -e ...` 한 줄로 WSL 안의 label-guard를 부른다(아래 [플러그인 만들기](#플러그인-만들기-했다)). 훅 입력(stdin)과 종료 코드는 `wsl.exe`를 그대로 지난다. `onFailure: "block"`(Claude Code 2.1.295 이상)을 두어 `wsl.exe`가 뜨지 못하거나 시간을 넘겨도 막는다([훅 문서](https://code.claude.com/docs/en/hooks)).
- **Code 탭:** 앱에서 WSL 세션으로 열면 WSL 안의 Claude Code가 돌아 `~/.claude/settings.json`의 주소와 훅을 그대로 쓴다([데스크톱 WSL 세션](https://code.claude.com/docs/en/desktop-wsl)). Windows 세션으로 연 Code 탭은 아래 [네이티브 Windows](#네이티브-windows-보류)와 같은 문제(PowerShell 도구)가 있어 대상이 아니다.

## 왜 이 방식인가

| | 네이티브 Windows | WSL 방식 |
|---|---|---|
| 새로 만들 것 | 상시 실행, 설치·제거, 키 보관, 훅 명령, `trustbutmask` 명령, PowerShell 도구 복원 정책, OCR 샌드박스 | Windows와 WSL을 잇는 곳(플러그인 훅, Windows 사용자 이름, WSL 깨워 두기, 세션 이름) |
| 실제 기기에서 확인할 것 | 위 전부 | 잇는 곳만 |
| 이미지·PDF OCR 검사 | 샌드박스를 새로 만들기 전에는 없음 | Linux의 bwrap 샌드박스 그대로 |
| 사용자 준비물 | Node | WSL + Node |

- 실제 Windows 기기는 잠깐씩 빌려 쓸 수만 있다. 네이티브는 기기에서 확인할 것이 많아 이 조건에 맞지 않는다.
- WSL 방식은 CI에서 실제 systemd·키링으로 확인하는 Linux 코드를 그대로 쓴다. 한 번 설치로 WSL의 Claude Code와 Windows의 데스크톱 앱을 함께 보호한다.
- Cowork는 Windows의 가상 머신 플랫폼 기능을 요구하고([설치 요건](https://claude.com/docs/third-party/claude-desktop/installation)), WSL2도 같은 기능을 쓴다. Cowork를 쓰는 기기는 WSL2를 쓸 수 있다.

## 풀어야 하는 것

### Windows 사용자 이름

Cowork 요청에는 `C:\Users\<Windows 사용자 폴더>\...` 경로가 실린다. WSL의 TrustButMask는 이 컴퓨터의 이름을 시작할 때 기억하는데([src/machine.ts](../src/machine.ts)), WSL 사용자 이름만 알고 Windows 사용자 폴더 이름은 모른다. 둘이 다르면 Windows 쪽 이름이 Anthropic으로 그대로 나간다.

- (했다) WSL은 Windows의 C 드라이브를 `/mnt/c`에 붙인다. `/mnt/c/Users` 아래의 폴더 이름(Windows가 만드는 폴더와 흔한 이름은 빼고)을 이 컴퓨터의 사용자 이름으로 기억한다([src/machine.ts](../src/machine.ts) `windowsUsers`). interop(WSL에서 Windows 프로그램 실행)을 쓰지 않아 systemd 서비스에서도 빠르고 확실하다. Microsoft 계정의 사용자 폴더 이름은 로그인 이름과 다를 수 있는데, 경로에 실리는 것은 폴더 이름이다. 한국에서 흔한 한글 계정 폴더(`김철수`)는 사람 이름으로 기억한다.
- (했다) 복원: 홈 폴더 경로의 사용자 이름은 어느 도구에서나 복원한다([src/restore.ts](../src/restore.ts) `HOME_PREFIX`). `C:\Users\`·`C:/Users/`·`/mnt/c/Users/` 앞도 홈 폴더로 본다. 사람 이름으로 기억한 폴더는 이 복원에 들지 않아, 네트워크 명령 속 그 경로는 자리표시자로 남고 훅이 막는다.
- 컴퓨터 이름: WSL의 호스트 이름은 기본으로 Windows 컴퓨터 이름과 같다(`/etc/wsl.conf`에서 바꾸지 않았다면).

### WSL이 꺼진다 (했다)

마지막 `wsl.exe`가 끝나고 15초쯤 지나면 배포판이 꺼진다. systemd 서비스가 돌고 있어도 꺼진다([WSL 토론](https://github.com/microsoft/WSL/discussions/9245)). 그러면 데스크톱 앱만 켜 둔 동안 TrustButMask가 내려가고 요청이 실패한다(막는 쪽이라 값이 새지는 않는다). 꺼진 뒤 앱이 요청을 보내도 배포판이 다시 켜지지 않는다. 앱은 `localhost`로 접속할 뿐 `wsl.exe`를 부르지 않기 때문이다.

- 해법: Windows에 로그인할 때 끝나지 않는 `wsl.exe`를 창 없이 띄워 둔다. 배포판이 켜지고(서비스도 같이 뜬다) 꺼지지 않는다.
- (했다) WSL에서 설치하면 `reg.exe`로 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`의 `TrustButMask (<배포판>)`에 다음 줄을 넣는다([src/service.ts](../src/service.ts) `keepAlive`). 관리자 권한이 필요 없다. 값 이름에 배포판이 들어가 여러 배포판에 설치해도 서로 덮어쓰거나 지우지 않는다.

  ```
  conhost.exe --headless wsl.exe -d <배포판> -u <사용자> --cd ~ -e sh .local/state/trustbutmask/keep-awake.sh
  ```

  - 스크립트는 `exec env TRUSTBUTMASK_KEEPALIVE=1 sleep infinity`다. 이 표지로 이미 돌고 있는지 알아 다시 설치해도 하나만 띄우고, 제거할 때 그것만 멈춘다.
  - 설치할 때 돌고 있지 않으면 `cmd.exe /d /c start <같은 줄>`로 바로 띄운다. 다음 로그인까지 기다리지 않게 하려는 것이다.
  - 넣지 못하면 경고만 하고 WSL 터미널을 열어 두라고 알린다. 제거하면 값을 빼고 돌던 것을 멈춘다. 제거할 때 배포판 이름을 모르면(ssh 등 `WSL_DISTRO_NAME`이 없는 곳) 값을 찾지 못하므로, 시작 앱에서 끄라고 알린다.
  - HOME이 계정의 홈 폴더와 다르면 넣지도 빼지도 않는다. `wsl.exe --cd ~`는 계정의 홈으로 가므로 스크립트를 찾지 못한다. HOME을 임시 폴더로 바꿔 install을 돌리는 테스트가 이 컴퓨터의 레지스트리와 프로세스에 닿지 않는 것도 이 조건 덕분이다.
- 작업 스케줄러의 로그온 트리거는 관리자 권한이 필요하다. 시작 프로그램 폴더의 `.vbs`(`WScript.Shell.Run ..., 0`)는 Microsoft가 VBScript를 단계적으로 없애고 있어 Run 값이 안 될 때의 차선으로 남긴다.
- `.wslconfig`의 `instanceIdleTimeout=-1`은 모든 배포판에 걸리고([WSL #42323](https://github.com/microsoft/WSL/issues/42323)), 로그인 뒤 배포판을 처음 켜 주지도 않아 쓰지 않는다.
- 기기에서 확인할 것:
  - `conhost.exe --headless`가 정말 창을 띄우지 않는지
  - `cmd.exe`의 `start`로 띄운 것이 설치한 WSL 터미널을 닫아도 남는지
  - 로그인할 때 Run 값으로 뜬 것이 배포판을 켜 두는지
  - `wsl.exe -u`로 붙은 세션에서 사용자 systemd(그래서 TrustButMask 서비스)가 linger 없이도 뜨는지. 설치 화면은 WSL에서 `loginctl enable-linger`를 권장으로 알린다. linger가 있으면 배포판이 켜질 때 함께 뜬다.

### 플러그인 만들기 (했다)

`trustbutmask cowork-plugin`을 WSL에서 실행하면 Windows 앱에 올릴 플러그인을 만든다([scripts/cowork-plugin.mjs](../scripts/cowork-plugin.mjs)).

- 훅: `wsl.exe -d '<배포판>' -u '<사용자>' --cd '~' -e sh '.local/state/trustbutmask/cowork-guard.sh'` 한 줄과 `"onFailure": "block"`. Git Bash와 PowerShell이 똑같이 읽도록 인자는 영문자·숫자·`. _ - /`만 받아 작은따옴표로 감싸고, `/`로 시작하는 인자를 두지 않는다. Git Bash는 Windows 프로그램에 넘기는 `/…` 인자를 Windows 경로로 바꾸기 때문이다(`/bin/sh` → `C:/Program Files/Git/usr/bin/sh`). 그래서 가드는 리눅스 홈 기준 상대 경로로 준다. exec 형식(`command` + `args`)은 쓰지 않는다. 그 형식을 모르는 옛 Claude Code는 `args`를 버리고 맨 `wsl.exe`를 띄우는데, 그러면 WSL 셸이 훅 입력(모델이 만든 도구 입력)을 명령으로 읽는다. 배포판 이름은 `WSL_DISTRO_NAME`에서 읽는다. 가드 스크립트(`~/.local/state/trustbutmask/cowork-guard.sh`)는 macOS의 `guard.sh`와 같은 일(저장소와 node가 있는지 보고 label-guard 실행, 없으면 이유를 말하고 exit 2)을 하되, 플러그인 안이 아니라 WSL 안에 둔다. 플러그인 폴더는 Windows 경로라 WSL에서 바로 실행할 수 없다.
- zip은 Windows 다운로드 폴더에 둔다(`cmd.exe /u`로 `%USERPROFILE%`을 UTF-16으로 읽고, 안 되면 사용자 폴더가 하나뿐일 때 그것). `/u` 없이 읽으면 한국어 Windows에서는 한글 폴더 이름이 깨진다. 찾지 못하면 `--out`을 요구한다.
- 가드 파일이 지워지면(`uninstall --purge`) 도구는 막히지만, 다시 만들라는 안내 대신 sh 오류가 보인다.
- WSL의 Ubuntu에는 기본으로 `zip` 명령이 없어 zip을 직접 쓴다([scripts/zip.mjs](../scripts/zip.mjs)). macOS도 같은 것을 쓴다.

### 대시보드의 Cowork 세션 이름 (했다)

대시보드는 Cowork 세션 이름을 앱의 세션 기록에서 읽는다(macOS: `~/Library/Application Support/Claude-3p/local-agent-mode-sessions`). Windows 앱의 3P 설정은 `%LOCALAPPDATA%\Claude-3p`에 있다([MDM 문서](https://claude.com/docs/third-party/claude-desktop/mdm)). 그런데 Electron 앱은 보통 자료를 `%APPDATA%`(Roaming)에 둔다. 그래서 WSL에서는 Windows 사용자 폴더마다 `AppData/Roaming`과 `AppData/Local` 아래 `Claude-3p/local-agent-mode-sessions`를 모두 본다([src/server.ts](../src/server.ts) `coworkRoots`). 어느 쪽인지, 세션 기록이 macOS와 같은 모양인지는 기기에서 확인한다. 확인하면 쓰지 않는 쪽은 뺀다.

## 실제 기기에서 확인할 것

한 번 빌릴 때 이 순서로 확인한다. 1~3이 안 되면 이 방식을 다시 생각해야 하니 먼저 본다.

1. Windows 앱의 Gateway에 `http://127.0.0.1:9608`을 넣고 연결 시험을 통과하는지. macOS에서는 됐고, 문서 예시에는 https만 있다.
2. Cowork 요청이 마스킹되는지. 특히 `C:\Users\<사용자>` 경로의 이름(대시보드 통계와 `TRUSTBUTMASK_DUMP_DIR`로 본다).
3. `wsl.exe` 훅이 자리표시자가 든 도구 실행을 exit 2로 막는지, 도구마다 얼마나 늦어지는지. WSL 배포판을 일부러 멈춘 상태와 가드 파일을 지운 상태에서도 막는지. Cowork가 쓰는 Claude Code 버전(`onFailure`는 2.1.295 이상)과 Git for Windows가 있는지도 적는다.
4. WSL 깨워 두기([위](#wsl이-꺼진다-했다)):
   - WSL에서 설치한 직후 창이 새로 뜨지 않는지 본다. 시작 앱 목록에 `TrustButMask (<배포판>)`가 보이는지도 본다.
   - 앱만 켜 둔 채 WSL 창을 모두 닫고 1분 뒤에도 앱의 요청이 통과하는지 본다(`wsl.exe -l -v`에서 배포판이 `Running`).
   - Windows에서 로그아웃했다가 다시 로그인한 뒤 WSL 창을 열지 않고도 통과하는지 본다. 먼저 linger 없이 보고, 안 되면 `loginctl enable-linger` 뒤에 다시 본다.
   - 제거하면 시작 앱에서 빠지고, 잠시 뒤 배포판이 꺼지는지 본다.
   - 안 되면 `.vbs` 차선을 시험한다.
5. 앱에서 WSL 세션으로 연 Code 탭이 TrustButMask를 거치고 설치한 훅이 붙는지.
6. 대시보드 **통계** 탭에 Cowork 세션 이름과 고른 폴더가 보이는지. `AppData`의 Roaming과 Local 중 어디에 `Claude-3p\local-agent-mode-sessions`가 있는지도 적는다.

- `TRUSTBUTMASK_DUMP_DIR`로 남긴 본문에는 빌린 기기 주인의 파일 경로와 대화가 든다. 확인이 끝나면 지운다.
- 이 Mac의 가상 머신으로는 대신할 수 없다. Cowork가 VM을 띄워야 해서 가상 머신 안에서 다시 가상화가 필요하다.

### WSL 안의 Claude Code

위 확인과 같은 기기에서, 데스크톱 앱 없이 WSL(Ubuntu) 안의 Claude Code만 쓰는 흐름도 확인한다. 지금은 단위 테스트로만 확인했다.

- 먼저 적어 둘 것: `node -v`(24.12 이상, 25면 25.4 이상), `/etc/wsl.conf`에 `[boot] systemd=true`가 있는지, `secret-tool`·`powershell.exe` 가운데 무엇이 있는지(키를 둘 곳이 이것으로 갈린다). 경우는 systemd 켬·끔과 키링 있음·없음의 넷이다. 적어도 WSL 기본에 가장 가까운 "systemd 켬 + 키링 없음(DPAPI)"은 한다.
- 설치: 클론한 폴더에서 `node scripts/install.mjs`가 오류 없이 끝나는지(systemd가 꺼져 있으면 상시 실행 수단이 없다는 경고만 나오고 다른 터미널에서 `npm start`로 띄운다). 새 터미널에서 연 `claude`의 세션 시작 줄이 🟢인지.
- 마스킹: 가짜 비밀번호가 든 줄을 그대로 따라 쓰게 해 화면에는 원래 값이 나오는지, `npm run dashboard`가 알린 주소를 Windows 브라우저에 넣어 대시보드가 열리고 **마스킹한 값**에 비밀번호·키로 보이는지. 키링이 없으면 TrustButMask가 시작한 뒤(첫 요청 전에도) `~/.local/state/trustbutmask/vault.dpapi`(0600)가 생기는지.
- 같은 자리표시자: TrustButMask를 다시 시작한 뒤, `wsl --shutdown` 뒤 WSL을 다시 열었을 때, Windows를 다시 시작한 뒤에도 같은 값이 같은 번호의 자리표시자로 마스킹되는지.
- 이미지·PDF(선택): `npm run inspector-setup`이 끝나고, 가짜 비밀번호가 보이는 스크린샷을 붙이면 대시보드 **제외한 파일**에 그 파일이 보이는지(bwrap 샌드박스).
- 제거: `node scripts/install.mjs uninstall` 뒤 서비스와 settings.json 항목이 빠지고, 다시 연 Claude Code가 TrustButMask 없이 동작하는지. 확인이 끝나면 `node scripts/install.mjs uninstall --purge`로 값 기억 파일과 키(키링 항목·`vault.dpapi`)까지 지운다.
- 막히면 적을 것: `journalctl --user -u trustbutmask -n 100`(systemd), 대시보드의 진단 요약, 위 첫 줄에 적은 것.
- 통과하면 "단위 테스트만(실험적)"이라고 적은 곳(README.md·README.ko.md의 확인한 범위와 `WSL (experimental)` 배지, operations.md의 플랫폼 표, how-it-works.md "플랫폼", security-review.md, 이 문서 머리)을 고친다.

## 네이티브 Windows (보류)

WSL 없이 데스크톱 앱만 쓰는 사용자가 실제로 나타나면 다시 본다. 그때의 출발점:

- Windows의 Claude Code는 Git for Windows가 없으면 셸 도구가 `PowerShell` 하나뿐이고, 있어도 claude.ai·Console 계정은 `PowerShell` 도구가 기본으로 켜진다([도구 목록](https://code.claude.com/docs/en/tools-reference)). 지금 복원 정책은 이 도구를 몰라 아무것도 복원하지 않는다. `sinkFor`·`toolPlaced`·label-guard의 `READERS`에 넣고, `iwr`·`irm`·`Invoke-WebRequest`·`curl.exe`·`certutil`·`bitsadmin`·`Send-MailMessage`와 UNC 경로(`\\호스트\공유`)를 네트워크로 본다.
- 훅은 exec 형식으로 `node.exe` 절대 경로를 부른다(Git Bash가 없어도 돈다).
- `permissions.deny`는 Windows 경로를 POSIX 모양으로 바꿔 비교하므로 `//c/Users/...`로 쓴다([권한 문서](https://code.claude.com/docs/en/permissions)).
- 키 보관은 WSL용 DPAPI 코드([src/keystore.ts](../src/keystore.ts))를 다시 쓴다. 상시 실행은 작업 스케줄러나 `HKCU\...\Run` 중 기기에서 고른다.
- OCR 샌드박스는 AppContainer(권한 없음) + Job Object(자식 프로세스 금지, 부모와 함께 끝남)로 만들 수 있다. 관리자 권한이 필요 없다. 만들기 전에는 검사기 없음(`unavailable`)으로 두어 이미지·PDF를 빼고 보낸다.
- 단계: 프록시와 PowerShell 복원 정책 + `windows-latest` CI의 `npm test` → 상시 실행 + 설치 왕복 → OCR 샌드박스.
