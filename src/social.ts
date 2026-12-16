// Messenger and social media addresses: accounts (HANDLE) and the links that point at a post, a
// video, an invite or a platform's own short link (LINK_ID). The host is the context, so no key
// word is needed.
//
// What is remembered matters more than what is matched: the vault masks a remembered value
// everywhere as a substring. A handle alone is often a word (twitter.com/vitejs would mask every
// "vitejs" in code, @vitejs/plugin-react included, and keep doing so after a restart), so a handle
// is remembered with its host (x.com/vitejs), and so is a link code that could be a word (a
// discord.gg vanity invite, a short link alias). A random or numeric ID (an 11-character video
// ID, a status number) is remembered alone, so youtu.be/<id> and youtube.com/watch?v=<id> get the
// same label and the host stays readable. Once remembered, an address-form value is masked
// wherever it appears like any other, also as the tail of another host (x.com/support inside
// netflix.com/support). That host stays a label there too: guessing which labels stand for
// another host was a heuristic that kept giving the account back to network commands.
import type { Rule } from './detect.ts';

/**
 * The host starts the address: not after a letter, digit, dot, @ or hyphen (notx.com, api.x.com,
 * the domain of an email address), apart from www., m. and the like (www.x.com). Checked on the
 * text before the match, not in the pattern: a pattern that starts with a literal host is scanned
 * for fast, one that starts with a lookbehind is tried at every position.
 */
function hostStart(m: RegExpExecArray, before: RegExp): boolean {
  const text = m.input.slice(Math.max(0, m.index - 40), m.index); // a truecolor code and a prefix fit
  return before.test(text) && !escapedHostChar(text, m.input[m.index]);
}
/**
 * The escape right before the host (or before its www., m., ko-kr. prefix), when it stands for a
 * character of a host name: a letter, digit, hyphen, dot or @ (foo%2Dx.com, &#46;www.x.com,
 * \x41x.com). Decoded, that is another host or an email domain, as foo-x.com is. BEFORE takes
 * such escapes as a separator by their last character (and an entity's semicolon as punctuation);
 * this looks at what they mean.
 */
