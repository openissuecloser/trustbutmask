// This computer's own name and the login name: they ride along in nearly every request (the
// working directory, file paths, shell prompts, tool output), and often carry a real name
// ("jdoe", "Jane-Doe-MacBook-Pro") or a company asset tag. Known ahead at startup, so a home path
// is masked the first time it is sent, not only after something detects it.
//
// A known value is masked wherever it occurs; these two kinds not when a longer word goes on after
// them (vault.ts BOUNDED_KINDS), so "mark" leaves "markdown" alone ("bookmark" is masked, and
// restored). Even so a short or generic name ("user", "admin", "MacBook-Pro") would mask ordinary
// words: those are left out. They identify no one anyway. To keep a name from being masked, put
// it in "allow" (no setting of its own).
//
// The name in git's config (user.name, the global one) goes with them: the one person's name nearly every
// project shows (commit authors, LICENSE, package.json), which no rule can find. A name of more
// than one word, or not in ASCII ("홍길동"), is a NAME; one ASCII word is an account name
// ("jdoe", "octocat"), a USERNAME, so it is not masked inside a longer word either.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { hostname, homedir, userInfo } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import type { Kind } from './detect.ts';
import { isWsl } from './keystore.ts';

export interface MachineNames {
  hostname?: string;
  username?: string;
  home?: string;
  /** WSL: the Windows user folders (C:\\Users\\<name>), each as written. */
  windows?: string[];
  /** user.name in git's global config files, each as written. */
  git?: string[];
}

/** Shorter than this is too likely an ordinary word or abbreviation. */
export const MIN_LENGTH = 4;

// Default accounts and image/CI/VM/distribution names: shared by many, so they tell nothing.
const GENERIC_USERS = new Set([
  'user', 'users', 'admin', 'administrator', 'root', 'guest', 'default', 'owner', 'public', 'shared',
  'ubuntu', 'debian', 'centos', 'fedora', 'alpine', 'archlinux', 'opensuse', 'rocky', 'almalinux', 'ec2-user', 'azureuser', 'cloud-user', 'opc',
  'kali', 'nixos', 'manjaro', 'linuxmint', 'mint', 'pop-os', 'parrot', 'penguin', 'chronos', 'deck', 'steam', 'android', 'termux', 'wsl',
  'vagrant', 'docker', 'runner', 'node', 'jenkins', 'gitlab-runner', 'circleci', 'travis', 'buildkite', 'codespace', 'vscode', 'gitpod', 'coder',
  'test', 'tester', 'testuser', 'demo', 'developer', 'build', 'builder', 'deploy', 'ansible', 'service', 'nobody', 'daemon', 'local', 'home', 'work',
]);

// The names an OS or image gives a computer before anyone names it ("MacBook-Pro-2",
// "raspberrypi", ChromeOS Linux "penguin").
const GENERIC_HOST = new RegExp(
  '^(?:localhost|mac|macbook|macbook-?pro|macbook-?air|imac|imac-?pro|mac-?mini|mac-?studio|mac-?pro|' +
    'raspberrypi|linux|desktop|laptop|computer|server|workstation|host|steamdeck|chromebook|' +
    'buildkitsandbox|codespaces-\\w+|runnervm\\w*|fv-az\\w+)(?:-\\d+)?$',
  'i',
);

// Suffixes local name resolution adds: ".local" (Bonjour), and what home routers hand out.
const LOCAL_SUFFIX = /\.(?:local|lan|home|localdomain|home\.arpa|internal)$/i;
// A home folder (macOS, Linux); its last part is the account's folder name.
const HOME_DIR = /^\/(?:Users|home)\/([^/]+)\/*$/;

/** This computer, as the OS reports it (once, at startup). Each part is left out if it cannot be read. */
export function machineNames(): MachineNames {
  const out: MachineNames = {};
  try {
    out.hostname = hostname();
  } catch {}
  try {
    out.username = userInfo().username; // throws without a passwd entry (some containers)
  } catch {}
  try {
    out.home = homedir();
  } catch {}
  try {
    if (out.home) out.git = gitNames(out.home);
  } catch {}
  try {
    if (isWsl()) out.windows = windowsUsers();
  } catch {}
  return out;
}

