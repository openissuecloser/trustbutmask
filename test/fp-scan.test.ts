import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import type { Hit } from '../src/detect.ts';
import { diffHits, extractBase, formatReport, loadDetector, main, maskedContext, MAX_FILE, parseArgs, scan, shapeOf, shortPath, walkFiles } from '../scripts/fp-scan.ts';
import type { MainDeps } from '../scripts/fp-scan.ts';

const EMAIL = ['someone', 'example.com'].join('@');
// A value the detector finds on its own (private IP), assembled so no address sits in the source.
const IP = ['10', '20', '30', '40'].join('.');

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'trustbutmask-fp-test-'));
  writeFileSync(join(dir, 'a.js'), `// host ${IP} for help\n`);
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'b.txt'), 'nothing here\n');
  writeFileSync(join(dir, 'sub', 'c.png'), `${IP}\n`);
  writeFileSync(join(dir, 'nul.txt'), `${IP}\u0000\n`);
  writeFileSync(join(dir, 'empty.txt'), '');
  writeFileSync(join(dir, 'big.txt'), 'x'.repeat(MAX_FILE + 1));
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, '.git', 'd.txt'), `${IP}\n`);
  symlinkSync(join(dir, 'a.js'), join(dir, 'link.js'));
  return dir;
}

test('fp-scan args: --base, --json, folders', () => {
  assert.deepEqual(parseArgs([]), { base: 'HEAD', json: false, roots: [] });
  assert.deepEqual(parseArgs(['--base', 'HEAD~3', '--json', 'a', 'b']), { base: 'HEAD~3', json: true, roots: ['a', 'b'] });
  assert.deepEqual(parseArgs(['--base=v1']).base, 'v1');
  assert.throws(() => parseArgs(['--base']));
  assert.throws(() => parseArgs(['--nope']));
});