function escapedHostChar(text: string, next: string | undefined): boolean {
  const e = TRAILING_ESCAPE.exec(text);
  if (!e) return false;
  const [, pct, pctU, x, u, uBrace, oct, dec, decHex, named, dot, prefix] = e;
  if (named) return true;
  // A hex entity without its semicolon takes the hex letters after it, as decodeView and browsers
  // read it: &#x2Dde. is one character, then a dot right before the host, and &#x2F before a host
  // that starts with a hex letter (discord, fb, bsky) runs into the host, which is then another.
  const open = decHex !== undefined && !e[0].includes(';');
  if (open && (dot || (!prefix && next !== undefined && /[0-9A-Fa-f]/.test(next)))) return true;
  const hex = pct ?? pctU ?? x ?? u ?? uBrace ?? decHex;
  const code = hex !== undefined ? parseInt(hex, 16) : oct !== undefined ? parseInt(oct, 8) : Number(dec);
  return code <= 0x10ffff && HOST_CHAR.test(String.fromCodePoint(code));
}
const HOST_CHAR = /[\w.@-]/;
// The forms decodeView reads, and %uXXXX (IIS): %XX, %uXXXX, \xXX, \uXXXX, \u{…}, \ooo, &#NN and &#xHH with any
// leading zeros and with or without the semicolon (without it, as many digits as follow), the named
// entities for . @ - _, then a lone dot (it counts after an open hex entity only) or a prefix.
const TRAILING_ESCAPE =
  /(?:%([0-9A-Fa-f]{2})|%[uU]([0-9A-Fa-f]{4})|\\x([0-9A-Fa-f]{2})|\\u(?:([0-9A-Fa-f]{4})|\{0*([0-9A-Fa-f]{1,6})\})|\\([0-3][0-7]{2})|&#0*(\d{1,7})(?:;|(?!\d))|&#[xX]0*([0-9A-Fa-f]{1,6})(?:;|(?![0-9A-Fa-f]))|&(period|commat|hyphen|dash|lowbar);)(\.)?((?:[A-Za-z]{2}-[A-Za-z]{2}|[A-Za-z]+)\.)?$/;
/** A terminal control code (grep --color, ls, a cursor code), raw, as JSON, C or cat -v write it: ESC [ 01;31 m. */
const ANSI = String.raw`(?:(?:\x1b|\\u001[bB]|\\u\{1[bB]\}|\\x1[bB]|\\033|\\[eE]|\^\[)\[|\x9b|\\x9[bB]|\\u009[bB])[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]`;
/**
 * What may come right before a host: the start, a character that is not part of a host name, or
 * an escape whose last character is a letter or digit (%20t.me/…, "Contact\nt.me/…" in a JSON
 * file read as text, \x2f, \u002f, \057, &#47 without its semicolon), or a color code. Not
 * quoted-printable =2F: it reads like ?team=10x.com, and decodeView turns it into / in mail.
 */
// An escaped . or @ (%2E, \x40, &#46) is not one: like a plain one, it makes the host part of a
// longer host or an email domain.
// Case is spelled out (2[Ee], [uU]; a C escape is lower case only: \n, \x41, not \N or \X41), and the
// regexes below have no i flag: a (?-i:) group around the C escapes, in an i regex, is a modifier
// group that holds an alternation, which V8 before Node 26.14 can compile with the wrong case
// (nodejs/node#66277, see ABOUT_SECRET in detect.ts).
const BEFORE = String.raw`(?:^|[^\w.@-]|%(?!2[Ee]|40)[0-9A-Fa-f]{2}|%[uU](?!002[Ee]|0040)[0-9A-Fa-f]{4}|\\[nrtbfv0]|\\x(?!2[eE]|40)[0-9A-Fa-f]{2}|\\u(?!002[eE]|0040)[0-9A-Fa-f]{4}|${ANSI}|\\(?!056|100)[0-3][0-7]{2}|&#(?!0*(?:46|64)(?!\d))\d+|&#[xX](?!0*(?:2[Ee]|40)(?![0-9A-Fa-f]))[0-9A-Fa-f]+)`;
/** BEFORE, then one of the host prefixes (any case: WWW.x.com) or none, at the end. */
const hostStartRe = (...prefixes: string[]) => new RegExp(String.raw`${BEFORE}(?:(?:${prefixes.join('|')})\.)?$`);
const anyCase = (word: string) => [...word].map((c) => `[${c}${c.toUpperCase()}]`).join('');
const LOCALE = '[a-zA-Z]{2}';
/** Mobile and other front ends of the same site. */
const HOST_START = hostStartRe(...['www', 'm', 'mobile', 'web', 'music'].map(anyCase));
/** Facebook also has its basic and touch sites and locale hosts: mbasic., touch., ko-kr.facebook.com. */
const FACEBOOK_HOST_START = hostStartRe(...['www', 'm', 'mobile', 'web', 'mbasic', 'touch'].map(anyCase), `${LOCALE}-${LOCALE}`);
/** LinkedIn also has country hosts: kr.linkedin.com. */
const LOCALE_HOST_START = hostStartRe(...['www', 'm'].map(anyCase), LOCALE);
const PHONE_HOST_START = hostStartRe(...['api', 'www', 'web'].map(anyCase));

/** A file name, not a handle: x.com/robots.txt, instagram.com/embed.js. */
const NOT_FILE = String.raw`(?!\.[A-Za-z0-9])`;
const FILE_EXT = String.raw`\.(?:m?js|cjs|json|txt|xml|ico|png|jpe?g|gif|svg|webp|css|html?|php)`;
/** Right after the match (x.com/robots.txt stops at robots), or ending a name that may hold dots (embed.js). */
const FILE_AFTER = new RegExp(String.raw`^${FILE_EXT}(?![A-Za-z0-9])`, 'i');
const FILE_NAME = new RegExp(String.raw`${FILE_EXT}$`, 'i');
/** Query parameters before the one we want (watch?feature=share&v=…). Each ends at &, so linear. */
const PARAMS = String.raw`(?:[\w.%=+-]{1,100}&){0,6}`;

/**
 * A code alone is safe to remember: 10+ digits, or 8+ characters mixing digits and letters or
 * cases, unless it reads as a word (JavaScript, HelloWorld, react2024).
 */
export function idForm(code: string): boolean {
  if (/^\d{10,}$/.test(code)) return true;
  if (code.length < 8) return false;
  if (/^[A-Z]?[a-z]+(?:[A-Z][a-z]{2,})*\d{0,4}$/.test(code) || /^(?:[a-z]+|[A-Z]+|[A-Z][a-z]+)\d{1,4}$/.test(code)) return false;
  return (/\d/.test(code) && /[A-Za-z]/.test(code)) || (/[a-z]/.test(code) && /[A-Z]/.test(code));
}

/** Doc examples and filler: t.me/username, youtu.be/VIDEO_ID, discord.gg/xxxxxx. */
const PLACEHOLDERS = new Set([
  'username', 'user_name', 'user', 'yourname', 'your_name', 'yourusername', 'your_username', 'yourhandle', 'your_handle',
  'yourchannel', 'your_channel', 'yourpage', 'yourprofile', 'handle', 'myhandle', 'my_handle', 'myname', 'myusername',
  'myaccount', 'mychannel', 'example', 'examples', 'sample', 'test', 'foo', 'bar', 'foobar', 'johndoe', 'john_doe',
  'john.doe', 'janedoe', 'jane_doe', 'jane.doe', 'abc', 'abcdef', 'channel', 'channelname', 'channel_name', 'account',
  'accountname', 'profile', 'video_id', 'videoid', 'post_id', 'postid', 'invite', 'invitecode', 'invite_code', 'code',
  // The video every tutorial links to, and Telegram's bot for creating bots (in every bot guide).
  'dqw4w9wgxcq', 'botfather',
]);
/** Words that make an upper-case name with underscores a placeholder (VIDEO_ID, YOUR_BOT_NAME), not NASA_JPL. */
const PLACEHOLDER_WORDS = new Set('ID NAME USER USERNAME HANDLE CODE CHANNEL BOT YOUR MY VIDEO POST INVITE ACCOUNT PAGE PROFILE'.split(' '));

function placeholder(id: string): boolean {
  const raw = id.replace(/^[@~+]|^%40/, '');
  const s = raw.toLowerCase();
  if (/^[A-Z0-9]+(?:_[A-Z0-9]+)+$/.test(raw) && raw.split('_').some((w) => PLACEHOLDER_WORDS.has(w))) return true;
  return (
    PLACEHOLDERS.has(s) ||
    /^(.)\1*$/.test(s) ||
    /x{4,}/.test(s) ||
    // your_name, my_bot_username; not mycompanybot or yourikim.
    /^(?:your|my)[_.-]?(?:[a-z]+[_.-])?(?:user(?:name)?|name|handle)$/.test(s) ||
    /^<|^\$|^\{/.test(s)
  );
}

/** Paths on each platform that are pages, not accounts. Lower case. */
const X_PATHS = new Set(
  'home explore search i intent share hashtag settings login logout signup notifications messages compose tos privacy about jobs download account oauth rules safety help communities premium verified business lists topics who_to_follow api developer developers tweet status statuses web en ja ko following followers'.split(' '),
);
const INSTAGRAM_PATHS = new Set(
  'p reel reels tv explore accounts stories direct about developer legal web emails challenge privacy terms api oauth static s ar graphql session data directory press embed _u _n'.split(' '),
);
const FACEBOOK_PATHS = new Set(
  'login sharer share dialog plugins groups pages events watch marketplace gaming help policies policy privacy terms legal business ads settings photo photos video videos hashtag search home people public reel reels stories messages notifications friends bookmarks about careers developers media recover checkpoint profile story permalink fundraisers notes places live lite mobile messenger connect'.split(' '),
);
const TELEGRAM_PATHS = new Set(
  'joinchat addstickers addemoji addtheme addlist share proxy socks iv login setlanguage confirmphone contact boost invoice nft'.split(' '),
);
const MESSENGER_PATHS = new Set(['j', 'ch']);
const NAVER_PATHS = new Set('prologue postview postlist mylog guestbook'.split(' '));
/** Fixed embed paths in a video slot: embed/videoseries?list=…, embed/live_stream?channel=…. */
const YOUTUBE_PATHS = new Set(['videoseries', 'live_stream']);
/** Reserved for documentation (RFC 2606, 6761): a Bluesky handle under them is an example. */
const EXAMPLE_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org)|[^.]+\.(?:example|test|invalid|localhost))$/i;

