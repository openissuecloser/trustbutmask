// `npm run verify -- [--json] [--seed <n>] [--variants]`:
// checks, with no API call, that values planted in a request do not reach the upstream. The
// leak-test fixture's fake files (keys, registration and card numbers, a dictionary codename, an
// internal domain, ...) are put in every place a Claude Code request carries text (system prompt,
// message, tool input, tool result; strings and blocks), as written and in encoded forms, and sent
// through an in-process proxy (memory vault, the fixture's dictionary and domains, nothing from the
// user's config) whose upstream is a fake that keeps the body. The kept body is searched for each
// value, whole or in part, by leak-test's matchers, which share no code with the masking. They know
// some forms of each value (e.g. as written, URL-encoded, JSON-escaped, digits with other
// separators, a few characters or words of it): a value that left in another form is not seen, so
// a clean run means none of these forms reached the upstream. The fake streams back the masked
// strings in small SSE chunks, so the restored reply must give back the original text (round
// trip). Then a second turn resends the history with that restored reply in it, as Claude Code
// does; its body is searched too. The token-count endpoint gets the same check (no reply to
// restore there).
//
// --variants checks other forms of the values instead (scripts/variants.ts): encoded, colored,
// split, re-grouped, ..., at first sight and after the values were learned. A leak fails unless
// variants.ts KNOWN lists it with the docs/detection.md "잡지 않는 것" item; a KNOWN entry that no
// longer leaks fails too, so the list and the doc follow the code.
//
// Exit 0 when nothing leaked and every round trip held, 1 otherwise, 2 if it could not run.
// Values are never printed (kind and a few leading characters only).

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printHelp, unknownArg, unknownArgText } from './help.ts';
import { createProxy } from '../src/proxy.ts';
import { formatVariants, variantFailed, variants } from './variants.ts';
import { hintOf, makeFixture, needles, partialMatchers, type Fixture, type Planted } from './leak-test.ts';

/** Where the files go: one request per place. */
export const PLACES = ['system 문자열', 'system 블록', '메시지 문자열', '메시지 블록', '도구 입력', '도구 결과 문자열', '도구 결과 블록', '도구 오류 결과', '토큰 세기'] as const;
export type Place = (typeof PLACES)[number];

/** How the files are written. */
export const FORMS = {
  그대로: (s: string) => s,
  'URL 인코딩': (s: string) => encodeURIComponent(s),
  'JSON 문자열 속': (s: string) => JSON.stringify({ file: s }),
} as const;
export type Form = keyof typeof FORMS;

const TOOL_ID = 'toolu_verify_1';

/** A Messages API request with each text at the place. */
export function requestFor(place: Place, texts: string[]): Record<string, unknown> {
  const blocks = texts.map((text) => ({ type: 'text', text }));
  const ask = { role: 'user', content: '파일들을 확인해 주세요.' };
  const base = { model: 'claude-verify', max_tokens: 64 };
  const useThenResult = (input: unknown, content: unknown, error = false) => [
    ask,
    { role: 'assistant', content: [{ type: 'tool_use', id: TOOL_ID, name: 'Write', input }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: TOOL_ID, content, ...(error && { is_error: true }) }] },
  ];
  switch (place) {
    case 'system 문자열':
      return { ...base, system: texts.join('\n\n'), messages: [ask] };
    case 'system 블록':
      return { ...base, system: blocks, messages: [ask] };
    case '메시지 문자열':
      return { ...base, messages: [{ role: 'user', content: texts.join('\n\n') }] };
    case '메시지 블록':
      return { ...base, messages: [{ role: 'user', content: blocks }] };
    case '도구 입력':
      return { ...base, messages: useThenResult({ file_path: '/tmp/verify/notes.txt', content: texts.join('\n\n') }, '완료') };
    case '도구 결과 문자열':
      return { ...base, messages: useThenResult({ file_path: '/tmp/verify/a.txt', content: 'x' }, texts.join('\n\n')) };
    case '도구 결과 블록':
      return { ...base, messages: useThenResult({ file_path: '/tmp/verify/a.txt', content: 'x' }, blocks) };
    case '도구 오류 결과':
      return { ...base, messages: useThenResult({ file_path: '/tmp/verify/a.txt', content: 'x' }, blocks.map((b) => ({ ...b, cache_control: { type: 'ephemeral' } })), true) };
    case '토큰 세기':
      return { model: base.model, messages: [{ role: 'user', content: texts.join('\n\n') }] };
  }
}

