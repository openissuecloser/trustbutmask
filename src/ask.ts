// Secrets typed into AskUserQuestion's "Other" box. Claude Code sends the answers as tool_result
// text, `"<question>"="<answer>"`, so a bare password has no key name before it and the detector
// misses it. The question it answers is in the AskUserQuestion tool_use earlier in the
// conversation: when that question asks for a secret and the answer is one strong token the
// model did not offer as an option, the answer is a SECRET. Only the `"<question>"="` part of the
// text is relied on; if Claude Code changes it, nothing is found and detection is as before.

import { keyExample, type Detector } from './detect.ts';
import { KO_PW } from './korea.ts';
import { secretValue } from './rule-util.ts';
import { strongEnough } from './strength.ts';

// 암호화 is "encryption", not a secret being asked for.
const ASKS_SECRET = new RegExp(
  String.raw`${KO_PW}|암호(?!화)|토큰|시크릿|(?:비밀|인증|액세스|API)[ \t]*키|자격[ \t]*증명|` + // i18n-ignore
    String.raw`\b(?:password|passwd|passphrase|passcode|secret|token|credentials?|(?:api|access|private|secret|auth)[ _-]?key)s?\b`,
  'i',
);
// The answer: one token up to the closing quote, followed by the next answer, the sentence that
// ends the list, or the end. A token with a space is not a password-like value (and a
// multi-select answer, "a, b", has one).
const ANSWER = /^(\S{1,128}?)"(?=[,.]?(?:\s|$))/;
// A question about a secret is often answered with where it is, not what it is: a file name
// (GoogleCreds_v2.json), a setting list (30d,Refresh=7d). secretValue already turns away paths,
// URLs, $VARs and dotted names, and names-only paths that start at the root or home; a relative
// one (myapp/prod/DbCredentials2) is name parts between slashes. "=" counts only inside: trailing
// "=" is base64 padding.
const FILE_NAME = /\.[A-Za-z][A-Za-z0-9]{0,4}$/;
const SETTING = /,|=(?!=*$)/;
const RELATIVE_PATH = /^[\w.-]+(?:\/[\w.-]+)+\/?$/;

interface Asked {
  question: string;
  options: Set<string>;
}

function secretQuestions(input: unknown): Asked[] {
  const questions = (input as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(questions)) return [];
  const out: Asked[] = [];
  for (const q of questions) {
    const { question, options } = (q ?? {}) as { question?: unknown; options?: unknown };
    if (typeof question !== 'string' || !ASKS_SECRET.test(question)) continue;
    const labels = Array.isArray(options) ? options.map((o) => (o as { label?: unknown } | null)?.label) : [];
    out.push({ question, options: new Set(labels.filter((l): l is string => typeof l === 'string')) });
  }
  return out;
}

/** A tool_result's text: a string, or its text blocks. */
function texts(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : []));
}

function typedSecret(text: string, q: Asked, detector: Detector): string | undefined {
  const marker = `"${q.question}"="`;
  const at = text.indexOf(marker);
  if (at < 0) return undefined;
  const v = ANSWER.exec(text.slice(at + marker.length))?.[1];
  if (!v || q.options.has(v) || FILE_NAME.test(v) || SETTING.test(v) || RELATIVE_PATH.test(v)) return undefined;
  // As if it followed "password=": a secret-shaped value, and strong enough to mask everywhere.
  return secretValue(v) && strongEnough(v, 'SECRET') && !keyExample(v) && !detector.allows(v) ? v : undefined;
}

/** Secrets typed as AskUserQuestion answers, each with the tool_result text it is in. */
export function askedSecrets(body: unknown, detector: Detector): { text: string; value: string }[] {
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages)) return [];
  const asked = new Map<string, Asked[]>();
  const out: { text: string; value: string }[] = [];
  for (const m of messages) {
    const content = (m as { content?: unknown } | null)?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type === 'tool_use' && b.name === 'AskUserQuestion' && typeof b.id === 'string') {
        const qs = secretQuestions(b.input);
        if (qs.length) asked.set(b.id, qs);
        continue;
      }
      const qs = b?.type === 'tool_result' ? asked.get(b.tool_use_id) : undefined;
      if (!qs) continue;
      for (const text of texts(b.content)) {
        for (const q of qs) {
          const value = typedSecret(text, q, detector);
          if (value) out.push({ text, value });
        }
      }
    }
  }
  return out;
}
