// No alternation and no quantifier inside a regex modifier group ((?i:…), (?-i:…)) in the code that
// runs on requests. The V8 before Node 26.14.0 can compile such a group with the wrong case, for the
// rest of a process that has made enough regex code (nodejs/node#66277): ABOUT_SECRET's
// (?i:url|…|id|…) stopped matching AWS_ACCESS_KEY_ID after a long run, and the issue shows x?(?i:a?)
// and (?i:[a]??)x going wrong too. One group a branch ((?:(?i:url)|(?i:id))) held, as did groups of
// letters or lookarounds only ((?-i:IBK), (?-i:(?<=[a-z])(?=P))). install and the server warn on such a Node.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ruleRegexes } from '../src/detect.ts';

/** The modifier groups in `text` (regex source, or a source file read as text) that hold a "|", a quantifier or a ${…} (not known). */
function riskyModifierGroups(text: string): string[] {
  const found: string[] = [];
  const head = /\(\?[a-z]*(?:-[a-z]+)?:/g;
  for (let m: RegExpExecArray | null; (m = head.exec(text)); ) {
    if (m[0] === '(?:') continue;
    let depth = 1;
    let bad = false;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (c === '\\') i++;
      else if (c === '[') {
        for (i++; i < text.length && text[i] !== ']'; i++) if (text[i] === '\\') i++;
      } else if (c === '(') {
        depth++;
        if (text[i + 1] === '?') i++; // (?: (?= (?<= …: group syntax, not a quantifier
      } else if (c === ')') depth--;
      else if ('|?*+{'.includes(c)) bad = true; // also ${…}
    }
    if (bad) found.push(text.slice(m.index, Math.min(i, m.index + 60)));
  }
  return found;
}

test('the check finds "|" or a quantifier at any depth and ${…} in a modifier group, not in a class or escaped, nor one group a branch', () => {
  for (const s of ['(?i:url|id)', '(?-i:a|[b])', '(?i:pub(?:lic|lishable)?)', '(?i:${WORDS})', '(?ims-s:a|b)', '(?i:a?)', '(?i:[a]??)', '(?i:keys?)', '(?i:a+)', '(?i:a*)', '(?i:a{2})', '(?i:pub(?:lic)?)'])
    assert.equal(riskyModifierGroups(s).length, 1, s);
  for (const s of ['(?:(?i:url)|(?i:id))', '(?i:[|?*+{])', '(?i:a\\|b\\?)', '(?-i:(?<=[a-z])(?=[A-Z]))', '(?-i:(?<!x)(?=P))', '(?:a|b)', '(?<=a|b)', '(?<name>a|b)', '(?i:pub)(?:(?i:lic)|(?i:lishable))?'])
    assert.deepEqual(riskyModifierGroups(s), [], s);
});

test('no source file of src or hooks has a modifier group holding an alternation or a quantifier', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(?:ts|mjs)$/.test(e.name) ? [join(dir, e.name)] : []));
  const root = new URL('..', import.meta.url).pathname;
  const bad = [...files(join(root, 'src')), ...files(join(root, 'hooks'))].flatMap((f) => riskyModifierGroups(readFileSync(f, 'utf8')).map((g) => `${f.slice(root.length)}: ${g}`));
  assert.deepEqual(bad, []);
});

test('no built-in rule regex, as assembled, has one either', () => {
  const bad = ruleRegexes().flatMap(({ name, re }) => riskyModifierGroups(re.source).map((g) => `${name}: ${g}`));
  assert.deepEqual(bad, []);
});