/** A path separator: / or, in JSON from PHP and the like, \/. */
const SLASH = String.raw`\\?\/`;

/**
 * Every host below, scanned once per text: most strings have none of them, and then the rules
 * are skipped. Keep in step with the rules and ADDRESS.
 */
const GATE = new RegExp(
  String.raw`(?:(?:x|twitter|instagram|facebook|fb|tiktok|youtube|youtube-nocookie|linkedin|discord|discordapp)\.com|threads\.(?:net|com)|naver\.(?:com|me)|bsky\.app|(?:t|telegram|m|line|wa)\.me|telegram\.dog|me2\.do|kakao\.com|youtu\.be|instagr\.am|discord\.gg|whatsapp\.com|kko\.to|fb\.watch)${SLASH}`,
  'i',
);

interface RuleOpts {
  paths?: Set<string>;
  check?: (id: string) => boolean;
  /** Always remembered with its host: the code is chosen by its owner (a discord.gg vanity invite). */
  alias?: boolean;
  /** Other hosts in front: LinkedIn's country hosts (kr.linkedin.com), Facebook's (ko-kr., mbasic.). */
  start?: 'locale' | 'facebook';
  /** `a` is a query field (blogId=…), its host and page outside it: a value found is found by them (keyword). */
  query?: boolean;
}

