<!--
실제 값은 넣지 않는다. 설명·테스트·스크린샷에는 같은 모양의 가짜 값(`example.com`, 숫자를 바꾼 번호, 글자를 바꾼 키)만 쓴다.
마스킹해야 할 값이 그대로 나가는 버그(우회·미탐)는 PR로 먼저 올리지 않고 SECURITY.md의 비공개 신고로 알린다.

Do not put in real values. Use only fake values of the same shape (`example.com`, numbers with digits changed, keys with characters changed) in descriptions, tests and screenshots.
Do not open a PR first for a bug where a value that should be masked goes out as is (a bypass or a miss): report it privately as SECURITY.md describes.
-->

## 무엇을 바꿨나 / What changed



## 왜 / Why



## 확인 / Checks

- [ ] `npm test`가 통과한다. / `npm test` passes.
- [ ] `npm run typecheck`가 통과한다(타입 검사기를 받아 두면 `npm test`에 들어 있다). / `npm run typecheck` passes (once the type checker is downloaded, `npm test` runs it too).
- [ ] 탐지 규칙을 고쳤으면 잡으면 안 되는 예시를 테스트에 넣고 `npm run fp-scan`·`npm run redos-scan -- --quick`을 돌렸다. / If detection rules changed, the tests include examples that must not be caught, and `npm run fp-scan` and `npm run redos-scan -- --quick` were run.
- [ ] 코드·테스트·문서·커밋 메시지에 실제 개인정보·비밀 값이 없다. / No real personal data or secret values are in code, tests, docs or commit messages.
- [ ] 동작이 바뀌었으면 문서를 고쳤다. / If behavior changed, the docs are updated.

## 탐지 규칙을 고쳤다면 / If you changed detection rules

<!-- 오탐·미탐을 고친 PR이면 가짜 값으로 적는다. 아니면 이 절을 뺀다. / For a PR that fixes a false positive or a miss, fill this in with fake values. Otherwise remove this section. -->

- 잡는 예 / Caught:
- 잡지 않는 예 / Not caught:
