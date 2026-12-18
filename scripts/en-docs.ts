// `npm run en-docs -- [--update]`: checks that the English docs (README.md, docs/en/*.md) still match the Korean
// sections they were translated from (docs/i18n.md "범위"). Each English doc lists its sources in a
// comment at the top, one per line: the source file, what was taken from it, and a hash of that:
//   <!-- en-docs sources: ...
//   docs/guide.md * = 0f1e2d3c4b5a
//   docs/guide.md ## 막혔을 때 = 1a2b3c4d5e6f
//   -->
// A heading line (as written in the source, with its #'s) stands for that section: its own text up to
// the next heading of any level, outside code fences. `*` stands for the file's outline, its heading
// lines in order: list it for a file translated in full. Then every heading of that file must have a
// source line of its own too, so a section added there fails until it is translated and listed (a
// section's hash alone does not see a new section after it), and a moved one fails the outline.
// npm test runs the check (test/en-docs.test.ts), so a change to a source fails until the English is
// brought along. Then fix the English and run this with --update, which writes the new hashes (also
// when the change needs nothing in English, such as a typo). A renamed source heading is "not found":
// write the new heading in its source line first. A new one is "not listed": add its line (`= ?`).
// Exit 0 when every source matches, 1 when one changed, cannot be found, is there twice or is not
// listed (with --update: when one of the last three is left after writing the hashes), 2 on an error
// (no English doc, a source list that cannot be read).

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printHelp, unknownArg, unknownArgText } from './help.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EN_DIR = 'docs/en';
const BLOCK = /<!-- en-docs sources:[^\n]*\n([\s\S]*?)-->/;
const LINE = /^(\S+) (#{1,6} .*\S|\*) = (\S+)$/;
const HEADING = /^#{1,6} /;
// A fence opens with 3+ backticks or tildes indented less than 4 spaces, and closes with the same
// character, at least as many, and nothing after (CommonMark).
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
/** The outline of a file, in a source line. */
export const OUTLINE = '*';

export interface Source {
  file: string;
  /** A heading line, or OUTLINE. */
  heading: string;
  hash: string;
}

/** The sources an English doc lists. Throws when the list is missing or a line is not in the form. */
export function sourcesOf(doc: string): Source[] {
  const block = BLOCK.exec(doc);
  if (!block) throw new Error('출처 목록(<!-- en-docs sources: … -->)이 없습니다');
  const out: Source[] = [];
  for (const line of block[1].split('\n')) {
    if (line.trim() === '') continue;
    const m = LINE.exec(line.trimEnd());
    if (!m) throw new Error(`출처 줄의 모양이 다릅니다: ${line}`);
    if (out.some((s) => s.file === m[1] && s.heading === m[2])) throw new Error(`같은 출처 줄이 둘 이상입니다: ${m[1]} ${m[2]}`);
    out.push({ file: m[1], heading: m[2], hash: m[3] });
  }
  return out;
}

/** The line numbers of the headings of `lines` (not those inside code fences). */
function headingLines(lines: string[]): number[] {
  const out: number[] = [];
  let fence: { char: string; len: number } | undefined;
  lines.forEach((line, i) => {
    const f = FENCE.exec(line.trimEnd());
    if (fence) {
      if (f && f[1][0] === fence.char && f[1].length >= fence.len && f[2].trim() === '') fence = undefined;
    } else if (f && !(f[1][0] === '`' && f[2].includes('`'))) fence = { char: f[1][0], len: f[1].length };
    else if (HEADING.test(line)) out.push(i);
  });
  return out;
}

/**
 * What `heading` stands for in `md`: the section under that heading line, or the outline for OUTLINE.
 * Undefined when the heading is not there; 'duplicate' when it is there more than once (rename one
 * of them in the source: a source line cannot say which).
 */
export function sectionOf(md: string, heading: string): string | 'duplicate' | undefined {
  const lines = md.split('\n');
  const headings = headingLines(lines);
  if (heading === OUTLINE) return headings.map((i) => lines[i].trimEnd()).join('\n');
  const starts = headings.filter((i) => lines[i].trimEnd() === heading);
  if (starts.length === 0) return undefined;
  if (starts.length > 1) return 'duplicate';
  const end = headings.find((i) => i > starts[0]) ?? lines.length;
  return lines.slice(starts[0], end).join('\n');
}

/** The hash written for a section: trailing spaces and blank lines at the end do not count. */
export function hashOf(section: string): string {
  const text = section
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n+$/, '');
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

export interface Problem {
  doc: string;
  source: Source;
  /**
   * changed: the hash differs; missing: no such file or heading; duplicate: the heading is there twice;
   * unlisted: a heading of a file listed with OUTLINE that has no source line (its source has hash '').
   */
  why: 'changed' | 'missing' | 'duplicate' | 'unlisted';
  /** The hash now, when it was found. */
  now?: string;
}

/** The English docs under `root` (repo-relative paths): the README (README.ko.md is the Korean one), then docs/en. */
export function englishDocs(root = ROOT): string[] {
  const dir = join(root, EN_DIR);
  const readme = existsSync(join(root, 'README.md')) ? ['README.md'] : [];
  if (!existsSync(dir)) return readme;
  return [
    ...readme,
    ...readdirSync(dir)
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => `${EN_DIR}/${f}`),
  ];
}

