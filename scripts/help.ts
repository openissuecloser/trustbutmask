// `--help` (or `-h`) for the check scripts: prints the script's leading `//` comment, which holds
// its usage line and what it does, so that text lives in one place (the source) and CONTRIBUTING
// only says when to run what.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The leading run of `//` lines of a source file, with the comment marks removed. */
export function headerComment(source: string): string {
  const out: string[] = [];
  for (const line of source.split('\n')) {
    if (!line.startsWith('//')) break;
    out.push(line.replace(/^\/\/ ?/, ''));
  }
  return out.join('\n').trimEnd();
}

/** True when the arguments ask for help. */
export function wantsHelp(argv: string[]): boolean {
  return argv.includes('--help') || argv.includes('-h');
}

/**
 * When `argv` asks for help, writes the header comment of the script at `url` and returns true;
 * the script's main then returns 0 without doing anything else.
 */
export function printHelp(argv: string[], url: string, write: (s: string) => void = (s) => process.stdout.write(s)): boolean {
  if (!wantsHelp(argv)) return false;
  write(headerComment(readFileSync(fileURLToPath(url), 'utf8')) + '\n');
  return true;
}
