// Learning values ahead of time from files listed in the config ("learn"). Some values are only
// recognised next to their context (DB_PASSWORD=..., an AWS account in an ARN); when the bare
// value turns up first (a log, a memory file) it goes out once. Scanning the files where the
// context lives teaches the vault those values before the conversation ever shows them.
//
// A learned value is masked as a substring everywhere from then on, so this keeps far less than
// a request would: only values that need context (anything recognisable on its own is caught on
// sight anyway), and only strong ones. Counts, never values or file contents, leave this module.
//
// Opt-in ("learnCredentials"): well-known credential files in the home folder (~/.aws/credentials,
// ~/.npmrc, ...), each read by its own format (CREDENTIAL_FILES). The AWS secret key has no prefix,
// so a bare one would otherwise go out once.

import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, matchesGlob, resolve } from 'node:path';
import { expired, withinDeadline } from './deadline.ts';
import { DetectTimeout, hitKinds, keyExample, type Detector, type Kind } from './detect.ts';
import { strongEnough } from './strength.ts';
import type { NewEntry } from './vault.ts';

/** Kinds whose rules need context around the value. */
const LEARNABLE: ReadonlySet<Kind> = new Set<Kind>(['SECRET', 'AWS_ACCOUNT']);

export const MAX_FILES = 500;
export const MAX_BYTES = 1024 * 1024;
/** Directory entries one glob may visit: a pattern like ~/** stops here, not after the whole disk. */
export const MAX_VISITS = 20000;
/** Env files read per project: one folder full of them must not use up MAX_FILES for the others. */
export const MAX_PROJECT_FILES = 20;

export interface LearnReport {
  at: string;
  patterns: number;
  files: number; // read and scanned
  missing: string[]; // patterns that matched no file (a typo, or a project not checked out here)
  skippedFiles: number; // too big, binary, unreadable, past MAX_FILES, past MAX_PROJECT_FILES in one project, or detection cut by the time limit
  samples: number; // glob matches named like samples or tests (.env.example, fixtures/): not read
  projects?: number; // Claude Code projects looked at (the dashboard's button); undefined: not asked for
  credentials?: number; // well-known credential files read (config "learnCredentials"); undefined: off
  truncated: number; // globs that visited MAX_VISITS entries and stopped (too wide); not counted as missing
  added: Record<string, number>; // new values per kind
  known: number; // learnable values the vault already had
  onSight: number; // recognisable on their own: caught when they show up, nothing to learn
  weak: number; // too short, too common, or not clearly a secret to mask everywhere
  /** Per file, in order: what came of its values (each counted in the first file it appears in), or why it was skipped. Paths: shown only with values. */
  read: FileResult[];
}

export interface FileResult {
  path: string;
  skipped?: 'big' | 'binary' | 'unreadable' | 'limit' | 'project' | 'slow'; // slow: detection cut by the time limit (src/deadline.ts)
  added: number;
  known: number;
  onSight: number;
  weak: number;
}

// The detector takes a key that merely contains a secret word (SECRETS_MANAGER_REGION,
// DB_SECRET_NAME, PASSWORD_CHANGED_AT). Learning wants the key to end in one: snake_case,
// kebab-case, dotted or camelCase, an optional _BASE/_VALUE (SECRET_KEY_BASE) or environment
// (DB_PASSWORD_PROD) and a number. Glued forms too: PGPASSWORD, identitytoken, authtoken.
const SECRET_KEY_END =
  /(?:^|[_.-])(?:[a-z]*(?:password|passwd)|pwd|pass(?:phrase|code)?|secret|(?:identity|auth|access|api|bearer|session|refresh|id)?token|credentials?|(?:api|private|app|account|access|signing|encryption|master|client|auth|secret)[_-]?key)(?:[_-](?:base|value|prod|production|dev|staging|stage|live|primary|secondary|old|new))?[_-]?\d*$/;
// Keys that end in a secret word but name a reference or a page: existingSecret (a Kubernetes
// Secret's name), NextToken / page_token (pagination), csrf_token (per session, in HTML).
const NOT_SECRET_KEY = /(?:^|[_.-])(?:existing|external|ref|next|prev|previous|page|pagination|continuation|csrf|xsrf|idempotency|cursor|sync)[_.-]?(?:secret|token)/;

/** snake_case, lower case: DbPassword -> db_password. */
const normKey = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
export const secretKeyName = (key: string) => {
  const k = normKey(key);
  return SECRET_KEY_END.test(k) && !NOT_SECRET_KEY.test(k);
};