/** Windows user folders kept at most: each is a value in every match regex. */
export const MAX_WINDOWS_USERS = 8;
// The folders Windows makes for itself in C:\Users (the "Default User" and "All Users" junctions are
// links, not folders, and left out anyway), TEMP included: the temporary profile Windows signs in
// with when a user's profile fails to load, which may stay behind ("temp" would be masked in nearly
// every sentence).
const WINDOWS_PROFILES = /^(?:public|default|default user|all users|defaultapppool|wdagutilityaccount|defaultuser\d+|temp(?:\.[\w.-]+)?)$/i;

/**
 * WSL: the user folders on the Windows side, C:\Users\<name>, read from where WSL mounts the C
 * drive. A path the Claude desktop app on Windows sends (C:\Users\<name>\…), and the Windows folders
 * WSL puts on PATH (/mnt/c/Users/<name>/AppData/…), carry that name, which is often not the WSL
 * login name. The folder name, not the Windows login: a Microsoft account's folder is named apart
 * from its login, and paths carry the folder. Every user's folder, not only this one's: telling
 * which is ours would take interop (a Windows program run from WSL), which a service may not have.
 * Read from the folder, no Windows program run; sorted, at most MAX_WINDOWS_USERS, default
 * accounts ("Administrator") left out first so they take no place.
 */
export function windowsUsers(mounts = readMounts()): string[] {
  return userFolders(mounts)
    .filter((n) => !GENERIC_USERS.has(n.toLowerCase()))
    .slice(0, MAX_WINDOWS_USERS);
}

/**
 * WSL: the Windows users' folders as paths (/mnt/c/Users/<name>), "Administrator" included: where
 * the Claude desktop app on Windows keeps its files. Which one is this user's would take interop.
 * At most MAX_WINDOWS_USERS: the dashboard lists folders under each through the slow C drive mount.
 */
export function windowsHomes(mounts = readMounts()): string[] {
  const drive = cDrive(mounts);
  return userFolders(mounts)
    .slice(0, MAX_WINDOWS_USERS)
    .map((n) => join(drive, 'Users', n));
}

