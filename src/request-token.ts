// The request token: tells Claude Code's requests from those of another OS user on this machine.
// 127.0.0.1 is open to every account here, and a request masks with the shared vault: another user
// could teach it values or learn from the labels which values it holds (docs/how-it-works.md).
//
// Claude Code sends the lines of env.ANTHROPIC_CUSTOM_HEADERS with every request it sends to
// ANTHROPIC_BASE_URL (2.1.335, measured: /v1/messages, count_tokens, subagents), so install puts one
// line there: `x-trustbutmask-auth: <token>`. Only next to the proxy's own address: the switch and
// uninstall take it out with the address, so the token goes nowhere else (scripts/install.mjs,
// src/switch.ts). The file sits next to the vault like the dashboard token, made by whichever of
// install and the server needs it first.
//
// For now the proxy only counts the requests without it (proxy.ts requestAuth): a profile installed
// before, Cowork (its own .claude folder) and other clients would be refused, and which of them
// send it is what the counts are for. Refusing comes once they show none come without it.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadTokenFile } from './dashboard.ts';

/** Not the dashboard's header (x-trustbutmask-token): that one opens every value. Never forwarded upstream. */
export const REQUEST_TOKEN_HEADER = 'x-trustbutmask-auth';

export const requestTokenPath = (vaultPath: string): string => join(dirname(vaultPath), 'request.token');

/** Reads the token, making it on first use (0600, kept across restarts: settings.json holds it). */
export const loadRequestToken = (path: string): string => loadTokenFile(path);

/** The token if the file holds one, without making it (src/switch.ts: connecting puts back what install made). */
export function readRequestToken(path: string): string | undefined {
  try {
    const t = readFileSync(path, 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

// Claude Code splits the value on newlines and each line at its first colon; names are case-insensitive.
const isOurs = (line: string): boolean => {
  const i = line.indexOf(':');
  return i > 0 && line.slice(0, i).trim().toLowerCase() === REQUEST_TOKEN_HEADER;
};

/**
 * ANTHROPIC_CUSTOM_HEADERS with our line in place of any earlier one, the user's own lines kept as
 * they are. Undefined when the value is not a string: left alone (install says so).
 */
export function withTokenLine(value: unknown, token: string): string | undefined {
  // null counts as none, as install's settings checks treat it.
  if (value != null && typeof value !== 'string') return undefined;
  const ours = `${REQUEST_TOKEN_HEADER}: ${token}`;
  const rest = (value ?? '').split('\n').filter((l) => !isOurs(l)).join('\n').replace(/\n+$/, '');
  return rest.trim() ? `${rest}\n${ours}` : ours;
}

/** ANTHROPIC_CUSTOM_HEADERS without our line: undefined when nothing else was there (the key goes), the value itself when not a string. */
export function withoutTokenLine(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const lines = value.split('\n');
  if (!lines.some(isOurs)) return value;
  const rest = lines.filter((l) => !isOurs(l));
  return rest.some((l) => l.trim()) ? rest.join('\n') : undefined;
}
