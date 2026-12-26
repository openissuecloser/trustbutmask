// IP addresses: which label kind a dotted, integer, hex or IPv6 address gets (private, public,
// or none for nonspecific ranges), for the detector and the restore policy.

import { isIPv6 } from 'node:net';
import type { Kind } from './detect.ts';
import { t } from '../hooks/i18n.mjs';

const ipToInt = (ip: string) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

/** "203.0.113.17" or "198.51.100.0/24" → inclusive integer range. Throws on bad input. */
function parseRange(r: string): [number, number] {
  const [ip, bits = '32'] = r.split('/');
  const n = Number(bits);
  if (!IPV4.test(ip) || !/^\d+$/.test(bits) || n > 32) throw new Error(t('ip.badRange', r));
  const size = 2 ** (32 - n);
  const start = Math.floor(ipToInt(ip) / size) * size;
  return [start, start + size - 1];
}

// Octets + prefix length rather than dotted strings, so the source survives IP masking.
const ranges = (list: number[][]) => list.map((r) => parseRange(`${r.slice(0, 4).join('.')}/${r[4]}`));
const inAny = (ip: string, rs: [number, number][]) => rs.some(([a, b]) => ipToInt(ip) >= a && ipToInt(ip) <= b);

// Same meaning on every machine, so they identify nothing: "this host"/any (0.0.0.0/8),
// loopback, the cloud metadata address, multicast, reserved and broadcast (224.0.0.0/3).
const NONSPECIFIC = ranges([
  [0, 0, 0, 0, 8],
  [127, 0, 0, 0, 8],
  [169, 254, 169, 254, 32],
  [224, 0, 0, 0, 3],
]);

// Not reachable from the internet: RFC 1918, CGNAT/Tailscale, link-local.
const PRIVATE = ranges([
  [10, 0, 0, 0, 8],
  [172, 16, 0, 0, 12],
  [192, 168, 0, 0, 16],
  [100, 64, 0, 0, 10],
  [169, 254, 0, 0, 16],
]);

const isPrivateIp = (ip: string): boolean => inAny(ip, PRIVATE);

/** Label kind for four octets (any notation), or null if invalid or non-specific. */
export function v4Kind(octets: number[]): Kind | null {
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  const ip = octets.join('.');
  if (inAny(ip, NONSPECIFIC)) return null;
  return isPrivateIp(ip) ? 'PRIVATE_IP' : 'PUBLIC_IP';
}

/** A dotted number run: the kind of the first four consecutive parts that form an IPv4. */
export function dottedKind(v: string): Kind | null {
  const parts = v.split('.');
  for (let i = 0; i + 4 <= parts.length; i++) {
    const w = parts.slice(i, i + 4);
    if (w.every((p) => p.length <= 3)) {
      const kind = v4Kind(w.map(Number));
      if (kind) return kind;
    }
  }
  return null;
}

/** Integer or 0x-hex host (http://167772161/): resolvers accept it as an IPv4 address. */
export function integerKind(v: string): Kind | null {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) return null;
  return v4Kind([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

/** A dotted IPv4 address as its integer, in decimal; null for anything else (IPv6, an integer or hex form). */
export function ipInteger(v: string): string | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((x) => x <= 255) ? String(o[0] * 16777216 + o[1] * 65536 + o[2] * 256 + o[3]) : null;
}

/** A decimal integer of up to 4294967295, or one in 0x hex, as a dotted IPv4 address; null for anything else. */
export function ipDotted(v: string): string | null {
  const hexForm = /^0[xX][0-9A-Fa-f]{1,8}$/.test(v);
  if (!hexForm && !/^\d{1,10}$/.test(v)) return null;
  const n = hexForm ? parseInt(v, 16) : Number(v);
  return n <= 0xffffffff ? [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.') : null;
}

/** "fe80::1", "2001:db8:0:0:1::7", "::ffff:a.b.c.d" → eight 16-bit groups, or null. */
function v6Groups(v: string): number[] | null {
  if (!isIPv6(v)) return null;
  let s = v.toLowerCase();
  const tail = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail) {
    const o = tail.slice(1).map(Number);
    s = s.slice(0, tail.index) + `${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const [head, rest] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = rest === undefined ? [] : rest ? rest.split(':') : [];
  const groups = [...a, ...Array(8 - a.length - b.length).fill('0'), ...b].map((g) => parseInt(g, 16));
  return groups.length === 8 ? groups : null;
}

/**
 * IPv6 kind. Non-specific: ::, ::1, multicast ff00::/8, and mapped IPv4 that is.
 * Private: unique local fc00::/7, link-local fe80::/10. Code like numpy x[1::2] or
 * Rust db::add also parses as IPv6, so it needs two groups, one of 3+ hex digits, and a digit.
 */
export function v6Kind(v: string): Kind | null {
  const filled = v.split(':').filter((g) => g !== '');
  if (filled.length < 2 || !filled.some((g) => g.length >= 3) || !/\d/.test(v)) return null;
  const g = v6Groups(v);
  if (!g) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return v4Kind([g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255]);
  if (g.slice(0, 7).every((x) => x === 0) && g[7] <= 1) return null;
  if (g[0] >> 8 === 0xff) return null;
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 ? 'PRIVATE_IP' : 'PUBLIC_IP';
}

export const URL_INT_RE = /(?<=:\/\/(?:[^\s\/@]*@)?)(?:\d{8,10}|0x[0-9a-f]{1,8})(?=[:\/?#\s"'\]),;>`]|$)/gi;
// Start: not inside a word or address, but "ip:" / "ipv6:" (an identifier with a non-hex
// letter, then a colon) is fine. Up to 8 "x:" so 8 groups ending in "::" fit.
// The identifier is read one way only (its last non-hex letter, then hex up to the colon): with \w*
// on both sides of the letter, a long word before ":1:2" took the square of its length.
export const V6_RE = /(?:(?<![\w.:])|(?<=(?<![\w.])\w*[g-z_][0-9a-f]*:))(?:[0-9a-f]{0,4}:){2,8}(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]{0,4})(?![\w:])/gi;