test('fp-scan walk: skips symbolic links, .git, binary extensions, NUL, empty and big files', () => {
  const dir = fixture();
  try {
    const files = [...walkFiles(dir)].map((f) => f.path.slice(dir.length + 1)).sort();
    assert.deepEqual(files, ['a.js', join('sub', 'b.txt')]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fp-scan diff: by kind and value', () => {
  const h = (kind: string, value: string) => ({ kind, value, basis: 'shape' }) as Hit;
  const d = diffHits([h('EMAIL', 'a'), h('PHONE', 'b')], [h('EMAIL', 'a'), h('SECRET', 'b'), h('DOMAIN', 'c')]);
  assert.deepEqual(d.added, [h('SECRET', 'b'), h('DOMAIN', 'c')]);
  assert.deepEqual(d.gone, [h('PHONE', 'b')]);
});

test('fp-scan masked context: digits, the value and long tokens never appear as written', () => {
  assert.equal(shapeOf('ab-12Cd'), 'ab-##Xx');
  assert.equal(shapeOf('0101234'), '#######');
  const token = 'Zq9' + 'w'.repeat(20);
  const phone = ['010', '0000', '0000'].join('-');
  const text = `call ${phone} now; key=${token} mail ${EMAIL} end`;
  const ctx = maskedContext(text, phone, 80);
  assert.match(ctx, /^call «###-####-####» now; key=Zq#xxxxxxxxx… mail …@… end$/);
  assert.ok(!/\d/.test(ctx));
  assert.equal(maskedContext('abc', 'zzz'), '');
  // Every token of 6+ characters keeps only its first two.
  const word = ['pass', 'phrase'].join('');
  const tok = ['ab', 'cdef', '12'].join('');
  assert.equal(maskedContext(`${word}: ${tok} ok`, 'ok', 40), 'paxxxxxxxx: abxxxx## «ok»');
  assert.equal(shapeOf('Secret9x', 'SECRET'), 'Xxxxxx#x');
  assert.equal(shapeOf('Secret9x'), 'Sexxxx#x');
});

test('fp-scan scan: lists what the new detector adds and drops', () => {
  const dir = fixture();
  const none = { detect: () => [] as Hit[] };
  try {
    const r = scan([dir], none, new Detector());
    assert.equal(r.files, 2);
    assert.equal(r.gone.length, 0);
    assert.deepEqual(
      r.added.map((c) => [c.file, c.kind, c.length]),
      [[join(dir, 'a.js'), 'PRIVATE_IP', IP.length]],
    );
    assert.ok(!r.added[0].context.includes(IP));
    const back = scan([dir], new Detector(), none);
    assert.equal(back.added.length, 0);
    assert.equal(back.gone.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fp-scan report: paths relative to the scanned folder, the data keeps them absolute', () => {
  const root = join(tmpdir(), 'fp-root');
  const other = join(tmpdir(), 'fp-other');
  const file = join(root, 'pkg', 'a.js');
  assert.equal(shortPath(file, [root]), join('pkg', 'a.js'));
  assert.equal(shortPath(file, [other, root]), join('fp-root', 'pkg', 'a.js'));
  assert.equal(shortPath(file, [other]), file);
  const r = { files: 1, added: [{ file, kind: 'PRIVATE_IP', shape: '##.##', length: 5, context: 'x' }], gone: [] };
  const out = formatReport(r, 'HEAD', [root]);
  assert.match(out, new RegExp(`^NEW PRIVATE_IP ${join('pkg', 'a.js').replace(/[\\/.]/g, '\\$&')} `, 'm'));
  assert.equal(r.added[0].file, file);
});

test('fp-scan base: src at HEAD loads as its own module, apart from the working tree', async () => {
  const base = extractBase('HEAD');
  try {
    assert.ok(existsSync(join(base, 'src', 'detect.ts')));
    const Prev = await loadDetector(join(base, 'src'));
    assert.notEqual(Prev, Detector);
    // Kind and value only: the detector at HEAD may carry fields this one does not, or the other way round.
    assert.deepEqual(new Prev().detect(`host ${IP}`).map(({ kind, value }) => ({ kind, value })), [{ kind: 'PRIVATE_IP', value: IP }]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  assert.ok(!existsSync(base));
  assert.throws(() => extractBase('no-such-ref-xyz'));
});

test('fp-scan main: exit 0 nothing new, 1 newly found, 2 on errors; temp base removed; --json carries no value', async () => {
  const dir = fixture();
  const secret = 'Zq9' + 'Kp4'.repeat(8);
  writeFileSync(join(dir, 'k.txt'), `api_key = "${secret}"\nhost ${IP}\n`);
  const none = class {
    detect() {
      return [] as Hit[];
    }
  };
  const none2 = class {
    detect() {
      return [] as Hit[];
    }
  };
  const run = async (argv: string[], prev: new () => { detect(t: string): Hit[] }, next: typeof prev, fail = false) => {
    const out: string[] = [];
    const bases: string[] = [];
    let n = 0;
    const deps: MainDeps = {
      extractBase: () => {
        const b = mkdtempSync(join(tmpdir(), 'trustbutmask-fp-main-'));
        bases.push(b);
        return b;
      },
      loadDetector: async () => {
        if (fail) throw new Error('boom');
        return n++ === 0 ? prev : next;
      },
      out: (s) => out.push(s),
      err: () => {},
    };
    const code = await main(argv, deps);
    assert.ok(bases.every((b) => !existsSync(b)), 'temp base removed');
    return { code, out: out.join('\n') };
  };
  try {
    assert.equal((await run([dir], none, none2)).code, 0);
    const r = await run(['--json', dir], none, Detector);
    assert.equal(r.code, 1);
    const json = JSON.parse(r.out);
    assert.ok(json.added.length >= 2);
    assert.ok(!r.out.includes(secret) && !r.out.includes(IP), '--json holds no value');
    assert.ok(!r.out.includes(secret.slice(0, 6)));
    assert.equal((await run([dir], none, Detector, true)).code, 2); // an error while scanning
    assert.equal((await run(['--nope'], none, none)).code, 2);
    assert.equal((await run([join(dir, 'missing')], none, none)).code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