/** Every listed source that no longer matches. */
export function check(root = ROOT, docs = englishDocs(root)): Problem[] {
  const problems: Problem[] = [];
  for (const doc of docs) {
    let sources: Source[];
    try {
      sources = sourcesOf(readFileSync(join(root, doc), 'utf8'));
    } catch (e) {
      throw new Error(`${doc}: ${(e as Error).message}`);
    }
    for (const file of new Set(sources.filter((s) => s.heading === OUTLINE).map((s) => s.file))) {
      const path = join(root, file);
      if (!existsSync(path)) continue; // the outline's own line reports it missing
      const listed = new Set(sources.filter((s) => s.file === file).map((s) => s.heading));
      const outline = (sectionOf(readFileSync(path, 'utf8'), OUTLINE) as string).split('\n').filter((h) => h !== '');
      for (const heading of new Set(outline)) {
        if (listed.has(heading)) continue; // a listed heading there twice: its own line reports it
        // There twice: no source line could say which, so the same fix as for a listed one.
        const why = outline.indexOf(heading) === outline.lastIndexOf(heading) ? 'unlisted' : 'duplicate';
        problems.push({ doc, source: { file, heading, hash: '' }, why });
      }
    }
    for (const source of sources) {
      const path = join(root, source.file);
      const section = existsSync(path) ? sectionOf(readFileSync(path, 'utf8'), source.heading) : undefined;
      if (section === undefined) problems.push({ doc, source, why: 'missing' });
      else if (section === 'duplicate') problems.push({ doc, source, why: 'duplicate' });
      else {
        const now = hashOf(section);
        if (now !== source.hash) problems.push({ doc, source, why: 'changed', now });
      }
    }
  }
  return problems;
}

/**
 * Writes the current hashes into each English doc's source list. Returns what is left (sources not
 * found or found twice) and how many hashes it wrote.
 */
export function update(root = ROOT, docs = englishDocs(root)): { left: Problem[]; written: number } {
  const left: Problem[] = [];
  let written = 0;
  for (const doc of docs) {
    const file = join(root, doc);
    const text = readFileSync(file, 'utf8');
    const problems = check(root, [doc]);
    left.push(...problems.filter((p) => p.why !== 'changed'));
    const block = BLOCK.exec(text);
    if (!block) continue;
    const lines = block[1].split('\n').map((line) => {
      const m = LINE.exec(line.trimEnd());
      const p = m && problems.find((c) => c.source.file === m[1] && c.source.heading === m[2] && c.now);
      if (!m || !p) return line;
      written++;
      return `${m[1]} ${m[2]} = ${p.now}`;
    });
    const at = block.index + block[0].indexOf(block[1]);
    const next = text.slice(0, at) + lines.join('\n') + text.slice(at + block[1].length);
    if (next !== text) writeFileSync(file, next);
  }
  return { left, written };
}

const WHY = { changed: '바뀜', missing: '찾을 수 없음(파일이나 제목이 바뀜)', duplicate: '같은 제목이 둘 이상', unlisted: '출처 줄 없음(새 절이거나 바뀐 제목)' };
const OUTLINE_CHANGED = '바뀜(절을 더하거나 빼거나 옮기거나 제목을 바꿈: 영어 문서의 절 구성도 맞추세요)';
/** What to do, for each kind of problem found. */
const FIX = {
  changed: '바뀐 원본에 맞게 영어 문서의 그 절을 고친 뒤(고칠 것이 없으면 그대로) npm run en-docs -- --update로 해시를 새로 적으세요.',
  missing: '찾을 수 없는 출처는 출처 줄의 파일·제목을 지금 원본에 맞게 고치세요(영어 문서의 그 절도 함께). 원본에서 뺀 절이면 그 줄과 영어 절을 빼세요.',
  duplicate: '같은 제목이 둘 이상이면 한국어 원본에서 영어로 옮기지 않은 쪽의 제목을 바꾸세요(출처 줄로는 어느 쪽인지 정할 수 없습니다). 옮긴 쪽을 바꾸면 출처 줄의 제목도 함께 고치세요.',
  unlisted: '새 절은 영어 문서에 옮기고 머리 주석에 그 절의 출처 줄("<파일> <제목> = ?")을 더하세요. 제목을 바꾼 것이면 찾을 수 없는 줄의 제목만 새 제목으로 고치면 됩니다.',
};

export function main(argv = process.argv.slice(2)): number {
  if (printHelp(argv, import.meta.url)) return 0;
  const bad = unknownArg(argv, ['--update']);
  if (bad !== undefined) {
    console.error(unknownArgText(bad, 'npm run en-docs -- [--update]'));
    return 2;
  }
  const updating = argv.includes('--update');
  let problems: Problem[];
  let written = 0;
  try {
    if (englishDocs().length === 0) throw new Error(`${EN_DIR}에 영어 문서가 없습니다`);
    if (updating) ({ left: problems, written } = update());
    else problems = check();
  } catch (e) {
    console.error(`영어 문서를 검사하지 못했습니다: ${(e as Error).message}`);
    return 2;
  }
  if (updating) console.log(written ? `해시 ${written}개를 새로 적었습니다.` : '새로 적을 해시가 없습니다.');
  for (const p of problems) {
    const why = p.source.heading === OUTLINE && p.why === 'changed' ? OUTLINE_CHANGED : WHY[p.why];
    console.error(`${p.doc}: ${p.source.file} "${p.source.heading}" ${why}`);
  }
  if (problems.length > 0) {
    const kinds = new Set(problems.map((p) => p.why));
    console.error(`\n${(['missing', 'duplicate', 'unlisted', 'changed'] as const).filter((k) => kinds.has(k)).map((k) => FIX[k]).join('\n')}`);
    if (!kinds.has('changed')) console.error('그다음 npm run en-docs -- --update를 실행하세요.');
    return 1;
  }
  if (!updating) console.log('영어 문서의 출처가 모두 그대로입니다.');
  return 0;
}

// argv[1] need not be a file (a test runner's glob when this is imported).
const script = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(resolve(process.argv[1])) : undefined;
if (script === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = main();