// What comes right before a four-part version, which reads as an IP (an image of a browser
// window or a chat log is withheld whole for one "IP"). Narrow on purpose: a real address
// exempted here is never learned, so it goes out.
// - a browser's User-Agent token: Firefox/a.b.c.d, Chrome/a.b.c.d. A list, not any capitalized
//   name: logs write names before addresses the same way (OpenVPN common_name/address, Squid
//   DIRECT/address, a Servers/address folder). Not after a path or host character either;
// - a version word: v + a.b.c.d, ver. a.b.c.d, Version: a.b.c.d, 버전 a.b.c.d, rv:a.b.c.d (Gecko), not "server";
// - a section number: Section a.b.c.d, § a.b.c.d (RFC sections; pinned package versions are notVersion's);
// - a browser or mail client that numbered releases in four parts, then one space: Netscape
//   a.b.c.d, Thunderbird a.b.c.d. Capitalized only, since "HostName a.b.c.d" (ssh config) is the
//   same shape. Not a tab, several spaces or a line break: OCR joins table columns with tabs, and
//   login histories put the browser before the address in the next column or on the next line
//   (session lists: "Mac - Chrome" over "a.b.c.d, This device"). A log line with one space
//   between them is still exempt (docs/how-it-works.md, known limits).
// Every part is bounded, so a match is shorter than the slice notVersion looks at and always
// starts where its look-behind can see the character before it (PIN_BEFORE's name is not: notVersion
// checks the cut itself).
const BROWSER = 'Mozilla|Firefox|Chrome|Chromium|CriOS|FxiOS|Safari|Edge|Edg|EdgA|EdgiOS|OPR|Opera|SamsungBrowser|Thunderbird|SeaMonkey|Netscape|Navigator|Version|Gecko|AppleWebKit|Trident|MSIE';
const VERSION_BEFORE = new RegExp(
  `(?:(?<![\\w/.:@-])(?:${BROWSER})\\/` +
    '|(?<![\\w-])(?:[vV]|[vV]er(?:sion)?\\.?[ :=]{0,3}|rv:)' +
    '|(?<![가-힣])버전[ :]{0,3}' + // i18n-ignore
    '|(?<![\\w-])(?:[Ss]ection|§)[ \\u00a0]?' +
    '|(?<![\\w-])(?:Netscape|Firefox|Thunderbird|SeaMonkey|Chrome|Chromium) )$',
);

