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
 * shown as is. Any other error a settings save or 가리지 않기 runs into is shown by errorText.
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
  if (raw !== undefined && raw.charCodeAt(0) === 0xfeff) return 'JSON 문법이 틀렸습니다(파일 맨 앞에 BOM이 있습니다. BOM 없는 UTF-8로 저장하세요).';
  if (raw !== undefined && raw.trim() === '') return 'JSON 문법이 틀렸습니다(파일이 비었습니다).';
  const given = /\(line (\d+) column (\d+)\)/.exec(err.message);
  const at = given ? [Number(given[1]), Number(given[2])] : raw === undefined ? undefined : quotedAt(err.message, raw);
  if (at) return `JSON 문법이 틀렸습니다(${at[0]}번째 줄 ${at[1]}번째 글자).`;
  if (/Unexpected end of JSON input/.test(err.message)) return 'JSON 문법이 틀렸습니다(파일이 중간에 끝났습니다. 닫는 괄호·따옴표를 확인하세요).';
  return 'JSON 문법이 틀렸습니다(쉼표·따옴표·괄호를 확인하세요).';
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
