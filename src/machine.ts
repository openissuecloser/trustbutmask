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
import { hostname, homedir, userInfo } from 'node:os';
import type { Kind } from './detect.ts';

export interface MachineNames {
  hostname?: string;
  username?: string;
  home?: string;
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
  return out;
}

const telling = (v: string) => v.length >= MIN_LENGTH && /\p{L}/u.test(v) && !/\s/.test(v);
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
    const forms = [...new Set(names.flatMap((v) => (v ? [v, v.toLowerCase()] : [])))].filter((v) => telling(v) && !generic(v));
    if (forms.some(allowed)) for (const v of forms) held.add(v);
    else for (const v of forms) if (!values.has(v)) values.set(v, kind);
  };
  // The home folder's name is the login name almost always; when it differs (a renamed account,
  // another case), it is the one in every path. One name: allowing either holds back both.
  group('USERNAME', genericUser, names.username, names.home?.match(HOME_DIR)?.[1]);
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
  for (const v of held) values.delete(v);
  return { values: [...values].map(([value, kind]) => ({ value, kind })), held: [...held] };
}
