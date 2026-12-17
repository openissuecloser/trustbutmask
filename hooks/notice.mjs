// Shared by the session-status (SessionStart) and prompt-notice (UserPromptSubmit) hooks: the
// proxy's list of secrets that already went out, told to each session once.
//
// The proxy's health answer carries "x-trustbutmask-exposed: <count> <newest>" (src/proxy.ts
// exposedNotice): how many secrets went out before they were remembered and are not yet cleared on
// the dashboard, and when the newest was first seen (epoch ms). No labels or values.
// What a session was last told is a small file per session id next to the vault (the hooks run as
// the user, like label-guard finding the dashboard token there).

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { hint } from '../scripts/launcher.mjs';
import { t } from './i18n.mjs';

const KEEP_MS = 30 * 24 * 3600 * 1000; // a session not heard of for 30 days is forgotten
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** { count, latest } from the header, or undefined when there is none or it is not of this shape. */
export function parseExposed(header) {
  const m = /^(\d{1,6}) (\d{1,16})$/.exec(header ?? '');
  if (!m) return undefined;
  const count = Number(m[1]);
  return count > 0 ? { count, latest: Number(m[2]) } : undefined;
}

export function noticeDir(env = process.env) {
  return join(dirname(env.TRUSTBUTMASK_VAULT_FILE || join(homedir(), '.local', 'state', 'trustbutmask', 'vault.bin')), 'notices');
}

/**
 * The newest exposure time this session was told of: a number, null when it was never told (no
 * record: its start line failed, or it began before the hook was installed), or undefined without a
 * usable session id.
 */
export function lastTold(dir, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return undefined;
  try {
    const n = Number(readFileSync(join(dir, `exposed-${sessionId}`), 'utf8'));
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * Remember that this session was told of exposures up to `latest`; files of sessions not marked for
 * KEEP_MS go. True when it was written: a caller that cannot record stays quiet rather than repeat
 * the line before every prompt. Never throws.
 */
export function markTold(dir, sessionId, latest, now = Date.now()) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return false;
  const file = join(dir, `exposed-${sessionId}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Renamed into place: a hook of the same session reading meanwhile sees the old time or the new.
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, String(latest), { mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    return false;
  }
  try {
    for (const f of readdirSync(dir)) {
      if (!f.startsWith('exposed-')) continue;
      try {
        const p = join(dir, f);
        if (now - statSync(p).mtimeMs > KEEP_MS) rmSync(p, { force: true });
      } catch {
        // gone meanwhile (another session cleaning up)
      }
    }
  } catch {
    // cleaning up is best effort
  }
  return true;
}

/**
 * A command to run, and where: `trustbutmask …` from any terminal once that command is installed
 * (scripts/launcher.mjs), else the npm script in the TrustButMask folder (`npm` its form, when not
 * `npm run <sub>`). The table's sentences take it whole and place the two parts themselves.
 * @param {string} sub
 * @param {string} [home]
 * @param {string} [npm]
 */
export function runOf(sub, home = homedir(), npm = `npm run ${sub}`) {
  const cmd = hint(sub, npm, home);
  return { cmd, inRepo: cmd === npm };
}

/**
 * The same as a phrase, for the session-status text not moved to the table yet.
 * @param {string} sub
 * @param {string} [home]
 * @param {string} [npm]
 */
export const where = (sub, home, npm) => t('notice.where', runOf(sub, home, npm));

const dashboardCmd = (home) => runOf('dashboard --open', home, 'npm run dashboard -- --open');

/** The line at session start: every secret still listed, whether told before or not. */
export const exposedAtStart = (e, home = homedir()) => t('notice.exposedAtStart', e.count, dashboardCmd(home));

/** The line before a prompt in a session never told (no record): what is listed, not "found just now". */
export const exposedListed = (e, home = homedir()) => t('notice.exposedListed', e.count, dashboardCmd(home));

/** The line before a prompt: only when one went out since this session was last told. */
export const exposedSince = (e, home = homedir()) => t('notice.exposedSince', e.count, dashboardCmd(home));

/**
 * Read the hook's JSON input from stdin; {} when there is none, it is not JSON, or stdin is not closed
 * within waitMs (Claude Code closes it; the hook is not to wait out its whole timeout for one that does not).
 * @param {import('node:stream').Readable & { isTTY?: boolean }} [stream]
 */
export async function readInput(stream = process.stdin, waitMs = 1000) {
  if (stream.isTTY) return {};
  let timer;
  try {
    const read = (async () => {
      let text = '';
      stream.setEncoding('utf8');
      for await (const chunk of stream) text += chunk;
      return text;
    })();
    const late = new Promise((resolve) => (timer = setTimeout(() => resolve(undefined), waitMs)));
    const text = await Promise.race([read, late]);
    if (text === undefined) return {};
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' ? v : {};
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}