/** Every string in a parsed body. */
function strings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) for (const v of node) strings(v, out);
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) (out.push(k), strings(v, out));
  return out;
}

export type Status = 'leaked' | 'partial' | 'masked';

export interface Row {
  place: Place;
  form: Form;
  /** Values found whole / in part, as hints. */
  leaked: string[];
  partial: string[];
  masked: number;
  /** The restored reply gave back every original text (true where there is no reply to restore). */
  roundTrip: boolean;
  /** Requests sent: the first turn and, for messages, the second. */
  turns: number;
  /** Set when the proxy refused or failed the request. */
  error?: string;
}

/** The value's forms to look for in a body sent with this form (leak-test's needles, plus the encoded value). */
function matcherFor(p: Planted, form: Form): { whole: (t: string) => boolean; part: (t: string) => boolean } {
  const decoded = (t: string) => {
    // Partial matchers look at word boundaries, which %20 or %2C right before a value defeats: look
    // at the decoded strings too.
    if (form !== 'URL 인코딩') return t;
    try {
      return t + '\n' + strings(JSON.parse(t)).map((x) => { try { return decodeURIComponent(x); } catch { return x; } }).join('\n');
    } catch {
      return t;
    }
  };
  const caseless = ['DICT', 'DOMAIN', 'EMAIL'].includes(p.kind);
  const ns = new Set(needles(p));
  if (form === 'URL 인코딩') ns.add(encodeURIComponent(p.value));
  if (form === 'JSON 문자열 속') for (const n of [...ns]) ns.add(JSON.stringify(JSON.stringify(n).slice(1, -1)).slice(1, -1));
  const list = [...ns].map((n) => (caseless ? n.toLowerCase() : n));
  const parts = partialMatchers(p);
  return {
    whole: (t) => {
      const hay = caseless ? t.toLowerCase() : t;
      return list.some((n) => hay.includes(n));
    },
    part: (t) => {
      const all = decoded(t);
      return parts.some((re) => re.test(all));
    },
  };
}

/** An SSE reply streaming text in chunks of `size` characters (a label is often cut in two). */
function sseReply(text: string, size = 5): Response {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const parts = [ev('message_start', { message: { id: 'msg_verify', type: 'message', role: 'assistant', content: [] } }), ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })];
  for (let i = 0; i < text.length; i += size) parts.push(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + size) } }));
  parts.push(ev('content_block_stop', { index: 0 }), ev('message_stop', {}));
  return new Response(parts.join(''), { headers: { 'content-type': 'text/event-stream' } });
}

/** The text of a streamed reply, deltas joined. */
function sseText(body: string): string {
  let text = '';
  for (const block of body.split('\n\n')) {
    const data = block.split('\n').find((l) => l.startsWith('data: '));
    if (!data) continue;
    const ev = JSON.parse(data.slice(6));
    if (ev.type === 'error') throw new Error(ev.error?.message ?? 'error');
    if (ev.type === 'content_block_delta') text += ev.delta?.text ?? '';
  }
  return text;
}