// Where a value starts right after a context, and the characters a value may end before.
// A key's own run starts a match only at its beginning (lookbehind), so this stays linear.
const ASSIGN = /(?<![\w.-])([\w.-]+)(?:\\?["'])?[ \t]*[=:]>?[ \t]*\\?["'\x60]?/g;
const URL_PW = /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:/gi;
const BEARER = /\bBearer[ \t]+/gi;
const BASIC = /\bBasic[ \t]+|(?<![\w.-])\\?["']?auth\\?["']?[ \t]*:[ \t]*\\?["']?/gi;
const KO_PW = /(?:비밀[ \t　]*번호|비번|패스워드|암호)/g;
const RUN = /[^\s"'\x60,&\\]{1,512}/y;

/** Every prefix of the run at `pos` that ends where a value may end (before one of `ends`, or at the run's end). */
function addValuesAt(text: string, pos: number, ends: string, out: Set<string>): void {
  RUN.lastIndex = pos;
  const run = RUN.exec(text)?.[0];
  if (!run) return;
  out.add(run);
  for (let i = 1; i < run.length; i++) if (ends.includes(run[i])) out.add(run.slice(0, i));
}

/**
 * The values that sit, somewhere in the text, right after a clear secret context: a key that ends
 * in a secret word, a URL's password, a Bearer or Basic token, a Docker auth, a Korean password note. One pass per file.
 * A value counts only as a whole (it ends where a value may end), so a setting that happens to
 * be the start of a longer password elsewhere is not taken.
 */
export function secretValues(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(ASSIGN)) if (secretKeyName(m[1])) addValuesAt(text, m.index + m[0].length, ';)]}', out);
  for (const m of text.matchAll(URL_PW)) addValuesAt(text, m.index + m[0].length, '@', out);
  for (const m of text.matchAll(BEARER)) addValuesAt(text, m.index + m[0].length, '', out);
  for (const m of text.matchAll(BASIC)) addValuesAt(text, m.index + m[0].length, ';', out);
  for (const m of text.matchAll(KO_PW)) {
    // The note's value starts within a few characters (비번은: x, 비밀번호 → x).
    const from = m.index + m[0].length;
    for (let i = from; i <= from + 8 && i < text.length && text[i] !== '\n'; i++) addValuesAt(text, i, '.,;:)]}"\'', out);
  }
  return out;
}

// Glob matches named like samples, templates or tests: committed on purpose, fake values. The
// folder check looks only below where the pattern starts (a projects folder named test is fine).
const SAMPLE_NAME = /(?:^|[._-])(?:examples?|samples?|templates?|dist|tests?|spec|fixtures?|mocks?|dummy|defaults?)(?:[._-]|$)/i;
const SAMPLE_DIR = /\/(?:tests?|__tests__|spec|fixtures?|examples?|samples?|testdata|mocks?)\//i;
const isSample = (path: string, root: string) => SAMPLE_NAME.test(path.slice(path.lastIndexOf('/') + 1)) || SAMPLE_DIR.test(path.slice(root.length));

const expand = (p: string, home: string) => (p === '~' ? home : p.startsWith('~/') ? home + p.slice(1) : p);
const isGlob = (p: string) => /[*?[{]/.test(p);
const SKIP_DIRS = /(?:^|\/)(?:node_modules|\.git)(?:\/|$)/;

/** Base64 that decodes to printable text, or undefined. */
function unbase64(v: string): string | undefined {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v) || v.length % 4 === 1) return undefined;
  const t = Buffer.from(v, 'base64').toString('utf8');
  return /^[\x20-\x7e]+$/.test(t) ? t : undefined;
}

/** A base64 user:password (Docker "auth", npm "_auth"): the blob as written, and the password if any. */
const basicPair = (v: string): string[] => {
  const t = unbase64(v);
  const i = t?.indexOf(':') ?? -1;
  if (i < 0) return [];
  const pw = t!.slice(i + 1);
  return pw ? [v, pw] : [v]; // "user:" has no password to learn
};

const lines = (text: string) => text.split(/\r?\n/);
const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/, '$2');
/** A whole-line comment in .npmrc, AWS INI and gh YAML. */
const commentLine = (l: string) => /^\s*[#;]/.test(l);

/**
 * A value with its end-of-line comment cut off: from white space and one of `marks` outside quotes
 * (npm's ini and the AWS SDKs read " #"/" ;" so, YAML only " #"). A quoted value ends at its quote.
 */
function cutComment(v: string, marks: string): string {
  v = v.trim();
  const q = v[0];
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1);
    if (end > 0) return v.slice(0, end + 1);
  }
  for (let i = 1; i < v.length; i++) if (marks.includes(v[i]) && /\s/.test(v[i - 1])) return v.slice(0, i).trimEnd();
  return v;
}

/**
 * How a tool reads the text after `=` (end-of-line comment, quotes), so the value learned is the
 * one it uses: cut at a comment mark or quote it does not know, a value is a prefix of the secret
 * and the rest still goes out. The default is npm's ini and the AWS SDKs: " #"/" ;" start a
 * comment, a value in quotes ends at its quote.
 */
type IniRead = (raw: string) => string;
const awsRead: IniRead = (raw) => unquote(cutComment(raw, '#;'));
/** configparser (twine's .pypirc): no end-of-line comment, quotes are part of the value. */
const rawRead: IniRead = (raw) => raw.trim();
/** s3cmd: no end-of-line comment; double quotes around the whole value are taken off. */
const s3cmdRead: IniRead = (raw) => raw.trim().replace(/^"(.*)"$/, '$1');
/** TOML: a comment from " #" outside a string; a string's own quotes are taken off. */
const tomlRead: IniRead = (raw) => unquote(cutComment(raw, '#'));
/**
 * MySQL (mysys): a comment starts at # anywhere outside quotes (in quotes a backslash escapes the
 * next character); then quotes around the whole value are taken off.
 */
