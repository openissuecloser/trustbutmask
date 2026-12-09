// `--help` (or `-h`) for the check scripts: prints the script's leading `//` comment, which holds
// its usage line and what it does, so that text lives in one place (the source) and CONTRIBUTING
// only says when to run what. The `trustbutmask` commands that are scripts of their own (install,
// update, inspector-setup, shadow-setup, dashboard) print their own Korean text instead (printUsage;
// switch.ts, behind status/connect/disconnect, has its USAGE): comments are in English, what users
// read is in Korean.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The leading run of `//` lines of a source file, with the comment marks removed. */
export function headerComment(source: string): string {
  const out: string[] = [];
  // A #! line (install.mjs) comes before the comment.
  for (const line of source.replace(/^#!.*\n/, '').split('\n')) {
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
 * The first argument that is not one of `flags` or `valued` (each of those takes the next argument
 * as its value), or undefined. --help and -h always count. A typo must not run the script without
 * the option the user meant (a check that silently drops --variants, say).
 */
export function unknownArg(argv: readonly string[], flags: readonly string[], valued: readonly string[] = []): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valued.includes(a)) i++;
    else if (!flags.includes(a) && a !== '--help' && a !== '-h') return a;
  }
  return undefined;
}

/** "옵션" for what looks like one (--x), "인자" for a stray word (unistall). */
export const unknownWord = (arg: string): string => (arg.startsWith('-') ? '옵션' : '인자');

/** The refusal of an unknown argument, as the setup scripts write it. */
export const unknownArgText = (arg: string, usage: string): string => `✗ 모르는 ${unknownWord(arg)}입니다: ${arg}\n  사용법: ${usage}\n  --help를 붙이면 자세히 나옵니다.`;

/**
 * When `argv` asks for help, writes the header comment of the script at `url` and returns true;
 * the script's main then returns 0 without doing anything else.
 */
export function printHelp(argv: string[], url: string, write: (s: string) => void = (s) => process.stdout.write(s)): boolean {
  if (!wantsHelp(argv)) return false;
  write(headerComment(readFileSync(fileURLToPath(url), 'utf8')) + '\n');
  return true;
}

/**
 * When `argv` asks for help, writes `text` (a user-facing command's Korean usage) and returns true;
 * the script then exits 0 without doing anything else.
 */
export function printUsage(argv: string[], text: string, write: (s: string) => void = (s) => process.stdout.write(s)): boolean {
  if (!wantsHelp(argv)) return false;
  write(text.trimEnd() + '\n');
  return true;
}
