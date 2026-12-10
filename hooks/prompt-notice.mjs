#!/usr/bin/env node
// Claude Code UserPromptSubmit hook: before a prompt goes out, one line for the user when the proxy
// found a secret that already went out since this session was last told (hooks/notice.mjs). The
// session-status hook tells what was there at the start.
//
// Output is {"systemMessage": ...} on stdout, shown to the user; plain stdout of this event would be
// added to Claude's context, so nothing else is ever printed. Informational only: always exit 0 and
// never hold the prompt up (a short timeout, any failure says nothing; the session-status line names
// a proxy that does not answer). Nothing is sent anywhere but a local proxy address.

import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { exposedListed, exposedSince, lastTold, markTold, noticeDir, parseExposed, readInput } from './notice.mjs';

// Same path as HEALTH_PATH in src/proxy.ts (a hook cannot import .ts).
const HEALTH_PATH = '/_trustbutmask/health';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * The line to show before this prompt, or undefined. `fetchImpl` and `dir` are replaced in tests.
 * A session without a usable id is told nothing here (its start line named the list).
 */
export async function promptNotice(input, env = process.env, fetchImpl = fetch, dir = noticeDir(env), timeoutMs = 500, home = homedir()) {
  const told = lastTold(dir, input?.session_id);
  if (told === undefined) return undefined;
  let url;
  try {
    url = new URL(env.ANTHROPIC_BASE_URL ?? '');
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname)) return undefined;
  let res;
  try {
    res = await fetchImpl(`${url.origin}${HEALTH_PATH}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return undefined;
  }
  if (res.status !== 200 || res.headers.get('x-trustbutmask') !== '1') return undefined;
  const exposed = parseExposed(res.headers.get('x-trustbutmask-exposed'));
  if (!exposed || (told !== null && exposed.latest <= told)) return undefined;
  // Not recorded (a folder it cannot write): say nothing rather than the same line before every prompt.
  if (!markTold(dir, input.session_id, exposed.latest)) return undefined;
  return told === null ? exposedListed(exposed, home) : exposedSince(exposed, home);
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/** What the hook prints for this input: one JSON line with the systemMessage, or '' (nothing at all). */
export async function hookOutput(input, env = process.env, fetchImpl = fetch, dir = noticeDir(env), home = homedir()) {
  const line = await promptNotice(input, env, fetchImpl, dir, 500, home);
  return line ? `${JSON.stringify({ systemMessage: line })}\n` : '';
}

if (isMain) {
  try {
    process.stdout.write(await hookOutput(await readInput()));
  } catch {
    // never stand in the way of a prompt
  }
  process.exit(0);
}
