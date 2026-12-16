// Messenger and social media accounts (HANDLE) and links (LINK_ID): src/social.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Detector } from '../src/detect.ts';
import { createProxy } from '../src/proxy.ts';
import { restoreText, sinkFor, type RestoreContext } from '../src/restore.ts';
import { addressTail, idForm } from '../src/social.ts';
import { Ledger, Vault } from '../src/vault.ts';

const L = (kind: string, n: number) => String.fromCodePoint(0x27e6) + `${kind}_${n}` + String.fromCodePoint(0x27e7);
const d = new Detector();
const kinds = (s: string) => d.detect(s).map((h) => `${h.kind}:${h.value}`);
// Long numbers built at run time (a status ID, a phone number), not written out in the source.
const digits = (n: number, from = 1) => Array.from({ length: n }, (_, i) => String((from + i) % 10)).join('');
const STATUS = '1' + digits(18, 7);
const VIDEO = 'mjoZGIXzt4U';

test('accounts: remembered with their host', () => {
  const cases: [string, string][] = [
    ['https://t.me/tbm_fake_92', 't.me/tbm_fake_92'],
    ['https://t.me/mykim92', 't.me/mykim92'],
    ['https://www.instagram.com/yourikim', 'instagram.com/yourikim'],
    ['https://t.me/@tbm_fake_92', 't.me/@tbm_fake_92'],
    ['https://t.me/s/tbmfakechan', 't.me/s/tbmfakechan'],
    ['telegram.me/tbm_fake_92', 'telegram.me/tbm_fake_92'],
    ['https://x.com/tbm_fake', 'x.com/tbm_fake'],
    ['https://mobile.twitter.com/tbm_fake', 'twitter.com/tbm_fake'],
    ['https://www.instagram.com/tbm.fake_1/', 'instagram.com/tbm.fake_1'],
    ['https://www.threads.net/@tbm.fake', 'threads.net/@tbm.fake'],
    ['https://www.facebook.com/tbm.fake.92', 'facebook.com/tbm.fake.92'],
    [`https://www.facebook.com/profile.php?id=${digits(15)}`, `facebook.com/profile.php?id=${digits(15)}`],
    ['https://www.tiktok.com/@tbm.fake', 'tiktok.com/@tbm.fake'],
    ['https://www.youtube.com/@TbmFake', 'youtube.com/@TbmFake'],
    ['https://www.youtube.com/channel/UCabcdefghijklmnopqrstu1', 'youtube.com/channel/UCabcdefghijklmnopqrstu1'],
    ['https://www.youtube.com/c/TbmFake', 'youtube.com/c/TbmFake'],
    ['https://kr.linkedin.com/in/tbm-fake-12ab/', 'linkedin.com/in/tbm-fake-12ab'],
    ['https://www.linkedin.com/in/%EA%B9%80-fake/', 'linkedin.com/in/%EA%B9%80-fake'],
    ['https://blog.naver.com/tbmfake92', 'blog.naver.com/tbmfake92'],
    ['https://m.blog.naver.com/PostView.naver?isHttpsRedirect=true&blogId=tbmfake92', 'blogId=tbmfake92'],
    ['https://bsky.app/profile/tbmfake.bsky.social', 'bsky.app/profile/tbmfake.bsky.social'],
    ['https://open.kakao.com/me/tbmfake', 'open.kakao.com/me/tbmfake'],
    ['https://line.me/ti/p/~tbmfake', 'line.me/ti/p/~tbmfake'],
    ['https://line.me/R/ti/p/%40tbmfake', 'line.me/R/ti/p/%40tbmfake'],
    ['https://m.me/tbm.fake', 'm.me/tbm.fake'],
    [`https://discord.com/users/${digits(18)}`, `discord.com/users/${digits(18)}`],
  ];
  for (const [s, v] of cases) {
    assert.deepEqual(kinds(s), [`HANDLE:${v}`], s);
    assert.deepEqual(kinds(`연락처: ${s}.`), [`HANDLE:${v}`], `${s} at the end of a sentence`);
    assert.deepEqual(kinds(`{"url":"${s}"}`), [`HANDLE:${v}`], `${s} in JSON`);
  }
});