const mysqlRead: IniRead = (raw) => {
  let v = raw.trim();
  let quote = '';
  let escape = false;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if ((c === '"' || c === "'") && !escape) quote = !quote ? c : quote === c ? '' : quote;
    if (!quote && c === '#') {
      v = v.slice(0, i).trimEnd();
      break;
    }
    escape = quote !== '' && c === '\\' && !escape;
  }
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0] ? v.slice(1, -1) : v;
};

/** INI `key = value` lines whose key `key` matches (whole key, with `=` after): the value, one word, read as `read` says. */
function iniValues(key: RegExp, read: IniRead = awsRead): (text: string) => string[] {
  const re = new RegExp(String.raw`^\s*(?:${key.source})\s*=(.*)$`, 'i');
  return (text) =>
    lines(text).flatMap((l) => {
      if (commentLine(l)) return [];
      const m = re.exec(l);
      const v = m && read(m[1]);
      return v && !/\s/.test(v) ? [v] : [];
    });
}

/**
 * MySQL option file (~/.my.cnf): password, and password1..3 of multifactor auth (8.0.27). A bare
 * `password` asks at the prompt and has no value. Escapes (\s for a space, \\, \" ...) are undone:
 * the value as written and, if different, as MySQL reads it.
 */
const MYSQL_ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', r: '\r', s: ' ', '\\': '\\', '"': '"', "'": "'" };
const myCnfIni = iniValues(/password[123]?/, mysqlRead);
const myCnfValues = (text: string): string[] =>
  myCnfIni(text).flatMap((v) => {
    const read = v.replace(/\\([btnrs\\"'])/g, (_, c: string) => MYSQL_ESCAPES[c]);
    return read === v ? [v] : [v, read];
  });

/** Cargo's credentials.toml: `token = "..."` in [registry] or [registries.<name>], or as a dotted key. */
const cargoTokens = iniValues(/(?:registry\.|registries\.[\w-]+\.)?token/, tomlRead);

/** Docker's config.json and the containers' auth.json: auths.<registry>.auth (base64 user:pw), identitytoken, registrytoken. */
function dockerAuths(text: string): string[] {
  let auths: unknown;
  try {
    auths = JSON.parse(text)?.auths;
  } catch {
    return [];
  }
  if (!auths || typeof auths !== 'object') return [];
  return Object.values(auths as Record<string, unknown>).flatMap((a) => {
    if (!a || typeof a !== 'object') return [];
    const { auth, identitytoken, registrytoken } = a as Record<string, unknown>;
    return [...(typeof auth === 'string' ? basicPair(auth) : []), ...[identitytoken, registrytoken].filter((t): t is string => typeof t === 'string' && t !== '')];
  });
}

/**
 * gcloud Application Default Credentials: the refresh token of a user login (authorized_user,
 * external_account_authorized_user) or of the source of an impersonation. The client_secret beside
 * it is not taken: `gcloud auth application-default login` writes the SDK's own client, the same
 * public value for every user, and learning it would mask it in the SDK's source. A service
 * account's private_key is caught on sight.
 */
function gcloudAdc(text: string): string[] {
  let adc: unknown;
  try {
    adc = JSON.parse(text);
  } catch {
    return [];
  }
  const refresh = (o: unknown): string[] => {
    const t = o && typeof o === 'object' ? (o as Record<string, unknown>).refresh_token : undefined;
    return typeof t === 'string' && t !== '' ? [t] : [];
  };
  if (!adc || typeof adc !== 'object') return [];
  const { type, source_credentials } = adc as Record<string, unknown>;
  if (type === 'authorized_user' || type === 'external_account_authorized_user') return refresh(adc);
  if (type === 'impersonated_service_account') return refresh(source_credentials);
  return [];
}

/** AWS INI (~/.aws/credentials and ~/.aws/config): the secret key and session tokens. */
const awsIni = iniValues(/aws_secret_access_key|aws_session_token|aws_security_token/);

/**
 * YAML `key: value` lines whose key matches (block style, as the tools write it; a list item's
 * first key after "- " too): the scalar, quotes and end-of-line comment cut. A block scalar (| >) is skipped.
 */
function yamlValues(key: RegExp): (text: string) => string[] {
  const re = new RegExp(String.raw`^\s*(?:-\s+)?(?:${key.source}):(?:\s(.*))?$`);
  return (text) =>
    lines(text).flatMap((l) => {
      if (commentLine(l)) return [];
      const m = re.exec(l);
      const v = m?.[1] && unquote(cutComment(m[1], '#'));
      return v && !/^[|>]/.test(v) ? [v] : [];
    });
}

const kubeValues = yamlValues(/token|password|refresh-token|client-secret/);

/** Composer auth.json: each kind of credential by its shape (getcomposer.org "Authentication for privately hosted packages"). */
function composerAuth(text: string): string[] {
  let auth: Record<string, unknown>;
  try {
    auth = JSON.parse(text);
  } catch {
    return [];
  }
  if (!auth || typeof auth !== 'object') return [];
  const str = (v: unknown): string[] => (typeof v === 'string' && v !== '' ? [v] : []);
  /** The per-host objects of one top-level key. */
  const hosts = (k: string): unknown[] => {
    const h = auth[k];
    return h && typeof h === 'object' ? Object.values(h) : [];
  };
  const field = (o: unknown, f: string) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[f] : undefined);
  return [
    ...hosts('http-basic').flatMap((h) => str(field(h, 'password'))),
    // A token string per host; gitlab-token may also be { username, token }.
    ...['bearer', 'github-oauth', 'gitlab-oauth', 'gitlab-token'].flatMap((k) => hosts(k).flatMap((h) => [...str(h), ...str(field(h, 'token'))])),
    ...hosts('forgejo-token').flatMap((h) => str(field(h, 'token'))),
    // The consumer key is an id; Composer keeps the access token it got here too.
    ...hosts('bitbucket-oauth').flatMap((h) => [...str(field(h, 'consumer-secret')), ...str(field(h, 'access-token'))]),
    ...hosts('client-certificate').flatMap((h) => str(field(h, 'passphrase'))),
    // "Name: value" lines: the value of a header named like a secret (API-TOKEN), or an Authorization's
    // credentials (Basic as Docker's auth: the blob and its password). The value is the rest of the
    // first line, trimmed in code: a lazy value before \s*$ in the regex went quadratic on spaces,
    // and past a line break an empty value would take the next header line for it.
    ...hosts('custom-headers').flatMap((h) =>
      (Array.isArray(h) ? h : []).flatMap((line) => {
        const m = typeof line === 'string' ? /^([\w-]+)[ \t]*:([^\r\n]*)/.exec(line) : null;
        if (!m) return [];
        const value = m[2].trim();
        if (!/^authorization$/i.test(m[1])) return secretKeyName(m[1]) ? str(value) : [];
        const a = /^(\S+)\s+(\S+)$/.exec(value);
        return !a ? [] : /^basic$/i.test(a[1]) ? basicPair(a[2]) : str(a[2]);
      }),
    ),
  ];
}

/** git credential-store: one URL per line, https://user:password@host, the password percent-encoded. */
const gitCredentials = (text: string): string[] =>
  lines(text).flatMap((l) => {
    let url: URL;
    try {
      url = new URL(l.trim());
    } catch {
      return [];
    }
    if (!url.password) return [];
    let plain = url.password;
    try {
      plain = decodeURIComponent(url.password);
    } catch {
      // keep it as written
    }
    return plain === url.password ? [plain] : [plain, url.password];
  });

/** One line's netrc tokens: runs of non-space, or "quoted" with \ escaping the next character. */
function netrcTokens(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i])) i++;
    if (i >= line.length) break;
    let tok = '';
    if (line[i] === '"') {
      for (i++; i < line.length && line[i] !== '"'; i++) tok += line[i] === '\\' && i + 1 < line.length ? line[++i] : line[i];
      i++; // the closing quote (or past the end when there is none)
    } else while (i < line.length && !/\s/.test(line[i])) tok += line[i++];
    out.push(tok);
  }
  return out;
}

