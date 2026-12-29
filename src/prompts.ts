/**
 * What the user typed in a request, for the recording step of the defined-secrets check
 * (docs/context-block.md "기록만 하는 단계 설계"). Reads a request as sent; never changes it.
 *
 * Claude Code sends, besides the turns of its main conversation, requests of its own and of its
 * subagents. Looked at through TRUSTBUTMASK_DUMP_DIR with Claude Code 2.1.358 (interactive and -p):
 * - a turn of the main conversation sends the beta flag "claude-code-20250219" in anthropic-beta;
 *   its side requests do not (the usage check "quota", the session title, the compaction summary,
 *   whose last user text is Claude Code's own instruction)
 * - a subagent's turn sends that flag too, and "cc_is_subagent=true" in the billing line that opens
 *   the system prompt; its first user text is the prompt Claude wrote for it
 * - what the user typed is a text block of its own in the last user message, after the
 *   system-reminder blocks. A message typed while a tool runs comes beside its result, wrapped in
 *   Claude Code's own lines (QUEUED below); one typed while a subagent ran came as a user message
 *   of its own once the turn was done.
 *   Hook output goes into messages of role "system", not into the user's.
 * - a ! shell command and a slash command come as blocks that start with <bash-, <command- and
 *   <local-command- (HARNESS below). A command that is a prompt (one of the user's own commands, a
 *   skill called by name) sends a block that starts with <command-message> and its text expanded in
 *   the block right after (a built-in command such as /compact starts with <command-name> and is
 *   followed by its output, <local-command-stdout>, then whatever was typed next); a skill Claude calls
 *   sends its text beside the tool's result, starting "Base directory for this skill:". The
 *   transcripts the measurement read mark both as meta lines, which it left out: so does this.
 * Cowork's requests (cc_entrypoint=local-agent) were not looked at and are left out (the measurement
 * did not read them either), as are those of a program driving Claude Code (cc_entrypoint=sdk-*),
 * which a person may not have typed. A message typed while a tool runs is read, though the
 * transcripts the measurement read keep it as an attachment (queued_command) it left out.
 */

import { NOTE_START } from './mask.ts';
import { clientOf } from './restore.ts';

/**
 * How the user-side texts Claude Code writes itself begin (summaries, task notifications, command
 * output, IDE notes; slash-command calls go too, with the arguments typed after them, and shell
 * commands typed after !). scripts/ctx-eval/real.ts takes it from here; label.py has a copy.
 */
export const HARNESS: readonly string[] = [
  'This session is being continued', '<task-notification', '<command-', '<local-command', '<bash-', '[Request interrupted',
  '<system-reminder', '<ide_', 'Caveat:', 'Another Claude session', '[SYSTEM',
];

const MAIN_LOOP_BETA = 'claude-code-20250219';

/** How texts Claude Code adds to a user message begin that HARNESS does not cover (its meta lines). */
const META: readonly string[] = ['Base directory for this skill:'];

/**
 * The lines Claude Code wraps a message typed mid-turn in: the head before it, the tail after (seen
 * with 2.1.358). What is between is the user's.
 */
const QUEUED_HEAD = 'The user sent a new message while you were working:\n';
const QUEUED_TAIL = '\n\nThis is how Claude Code surfaces messages the user sends mid-turn';

/**
 * A message typed mid-turn without Claude Code's lines around it; other texts as they are. The lines
 * are found in `given` (the text as it came) and cut from `sent` (the same text masked) by counting
 * line breaks: a dictionary term may have masked a word of them in `sent`, but masking puts no line
 * break in and takes none out of them (the head ends at its only one).
 */
function unwrap(given: string, sent = given): string {
  if (!given.startsWith(QUEUED_HEAD)) return sent;
  const start = sent.indexOf('\n') + 1;
  const tail = given.lastIndexOf(QUEUED_TAIL);
  if (tail < QUEUED_HEAD.length) return sent.slice(start);
  let breaks = 0;
  for (let i = tail; i < given.length; i++) if (given[i] === '\n') breaks++;
  let end = sent.length;
  while (breaks > 0 && end > start) if (sent[--end] === '\n') breaks--;
  return sent.slice(start, Math.max(start, end));
}