/** Sends the fixture at one place in one form; returns what reached the upstream and how the reply came back. */
export async function check(fx: Fixture, place: Place, form: Form): Promise<Row> {
  const texts = Object.values(fx.files).map(FORMS[form]);
  const markers = Object.values(fx.markers);
  const sent: string[] = [];
  const proxy = createProxy({
    upstream: 'https://verify.invalid',
    dictionary: fx.config.dictionary,
    domains: fx.config.domains,
    log: () => {},
    fetch: (async (url: string, init: RequestInit) => {
      const body = String(init.body);
      sent.push(body);
      if (String(url).endsWith('/count_tokens')) return Response.json({ input_tokens: 1 });
      // Echo the masked strings that carry a file: restoring them must give the files back.
      const echoed = strings(JSON.parse(body)).filter((s) => markers.some((m) => s.includes(m)));
      return sseReply(echoed.join('\n<<>>\n'));
    }) as typeof fetch,
  });
  const counting = place === '토큰 세기';
  const post = (body: unknown) =>
    proxy.handle(
      new Request(`http://localhost/v1/messages${counting ? '/count_tokens' : ''}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    );
  const first: Record<string, unknown> = { ...requestFor(place, texts), ...(!counting && { stream: true }) };
  const row: Row = { place, form, leaked: [], partial: [], masked: 0, roundTrip: counting, turns: 0 };
  const res = await post(first);
  const reply = await res.text();
  if (!res.ok || !sent.length) return { ...row, error: `HTTP ${res.status}`, turns: sent.length };
  if (!counting) {
    let text = '';
    try {
      text = sseText(reply);
      row.roundTrip = texts.every((t) => text.includes(t));
    } catch {
      row.roundTrip = false;
    }
    // Turn two: the history again, the restored reply in it (it holds the real values now).
    const messages = [...(first.messages as unknown[]), { role: 'assistant', content: [{ type: 'text', text }] }, { role: 'user', content: '계속해 주세요.' }];
    const res2 = await post({ ...first, messages });
    await res2.text();
    if (!res2.ok) return { ...row, error: `두 번째 요청 HTTP ${res2.status}`, turns: sent.length };
  }
  row.turns = sent.length;
  for (const p of fx.values) {
    if (p.kind === 'NONE') continue; // names and addresses: not meant to be caught
    const m = matcherFor(p, form);
    if (sent.some((b) => m.whole(b))) row.leaked.push(hintOf(p));
    else if (sent.some((b) => m.part(b))) row.partial.push(hintOf(p));
    else row.masked++;
  }
  return row;
}

export async function verify(seed = 1): Promise<Row[]> {
  const fx = makeFixture(seed);
  const rows: Row[] = [];
  for (const place of PLACES) for (const form of Object.keys(FORMS) as Form[]) rows.push(await check(fx, place, form));
  return rows;
}

export const failed = (r: Row): boolean => !!r.error || r.leaked.length > 0 || r.partial.length > 0 || !r.roundTrip;

/**
 * One summary line when every row passed; otherwise the failing rows, the summary and the command
 * to rerun the same fixture. Every row is in --json.
 */
export function formatReport(rows: Row[], seed = 1): string {
  const bad = rows.filter(failed);
  const places = new Set(rows.map((r) => r.place)).size;
  const forms = new Set(rows.map((r) => r.form)).size;
  if (!bad.length) return `✓ 자리 ${places}곳 × 표기 ${forms}가지, ${rows.length}개 모두 새지 않았고 복원도 맞습니다(seed ${seed}). 줄마다 보려면 --json을 붙이세요.`;
  const out = ['자리 · 표기 → 결과'];
  for (const r of bad) {
    const what = r.error
      ? `실패(${r.error})`
      : [
          r.leaked.length ? `유출 ${r.leaked.length}: ${r.leaked.join(', ')}` : '',
          r.partial.length ? `일부 유출 ${r.partial.length}: ${r.partial.join(', ')}` : '',
          !r.leaked.length && !r.partial.length ? `마스킹 ${r.masked}개` : '',
          r.roundTrip ? '' : '복원 불일치',
        ]
          .filter(Boolean)
          .join(' · ');
    out.push(`✗ ${r.place} · ${r.form} → ${what}`);
  }
  out.push(`${rows.length}개 중 ${bad.length}개에서 문제가 있습니다(seed ${seed}).`, `같은 값으로 다시 확인: npm run verify -- --seed ${seed}`);
  return out.join('\n');
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, ['--json', '--variants'], ['--seed']);
  if (bad !== undefined) {
    console.error(unknownArgText(bad, 'npm run verify -- [--json] [--seed <n>] [--variants]'));
    return 2;
  }
  try {
    const i = argv.indexOf('--seed');
    const seed = i >= 0 ? Number(argv[i + 1]) : 1;
    if (!Number.isInteger(seed)) throw new Error('--seed는 정수여야 합니다.');
    if (argv.includes('--variants')) {
      const rows = await variants(seed);
      console.log(argv.includes('--json') ? JSON.stringify({ seed, rows }, null, 2) : formatVariants(rows, seed));
      return rows.some(variantFailed) ? 1 : 0;
    }
    const rows = await verify(seed);
    console.log(argv.includes('--json') ? JSON.stringify({ seed, rows }, null, 2) : formatReport(rows, seed));
    return rows.some(failed) ? 1 : 0;
  } catch (err) {
    console.error(`점검하지 못했습니다: ${(err as Error).message}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