/**
 * .netrc, token by token across lines: the token right after the keyword `password` is the value
 * (so "login password password P" gives P). `macdef` makes the rest of its line and the lines up
 * to a blank one a macro body; a line starting with # is a comment.
 */
function netrcPasswords(text: string): string[] {
  const out: string[] = [];
  let expect: string | undefined; // the keyword whose value comes next
  let macro = false;
  for (const line of lines(text)) {
    if (macro) {
      if (!line.trim()) macro = false;
      continue;
    }
    if (/^\s*#/.test(line)) continue;
    for (const tok of netrcTokens(line)) {
      if (expect) {
        if (expect === 'password' && tok) out.push(tok);
        expect = undefined;
      } else if (tok === 'machine' || tok === 'login' || tok === 'password' || tok === 'account') expect = tok;
      else if (tok === 'macdef') {
        macro = true;
        break;
      }
    }
  }
  return out;
}

/**
 * Well-known credential files (config "learnCredentials"), each read by its own format: only the
 * values the format says are secrets, so nothing needs a detector context. What each returns
 * still goes through the same checks as any learned value (caught on sight, strong enough).
 */
export const CREDENTIAL_FILES: readonly { path: string; values(text: string): string[] }[] = [
  // INI: aws_secret_access_key = ..., aws_session_token = ... (the key id AKIA... is caught on sight).
  { path: '~/.aws/credentials', values: awsIni },
  // The same keys may sit in a profile of the config file.
  { path: '~/.aws/config', values: awsIni },
  // YAML per host: oauth_token: ... (a token here when gh has no keyring).
  { path: '~/.config/gh/hosts.yml', values: yamlValues(/oauth_token/) },
  {
    // [//registry/:]_authToken=..., _auth=<base64 user:pw>, _password=<base64 pw>. ${VAR} is a reference.
    path: '~/.npmrc',
    values: (text) =>
      lines(text).flatMap((l) => {
        if (commentLine(l)) return [];
        const m = /^\s*(?:\S*:)?(_authToken|_auth|_password)\s*=(.*)$/.exec(l);
        if (!m) return [];
        const v = unquote(cutComment(m[2], '#;'));
        if (!v || v.includes('${')) return [];
        if (m[1] === '_authToken') return [v];
        if (m[1] === '_auth') return basicPair(v);
        const pw = unbase64(v);
        return pw ? [v, pw] : [];
      }),
  },
  // A credential helper (credsStore) keeps none here.
  { path: '~/.docker/config.json', values: dockerAuths },
  // podman, buildah and skopeo: the same format. This is where macOS keeps it; on Linux podman login
  // writes $XDG_RUNTIME_DIR/containers/auth.json (an environment path, not read) and reads this one after.
  { path: '~/.config/containers/auth.json', values: dockerAuths },
  // machine h login u password p, tokens across lines.
  { path: '~/.netrc', values: netrcPasswords },
  {
    // host:port:database:user:password per line, \: and \\ escaped; # starts a comment.
    path: '~/.pgpass',
    values: (text) =>
      lines(text).flatMap((l) => {
        if (/^\s*(?:#|$)/.test(l)) return [];
        const fields = [''];
        for (let i = 0; i < l.length; i++) {
          if (l[i] === '\\' && i + 1 < l.length) fields[fields.length - 1] += l[++i];
          else if (l[i] === ':' && fields.length < 5) fields.push('');
          else fields[fields.length - 1] += l[i];
        }
        return fields.length === 5 && fields[4] ? [fields[4]] : [];
      }),
  },
  // git credential-store, its default file and the XDG one it also reads.
  { path: '~/.git-credentials', values: gitCredentials },
  { path: '~/.config/git/credentials', values: gitCredentials },
  // Composer's home: ~/.composer, or ~/.config/composer where it follows XDG.
  { path: '~/.composer/auth.json', values: composerAuth },
  { path: '~/.config/composer/auth.json', values: composerAuth },
  // Naver Cloud CLI (and ncp-iam-authenticator for NKS): INI profiles, the secret key has no prefix.
  { path: '~/.ncloud/configure', values: iniValues(/ncloud_secret_access_key/) },
  {
    // kubeconfig users: a static token (a service account's JWT and client-key-data are caught on
    // sight; this is for the rest, Rancher's), a basic-auth password, an OIDC auth-provider's secrets.
    // Cloud clusters use an exec plugin and keep none here. Rancher's token is name:secret in lower
    // case, which reads like image:tag and is too weak whole: its secret part is taken too.
    path: '~/.kube/config',
    values: (text) => kubeValues(text).flatMap((v) => (/^[\w-]+:[a-z0-9]{20,}$/.test(v) ? [v, v.slice(v.indexOf(':') + 1)] : [v])),
  },
  // s3cmd (also for S3-compatible stores): the secret key, a session token, the passphrase of its
  // client-side encryption.
  { path: '~/.s3cfg', values: iniValues(/secret_key|access_token|gpg_passphrase/, s3cmdRead) },
  { path: '~/.my.cnf', values: myCnfValues },
  // twine reads it with configparser. A PyPI token (pypi-...) is caught on sight; this is for a
  // private index's password.
  { path: '~/.pypirc', values: iniValues(/password/, rawRead) },
  // Cargo registry tokens ([registry] and [registries.<name>], or dotted keys). The crates.io token
  // (cio...) is not caught on sight. Cargo reads the older name too (it warns when both exist).
  { path: '~/.cargo/credentials.toml', values: cargoTokens },
  { path: '~/.cargo/credentials', values: cargoTokens },
  { path: '~/.config/gcloud/application_default_credentials.json', values: gcloudAdc },
];

/**
 * The files read in each Claude Code project, in the folder itself, not below: .env and every
 * .env.<name> (.env.local, .env.production, .env.staging.local), direnv's .envrc, Wrangler's
 * .dev.vars[.<env>], and the tfvars Terraform loads on its own (terraform.tfvars[.json],
 * *.auto.tfvars[.json]). Read by key names like any learn file. Samples by name (.env.example,
 * .dev.vars.test) are left out without counting: nearly every project has one.
 */
const PROJECT_FILE = /^(?:\.env(?:\..+)?|\.envrc|\.dev\.vars(?:\..+)?|terraform\.tfvars(?:\.json)?|[^/]+\.auto\.tfvars(?:\.json)?)$/;
/**
 * Rails keys, read by their format: the whole file is the key, 32 hex digits (64 with
 * aes-256-gcm), so no key name tells it apart. config/master.key and the per-environment
 * config/credentials/<env>.key (test.key is a sample by name).
 */
const RAILS_MASTER_KEY = 'config/master.key';
const RAILS_KEY_DIR = 'config/credentials';
const railsKey = (text: string): string[] => {
  const m = text.length <= 80 ? /^([0-9a-f]{32}(?:[0-9a-f]{32})?)\s*$/.exec(text) : null;
  return m ? [m[1]] : [];
};
/**
 * The order within a project, so which files a limit cuts does not depend on the file system's
 * listing order: .env, .env.local and the Rails keys first (nothing else teaches a Rails key;
 * config/master.key before the per-environment keys),
 * then the other .env.* by name, then the rest by name.
 */
const PROJECT_FIRST = ['.env', '.env.local'];
/** A Rails key's place below the project (the other project files are in the folder itself). */
const isRailsKey = (name: string) => name.startsWith('config/');
const projectTier = (name: string) => (PROJECT_FIRST.includes(name) || isRailsKey(name) ? 0 : name.startsWith('.env.') ? 1 : 2);
const ORDER_FIRST = [...PROJECT_FIRST, RAILS_MASTER_KEY];
const projectOrder = (a: string, b: string) => {
  const [i, j] = [projectTier(a), projectTier(b)];
  if (i !== j) return i - j;
  // The main Rails key before the per-environment ones, which sort before it by name.
  const [x, y] = [ORDER_FIRST.indexOf(a), ORDER_FIRST.indexOf(b)];
  if (x !== y) return x < 0 ? 1 : y < 0 ? -1 : x - y;
  return a < b ? -1 : a > b ? 1 : 0;
};

interface Io {
  home: string;
  /** Claude Code's own config, which lists the projects it has worked in. */
  claudeConfig: string;
  /** Entries of a directory (a symlink is neither dir nor file); undefined if it cannot be read. */
  list(dir: string): { name: string; dir: boolean; file: boolean; link?: boolean }[] | undefined;
  size(path: string): number | undefined; // undefined: not a regular file or missing
  read(path: string): Buffer;
  /** The file behind links and extra slashes, so one file is read once; the path itself if unknown. */
  real?(path: string): string;
}

/** ~/.claude.json keeps conversation history too; past this it is not parsed (the scan blocks the proxy). */
const MAX_CLAUDE_CONFIG = 64 * 1024 * 1024;

const nodeIo: Io = {
  get home() {
    return homedir();
  },
  get claudeConfig() {
    return join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  },
  real(path) {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  },
  list(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory(), file: d.isFile(), link: d.isSymbolicLink() }));
    } catch {
      return undefined;
    }
  },
  size(path) {
    try {
      const s = statSync(path);
      return s.isFile() ? s.size : undefined;
    } catch {
      return undefined;
    }
  },
  read: (path) => readFileSync(path),
};

