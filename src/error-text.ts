import { t } from '../hooks/i18n.mjs';

/**
 * What an unexpected error may show in a log or a reply: a system error's message (a path, a code),
 * else its name only. Other messages can hold request text or remembered values: V8's message for
 * a regex it cannot run quotes the whole pattern, the vault's values (and a JSON parse error
 * quotes the text around where it failed). Its own module: the proxy and the dashboard both use it.
 */
export function errorText(err: unknown): string {
  if (err instanceof Error && typeof (err as NodeJS.ErrnoException).code === 'string' && (err as NodeJS.ErrnoException).syscall) return err.message;
  return err instanceof Error ? err.name : typeof err;
}

/**
 * A refusal of settings, worded for the user (the settings page shows it, a refused start logs it):
 * shown as is. Any other error a settings save or 마스킹하지 않기 runs into is shown by errorText.
 */
export class ConfigError extends Error {
  name = 'ConfigError';
}

/**
 * A JSON parse error without the text around it: Node quotes up to ten characters on each side of
 * where it failed (`Unexpected token 'A', ..."tFalcon", Acme ]}" is not valid JSON`), and the
 * files it reads (config, shared files) hold the dictionary. The line and column instead: Node's
 * when it gives them, else worked out from the quote and the file's text (raw).
 */
export function jsonErrorText(err: unknown, raw?: string): string {
  if (!(err instanceof SyntaxError)) return err instanceof Error ? err.message : String(err);
  if (raw !== undefined && raw.charCodeAt(0) === 0xfeff) return t('json.bom');
  if (raw !== undefined && raw.trim() === '') return t('json.empty');
  const given = /\(line (\d+) column (\d+)\)/.exec(err.message);
  const at = given ? [Number(given[1]), Number(given[2])] : raw === undefined ? undefined : quotedAt(err.message, raw);
  if (at) return t('json.at', at[0], at[1]);
  if (/Unexpected end of JSON input/.test(err.message)) return t('json.end');
  return t('json.other');
}

/**
 * Where V8's "Unexpected token" error points, from its quote: the ten characters before and after
 * the place, "..." where the text goes on (the whole text when it is under 21 characters: no place
 * then). The first place the quote is found, when it is found more than once.
 */
function quotedAt(message: string, raw: string): [number, number] | undefined {
  const m = /^Unexpected token '.+?', (\.\.\.)?"([\s\S]*)"(\.\.\.)? is not valid JSON$/.exec(message);
  if (!m) return undefined;
  const [, before, quote, after] = m;
  let pos: number;
  if (before) {
    const start = raw.indexOf(quote);
    if (start < 0) return undefined;
    pos = start + 10;
  } else if (after) pos = quote.length - 10;
  else return undefined;
  const lines = raw.slice(0, pos).split('\n');
  return [lines.length, lines[lines.length - 1].length + 1];
}
