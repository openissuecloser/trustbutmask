import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { maskRequest } from '../src/mask.ts';
import { Ledger, Vault } from '../src/vault.ts';

const PW = 'Zq8vLm2wRt';
const ctx = (allow: string[] = []) => ({ vault: new Vault(), ledger: new Ledger(), detector: new Detector({ allow }) });

type Q = { question: string; options: string[] };
/** A conversation where the model asked `qs` and Claude Code sent back `answers` (in order). */
// The two phrasings Claude Code has been seen to use.
const PHRASINGS = [
  (pairs: string) => `The user answered: ${pairs}. Read the answers carefully — they may request clarification, changes, or that you not proceed — and follow what they actually say.`,
  (pairs: string) => `Your questions have been answered: ${pairs}. You can now continue with these answers in mind.`,
];
function asked(qs: Q[], answers: string[], blocks = false, phrasing = PHRASINGS[0]) {
  const pairs = qs.map((q, i) => `"${q.question}"="${answers[i]}"`).join(', ');
  const text = phrasing(pairs);
  const input = { questions: qs.map((q) => ({ question: q.question, header: 'h', multiSelect: false, options: q.options.map((label) => ({ label, description: 'd' })) })) };
  return {
    model: 'm',
    messages: [
      { role: 'user', content: 'set up the database' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: blocks ? [{ type: 'text', text }] : text }] },
    ],
  };
}
const sent = (body: unknown, c = ctx()) => JSON.stringify(maskRequest(body, c).body);
const PW_Q = { question: 'DB 비밀번호를 입력해 주세요.', options: ['건너뜀', '나중에'] };

test('AskUserQuestion: a secret typed into Other is masked', () => {
  for (const phrasing of PHRASINGS) assert.ok(!sent(asked([PW_Q], [PW], false, phrasing)).includes(PW));
  assert.ok(!sent(asked([PW_Q], [PW], true)).includes(PW));
  // Base64 padding is not a setting.
  const b64 = 'Zm9vYmFyX2s5UTN4' + '==';
  assert.ok(!sent(asked([PW_Q], [b64])).includes(b64));
  assert.ok(!sent(asked([{ question: 'Which API key should I use?', options: ['none'] }], [PW])).includes(PW));
});

test('AskUserQuestion: once learned, masked elsewhere too', () => {
  const c = ctx();
  maskRequest(asked([PW_Q], [PW]), c);
  assert.ok(!sent({ model: 'm', messages: [{ role: 'user', content: `run it with ${PW}` }] }, c).includes(PW));
});

test('AskUserQuestion: a result sent before is reused as it went out', () => {
  const c = ctx();
  const first = maskRequest(asked([PW_Q], [PW]), c);
  const again = maskRequest(asked([PW_Q], [PW]), c);
  assert.equal(JSON.stringify(again.body), JSON.stringify(first.body));
  assert.equal(again.stats.newLeaves, 0);
});

test('AskUserQuestion: the answer of each question is found in a list', () => {
  const qs = [{ question: '브랜치 이름은?', options: ['main'] }, PW_Q];
  const out = sent(asked(qs, ['feature/Ab3x', PW]));
  assert.ok(!out.includes(PW));
  assert.ok(out.includes('feature/Ab3x'));
});

test('AskUserQuestion: no false positives', () => {
  // An option the model offered, even a strong-looking one.
  assert.ok(sent(asked([{ ...PW_Q, options: [PW] }], [PW])).includes(PW));
  // A question that does not ask for a secret.
  assert.ok(sent(asked([{ question: '배포 태그는?', options: ['latest'] }], [PW])).includes(PW));
  // 암호화 asks for a method, not a secret.
  assert.ok(sent(asked([{ question: '암호화 키 길이는?', options: ['128'] }], [PW])).includes(PW));
  // Answers about secrets that are not secrets: prose, short, settings.
  for (const a of ['8자 이상', '.env 파일', '1시간', 'vault/db-password', 'v2.3.1-rc1', 'AES-256-GCM']) {
    assert.ok(sent(asked([PW_Q], [a])).includes(a), a);
  }
  // Where a secret is, not what it is: paths, file names, variables, names, setting lists.
  const where: [string, string][] = [
    ['Which SSH private key should I use?', '/Users/example/.ssh/id_ed25519'],
    ['Which SSH private key should I use?', '~/.ssh/id_ed25519_Work'],
    ['Where is the credentials file?', '~/.config/gcloud/application_default_credentials.json'],
    ['Token file name?', 'GoogleCreds_v2.json'],
    ['Which env var holds the token?', '$GH_PAT_2024'],
    ['Which secret name in Secrets Manager?', 'myapp/prod/DbCredentials2'],
    ['Which k8s secret?', 'prod-db-credentials-v2'],
    ['최대 토큰 수는?', 'max=8192,Top'],
    ['Token expiry?', '30d,Refresh=7d'],
    ['Where is the token stored?', 'https://vault.example.com/v1/kv'],
    ['Which secret key path?', 'config.secrets.ApiKey2'],
  ];
  for (const [question, a] of where) assert.ok(sent(asked([{ question, options: ['none'] }], [a])).includes(a), a);
  // The allow list.
  assert.ok(sent(asked([PW_Q], [PW]), ctx([PW])).includes(PW));
  // A result with no matching AskUserQuestion call.
  const body = asked([PW_Q], [PW]);
  (body.messages[1].content as { id: string }[])[0].id = 'toolu_other';
  assert.ok(sent(body).includes(PW));
});