/**
 * Files matching an absolute glob. Walks (breadth first) from the last directory before the first
 * glob segment, no deeper than the pattern can reach, skipping node_modules and .git. A symlinked
 * file counts if it points at a regular file; symlinked directories are not followed. Hidden
 * directories are entered only if the pattern names one (* and ** never match a leading dot).
 * Stops after MAX_VISITS directory entries.
 */
function globFiles(pattern: string, io: Io): { files: string[]; samples: number; cut: boolean } {
  const segs = pattern.split('/');
  const first = segs.findIndex((s) => isGlob(s));
  const root = segs.slice(0, first).join('/') || '/';
  const rest = segs.slice(first);
  const maxDepth = rest.includes('**') ? Infinity : rest.length;
  const hiddenDirs = rest.slice(0, -1).some((s) => s.startsWith('.'));
  const files: string[] = [];
  let samples = 0;
  let left = MAX_VISITS;
  const queue: [string, number][] = [[root, 0]];
  for (let q = 0; q < queue.length && left > 0; q++) {
    const [dir, depth] = queue[q];
    for (const e of io.list(dir) ?? []) {
      if (left-- <= 0) break;
      const path = dir === '/' ? `/${e.name}` : `${dir}/${e.name}`;
      if ((e.file || (e.link && io.size(path) !== undefined)) && matchesGlob(path, pattern)) {
        if (isSample(path, root)) samples++;
        else files.push(path);
      } else if (e.dir && depth + 1 < maxDepth && !SKIP_DIRS.test(path) && (hiddenDirs || !e.name.startsWith('.'))) {
        queue.push([path, depth + 1]);
      }
    }
  }
  return { files, samples, cut: left <= 0 };
}

