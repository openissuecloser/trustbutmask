// No alternation and no quantifier inside a regex modifier group ((?i:…), (?-i:…)) in the code that
// runs on requests, and no bare letter in a lookaround inside one. The V8 before Node 26.14.0 can
// compile such a group with the wrong case, for the rest of a process that has made enough regex code
// (nodejs/node#66277): ABOUT_SECRET's (?i:url|…|id|…) stopped matching AWS_ACCESS_KEY_ID after a long
// run, the issue shows x?(?i:a?) and (?i:[a]??)x going wrong too, and SECRET_NAME's
// (?:(?<![a-z])|(?-i:(?<=[a-z])(?=P)))pw took npw for a name (measured on Node 24.24 with
// --no-regexp-optimization, which makes that state in a fresh process). One group a branch
// ((?:(?i:url)|(?i:id))), letters only ((?-i:IBK)) and a class in the lookaround ((?=[A-Z]), (?=[P]))
// held. install and the server warn on such a Node.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ruleRegexes } from '../src/detect.ts';

/** The modifier groups in `text` (regex source, or a source file read as text) that hold a "|", a quantifier, a ${…} (not known) or a bare letter in a lookaround. */
function riskyModifierGroups(text: string): string[] {
  const found: string[] = [];
  const head = /\(\?[a-z]*(?:-[a-z]+)?:/g;
  for (let m: RegExpExecArray | null; (m = head.exec(text)); ) {
    if (m[0] === '(?:') continue;
    let depth = 1;
    let bad = false;
    const look: boolean[] = []; // for each open group inside: is it a lookaround
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (c === '\\') i++;
      else if (c === '[') {
        for (i++; i < text.length && text[i] !== ']'; i++) if (text[i] === '\\') i++;
      } else if (c === '(') {
        depth++;
        const syntax = /^(?:\?(?:<?[=!]|<[a-zA-Z_$][\w$]*>|[a-z]*(?:-[a-z]+)?:)?)?/.exec(text.slice(i + 1, i + 40))![0]; // '' for a plain (
        look.push(/^\?<?[=!]$/.test(syntax));
        i += syntax.length; // (?: (?= (?<= (?<name> …: group syntax, not a quantifier or a letter
      } else if (c === ')') {
        depth--;
        look.pop();
      } else if ('|?*+{'.includes(c)) bad = true; // also ${…}
      else if (/[a-zA-Z]/.test(c) && look.includes(true)) bad = true;
    }
    if (bad) found.push(text.slice(m.index, Math.min(i, m.index + 60)));
  }
  return found;
}

test('the check finds "|" or a quantifier at any depth, ${…} and a bare letter in a lookaround in a modifier group, not in a class or escaped, nor one group a branch', () => {
  for (const s of ['(?i:url|id)', '(?-i:a|[b])', '(?i:pub(?:lic|lishable)?)', '(?i:${WORDS})', '(?ims-s:a|b)', '(?i:a?)', '(?i:[a]??)', '(?i:keys?)', '(?i:a+)', '(?i:a*)', '(?i:a{2})', '(?i:pub(?:lic)?)', '(?-i:(?<=[a-z])(?=P))', '(?-i:(?<!x)(?=[A-Z]))', '(?i:a(?!b))', '(?-i:(?:(?=P)))', '(?-i:((?=P)))', '(?-i:(?=(\\d)P))'])
    assert.equal(riskyModifierGroups(s).length, 1, s);
  for (const s of ['(?:(?i:url)|(?i:id))', '(?i:[|?*+{])', '(?i:a\\|b\\?)', '(?-i:(?<=[a-z])(?=[A-Z]))', '(?-i:(?<![\\w.])(?=[P]))', '(?-i:(?=\\d))', '(?-i:IBK)', '(?-i:SC)', '(?:a|b)', '(?<=a|b)', '(?<name>a|b)', '(?i:(?<n>x))', '(?i:(a))', '(?i:a(b)c)', '(?i:a(', '(?i:pub)(?:(?i:lic)|(?i:lishable))?', '(?=P)(?-i:a)'])
    assert.deepEqual(riskyModifierGroups(s), [], s);
});

test('no source file of src or hooks has a risky modifier group', () => {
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