/**
 * Why a request carries no typed prompt to read, or undefined when it may. unmarked: a turn of a
 * conversation without the billing line (CLAUDE_CODE_ATTRIBUTION_HEADER=0 turns it off), which
 * then cannot tell a subagent, Cowork or a program from the user's main conversation (headers
 * could, x-claude-code-agent-id and the user-agent: not read here).
 */
export type NotTyped = 'side' | 'subagent' | 'client' | 'unmarked';

/** The billing line Claude Code puts first in the system prompt, or undefined. */
function billingLine(body: unknown): string | undefined {
  const system = (body as { system?: unknown } | null)?.system;
  const first: unknown = Array.isArray(system) ? (system[0] as { text?: unknown } | null)?.text : system;
  if (typeof first !== 'string') return undefined;
  const line = first.split('\n', 1)[0];
  return line.startsWith('x-anthropic-billing-header:') ? line : undefined;
}

/** The value of one key=value field of the billing line ("cc_entrypoint"), or undefined. */
function billingField(line: string, key: string): string | undefined {
  for (const part of line.slice(line.indexOf(':') + 1).split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === key) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Whether a /v1/messages request is a turn of the user's main Claude Code conversation (the CLI or
 * an IDE): undefined when it is, else why not.
 */
export function notTyped(body: unknown, betaHeader: string | null): NotTyped | undefined {
  const betas = (betaHeader ?? '').split(',').map((b) => b.trim());
  if (!betas.includes(MAIN_LOOP_BETA)) return 'side';
  const line = billingLine(body);
  if (!line) return 'unmarked';
  if (billingField(line, 'cc_is_subagent') === 'true') return 'subagent';
  // Cowork as restore.ts tells it for what to restore: one reading of the billing line for both.
  if (clientOf(body) === 'cowork' || (billingField(line, 'cc_entrypoint') ?? '').startsWith('sdk-')) return 'client';
  return undefined;
}

// The leading characters JS trimStart() drops: label.py matches them by the same list.
const typed = (s: string) => {
  const t = s.trimStart();
  return t.length > 0 && !HARNESS.some((p) => t.startsWith(p)) && !META.some((p) => t.startsWith(p));
};

/**
 * The texts the user typed in a request: the text blocks of its last user message that Claude Code
 * did not write (HARNESS, META, the notes TrustButMask puts where it leaves out or covers an image or
 * PDF, and the text a prompt command expands to: the next text block after a <command-message>
 * block; a message typed mid-turn loses the lines Claude Code wraps it in), as they are in `sent`
 * (the masked body that went). Which texts Claude Code wrote is read in `given` (the body as it
 * came), where a dictionary term has not masked a word of its lines; when the two do not hold the
 * same texts in the same order, in `sent` alone.
 * Messages of role "system" are passed over; none when the last other message is not the user's
 * (a prefilled answer), or holds tool results only.
 */
export function typedPrompts(sent: unknown, given: unknown = sent): string[] {
  const out = lastUserTexts(sent);
  if (!out) return [];
  const came = lastUserTexts(given);
  const pairs = came?.length === out.length ? came.map((g, i) => [g, out[i]!] as const) : out.map((t) => [t, t] as const);
  const texts: string[] = [];
  let afterCommand = false;
  for (const [g, t] of pairs) {
    const expansion = afterCommand;
    afterCommand = g.trimStart().startsWith('<command-message>');
    if (expansion) continue;
    if (typed(unwrap(g))) texts.push(unwrap(g, t));
  }
  return texts;
}

/**
 * The texts of a body's last message other than role "system" when it is the user's, leaving out
 * the notes TrustButMask puts where it leaves out or covers an image or PDF (which hold the next
 * text block's place after a <command-message> block no more than an image does); undefined when
 * that message is not the user's.
 */
function lastUserTexts(body: unknown): string[] | undefined {
  const messages = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages)) return undefined;
  type Message = { role?: unknown; content?: unknown } | null;
  const m = (messages as Message[]).findLast((x) => x?.role !== 'system');
  if (m?.role !== 'user') return undefined;
  if (typeof m.content === 'string') return [m.content];
  if (!Array.isArray(m.content)) return undefined;
  const texts: string[] = [];
  for (const c of m.content as ({ type?: unknown; text?: unknown } | null)[]) {
    if (c?.type === 'text' && typeof c.text === 'string' && !c.text.startsWith(NOTE_START)) texts.push(c.text);
  }
  return texts;
}