/** Project folders from Claude Code's config (each once), or undefined if it cannot be read. */
function claudeProjects(io: Io): string[] | undefined {
  try {
    const size = io.size(io.claudeConfig);
    if (size === undefined || size > MAX_CLAUDE_CONFIG) return undefined;
    const projects = JSON.parse(io.read(io.claudeConfig).toString('utf8'))?.projects;
    if (!projects || typeof projects !== 'object') return undefined;
    return [...new Set(Object.keys(projects).filter((p) => p.startsWith('/')).map((p) => resolve(p)))];
  } catch {
    return undefined;
  }
}

/**
 * What the files would teach a vault that already holds `known`. Nothing is added here: the
 * caller saves the file first and then adds, as forgetting does.
 */
export function scanForLearning(
  patterns: string[],
  detector: Detector,
  known: (value: string) => boolean,
  opts: { projects?: boolean; credentials?: boolean; io?: Io; timeMs?: number } = {},
): { entries: NewEntry[]; report: LearnReport } {
  // One time limit for the whole scan (src/deadline.ts): it runs on the proxy's thread, at start and
  // on each save. A file whose detection is cut is skipped (slow), and once the time is up every
  // file left is.
  return withinDeadline(opts.timeMs ?? SCAN_MS, () => scan(patterns, detector, known, opts));
}