/**
 * One platform rule: `a` is the address (host to code), `id` the account name or code. Its basis
 * (detect.ts Basis) is that of the value taken: the address with its host, shape; the code alone
 * (a random-looking one, idForm), found after the host and path outside it, keyword. An account and
 * an alias are always taken whole, a query field (blogId=) never holds the host.
 */
function rule(kind: 'HANDLE' | 'LINK_ID', source: string, opts: RuleOpts = {}): Rule {
  const start = opts.start === 'locale' ? LOCALE_HOST_START : opts.start === 'facebook' ? FACEBOOK_HOST_START : HOST_START;
  return {
    kind,
    // What Detector.ruleBases reports; the check below returns the basis of each match. Fixed for an
    // account, an alias (shape) and a query field (keyword); a code may stand alone (keyword).
    basis: opts.query || (kind === 'LINK_ID' && !opts.alias) ? 'keyword' : 'shape',
    re: new RegExp(source.replaceAll(String.raw`\/`, SLASH), 'giu'),
    gate: GATE,
    value: (m) => {
      const { a, id } = m.groups!;
      return kind === 'HANDLE' || opts.alias || !idForm(id) ? a : id;
    },
    check: (v, m) => {
      if (!hostStart(m, start)) return false;
      const end = m.index + m[0].length;
      const id = m.groups!.id;
      if (FILE_AFTER.test(m.input.slice(end, end + 6)) || FILE_NAME.test(id)) return false;
      if (placeholder(id)) return false;
      if (opts.paths?.has(id.toLowerCase())) return false;
      if (opts.check && !opts.check(id)) return false;
      return !opts.query && v === m.groups!.a ? 'shape' : 'keyword';
    },
  };
}

const IG_NAME = String.raw`[A-Za-z0-9._]{0,29}[A-Za-z0-9_]`;
/** A name character in any script, or one byte of a percent-encoded non-ASCII one (%ED%95%9C), an encoded - or _; not %20 or %2F. */
/**
 * After an ASCII start, a YouTube handle goes on in Latin and other alphabets (ñandú) but stops at
 * Hangul, Han and kana: there it is a Korean or Japanese particle glued on (@name에서, @nameを).
 */
