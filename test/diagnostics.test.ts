// The dashboard's "진단 요약 복사" text: counts and kinds only, whatever was masked or configured.
import './language.ts'; // Korean screen text, whatever the home or OS says
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnosticsText } from '../src/diagnostics.ts';
import { createProxy } from '../src/proxy.ts';
import { inLanguage, t } from '../hooks/i18n.mjs';

const TOKEN = 'diag-token-' + 'x'.repeat(20);
const page = { 'sec-fetch-site': 'same-origin', 'x-trustbutmask-token': TOKEN };

test('diagnostics: counts and kinds, never a value, an entry, the upstream or a machine name', async () => {
  // Fake values, assembled so this file holds none whole.
  const codename = 'Zentrox' + 'Quill';
  const email = 'mina.k' + '@quill' + 'mail.io';
  const secret = 'ghp_' + 'Ab3dE6fG8hJ2kLm4nPq5rSt6uVw7xYz8a9B0';
  const host = 'build-' + 'mac-0417';
  const user = 'minakim' + 'dev';
  const upstream = 'https://llm-gw.' + 'corp.example';
  const p = createProxy({
    upstream,
    dictionary: [codename],
    domains: ['quill' + 'corp.example'],
    machine: { hostname: host, username: user, home: '/Users/' + user },
    dashboardToken: TOKEN,
    fetch: (async () => Response.json({ content: [{ type: 'text', text: 'ok' }] })) as typeof fetch,
    log: () => {},
  });
  const body = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: `${codename} ${email} TOKEN=${secret} on ${host} /Users/${user}/x` }] });
  await (await p.handle(new Request('http://localhost:8787/v1/messages', { method: 'POST', body }))).text();
  const res = await p.handle(new Request('http://localhost:8787/_trustbutmask/api/diagnostics', { headers: page }));
  assert.equal(res.status, 200);
  const text = await res.text();
  for (const bad of [codename, email, secret, host, user, upstream, 'quill', 'corp.example', secret.slice(-4)]) assert.ok(!text.toLowerCase().includes(bad.toLowerCase()), bad);
  assert.match(text, /요청 1 · 차단 0/);
  assert.match(text, /EMAIL 1/);
  assert.match(text, /DICT 1/);
  // Without the token or from another site, nothing; values=1 changes nothing; GET only.
  const at = (q = '', init: RequestInit = {}) => p.handle(new Request(`http://localhost:8787/_trustbutmask/api/diagnostics${q}`, init));
  assert.equal((await at('', { headers: { 'sec-fetch-site': 'same-origin' } })).status, 403);
  assert.equal((await at('', { headers: { 'x-trustbutmask-token': TOKEN } })).status, 403);
  assert.equal((await at('', { method: 'POST', headers: page })).status, 405);
  const again = await (await at('?values=1', { headers: page })).text();
  assert.equal(again.replace(/시작 \S+/, ''), text.replace(/시작 \S+/, ''));
});