/** The whole scan's time limit: 500 files of up to 1 MB detect in about 85 s, the usual few in well under one. */
const SCAN_MS = 60_000;

function scan(
  patterns: string[],
  detector: Detector,
  known: (value: string) => boolean,
  { projects = false, credentials = false, io = nodeIo }: { projects?: boolean; credentials?: boolean; io?: Io },
): { entries: NewEntry[]; report: LearnReport } {
  const report: LearnReport = { at: new Date().toISOString(), patterns: patterns.length, files: 0, missing: [], skippedFiles: 0, samples: 0, truncated: 0, added: {}, known: 0, onSight: 0, weak: 0, read: [] };
  // Credential files first and by their own format; a missing one is normal (not "missing").
  // Read by their format: the credential files, and the projects' Rails keys (project: true).
  const credFiles = new Map<string, { path: string; values(text: string): string[]; project?: boolean }>();
  if (credentials) {
    report.credentials = 0;
    for (const c of CREDENTIAL_FILES) {
      const path = expand(c.path, io.home);
      if (io.size(path) === undefined) continue;
      const real = io.real?.(path) ?? path;
      if (!credFiles.has(real)) credFiles.set(real, { path, values: c.values });
    }
  }
  // Keyed by the real file: a project given twice, a symlinked folder or a glob over a project
  // reads it once, under the first path it was found by.
  const paths = new Map<string, string>();
  const addPath = (path: string) => {
    const real = io.real?.(path) ?? path;
    if (!paths.has(real) && !credFiles.has(real)) paths.set(real, path);
  };
  // The config's own paths first: they are named on purpose, so the file limit takes projects first.
  for (const pattern of patterns) {
    const p = expand(pattern, io.home);
    let found: string[];
    if (isGlob(p)) {
      const g = globFiles(p, io);
      found = g.files;
      report.samples += g.samples;
      if (g.cut) report.truncated++;
      else if (!found.length && !g.samples) report.missing.push(pattern);
    } else {
      // Named on purpose: read even if it looks like a sample.
      found = io.size(p) !== undefined ? [p] : [];
      if (!found.length) report.missing.push(pattern);
    }
    for (const f of found) addPath(f);
  }
  const projectOver: string[] = []; // past MAX_PROJECT_FILES: shown as skipped, not dropped unseen
  if (projects) {
    // A project without a .env is normal; an unreadable list shows as 0 projects.
    const dirs = claudeProjects(io) ?? [];
    report.projects = new Set(dirs.map((d) => io.real?.(d) ?? d)).size;
    // A symlink counts if it points at a regular file, as in a glob.
    const isFile = (e: { file: boolean; link?: boolean }, path: string) => e.file || (e.link === true && io.size(path) !== undefined);
    const lists = dirs.map((dir) => {
      const names = (io.list(dir) ?? []).filter((e) => PROJECT_FILE.test(e.name) && !SAMPLE_NAME.test(e.name) && isFile(e, `${dir}/${e.name}`)).map((e) => e.name);
      if (io.size(`${dir}/${RAILS_MASTER_KEY}`) !== undefined) names.push(RAILS_MASTER_KEY);
      for (const e of io.list(`${dir}/${RAILS_KEY_DIR}`) ?? []) {
        if (e.name.endsWith('.key') && !SAMPLE_NAME.test(e.name) && isFile(e, `${dir}/${RAILS_KEY_DIR}/${e.name}`)) names.push(`${RAILS_KEY_DIR}/${e.name}`);
      }
      return { dir, names: names.sort(projectOrder) };
    });
    /** A Rails key goes by its format; a learn path that found the same file gives way (it would learn nothing). */
    const add = (dir: string, name: string) => {
      const path = `${dir}/${name}`;
      if (!isRailsKey(name)) return addPath(path);
      const real = io.real?.(path) ?? path;
      if (credFiles.has(real)) return;
      paths.delete(real);
      credFiles.set(real, { path, values: railsKey, project: true });
    };
    // Every project's first files before any other: the MAX_FILES limit then cuts the extra files
    // of many projects, not the main file of the last ones listed.
    // The per-project limit holds for both passes (config/credentials may hold any number of keys).
    const pass = (first: boolean) => {
      for (const { dir, names } of lists) {
        names.forEach((n, i) => {
          if ((projectTier(n) === 0) !== first) return; // sorted first, so i counts them too
          if (i < MAX_PROJECT_FILES) add(dir, n);
          else projectOver.push(`${dir}/${n}`);
        });
      }
    };
    pass(true);
    pass(false);
  }
  // All files first: a value is judged once, on every place it appears (a setting in one file,
  // a password in another).
  const hits = new Map<string, { kind: Kind; from?: Kind[]; file: FileResult }>();
  const skip = (path: string, skipped: FileResult['skipped']): undefined => {
    report.skippedFiles++;
    report.read.push({ path, skipped, added: 0, known: 0, onSight: 0, weak: 0 });
  };
  // Each once, and not if the same file is read under another path (a learn path, another project).
  const over = new Set<string>();
  for (const path of projectOver) {
    const real = io.real?.(path) ?? path;
    if (over.has(real) || paths.has(real) || credFiles.has(real)) continue;
    over.add(real);
    skip(path, 'project');
  }
  const inContext = new Set<string>();
  /** The file's text and its result row, or undefined (counted as skipped). */
  const open = (path: string): { text: string; file: FileResult } | undefined => {
    if (report.files >= MAX_FILES) return skip(path, 'limit');
    const size = io.size(path);
    if (size === undefined) return skip(path, 'unreadable');
    if (size > MAX_BYTES) return skip(path, 'big');
    let buf: Buffer;
    try {
      buf = io.read(path);
    } catch {
      return skip(path, 'unreadable');
    }
    if (buf.subarray(0, 8192).includes(0)) return skip(path, 'binary'); // the encrypted vault, images
    report.files++;
    const file: FileResult = { path, added: 0, known: 0, onSight: 0, weak: 0 };
    report.read.push(file);
    return { text: buf.toString('utf8'), file };
  };
  for (const { path, values, project } of credFiles.values()) {
    const f = open(path);
    if (!f) continue;
    if (!project) report.credentials!++;
    // The format names these as secrets: in context by definition.
    for (const v of values(f.text)) {
      // Not through the detector, so allow is checked here: a value let go would come back on each scan.
      if (!v || detector.allows(v)) continue;
      inContext.add(v);
      if (!hits.has(v)) hits.set(v, { kind: 'SECRET', file: f.file });
    }
  }
  for (const path of paths.values()) {
    // The scan's time is up: not read either.
    if (expired()) {
      skip(path, 'slow');
      continue;
    }
    const f = open(path);
    if (!f) continue;
    const { text, file } = f;
    let secrets = false;
    let found;
    try {
      found = detector.detect(text);
    } catch (err) {
      if (!(err instanceof DetectTimeout)) throw err;
      // Read but not judged: shown as skipped, its values left to be found when they come up.
      file.skipped = 'slow';
      report.files--;
      report.skippedFiles++;
      continue;
    }
    for (const hit of found) {
      if (!LEARNABLE.has(hit.kind)) continue;
      secrets ||= hit.kind === 'SECRET';
      if (!hits.has(hit.value)) hits.set(hit.value, { kind: hit.kind, ...(hit.kinds && { from: hitKinds(hit) }), file });
    }
    if (secrets) for (const v of secretValues(text)) inContext.add(v);
  }
  const entries: NewEntry[] = [];
  for (const [value, { kind, from, file }] of hits) {
    // Of a kind the user left unprotected (config "skipKinds"): it goes out as written all the same,
    // so it is neither remembered nor counted.
    if (!detector.protects(from ?? kind, value)) continue;
    const outcome = known(value)
      ? 'known'
      : onSight(detector, value)
        ? 'onSight'
        : !strongEnough(value, kind) || (kind === 'SECRET' && (!inContext.has(value) || keyExample(value)))
          ? 'weak'
          : 'added';
    file[outcome]++;
    if (outcome !== 'added') report[outcome]++;
    else {
      entries.push({ value, kind, basis: 'learned', ...(from && { from }) });
      report.added[kind] = (report.added[kind] ?? 0) + 1;
    }
  }
  return { entries, report };
}