const YT_AFTER_ASCII = String.raw`(?:(?![\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[\p{L}\p{M}\p{N}_-]|%2[Dd]|%5[Ff])`;
const U = String.raw`(?:[\p{L}\p{N}_-]|%[89A-Fa-f][0-9A-Fa-f]|%2[Dd]|%5[Ff])`;
const IG_END = String.raw`(?![A-Za-z0-9_]|\.[A-Za-z0-9_])`;
const YT_ID = String.raw`(?<id>[A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])`;
const NAVER_PAGE = String.raw`blog\.naver\.com\/\w+\.(?:naver|nhn)\?${PARAMS}`;
const lowerCase = (id: string) => !/[A-Z]/.test(id);

export const SOCIAL_RULES: Rule[] = [
  // Accounts.
  rule('HANDLE', String.raw`(?<a>(?:x|twitter)\.com\/(?<id>[A-Za-z0-9_]{1,15}))(?![A-Za-z0-9_])${NOT_FILE}`, { paths: X_PATHS }),
  rule('HANDLE', String.raw`(?<a>instagram\.com\/(?<id>${IG_NAME}))${IG_END}`, { paths: INSTAGRAM_PATHS }),
  rule('HANDLE', String.raw`(?<a>instagram\.com\/stories\/(?<id>${IG_NAME}))${IG_END}`, { paths: new Set(['highlights']) }),
  rule('HANDLE', String.raw`(?<a>threads\.(?:net|com)\/@(?<id>${IG_NAME}))${IG_END}`),
  // Facebook names are 5+ letters, digits and dots; API versions (v19.0) are not names.
  rule('HANDLE', String.raw`(?<a>(?:facebook|fb)\.com\/(?<id>[A-Za-z0-9.]{4,49}[A-Za-z0-9]))(?![A-Za-z0-9]|\.[A-Za-z0-9])`, {
    start: 'facebook',
    paths: FACEBOOK_PATHS,
    check: (id) => !/^v\d+(?:\.\d+)?$/i.test(id),
  }),
  rule('HANDLE', String.raw`(?<a>(?:facebook|fb)\.com\/profile\.php\?id=(?<id>\d{5,20}))(?!\d)`, { start: 'facebook' }),
  rule('HANDLE', String.raw`(?<a>(?:facebook|fb)\.com\/people\/[\p{L}\p{N}%._-]{1,100}\/(?<id>\d{5,20}))(?!\d)`, { start: 'facebook' }),
  rule('HANDLE', String.raw`(?<a>tiktok\.com\/@(?<id>[A-Za-z0-9._]{0,23}[A-Za-z0-9_]))${IG_END}`),
  // Handles may be in any script (youtube.com/@한글), also percent-encoded.
  rule('HANDLE', String.raw`(?<a>youtube\.com\/@(?<id>[A-Za-z0-9_-](?:\.?${YT_AFTER_ASCII}){2,99}(?!${YT_AFTER_ASCII}|\.${YT_AFTER_ASCII})|${U}(?:\.?${U}){2,99}(?!${U}|\.${U})))`),
  rule('HANDLE', String.raw`(?<a>youtube\.com\/channel\/(?<id>UC[A-Za-z0-9_-]{22}))(?![A-Za-z0-9_-])`),
  rule('HANDLE', String.raw`(?<a>youtube\.com\/(?:c|user)\/(?<id>${U}{1,100}))(?!${U})`),
  rule('HANDLE', String.raw`(?<a>linkedin\.com\/in\/(?<id>${U}{3,100}))(?!${U})`, { start: 'locale' }),
  // Naver IDs are lower case; PostList.naver and the like are pages.
  rule('HANDLE', String.raw`(?<a>blog\.naver\.com\/(?<id>[a-z0-9_-]{5,20}))(?![A-Za-z0-9_-])${NOT_FILE}`, { paths: NAVER_PATHS, check: lowerCase }),
  rule('HANDLE', String.raw`${NAVER_PAGE}(?<a>blogId=(?<id>[a-z0-9_-]{5,20}))(?![A-Za-z0-9_-])`, { check: lowerCase, query: true }),
  rule('HANDLE', String.raw`(?<a>bsky\.app\/profile\/(?<id>did:plc:[a-z2-7]{24}|[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,10}))(?![A-Za-z0-9-]|\.[A-Za-z0-9])`, {
    check: (id) => !EXAMPLE_DOMAIN.test(id),
  }),
  rule('HANDLE', String.raw`(?<a>(?:t|telegram)\.me\/(?:s\/)?@?(?<id>[A-Za-z][A-Za-z0-9_]{3,31}))(?![A-Za-z0-9_])${NOT_FILE}`, { paths: TELEGRAM_PATHS }),
  rule('HANDLE', String.raw`(?<a>telegram\.dog\/(?:s\/)?@?(?<id>[A-Za-z][A-Za-z0-9_]{3,31}))(?![A-Za-z0-9_])${NOT_FILE}`, { paths: TELEGRAM_PATHS }),
  rule('HANDLE', String.raw`(?<a>open\.kakao\.com\/me\/(?<id>[A-Za-z0-9_-]{2,40}))(?![A-Za-z0-9_-])`),
  rule('HANDLE', String.raw`(?<a>line\.me\/(?:R\/)?ti\/p\/(?<id>(?:~|@|%40)?[A-Za-z0-9._-]{1,39}[A-Za-z0-9_-]))(?![A-Za-z0-9_-]|\.[A-Za-z0-9_-])`),
  rule('HANDLE', String.raw`(?<a>m\.me\/(?<id>[A-Za-z0-9.]{2,49}[A-Za-z0-9]))(?![A-Za-z0-9]|\.[A-Za-z0-9])`, { paths: MESSENGER_PATHS }),
  rule('HANDLE', String.raw`(?<a>(?:discord|discordapp)\.com\/users\/(?<id>\d{17,20}))(?!\d)`),

  // Posts, videos, invites and the platforms' own short links.
  rule('LINK_ID', String.raw`(?<a>youtube(?:-nocookie)?\.com\/(?:watch\?${PARAMS}v=|shorts\/|live\/|embed\/|v\/)${YT_ID})`, { paths: YOUTUBE_PATHS }),
  rule('LINK_ID', String.raw`(?<a>youtu\.be\/${YT_ID})`),
  rule('LINK_ID', String.raw`(?<a>(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/(?<id>\d{8,20}))(?!\d)`),
  rule('LINK_ID', String.raw`(?<a>instagram\.com\/(?:${IG_NAME}\/)?(?:p|reels?|tv)\/(?<id>[A-Za-z0-9_-]{5,40}))(?![A-Za-z0-9_-])`),
  rule('LINK_ID', String.raw`(?<a>instagr\.am\/(?:p|reel)\/(?<id>[A-Za-z0-9_-]{5,40}))(?![A-Za-z0-9_-])`),
  rule('LINK_ID', String.raw`(?<a>threads\.(?:net|com)\/@${IG_NAME}\/post\/(?<id>[A-Za-z0-9_-]{5,40}))(?![A-Za-z0-9_-])`),
  rule('LINK_ID', String.raw`(?<a>tiktok\.com\/@[A-Za-z0-9._]{1,24}\/(?:video|photo)\/(?<id>\d{15,25}))(?!\d)`),
  rule('LINK_ID', String.raw`(?<a>(?:(?:vm|vt)\.tiktok\.com|tiktok\.com\/t)\/(?<id>[A-Za-z0-9]{5,20}))(?![A-Za-z0-9])`),
  rule('LINK_ID', String.raw`(?<a>(?:facebook|fb)\.com\/(?:groups\/)?[A-Za-z0-9.]{1,50}\/(?:posts|permalink|videos)\/(?<id>pfbid[A-Za-z0-9]{20,80}|\d{8,25}))(?![A-Za-z0-9])`, { start: 'facebook' }),
  rule('LINK_ID', String.raw`(?<a>(?:facebook|fb)\.com\/(?:reel\/|share\/(?:[prv]\/)?|watch\/?\?${PARAMS}v=)(?<id>[A-Za-z0-9]{6,25}))(?![A-Za-z0-9])`, { start: 'facebook' }),
  rule('LINK_ID', String.raw`(?<a>fb\.watch\/(?<id>[A-Za-z0-9_-]{5,20}))(?![A-Za-z0-9_-])`),
  rule('LINK_ID', String.raw`(?<a>linkedin\.com\/posts\/(?<id>${U}{3,300}))(?!${U})`, { start: 'locale' }),
  rule('LINK_ID', String.raw`(?<a>bsky\.app\/profile\/[A-Za-z0-9.:-]{3,253}\/post\/(?<id>[a-z2-7]{13}))(?![A-Za-z0-9])`),
  rule('LINK_ID', String.raw`(?<a>blog\.naver\.com\/[a-z0-9_-]{5,20}\/(?<id>\d{9,15}))(?!\d)`),
  rule('LINK_ID', String.raw`${NAVER_PAGE}(?<a>logNo=(?<id>\d{9,15}))(?!\d)`, { query: true }),
  // Invites and private channels. All digits after t.me/+ is a phone number (the PHONE rules take it).
  rule('LINK_ID', String.raw`(?<a>(?:t|telegram)\.me\/(?:\+|joinchat\/|addlist\/)(?<id>[A-Za-z0-9_-]{10,40}))(?![A-Za-z0-9_-])`, { check: (id) => !/^\d+$/.test(id) }),
  rule('LINK_ID', String.raw`(?<a>(?:t|telegram)\.me\/c\/(?<id>\d{6,15}))(?!\d)`),
  rule('LINK_ID', String.raw`(?<a>open\.kakao\.com\/o\/(?<id>[A-Za-z0-9]{6,20}))(?![A-Za-z0-9])`),
  rule('LINK_ID', String.raw`(?<a>line\.me\/(?:R\/)?ti\/g2?\/(?<id>[A-Za-z0-9_-]{6,60}))(?![A-Za-z0-9_-])`),
  rule('LINK_ID', String.raw`(?<a>(?:discord\.gg|(?:discord|discordapp)\.com\/invite)\/(?<id>[A-Za-z0-9-]{2,40}))(?![A-Za-z0-9-])`, { alias: true }),
  rule('LINK_ID', String.raw`(?<a>chat\.whatsapp\.com\/(?:invite\/)?(?<id>[A-Za-z0-9]{15,30}))(?![A-Za-z0-9])`),
  rule('LINK_ID', String.raw`(?<a>(?:naver\.me|me2\.do|kko\.to)\/(?<id>[A-Za-z0-9_-]{4,20}))(?![A-Za-z0-9_-])`),
];