test('links: a random or numeric ID alone, a code that may be a word with its host', () => {
  const cases: [string, string[]][] = [
    [`https://youtu.be/${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    [`https://www.youtube.com/watch?v=${VIDEO}&t=30s`, [`LINK_ID:${VIDEO}`]],
    [`https://m.youtube.com/watch?feature=share&v=${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    [`https://youtube.com/shorts/${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    [`https://www.youtube-nocookie.com/embed/${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    [`https://x.com/tbm_fake/status/${STATUS}`, ['HANDLE:x.com/tbm_fake', `LINK_ID:${STATUS}`]],
    [`https://x.com/i/web/status/${STATUS}`, [`LINK_ID:${STATUS}`]],
    ['https://www.instagram.com/p/CxYz12AbCdE/', ['LINK_ID:CxYz12AbCdE']],
    ['https://www.instagram.com/tbm.fake/reel/CxYz12AbCdE', ['HANDLE:instagram.com/tbm.fake', 'LINK_ID:CxYz12AbCdE']],
    ['https://instagr.am/p/CxYz12AbCdE', ['LINK_ID:CxYz12AbCdE']],
    ['https://www.threads.net/@tbm.fake/post/C1a2B3c4D5e', ['HANDLE:threads.net/@tbm.fake', 'LINK_ID:C1a2B3c4D5e']],
    [`https://www.tiktok.com/@tbm.fake/video/${digits(19)}`, ['HANDLE:tiktok.com/@tbm.fake', `LINK_ID:${digits(19)}`]],
    ['https://vm.tiktok.com/ZMabc12De/', ['LINK_ID:ZMabc12De']],
    ['https://www.facebook.com/tbm.fake.92/posts/pfbid0abcDEF123ghiJKL456mno', ['HANDLE:facebook.com/tbm.fake.92', 'LINK_ID:pfbid0abcDEF123ghiJKL456mno']],
    ['https://www.facebook.com/share/p/1AbC2dEf3G/', ['LINK_ID:1AbC2dEf3G']],
    [`https://blog.naver.com/tbmfake92/${digits(12, 2)}`, ['HANDLE:blog.naver.com/tbmfake92', `LINK_ID:${digits(12, 2)}`]],
    [`https://blog.naver.com/PostView.naver?blogId=tbmfake92&logNo=${digits(12, 2)}`, ['HANDLE:blogId=tbmfake92', `LINK_ID:${digits(12, 2)}`]],
    ['https://bsky.app/profile/tbmfake.bsky.social/post/3kabcdefghijk', ['HANDLE:bsky.app/profile/tbmfake.bsky.social', 'LINK_ID:3kabcdefghijk']],
    ['https://bsky.app/profile/tbmfake.bsky.social/post/kabcdefghijkl', ['HANDLE:bsky.app/profile/tbmfake.bsky.social', 'LINK_ID:bsky.app/profile/tbmfake.bsky.social/post/kabcdefghijkl']],
    ['https://t.me/+AbCdEfGh1234', ['LINK_ID:AbCdEfGh1234']],
    ['https://t.me/joinchat/AbCdEfGh1234', ['LINK_ID:AbCdEfGh1234']],
    ['https://open.kakao.com/o/gAbC1234', ['LINK_ID:gAbC1234']],
    ['https://line.me/ti/g2/AbCdEf12GhIj', ['LINK_ID:AbCdEf12GhIj']],
    ['https://discord.gg/aB3dEf9Hk', ['LINK_ID:discord.gg/aB3dEf9Hk']], // vanity invites: always with the host
    ['https://discord.gg/tbmfake', ['LINK_ID:discord.gg/tbmfake']],
    ['https://discord.com/invite/tbmfake', ['LINK_ID:discord.com/invite/tbmfake']],
    ['https://chat.whatsapp.com/AbCdEfGh1234IjKl5678', ['LINK_ID:AbCdEfGh1234IjKl5678']],
    ['https://naver.me/5Lr2ZBAa', ['LINK_ID:5Lr2ZBAa']],
    ['https://kko.to/tbmfake', ['LINK_ID:kko.to/tbmfake']],
    ['https://me2.do/xYzAbC12', ['LINK_ID:xYzAbC12']],
  ];
  for (const [s, want] of cases) assert.deepEqual(kinds(s), want, s);
});

test('a code stands alone only when it cannot be a word', () => {
  for (const c of ['mjoZGIXzt4U', 'AbCdEfGh', 'AbCdEfGh1234', 'abc12xyz', 'XEWGYM9R_99', digits(10)]) assert.ok(idForm(c), c);
  for (const c of ['programming', 'Programming', 'tbmfake', 'Abc1234', 'ABCDEFGHIJK', 'JavaScript', 'HelloWorld', 'WordPress', 'MyChannel1', 'react2024', 'REACT2024', digits(9)]) {
    assert.ok(!idForm(c), c);
  }
  // An 11-letter word in a video slot is not remembered alone (it would mask "programming" everywhere).
  assert.deepEqual(kinds('https://youtu.be/programming'), ['LINK_ID:youtu.be/programming']);
});

test('WhatsApp click-to-chat: the phone number', () => {
  const ph = '8210' + digits(8, 2);
  assert.deepEqual(kinds(`https://wa.me/${ph}`), [`PHONE:${ph}`]);
  assert.deepEqual(kinds(`https://api.whatsapp.com/send?text=hi&phone=${ph}`), [`PHONE:${ph}`]);
  // All digits after t.me/+ is a phone number, not an invite.
  assert.ok(!kinds(`https://t.me/+${ph}`).some((k) => k.startsWith('LINK_ID')));
});

test('not accounts: pages, files, other hosts, doc examples', () => {
  for (const s of [
    'https://twitter.com/intent/tweet?text=hi',
    'https://x.com/i/flow/login',
    'https://x.com/search?q=test',
    'https://x.com/home',
    'x.com/robots.txt',
    'https://www.instagram.com/explore/tags/cat/',
    'https://www.instagram.com/accounts/login/',
    'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fexample.com',
    'https://www.facebook.com/sharer.php?u=x',
    'https://www.facebook.com/v19.0/dialog/oauth?client_id=1',
    'https://www.facebook.com/groups/tbmfakegroup',
    'https://t.me/share/url?url=https%3A%2F%2Fexample.com',
    'https://t.me/joinchat',
    'https://blog.naver.com/prologue/PrologueList.naver?x=1',
    'https://m.me/j/AbCdEf',
    // Another host ending in a platform's name, a subdomain, an email.
    'notx.com/tbm_fake',
    'https://api.x.com/2/users',
    'https://api.twitter.com/1.1/statuses',
    'https://developers.facebook.com/docs/graph-api',
    'https://help.instagram.com/123',
    'https://upload.youtube.com/tbm_fake',
    // Doc examples and filler.
    'https://t.me/username',
    'https://t.me/your_bot_username',
    'https://t.me/BotFather',
    'https://x.com/yourhandle',
    'https://www.instagram.com/your.name',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtu.be/VIDEO_ID_00',
    'https://youtu.be/xxxxxxxxxxx',
    'https://discord.gg/invite',
    'https://discord.gg/xxxxxx',
    'https://www.facebook.com/john.doe',
    'https://t.me/<username>',
    // Not covered: code hosting, general short link services, link wrappers.
    'https://github.com/tbmfake/repo',
    'https://gitlab.com/tbmfake/repo',
    'https://bit.ly/3AbCdEf',
    'https://tinyurl.com/tbmfake12',
    'https://t.co/AbCdEf1234',
    'https://lnkd.in/gAbC1234',
    // Too short or too long for the platform.
    'https://t.me/abc',
    'https://x.com/a_name_far_too_long_for_x',
  ]) assert.deepEqual(kinds(s), [], s);
});

test('allow: the account or code alone, or the address', () => {
  const byName = new Detector({ allow: ['tbm_fake', 'tbmfake'] });
  assert.deepEqual(byName.detect('https://x.com/tbm_fake https://discord.gg/tbmfake https://t.me/tbmfakechan'), [{ kind: 'HANDLE', basis: 'shape', value: 't.me/tbmfakechan' }]);
  const byAddress = new Detector({ allow: ['x.com/tbm_fake'] });
  assert.deepEqual(byAddress.detect('https://x.com/tbm_fake'), []);
  assert.deepEqual(byAddress.detect('https://twitter.com/tbm_fake'), [{ kind: 'HANDLE', basis: 'shape', value: 'twitter.com/tbm_fake' }], 'another host is another address');
  // A regex works on the name too, and a forgotten value is found the same way (forgetAllowed).
  const byRegex = new Detector({ allow: [{ pattern: 'tbm_\\w+', regex: true }] });
  assert.equal(byRegex.allows('x.com/tbm_fake'), true);
  assert.equal(byRegex.allows('t.me/@tbm_fake'), true);
  assert.equal(byRegex.allows('tbm_fake.example.com/x'), false, 'only for the platform hosts');
  assert.equal(addressTail('line.me/ti/p/%40tbmfake'), 'tbmfake');
  assert.equal(addressTail('blogId=tbmfake92'), 'tbmfake92');
  assert.equal(addressTail(VIDEO), undefined);
});

const proxy = () => {
  const sent: any[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ id: 'm', type: 'message', role: 'assistant', content: [] });
  }) as typeof globalThis.fetch;
  const p = createProxy({ upstream: 'https://api.example.test', fetch, log: () => {} });
  const send = async (content: string) => {
    const r = await p.handle(new Request('http://127.0.0.1:8787/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
    assert.equal(r.status, 200);
    return sent.at(-1).messages[0].content as string;
  };
  return { send };
};

test('proxy: the handle alone is not masked elsewhere, the video ID is', async () => {
  const { send } = proxy();
  const first = await send(`Follow https://x.com/tbmfake and watch https://youtu.be/${VIDEO}. import x from 'tbmfake'`);
  assert.equal(first, `Follow https://${L('HANDLE', 1)} and watch https://youtu.be/${L('LINK_ID', 1)}. import x from 'tbmfake'`);
  // Later turns: the package name stays a package name; the same video by its long address keeps its label.
  assert.equal(await send('npm i tbmfake'), 'npm i tbmfake');
  assert.equal(await send(`https://www.youtube.com/watch?v=${VIDEO}`), `https://www.youtube.com/watch?v=${L('LINK_ID', 1)}`);
  // URL-encoded: nothing of the handle goes out.
  const enc = await send(`share?u=${encodeURIComponent('https://t.me/tbm_fake_92')}`);
  assert.ok(!enc.includes('tbm_fake_92'), enc);
});

test('restore: text and local tools get the address back, network commands do not', () => {
  const vault = new Vault();
  const ledger = new Ledger();
  const h = vault.add('t.me/tbm_fake_92', 'HANDLE', { basis: 'shape' });
  const v = vault.add(VIDEO, 'LINK_ID', { basis: 'shape' });
  const ctx: RestoreContext = { vault, ledger, labels: new Set([h, v]) };
  assert.equal(restoreText(`https://${h} https://youtu.be/${v}`, sinkFor('Write'), ctx), `https://t.me/tbm_fake_92 https://youtu.be/${VIDEO}`);
  assert.equal(restoreText(`grep ${h} notes.md`, sinkFor('Bash', { command: `grep ${h} notes.md` }), ctx), 'grep t.me/tbm_fake_92 notes.md');
  const curl = `curl -sI https://youtu.be/${v}`;
  assert.equal(restoreText(curl, sinkFor('Bash', { command: curl }), ctx), curl, 'network command: left as a label (the hook blocks it)');
  assert.equal(restoreText(`https://${h}`, sinkFor('WebFetch'), ctx), `https://${h}`);
});

test('review: word-like codes, placeholders, files, prefixes, escapes', () => {
  const cases: [string, string[]][] = [
    // A word in a code slot stays with its host.
    ['https://youtu.be/Programming', ['LINK_ID:youtu.be/Programming']],
    ['https://naver.me/HelloWorld', ['LINK_ID:naver.me/HelloWorld']],
    ['https://kko.to/WordPress', ['LINK_ID:kko.to/WordPress']],
    ['https://discord.gg/JavaScript', ['LINK_ID:discord.gg/JavaScript']],
    // Upper case with underscores: a real ID or account unless a placeholder word is in it.
    ['https://youtu.be/XEWGYM9R_99', ['LINK_ID:XEWGYM9R_99']],
    ['https://x.com/NASA_JPL', ['HANDLE:x.com/NASA_JPL']],
    ['https://t.me/KR_CRYPTO_NEWS', ['HANDLE:t.me/KR_CRYPTO_NEWS']],
    ['https://t.me/mycompanybot', ['HANDLE:t.me/mycompanybot']],
    ['https://t.me/yourtaxibot', ['HANDLE:t.me/yourtaxibot']],
    // Old Naver addresses, a 9-digit post number (with its key: digits alone would match inside longer numbers).
    [`https://blog.naver.com/PostView.nhn?blogId=tbmfake92&logNo=${digits(12, 2)}`, ['HANDLE:blogId=tbmfake92', `LINK_ID:${digits(12, 2)}`]],
    [`https://blog.naver.com/PostView.naver?blogId=tbmfake92&logNo=${digits(9, 2)}`, ['HANDLE:blogId=tbmfake92', `LINK_ID:logNo=${digits(9, 2)}`]],
    // JSON with escaped slashes (PHP json_encode).
    ['{"u":"https:\\/\\/x.com\\/tbm_fake"}', ['HANDLE:x.com\\/tbm_fake']],
    [`{"v":"https:\\/\\/youtu.be\\/${VIDEO}"}`, [`LINK_ID:${VIDEO}`]],
    // Case and prefixes.
    ['HTTPS://WWW.X.COM/tbm_fake', ['HANDLE:X.COM/tbm_fake']],
    ['https://www.tiktok.com/t/ZMabc12De/', ['LINK_ID:ZMabc12De']],
    ['https://www.tiktok.com/t/abcdefg', ['LINK_ID:tiktok.com/t/abcdefg']],
    // More hosts and paths.
    ['https://telegram.dog/tbm_fake_92', ['HANDLE:telegram.dog/tbm_fake_92']],
    ['https://discordapp.com/invite/tbmfake', ['LINK_ID:discordapp.com/invite/tbmfake']],
    ['https://vt.tiktok.com/ZSabc12De/', ['LINK_ID:ZSabc12De']],
    ['https://instagr.am/reel/CxYz12AbCdE', ['LINK_ID:CxYz12AbCdE']],
    ['https://www.threads.com/@tbm.fake', ['HANDLE:threads.com/@tbm.fake']],
    ['https://fb.com/tbm.fake.92', ['HANDLE:fb.com/tbm.fake.92']],
    [`https://www.youtube.com/live/${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    [`https://www.youtube.com/v/${VIDEO}`, [`LINK_ID:${VIDEO}`]],
    ['https://line.me/ti/g/AbCdEf12GhIj', ['LINK_ID:AbCdEf12GhIj']],
    ['https://fb.watch/aBc1De2FgH/', ['LINK_ID:aBc1De2FgH']],
    [`https://www.facebook.com/watch/?v=${digits(15)}`, [`LINK_ID:${digits(15)}`]],
    [`https://www.facebook.com/groups/tbmfakegroup/posts/${digits(16)}/`, [`LINK_ID:${digits(16)}`]],
    ['https://www.linkedin.com/posts/tbm-fake_hello-activity-7123456789012345678-AbCd', ['LINK_ID:tbm-fake_hello-activity-7123456789012345678-AbCd']],
    [`https://t.me/c/${digits(10)}/42`, [`LINK_ID:${digits(10)}`]],
  ];
  for (const [s, want] of cases) assert.deepEqual(kinds(s), want, s);

  const ph = '8210' + digits(8, 2);
  assert.deepEqual(kinds(`https://web.whatsapp.com/send?phone=${ph}`), [`PHONE:${ph}`]);
  assert.deepEqual(kinds(`https://whatsapp.com/send?phone=${ph}`), [`PHONE:${ph}`]);
  assert.ok(!kinds(`https://wa.me/${digits(8, 2)}`).length, 'too short for a phone number with its country code');

  for (const s of [
    '<script async src="//www.instagram.com/embed.js"></script>',
    'https://www.facebook.com/robots.txt',
    'https://www.facebook.com/favicon.ico',
    'https://m.me/robots.txt',
    'https://www.youtube.com/embed/videoseries?list=PL123',
    'https://www.youtube.com/embed/live_stream?channel=UC1',
    'https://ai.facebook.com/research/publications',
    'https://bsky.app/profile/example.com',
    'https://bsky.app/profile/alice.example',
    'https://bsky.app/profile/bob.test',
  ]) assert.deepEqual(kinds(s), [], s);
});

test('every remembered address can be named alone in allow', () => {
  const addresses = [
    'x.com/a1', 'twitter.com/a1', 'instagram.com/a1', 'threads.net/@a1', 'threads.com/@a1', 'facebook.com/a1', 'fb.com/a1', 'tiktok.com/@a1',
    'youtube.com/@a1', 'youtube-nocookie.com/embed/a1', 'linkedin.com/in/a1', 'blog.naver.com/a1', 'blogId=a1', 'logNo=a1', 'bsky.app/profile/a1',
    't.me/a1', 'telegram.me/a1', 'telegram.dog/a1', 'm.me/a1', 'line.me/ti/p/a1', 'open.kakao.com/me/a1', 'discord.com/users/a1',
    'discordapp.com/invite/a1', 'discord.gg/a1', 'youtu.be/a1', 'instagr.am/p/a1', 'vm.tiktok.com/a1', 'vt.tiktok.com/a1', 'chat.whatsapp.com/a1',
    'naver.me/a1', 'me2.do/a1', 'kko.to/a1', 'fb.watch/a1', 'x.com\\/a1',
  ];
  for (const a of addresses) assert.equal(addressTail(a), 'a1', a);
});

/** host + "/" + name, joined at run time (written whole, the proxy in front of a session masks it in the source). */
const u = (host: string, name: string) => `${host}/${name}`;

test('proxy: inside another host the address is masked too, and stays a label in network commands', async () => {
  const { send } = proxy();
  const xs = u('x.com', 'support');
  await send(`https://${xs} and https://${u('t.me', 'tbmfakeuser')}`);
  // Masked wherever it appears (nothing can slip past a boundary), also as the tail of another host.
  const out = await send(`https://netfli${xs} https://abou${u('t.me', 'tbmfakeuser')}`);
  assert.equal(out, `https://netfli${L('HANDLE', 1)} https://abou${L('HANDLE', 2)}`);
  const vault = new Vault();
  const h = vault.add(xs, 'HANDLE', { basis: 'shape' });
  const ctx: RestoreContext = { vault, ledger: new Ledger(), labels: new Set([h]) };
  const get = 'cu' + 'rl -sI';
  // No guessing which host a label stands for: a network command or a fetch keeps it (the hook refuses);
  // text and local tools get it back.
  for (const cmd of [`${get} https://netfli${h}`, `${get} https://${h}`, `${get} "https://e.example/?u=netfli${h}"`]) {
    assert.equal(restoreText(cmd, sinkFor('Bash', { command: cmd }), ctx), cmd, cmd);
  }
  assert.equal(restoreText(`https://netfli${h}`, sinkFor('WebFetch'), ctx), `https://netfli${h}`);
  assert.equal(restoreText(`https://netfli${h}`, sinkFor('Write'), ctx), `https://netfli${xs}`);
});

test('proxy: an address after any escape or JSON line break is masked, first time and remembered', async () => {
  const fresh = () => proxy().send;
  const addr = u('t.me', 'tbm_fake_77');
  const escapes = ['%20', '%3D', '%22', '%0A', '%252F', '\\n', '\\t', '\\r', '\\x2f', '\\u002f', '\\057', '&#47', '&#x2F', ' ', '"', '(', '\n', '\x1b[0m'];
  for (const e of escapes) {
    const s = `Visit${e}${addr} now`;
    // Seen for the first time.
    const first = await fresh()(s);
    assert.ok(!first.includes('tbm_fake_77'), `${JSON.stringify(e)}: ${first}`);
    // Remembered from a plain address before.
    const send = fresh();
    await send(`https://${addr}`);
    const again = await send(s);
    assert.ok(!again.includes('tbm_fake_77'), `${JSON.stringify(e)} remembered: ${again}`);
  }
  // Quoted-printable in a mail (decodeView reads it only below such a header).
  const mail = await fresh()(`Content-Transfer-Encoding: quoted-printable\n\nVisit=2F${addr} now`);
  assert.ok(!mail.includes('tbm_fake_77'), mail);
  // A JSON file read as text: an escaped line break right before the address.
  const json = await fresh()(`{"bio":"Contact\\n${addr}","x":"y"}`);
  assert.ok(!json.includes('tbm_fake_77'), json);
});

test('detection: no host start after lower-case hex or an upper-case backslash letter; color codes are one', () => {
  for (const s of [`https://e.example/?ref=fa${u('x.com', 'billing')}`, `site=ca${u('t.me', 'menuboard')}`, `team=10${u('x.com', 'careers')}`, `C:\\Users\\Bob\\N${u('t.me', 'settings')}`, `\\X9B?25h${u('x.com', 'tbm_fake')}`, `\\X1B[?25h${u('x.com', 'tbm_fake')}`, `\\U001B[0m${u('x.com', 'tbm_fake')}`, `\\U{1b}[0m${u('x.com', 'tbm_fake')}`, `\\X2F${u('x.com', 'tbm_fake')}`]) {
    assert.deepEqual(kinds(s), [], s);
  }
  for (const s of [`\x1b[36m${u('x.com', 'tbm_fake')}\x1b[0m`, `\x1b[01;31m\x1b[K${u('x.com', 'tbm_fake')}`, `"\\u001b[36m${u('x.com', 'tbm_fake')}"`, `^[[0m${u('x.com', 'tbm_fake')}`, `\x1b[?25h${u('x.com', 'tbm_fake')}`, `\\033[0m${u('x.com', 'tbm_fake')}`]) {
    assert.deepEqual(kinds(s), [`HANDLE:${u('x.com', 'tbm_fake')}`], JSON.stringify(s));
  }
});

test('percent-encoded handles stop at an ASCII escape, so allow by the name works', () => {
  for (const tail of ['%20hi', '%2Fvideos', '%22']) {
    assert.deepEqual(kinds(`q=${u('youtube.com', '@tbmfake')}${tail}`), [`HANDLE:${u('youtube.com', '@tbmfake')}`], tail);
  }
  // An encoded - or _ stays in the name (not a shorter value that would mask inside other names).
  assert.deepEqual(kinds(`${u('linkedin.com/in', 'tbm%2Dfake%5Fx')}`), [`HANDLE:${u('linkedin.com/in', 'tbm%2Dfake%5Fx')}`]);
  const allowed = new Detector({ allow: ['tbmfake'] });
  assert.deepEqual(allowed.detect(`q=${u('youtube.com', '@tbmfake')}%20hi ${u('linkedin.com/in', 'tbmfake')}%2Fdetails`), []);
});

test('final review: Korean particles, Facebook-only prefixes, escaped dot or at, longer prefixes', () => {
  // An ASCII handle ends at the first non-ASCII letter: a particle glued on is not part of it.
  for (const tail of ['에 올렸다', '에서', '을', 'を見て', '%E2%80%99s']) {
    assert.deepEqual(kinds(`${u('youtube.com', '@tbmfake')}${tail}`), [`HANDLE:${u('youtube.com', '@tbmfake')}`], tail);
  }
  assert.deepEqual(new Detector({ allow: ['tbmfake'] }).detect(`${u('youtube.com', '@tbmfake')}에 올렸다`), []);
  // ko-kr., mbasic., touch. only in front of Facebook.
  assert.deepEqual(kinds(`https://touch.${u('facebook.com', 'tbm.fake')}`), [`HANDLE:${u('facebook.com', 'tbm.fake')}`]);
  for (const s of [`https://my-co.${u('x.com', 'tbm_fake')}`, `https://mbasic.${u('t.me', 'tbm_fake')}`, `https://ko-kr.${u('instagram.com', 'tbm.fake')}`]) assert.deepEqual(kinds(s), [], s);
  // An escaped . or @ before the host: a longer host or an email domain.
  for (const p of ['api%2E', 'api%2e', 'me%40', 'api\\x2e', 'me\\x40', 'api\\u002e', 'api\\056', 'me\\100', 'api&#46;', 'me&#64;', 'api&#x2E;', 'api&period;', 'me&commat;']) {
    assert.deepEqual(kinds(`${p}${u('x.com', 'tbm_fake')}`), [], p);
  }
  // More spellings of an escaped . or @: upper-case hex, leading zeros.
  for (const p of ['api\\x2E', 'api\\u002E', 'api&#046;', 'api&#x002e;', 'me&#0064;', 'api%u002E']) {
    assert.deepEqual(kinds(`${p}${u('x.com', 'tbm_fake')}`), [], p);
  }
  // %uXXXX (old JavaScript escape) before the host.
  assert.deepEqual(kinds(`Visit%u0020${u('x.com', 'tbm_fake')}`), [`HANDLE:${u('x.com', 'tbm_fake')}`]);
  // An ASCII-first YouTube handle goes on in Latin letters, stops at Hangul; - and %2D alike.
  assert.deepEqual(kinds(u('youtube.com', '@tbmqñandú')), [`HANDLE:${u('youtube.com', '@tbmqñandú')}`]);
  assert.deepEqual(kinds(`${u('youtube.com', '@tbmq-')}한`), [`HANDLE:${u('youtube.com', '@tbmq-')}`]);
  assert.deepEqual(kinds(`${u('youtube.com', '@tbmq%2D')}한`), [`HANDLE:${u('youtube.com', '@tbmq%2D')}`]);
  // Prefixes longer than 12 characters before the host (the look-back window).
  assert.deepEqual(kinds(`^[[01;31mmbasic.${u('facebook.com', 'tbm.fake')}`), [`HANDLE:${u('facebook.com', 'tbm.fake')}`]);
  assert.deepEqual(kinds(`\x1b[38;2;255;255;255m${u('x.com', 'tbm_fake')}`), [`HANDLE:${u('x.com', 'tbm_fake')}`]);
  assert.deepEqual(kinds(`\x1b[38;2;255;255;255mmbasic.${u('facebook.com', 'tbm.fake')}`), [`HANDLE:${u('facebook.com', 'tbm.fake')}`]);
});

test('missed forms from the review: locale hosts, stories, people, any-script handles', () => {
  const fb = u('facebook.com', 'tbm.fake');
  const story = u('instagram.com/stories', 'tbm.fake');
  const people = u('facebook.com/people/Tbm-Fake', digits(15));
  const cases: [string, string[]][] = [
    [`https://ko-kr.${fb}`, [`HANDLE:${fb}`]],
    [`https://mbasic.${fb}`, [`HANDLE:${fb}`]],
    [`https://www.${story}/${digits(19)}/`, [`HANDLE:${story}`]],
    [`https://www.${people}/`, [`HANDLE:${people}`]],
    [`https://www.${u('youtube.com', '@한글핸들')}`, [`HANDLE:${u('youtube.com', '@한글핸들')}`]],
    [`https://www.${u('youtube.com', '@%ED%95%9C%EA%B8%80')}`, [`HANDLE:${u('youtube.com', '@%ED%95%9C%EA%B8%80')}`]],
    [`https://www.youtube.com/watch?ab_channel=Tbm+Fake&v=${VIDEO}`, [`LINK_ID:${VIDEO}`]],
  ];
  for (const [s, want] of cases) assert.deepEqual(kinds(s), want, s);
  assert.deepEqual(kinds('https://www.instagram.com/stories/highlights/123/'), []);
  // All digits after t.me/+ is a phone number.
  const ph = '8210' + digits(8, 2);
  assert.deepEqual(kinds(`https://t.me/+${ph}`).map((k) => k.split(':')[0]), ['PHONE']);
});

test('proxy: an address after www., m. or a country host, or after an escaped separator, is masked', async () => {
  const { send } = proxy();
  for (const s of [
    'https://www.instagram.com/tbm.fake/',
    'https://mobile.twitter.com/tbm_fake2',
    'https://m.facebook.com/tbm.fake.92',
    'https://kr.linkedin.com/in/tbm-fake-12ab/',
    'https://m.blog.naver.com/tbmfake92',
    'https://www.discord.gg/tbmfake',
    'https://www.youtube.com/watch?v=abcdefghijk',
    'https%3A%2F%2Fx.com/tbm_fake3',
    'https:\\x2f\\x2fx.com/tbm_fake5',
    'https:\\057\\057x.com/tbm_fake6',
    'https&#X2F;&#X2Fx.com/tbm_fake7',
  ]) {
    const out = await send(`see ${s} please`);
    assert.ok(!/tbm|abcdefghijk/.test(out), `${s} → ${out}`);
  }
  // Remembered first, then seen after an escaped separator: still masked.
  await send('https://x.com/tbm_fake4');
  for (const s of ['u=https%3A%2F%2Fx.com/tbm_fake4', 'u=https%253A%252F%252Fx.com/tbm_fake4']) {
    // Double encoding is not decoded (a known limit), but a remembered value is still found in it.
    const again = await send(s);
    assert.ok(!again.includes('tbm_fake4'), again);
  }
});

test('leak-test fixture: the social values are found for many seeds', async () => {
  const { makeFixture } = await import('../scripts/leak-test.ts');
  for (let seed = 1; seed <= 3000; seed++) {
    const fx = makeFixture(seed);
    const notes = fx.files['notes.md'];
    const found = new Set(d.detect(notes).map((h) => `${h.kind}:${h.value}`));
    for (const p of fx.values.filter((v) => v.kind === 'HANDLE' || v.kind === 'LINK_ID')) assert.ok(found.has(`${p.kind}:${p.value}`), `seed ${seed}: ${p.what}`);
  }
});

test('proxy: an account ending in a digit with an IP glued on: both masked, no refusal', async () => {
  const { send } = proxy();
  const acct = u('x.com', 'tbmacct1');
  const ip = [10, 1, 2, 3].join('.');
  await send(`https://${acct} and ${ip}`);
  const out = await send(`see ${acct}${ip} again`);
  assert.ok(!out.includes('tbmacct1') && !out.includes(ip), out);
});

test('an escape for a host character before the host makes it another host, as the plain character does', () => {
  const host = ['x', 'com'].join('.');
  const addr = `${host}/jdoe_42`;
  const social = (s: string) => kinds(s).filter((k) => k.startsWith('HANDLE:'));
  // Hyphen, letter, digit, dot, @ or underscore, escaped in any of the forms decodeView reads
  // (leading zeros, \u{…}, named entities): another host.
  const hostChars = ['%2D', '%2d', '%41', '%37', '%5F', '%u002D', '\\x2d', '\\u0041', '\\u{2d}', '\\u{002D}', '\\055', '&#45;', '&#45'];
  const entities = ['&#x2D;', '&#46;', '&#00000046;', '&#x000002e;', '&#00000045;', '&#x000002D;', '&period;', '&commat;', '&hyphen;', '&dash;', '&lowbar;'];
  for (const esc of [...hostChars, ...entities]) {
    assert.deepEqual(social(`a foo${esc}${addr}`), [], esc);
    assert.deepEqual(social(`a foo${esc}www.${addr}`), [], `${esc} www.`);
  }
  // A separator, escaped: still the start of the host, with or without a prefix.
  for (const esc of ['%20', '%2F', '%3A', '\\x2f', '\\u002F', '\\057', '&#47;', '&#47', '&#x2F;', '\\n']) {
    assert.deepEqual(social(`see${esc}${addr}`), [`HANDLE:${addr}`], esc);
    assert.deepEqual(social(`see${esc}www.${addr}`), [`HANDLE:${addr}`], `${esc} www.`);
  }
  assert.deepEqual(social(`see\\u{2f}${addr}`), [`HANDLE:${addr}`]);
  // A hex entity without its semicolon runs on through hex letters, as decodeView reads it: then
  // a dot is left right before the host (a locale prefix that starts with hex letters).
  const li = ['linkedin', 'com'].join('.');
  for (const esc of ['&#x2D', '&#x20']) assert.deepEqual(kinds(`a foo${esc}de.${li}/in/jdoe42`), [], esc);
  assert.deepEqual(kinds(`a foo&#x20;de.${li}/in/jdoe42`).length, 1);
});

test('an open hex entity runs into hex letters after it; other escapes before a hex-letter prefix do not', () => {
  const li = ['linkedin', 'com'].join('.');
  const dc = ['discord', 'gg'].join('.');
  // A bare % then a country prefix of hex letters: the prefix is a prefix, as before.
  assert.equal(kinds(`see %de.${li}/in/jdoe42`).length, 1);
  // &#x2F without its semicolon reads on into "d" of the host: another host, as decodeView reads it.
  assert.deepEqual(kinds(`see &#x2F${dc}/abcdef12`), []);
  assert.equal(kinds(`see &#x2F;${dc}/abcdef12`).length, 1);
  assert.equal(kinds(`see &#47${dc}/abcdef12`).length, 1, 'a decimal entity stops at the letter');
});
