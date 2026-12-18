# 보안 문제 신고

English: [below](#english).

TrustButMask는 값을 마스킹하는 도구라서 마스킹해야 할 값이 Anthropic으로 그대로 나가는 경로가 가장 중요한 버그다.

## 신고 방법

공개 이슈에 올리지 말고 GitHub 저장소의 **Security → Report a vulnerability**(비공개 취약점 신고)로 알린다. 다음을 적는다.

- 재현 방법: 가짜 값(`example.com` 같은 예시 도메인 등)으로 만든 최소 입력
- 기대한 동작과 실제 동작(마스킹되지 않음, 잘못 복원됨, 차단돼야 할 요청이 통과함 등)
- OS, Node 버전, TrustButMask 커밋

실제 개인정보·비밀번호·키는 신고에 넣지 않는다.

`보내기 직전 최종 검사에서 마스킹되지 않은 값이 나와…`로 요청이 차단된 것은 값이 나가지 않은 경우라 공개 버그 이슈로 올려도 된다. 대시보드 **관리** 탭의 **진단 요약**을 복사해 붙이면 `최종 검사 진단` 줄이 재현에 쓰인다(값은 들어 있지 않다). 그 줄이 없거나 대시보드를 열 수 없으면 로그의 `[block]` 줄을 `[diag: …]`까지 붙인다.

## 지원 버전

1.0 전에는 `main`의 최신 커밋만 고치고 이전 버전용 수정판은 내지 않는다. 신고 전에 최신 커밋에서도 재현되는지 확인한다.

## 범위

보장하는 것은 Anthropic으로 나가는 요청에서 값을 마스킹하는 일이다. 응답을 복원하는 정책은 실수를 막기 위한 것이고 프롬프트 인젝션을 막는 경계가 아니다([docs/how-it-works.md](docs/how-it-works.md)의 "보안 경계"·"알려진 한계"). 이미 알려진 한계에 해당하는 내용은 일반 이슈로 올려도 된다.

## English

TrustButMask is a tool that masks values, so the most important bugs are paths where a value that should be masked goes out to Anthropic as is.

### How to report

Do not post it in a public issue. Report it privately with **Security → Report a vulnerability** in the GitHub repository. Include:

- How to reproduce: a minimal input made with fake values (a reserved example domain such as `example.com`)
- What you expected and what happened (a value was not masked, was restored wrongly, a request that should have been blocked went through, and so on)
- OS, Node version, TrustButMask commit

Do not put real personal data, passwords or keys in the report.

A request blocked with `The final check just before sending found a value that was not masked…` is a case where no value went out, so it is fine to report it as a public bug issue. Copy the **Diagnostic summary** from the dashboard's **Manage** tab and paste it: its `Final check diagnostics` line is used to reproduce the problem (it holds no values). If that line is missing or you cannot open the dashboard, paste the `[block]` line from the log, up to `[diag: …]`.

### Supported versions

Before 1.0, only the latest commit on `main` gets fixes, and no fix releases are made for earlier versions. Before reporting, check that the problem also reproduces on the latest commit.

### Scope

What TrustButMask guarantees is masking values in the requests that go out to Anthropic. The policy for restoring replies is there to prevent mistakes; it is not a boundary against prompt injection ([Known limits](README.md#known-limits) in the README, and "보안 경계" (security boundary) and "알려진 한계" (known limits) in [docs/how-it-works.md (Korean)](docs/how-it-works.md)). Things that fall under the known limits can be reported as regular issues.
