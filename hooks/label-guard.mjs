#!/usr/bin/env node
// @ts-check
// Claude Code PreToolUse hook: refuse to run a tool whose input still contains a
// proxy label (⟦KIND_N⟧). The proxy leaves a label unrestored when policy forbids
// that value in that tool (e.g. a secret in a network command); without this hook
// the label would be written to a file or run as-is.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// Claude Code runs the tool anyway when a hook exits with anything but 2 (a crash is 1), so every
// failure here blocks: a guard that silently stops guarding is worse than one that stops the tool.
// The message names the error class only: a parse error can quote the tool input.
try {
  let input = '';
  process.stdin.setEncoding('utf8'); // decode across chunk boundaries (⟦ is 3 bytes)
  for await (const chunk of process.stdin) input += chunk;

  const event = JSON.parse(input);
  if (event === null || typeof event !== 'object') throw new TypeError('hook input is not a JSON object');

  const inputText = JSON.stringify(event.tool_input ?? {});

  // The dashboard token (src/dashboard.ts) lets its holder read every masked value over HTTP.
  // Claude has no reason to touch it: refuse inputs carrying it, and commands or reads naming its
  // file. A determined program can still get around this; it slows down a prompt-injected model.
  const TOKEN_FILE = 'dashboard.token';
  const tokenPath = join(dirname(process.env.TRUSTBUTMASK_VAULT_FILE || join(homedir(), '.local', 'state', 'trustbutmask', 'vault.bin')), TOKEN_FILE);
  let token = '';
  try {
    token = readFileSync(tokenPath, 'utf8').trim();
  } catch {
    // no dashboard token yet
  }
  // mcp__workspace__bash: Claude desktop Cowork's shell (its VM sees the folders the user connected).
  const READERS = new Set(['Bash', 'Read', 'Grep', 'Glob', 'NotebookRead', 'mcp__workspace__bash']);
  if ((token.length >= 32 && inputText.includes(token)) || (READERS.has(event.tool_name) && inputText.includes(TOKEN_FILE))) {
    // Loaded only here, not on every tool call; any failure gives the npm form (still blocked).
    const npm = 'npm run dashboard -- --open';
    let cmd = npm;
    try {
      cmd = (await import('../scripts/launcher.mjs')).hint('dashboard --open', npm);
    } catch {
      // the npm form
    }
    process.stderr.write(
      `Blocked by TrustButMask: ${event.tool_name} may not use the dashboard token or its file. ` +
        `The dashboard is for the user: ask them to run \`${cmd}\`${cmd === npm ? ' in the TrustButMask folder' : ''} themselves.\n`,
    );
    process.exit(2);
  }

  const found = inputText.match(/⟦[A-Z]+(?:_[A-Z]+)*_\d+⟧/g);
  if (found) {
    // Name labels without brackets: the message goes back to the model through the proxy,
    // which would neutralize a bracketed label into a LITERAL and confuse it.
    const labels = [...new Set(found)].map((l) => l.slice(1, -1)).join(', ');
    process.stderr.write(
      `Blocked by TrustButMask: the placeholder ${labels} is a masked value that may not be used in ${event.tool_name}. ` +
        `Secrets are never restored into Bash or file-reading tools (Read, Grep). In network commands only the host itself (a masked domain or IP, or a login at one) is restored, and only when every host is masked. ` +
        `Nothing is restored into WebFetch, MCP (Claude desktop Cowork's own message, file and shell tools aside) or third-party senders (gh, aws, git push, python -c...), except the login name where a home folder path starts (/Users/... or /home/...), and unknown labels never are. ` +
        `Reference the value indirectly instead (e.g. an environment variable or reading it from its file), or ask the user.\n`,
    );
    process.exit(2);
  }
} catch (err) {
  process.stderr.write(
    `Blocked by TrustButMask: the label-guard hook failed (${(err && typeof err === 'object' && 'name' in err && err.name) || 'error'}), so the tool was not run. ` +
      `Ask the user to check hooks/label-guard.mjs; this is not something to work around.\n`,
  );
  process.exit(2);
}
process.exit(0);