/** Whether detection finds the value whole on sight; cut by the time limit, not (so it is remembered, the safe side). */
function onSight(detector: Detector, value: string): boolean {
  try {
    // As a kind still protected (config "skipKinds"): one left out would not catch it.
    return detector.detect(value).some((h) => h.value === value && detector.protects(hitKinds(h), value));
  } catch (err) {
    if (!(err instanceof DetectTimeout)) throw err;
    return false;
  }
}

/** One log line: counts only (the log is a file other tools, Claude included, read). */
export function describeLearning(r: LearnReport): string {
  const added = Object.entries(r.added).map(([k, n]) => `${k}+${n}`).join(' ') || '새로 가져온 값 없음';
  const skipped = [r.known && `이미 기억함 ${r.known}개`, r.onSight && `나올 때 어차피 잡힘 ${r.onSight}개`, r.weak && `너무 약함 ${r.weak}개`].filter(Boolean).join(', ');
  const files = `${r.projects !== undefined ? `프로젝트 ${r.projects}개, ` : ''}${r.credentials !== undefined ? `자격증명 파일 ${r.credentials}개, ` : ''}파일 ${r.files}개${r.missing.length ? `, 맞는 파일 없는 패턴 ${r.missing.length}개` : ''}${r.skippedFiles ? `, 건너뛴 파일 ${r.skippedFiles}개` : ''}${r.samples ? `, 예시라 읽지 않은 파일 ${r.samples}개` : ''}${r.truncated ? `, 항목 ${MAX_VISITS}개에서 멈춘 패턴 ${r.truncated}개(너무 넓음)` : ''}`;
  return `${files}: ${added}${skipped ? ` (가져오지 않음: ${skipped})` : ''}`;
}