/** WhatsApp click-to-chat links carry a phone number. */
export const SOCIAL_PHONE_RULES: Rule[] = [
  {
    kind: 'PHONE',
    basis: 'keyword',
    re: new RegExp(String.raw`(?:wa\.me${SLASH}|whatsapp\.com${SLASH}send(?:${SLASH})?\?${PARAMS}phone=)\+?(\d{10,15})(?!\d)`, 'gi'),
    gate: GATE,
    group: 1,
    check: (_v, m) => hostStart(m, PHONE_HOST_START),
  },
];

/** Hosts whose address-form values (x.com/vitejs) the allow list may name by the account or code alone. */
const ADDRESS = new RegExp(
  String.raw`^(?:(?:x|twitter|instagram|facebook|fb|tiktok|youtube|youtube-nocookie|linkedin|discord|discordapp)\.com|threads\.(?:net|com)|blog\.naver\.com|bsky\.app|(?:t|telegram|m|line)\.me|telegram\.dog|open\.kakao\.com|youtu\.be|instagr\.am|(?:vm|vt)\.tiktok\.com|discord\.gg|chat\.whatsapp\.com|naver\.me|me2\.do|kko\.to|fb\.watch)${SLASH}|^(?:blogId|logNo)=`,
  'i',
);

/**
 * The account or code at the end of an address-form value (x.com/vitejs → vitejs), so allow
 * can name it alone; undefined for any other value.
 */
export function addressTail(value: string): string | undefined {
  if (!ADDRESS.test(value)) return undefined;
  const tail = value.slice(value.search(/[^/\\=@~+]+$/));
  return tail && tail !== value ? tail.replace(/^%40/, '') : undefined;
}