/** The folder names in C:\Users but the ones Windows makes, sorted; none when it cannot be read. */
function userFolders(mounts: string): string[] {
  try {
    return readdirSync(join(cDrive(mounts), 'Users'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !WINDOWS_PROFILES.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

export function readMounts(): string {
  try {
    return readFileSync('/proc/mounts', 'utf8');
  } catch {
    return '';
  }
}

/**
 * Where WSL mounts the C drive: /mnt/c unless /etc/wsl.conf moves the root. /proc/mounts writes
 * the drive as its source ("C:\134", the backslash escaped) or in the options ("path=C:\134" or
 * "path=C:\"), and escapes a space in the mount point as \040.
 */
export function cDrive(mounts: string): string {
  for (const line of mounts.split('\n')) {
    const [source, at, , options = ''] = line.split(' ');
    if (!at) continue;
    if (/^C:(?:\\134)?$/i.test(source) || /(?:^|[,;])path=C:(?:\\134|\\)?(?:[,;]|$)/i.test(options)) return at.replace(/\\040/g, ' ');
  }
  return '/mnt/c';
}

/** Git config files read at most (global ones and their includes). */
const MAX_GIT_FILES = 400;
/** Names kept at most, and their length: each is a value in every match regex, the short ones bounded. */
export const MAX_GIT_NAMES = 8;
export const MAX_NAME_LENGTH = 100;

/**
 * A config file to read: undefined when missing, unreadable, too big for a config, or not a
 * regular file. A FIFO would block the read forever (the proxy never starts) and /dev/zero would
 * fill memory; both have size 0.
 */
function readSmall(path: string): string | undefined {
  try {
    const st = statSync(path);
    if (!st.isFile() || st.size > 256 * 1024) return undefined;
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * user.name in git's global config, read from the files (no git process: a service has a short
 * PATH, and macOS without developer tools would offer to install them): the XDG file, then
 * ~/.gitconfig, or GIT_CONFIG_GLOBAL alone when set, with their include and includeIf paths
 * whatever the condition (a work identity behind includeIf "gitdir:~/work/" is the user's). The
 * last name of each file, as git uses the last; at most MAX_GIT_NAMES.
 *
 * Not a project's .git/config, though many set a name per repository: a repository is not the
 * user's to trust (a .git folder comes in archives and shared folders), and no shape test told
 * a name from a phrase it could name ("Pull Request", "Test User", "한국어"), which would then be
 * masked everywhere, inside longer words too, and remembered.
 */
export function gitNames(
  home: string,
  env: Record<string, string | undefined> = process.env,
  read: (path: string) => string | undefined = readSmall,
): string[] {
  const names = new Set<string>();
  const seen = new Set<string>();
  const visit = (path: string, depth: number) => {
    if (depth > 5 || seen.size >= MAX_GIT_FILES || names.size >= MAX_GIT_NAMES || seen.has(path)) return;
    seen.add(path);
    const text = read(path);
    if (text === undefined) return;
    const parsed = parseGitConfig(text);
    const last = parsed.names.at(-1);
    if (last !== undefined && last.length <= MAX_NAME_LENGTH) names.add(last);
    for (const p of parsed.includes) {
      const full = p.startsWith('~/') ? join(home, p.slice(2)) : isAbsolute(p) ? p : join(dirname(path), p);
      visit(full, depth + 1);
    }
  };
  if (env.GIT_CONFIG_GLOBAL) visit(env.GIT_CONFIG_GLOBAL, 0);
  else {
    visit(join(env.XDG_CONFIG_HOME || join(home, '.config'), 'git', 'config'), 0);
    visit(join(home, '.gitconfig'), 0);
  }
  return [...names];
}

/** The user.name values and include paths of one git config file (sections and keys in any case). */
function parseGitConfig(text: string): { names: string[]; includes: string[] } {
  const names: string[] = [];
  const includes: string[] = [];
  let section = '';
  // A backslash at the end of a line continues the value on the next.
  for (let line of text.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    const head = /^\s*\[\s*([A-Za-z0-9.-]+)(\s+"(?:[^"\\]|\\.)*")?\s*\]/.exec(line);
    if (head) {
      // [user "x"] is another section than [user]; includeIf has its condition there.
      section = head[1].toLowerCase() + (head[2] ? ' "' : '');
      line = line.slice(head[0].length); // a key may follow on the same line
    }
    const kv = /^\s*([A-Za-z][A-Za-z0-9-]*)\s*=(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const want = section === 'user' && key === 'name' ? names : (section === 'include' || section === 'includeif "') && key === 'path' ? includes : null;
    if (!want) continue;
    // Quotes join, backslash escapes, # or ; outside quotes starts a comment.
    let value = '';
    let quoted = false;
    const raw = kv[2];
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (c === '"') quoted = !quoted;
      else if (c === '\\' && i + 1 < raw.length) {
        const n = raw[++i];
        value += n === 'n' ? '\n' : n === 't' ? '\t' : n === 'b' ? '' : n;
      } else if ((c === '#' || c === ';') && !quoted) break;
      else value += !quoted && /\s/.test(c) ? ' ' : c; // git reads a tab outside quotes as a space
    }
    value = value.trim();
    if (value) want.push(value);
  }
  return { names, includes };
}

const telling = (v: string) => v.length >= MIN_LENGTH && /\p{L}/u.test(v) && !/\s/.test(v);
// What git's docs and templates put in user.name, names that are no one in particular, and the
// tools and services a shared or automation identity is named after: as a one-word account name
// "GitHub" or "Claude" would mask github.com and Claude Code itself.
const GENERIC_NAMES = new Set([
  'your name', 'your full name', 'full name', 'first last', 'firstname lastname', 'first name last name', 'name surname', 'john doe', 'jane doe', 'user name', 'unknown', 'anonymous',
  'your name here', 'firstname surname', 'first name', 'last name', 'github action', 'github actions', 'gitlab ci', 'claude code', 'build bot', 'release bot', 'ci bot', 'test user',
  // Korean role words, and 홍길동, the name Korean forms and docs put as an example.
  '관리자', '사용자', '개발자', '작성자', '운영자', '테스트', '익명', '홍길동', // i18n-ignore
]);
const TOOL_NAMES = new Set(['claude', 'anthropic', 'github', 'gitlab', 'bitbucket', 'gitea', 'codeberg', 'codex', 'copilot', 'cursor', 'openai', 'chatgpt', 'gemini', 'gpt', 'aider', 'renovate', 'dependabot', 'snyk', 'git', 'bot', 'automation', 'system', 'unknown', 'anonymous', 'nobody']);
// A word a tool or format is called, not an account: an account-shaped name made of one ("claude-code",
// "node.js", "utf-8", "x86_64", "README.md") is a token found in ordinary text.
const TOKEN_PARTS = new Set(['js', 'ts', 'md', 'json', 'txt', 'py', 'sh', 'node', 'npm', 'utf', 'ascii', 'x86', 'x64', 'arm64', 'amd64', 'e', 'mail', 'pre', 'post', 'commit', 'readme', 'web', 'flow', 'actions', 'code', 'macos', 'ios', 'linux', 'windows', 'javascript', 'typescript', 'python']);
// Words a shared or role identity is made of ("Admin User", "Deploy Bot", "The Team", "Claude Opus").
const ROLE_WORDS = new Set(['admin', 'user', 'users', 'bot', 'team', 'account', 'example', 'demo', 'default', 'deploy', 'name', 'username', 'reply', 'no', 'noreply', 'the', 'my', 'your', 'super', 'test', 'opus', 'sonnet', 'haiku', 'fable', 'service', 'support', 'staff', 'ops', 'dev', 'devops', 'release', 'build', 'ci', 'agent', 'manager', 'qa', 'server', 'cli', 'platform', 'data', 'infra', 'sre', 'security']);
/**
 * A name made only of tool, format and role words, with numbers ("claude-code", "node-18",
 * "claude-opus-4", "Admin User", "User 1", "Claude Sonnet 4.5"): no one's. Default account names
 * (GENERIC_USERS) count only beside one of those, as some are people's names too ("Travis
 * Jenkins", "rocky.mint"), and a number alone beside a name is a handle ("jules_42").
 */
const madeOfTokens = (parts: string[], spaced = false) => {
  const strong = (p: string) => ROLE_WORDS.has(p) || TOKEN_PARTS.has(p) || TOOL_NAMES.has(p);
  const number = (p: string) => /^\d+(?:\.\d+)*$/.test(p);
  if (!parts.some((p) => !number(p)) || !parts.every((p) => strong(p) || number(p) || GENERIC_USERS.has(p))) return false;
  // A spaced name of a default account name and a number ("Guest 1") is a role too: as a NAME it has
  // no bound and would mask "Guest 12". Joined ("mint_7") it is a USERNAME, bounded, and a handle.
  return parts.some(strong) || (spaced && parts.some(number));
};
const tokenName = (v: string) => madeOfTokens(v.toLowerCase().split(/[-._]/).filter((p) => p !== ''));
// A Korean one ends in a team or role word ("보안팀", "QA팀", "배포봇", "관리자 2호"), or is
// 계정 after a role word ("관리자 계정": 계정 alone ends the name 이계정). Called on names of at most
// MAX_NAME_LENGTH characters (the runs before the ending are not linear on long text).
// Spaced, only after a role word ("서버 관리자"): "김철수 보안팀" is a person with a team after the name.
const KO_ROLE = new RegExp(
  '^(?:관리자|사용자|개발자|작성자|운영자|테스트|익명|개발|운영|관리|claude)?[\\s\\d]*계정[\\s\\d]*$' + // i18n-ignore
    '|^[가-힣A-Za-z\\d]*(?:팀|봇|관리자|담당자|사용자|개발자|작성자|운영자|테스터|테스트|익명)[\\s\\d호]*$' + // i18n-ignore
    '|^(?:서버|보안|데이터|운영|개발|관리|시스템|빌드|배포|인사|테스트|qa|ci|claude)\\s[\\s\\d]*(?:팀|봇|관리자|담당자|사용자|개발자|운영자|계정)[\\s\\d호]*$', // i18n-ignore
  'i',
);
const roleName = (v: string) => (v.length <= MAX_NAME_LENGTH && KO_ROLE.test(v)) || (/\s/.test(v) && madeOfTokens(v.toLowerCase().split(/\s+/), true));
const notName = (v: string) =>
  /[@<>/]|\[bot\]/i.test(v) || GENERIC_NAMES.has(v.toLowerCase().replace(/\s+/g, ' ')) || TOOL_NAMES.has(v.toLowerCase()) || TOKEN_PARTS.has(v.toLowerCase()) || roleName(v) || (!/\s/.test(v) && tokenName(v));
/** A git name of more than one word, or one not all ASCII: a person's name as written. */
const personName = (v: string) => /\p{L}/u.test(v) && !notName(v) && (/\s/.test(v) ? v.length >= MIN_LENGTH : v.length >= 3);
const genericUser = (v: string) => GENERIC_USERS.has(v.toLowerCase());
const genericHost = (v: string) => {
  const name = v.replace(LOCAL_SUFFIX, '');
  return GENERIC_HOST.test(name) || genericUser(name.replace(/-\d+$/, '')); // "ubuntu-2" too
};

export interface MachineValues {
  values: { value: string; kind: Kind }[];
  /** Every form of a name the allow list holds back: forgotten if remembered earlier. */
  held: string[];
}

/**
 * The values to know ahead. Each name gives a group of forms (the lowercase one too: shell
 * prompts and some tools print the name lowercased). allowed(v): the allow list; one form of a
 * group in it holds back the whole group, so allowing the name as seen anywhere turns it off.
 */
export function machineValues(names: MachineNames, allowed: (v: string) => boolean = () => false): MachineValues {
  const values = new Map<string, Kind>();
  const held = new Set<string>();
  const group = (kind: Kind, generic: (v: string) => boolean, ...names: (string | undefined)[]) => {
    const fits = kind === 'NAME' ? personName : (v: string) => telling(v) && !generic(v);
    // A person's name with a word of two letters or fewer has no lowercase form: "an le" is in "can learn".
    const lower = (v: string) => kind !== 'NAME' || v.split(/\s+/).every((w) => [...w].length > 2);
    const forms = [...new Set(names.flatMap((v) => (v ? (lower(v) ? [v, v.toLowerCase()] : [v]) : [])))].filter(fits);
    if (forms.some(allowed)) for (const v of forms) held.add(v);
    else for (const v of forms) if (!values.has(v)) values.set(v, kind);
  };
  // The home folder's name is the login name almost always; when it differs (a renamed account,
  // another case), it is the one in every path. One name: allowing either holds back both.
  group('USERNAME', genericUser, names.username, names.home?.match(HOME_DIR)?.[1]);
  // WSL: each Windows user folder its own group, as the folders may be other people's. A local
  // account may be named with spaces ("Jane Doe") or in Hangul ("김철수", common in Korea), its
  // folder too: a person's name, by the same rule as a git name (from three letters).
  for (const v of names.windows ?? []) {
    if (v.length > MAX_NAME_LENGTH) continue;
    if (/^[\x21-\x7e]+$/.test(v)) group('USERNAME', genericUser, v);
    else group('NAME', () => false, v);
  }
  const host = names.hostname?.replace(/\.$/, '');
  if (host) {
    const bare = host.replace(LOCAL_SUFFIX, '');
    // The full name as written (".local" included), the name without it, and the first label of a
    // longer name, which most prompts print ("jdoe-mbp.corp.example.com" → "jdoe-mbp"); only one
    // with a digit or hyphen, as "mail" of "mail.corp.example.com" is a word. The company domain
    // itself is the "domains" setting's to mask.
    const first = /^[\d.]+$/.test(bare) ? undefined : bare.split('.')[0];
    group('HOSTNAME', genericHost, host, bare, first !== bare && first && /[\d-]/.test(first) ? first : undefined);
  }
  // Each git name its own group: allowing one leaves the others. One ASCII word is an account name.
  // One plain word is often a first name or an English word ("Will", "Mark"), masked with its
  // lowercase form in every sentence: only one shaped like an account name (a digit, ".", "_",
  // "-" or a capital inside: "jdoe42", "j.doe", "octoCat") is taken.
  for (const name of names.git ?? []) {
    const v = name.trim();
    if (v.length > MAX_NAME_LENGTH) continue;
    if (/^[\x21-\x7e]+$/.test(v)) {
      if (/[\d._-]|[a-z][A-Z]/.test(v)) group('USERNAME', (w) => genericUser(w) || notName(w), v);
    } else group('NAME', () => false, v);
  }
  for (const v of held) values.delete(v);
  return { values: [...values].map(([value, kind]) => ({ value, kind })), held: [...held] };
}