test('diagnostics: reasons over the listed failures, unresolved labels and cleanup from the totals', () => {
  const text = diagnosticsText(
    {
      persistent: false,
      started: 't0',
      activitySince: 't0',
      requests: 3,
      blocked: 2,
      upstreamErrors: 0,
      restoreErrors: 0,
      failures: [
        { outcome: 'blocked', reason: 'binary content' },
        { outcome: 'blocked', reason: 'binary content' },
        { outcome: 'blocked', reason: 'egress check found an unmasked known value', diag: 'strings=1; messages[].content kinds=DICT len=16-63 at=56% before=other after=edge' },
        { outcome: 'blocked', reason: 'egress check found an unmasked known value', diag: 'strings=1; system[](text).text kinds=EMAIL len=<16 at=0% before=edge after=edge' },
        { outcome: 'blocked', reason: 'egress check found an unmasked known value', diag: 'strings=1; messages[].content kinds=DICT len=16-63 at=56% before=other after=edge' },
        { outcome: 'upstream_error', status: 429 },
      ],
      totals: { late: 3, unresolved: { variant: 1, withheld: 2 }, cleanup: { removed: ['location'], unclean: { 'unknown-format': 1 } } },
      kinds: [{ kind: 'SECRET', count: 2 }],
      settings: { dictionary: 3, domains: 1, allow: 0, include: 1, allowBinary: true, binaryCleanFail: 'block', inspectBinary: 'strip', inspectFail: 'send', learnCredentials: false, learnProjects: true, customUpstream: true },
      inspector: { problem: 'models-missing', files: 'send' },
      keyStore: 'secret-tool',
      learned: null,
    },
    { platform: 'linux', release: '6.8.0-1012-acmecorp-azure', arch: 'arm64', node: 'v24.12.0' },
  );
  assert.match(text, /자격증명 파일 가져오기 끔 · 프로젝트 비밀 파일 가져오기 켬/);
  assert.match(text, /blocked: binary content 2/);
  assert.match(text, /withheld 2, variant 1/);
  assert.match(text, /기록 합계\): 3/);
  assert.match(text, /upstream_error: HTTP 429 1/);
  assert.match(text, /뺀 분류 location · 정리하지 못함 1\(unknown-format 1\)/);
  assert.match(text, /공용 파일 1개 포함\): 마스킹할 단어 3 · 마스킹할 도메인 1 · 마스킹 예외 0 · 이미지·PDF 보냄\(값이 보이는 이미지는 빼고 보냄, 그런 PDF는 빼고 보냄, 검사 못 하면 보냄, 정리 못 하면 block\)/);
  assert.match(text, /OCR 검사기: 준비 안 됨\(models-missing\) · 그동안 이미지·PDF 검사 없이 보냄/);
  // Images and PDFs by different modes: each said once.
  assert.equal(t('diag.inspector', 'unavailable', 'imageBlock'), 'OCR 검사기: 준비 안 됨(unavailable) · 그동안 이미지가 든 요청은 차단, PDF는 빼고 보냄');
  assert.equal(inLanguage('en', () => t('diag.inspector', 'unavailable', 'pdfBlock')), 'OCR inspector: not ready (unavailable) · meanwhile requests with PDFs blocked, images left out');
  // Egress diagnoses, newest first, each once with how many times it came.
  assert.match(text, /최종 검사 진단\(최근 것부터\):\n  strings=1; messages\[\]\.content kinds=DICT len=16-63 at=56% before=other after=edge \(×2\)\n  strings=1; system\[\]\(text\)\.text kinds=EMAIL/);
  assert.match(text, /blocked: egress check found an unmasked known value 3/);
  assert.match(text, /API 주소 바꿈/);
  assert.match(text, /메모리 전용\(키 저장소 없음: secret-tool\)/);
  assert.match(text, /linux 6\.8\.0 \(arm64\)/);
  assert.ok(!text.includes('acmecorp'));
});

test('diagnostics: at most three egress diagnoses, and no text-check rule when the check is off', () => {
  const recent = [1, 2, 3, 4, 5].map((n) => ({ outcome: 'blocked', reason: 'egress check found an unmasked known value', diag: `strings=1; messages[].content kinds=DICT len=<16 at=${n}% before=edge after=edge` }));
  const text = diagnosticsText(
    {
      persistent: true,
      started: 't0',
      activitySince: 't0',
      requests: 5,
      blocked: 5,
      upstreamErrors: 0,
      restoreErrors: 0,
      failures: recent,
      totals: { late: 0, unresolved: {}, cleanup: { removed: [], unclean: {} } },
      kinds: [],
      settings: { dictionary: 0, domains: 0, allow: 0, include: 0, allowBinary: true, inspectBinary: 'off', learnCredentials: false, learnProjects: false, customUpstream: false },
      learned: null,
    },
    { platform: 'darwin', release: '25.6.0', arch: 'arm64', node: 'v24.12.0' },
  );
  assert.match(text, /최종 검사 진단\(최근 것부터, 5가지 중 3\):/);
  assert.match(text, /at=3%/);
  assert.ok(!text.includes('at=4%'));
  assert.match(text, /이미지·PDF 보냄\(OCR 검사 안 함, 정리 못 하면 send\)/);
  assert.ok(!text.includes('OCR 검사기'));
  assert.ok(!text.includes('디스크는'));
});

test('diagnostics: the running version and the one on disk when the proxy was not restarted', () => {
  const text = diagnosticsText(
    { persistent: true, started: 't0', activitySince: 't0', requests: 0, blocked: 0, upstreamErrors: 0, restoreErrors: 0, failures: [], totals: { late: 0, unresolved: {}, cleanup: { removed: [], unclean: {} } }, kinds: [], learned: null, restart: { running: '0.2.0+aaaaaaa', disk: '0.3.0+bbbbbbb' } },
    { platform: 'darwin', release: '25.6.0', arch: 'arm64', node: 'v24.12.0' },
  );
  assert.match(text, /^버전 0\.2\.0\+aaaaaaa \(디스크는 0\.3\.0\+bbbbbbb, 다시 시작하지 않음\) · darwin/m);
});