// More section-number marks than VERSION_BEFORE's Section and §: an RFC link anchor
// (rfc5280#section-a.b.c.d), SECTION and 섹션 (seen in public code and a Korean wiki). Only right
// before the number, at most one space.
const SECTION_BEFORE = /(?:#section-|(?<![\w-])SECTION ?|섹션 ?)$/;
// An ASN.1 object identifier assigned to a name that says so: EXTENSION_OID_KEY_USAGE = 'a.b.c.d',
// OID_EDDSA = "a.b.c.d" (X.509 code in public packages). Only four parts starting with 1 or 2 (the
// arcs an OID begins with) and only after such a name: 1.x and 2.x are real allocated address
// blocks, and SNMP OIDs carry an address as their last four parts. Bounded parts, matched in a
// slice longer than the longest match (see VERSION_BEFORE).
const OID_BEFORE = /(?<![A-Za-z])(?:OID|oid|Oid)(?![Cc])\w{0,30}[ \t]{0,3}(?:[:=][ \t]{0,3})?(?:\w{1,20}\([ \t]{0,3})?b?['"`]?$/;
// Longer runs that start with an OID arc no address can sit in: 1.2.840 (ISO member body US) and
// 2.16.840 (joint ISO-ITU-T US) have a part above 255 right after the start, and the PKIX arc
// (iso.org.dod.internet.security.mechanisms.pkix) names certificate fields, not SNMP table rows.
// Without this, four parts inside a PKCS #9 or NIST hash OID read as an address in the run.
const OID_ARC = /^(?:1\.2\.840|2\.16\.840|1\.3\.6\.1\.5\.5\.7)\./;

/**
 * False for exactly four parts written as a version or section number (VERSION_BEFORE,
 * SECTION_BEFORE), a named OID (OID_BEFORE) or a pinned package version (PIN_BEFORE), and for a
 * longer run under a known non-address OID arc (OID_ARC). Any other longer run still counts when
 * any four of its parts form an IP (v1.a.b.c.d.5): the exemptions are for those shapes only.
 */
export function notVersion(v: string, m: RegExpExecArray): boolean {
  const parts = v.split('.');
  if (parts.length !== 4) return !OID_ARC.test(v);
  const before = m.input.slice(Math.max(0, m.index - 40), m.index);
  if (VERSION_BEFORE.test(before) || SECTION_BEFORE.test(before)) return false;
  if ((parts[0] === '1' || parts[0] === '2') && OID_BEFORE.test(m.input.slice(Math.max(0, m.index - 80), m.index))) return false;
  const pin = PIN_BEFORE.exec(before);
  // A name that starts where the slice was cut may be the tail of a longer one: no pin then.
  if (pin && pin.index === 0 && m.index > 40 && !/^[\s"'`|{[(,;]/.test(before)) return true;
  return !pin || ADDRESS_NAME.test(pin[1]);
}

// A pinned package version (requirements.txt, pip install, pip freeze): opencv-python==a.b.c.d,
// name[extra]~=a.b.c.d, the operator right after a name without dots. Not a filter or a setting
// comparing an address: display filter fields have dots (Wireshark ip.addr==, dns.a==), and a name
// that means an address (host==, dns_server==) stays one. A dotless other name glued to == before
// an address (upstream==a.b.c.d) is taken for a pin; not seen outside filters.
const PIN_BEFORE = /(?:^|[\s"'`|{[(,;])([A-Za-z0-9][A-Za-z0-9_-]*)(?:\[[\w,.-]+\])?(?:===?|~=|>=|<=|!=)$/;
// Ending in ip, addr(ess) or host however written (remoteIp, ipaddress, serverip, vip), or a word
// for an address after a separator, plural or a list of them too (ips, servers, ip_whitelist).
const ADDRESS_NAME = /(?:ip|ipv[46]|addr|address|host|hostname)(?:e?s)?$|(?:^|[._-])(?:src|dst|source|dest|destination|server|peer|gateway|gw|dns|nameserver|proxy|bind|listen|remote|client|net|subnet|mask)s?$|(?:^|[._-])(?:ip|addr|host)[_-]?(?:list|whitelist|allowlist|blacklist|denylist)$/i;

/** numpy/Python slices like x[100::2] or a[:, 512::4] parse as IPv6: decimal-only in an index. */
export function notSlice(v: string, m: RegExpExecArray): boolean {
  if (!/^[\d:]+$/.test(v)) return true;
  return !/[\w\])]\[(?:[^\]\n]*,)?\s*$/.test(m.input.slice(Math.max(0, m.index - 100), m.index));
}

/**
 * True if text names a host by a raw IPv6 address or a bare integer/hex IPv4 argument
 * (curl 3232235778): used by the restore policy, which must not treat it as a trusted host.
 */
export function hasRawIpHost(text: string): boolean {
  for (const m of text.matchAll(new RegExp(V6_RE.source, 'gi'))) if (notSlice(m[0], m) && v6Kind(m[0])) return true;
  for (const m of text.matchAll(/(?<=^|[\s"'@])(?:\d{8,10}|0x[0-9a-f]{1,8})(?=$|[\s"':\/])/gim)) if (integerKind(m[0])) return true;
  return false;
}
