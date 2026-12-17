// Where the vault key lives. The key is kept apart from vault.bin so the file alone reveals nothing:
//   macOS  Keychain (`security`), item trustbutmask/vault-key
//   Linux  Secret Service (`secret-tool`, GNOME Keyring / KWallet), service=trustbutmask account=vault-key
//          vault=<vault path>: one item per vault, because `secret-tool store` replaces a match
//   WSL    Secret Service if there is one, else Windows DPAPI through `powershell.exe` (interop):
//          vault.dpapi next to the vault holds the key encrypted to the Windows user, so a copy of
//          the folder (or of the distro disk) is useless outside that Windows account. Once the
//          file exists it is used.
//   file   vault.key next to the vault, mode 0600. Opt-in (TRUSTBUTMASK_VAULT=file) for machines without a
//          key store (servers): a copy of the folder decrypts the vault. Once it exists it is used.
// Never makes a new key while a vault exists (create=false), or when the store fails for any reason
// other than "no such item": that would orphan the vault. KeyStoreUnavailable means there is no store
// at all (tool missing, no Secret Service on the bus); any other error is a store that failed
// (locked, denied) and the caller must not carry on without it.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { t } from '../hooks/i18n.mjs';

const SERVICE = 'trustbutmask';
const ACCOUNT = 'vault-key';

/** timeout (ms): only where nobody waits on a prompt; a Keychain or keyring unlock may take a while. */
export type Exec = (cmd: string, args: string[], opts: { input?: string; timeout?: number }) => string;

const realExec: Exec = (cmd, args, { input, timeout }) =>
  execFileSync(cmd, args, { encoding: 'utf8', input, timeout, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });

/**
 * No key store on this machine (not installed, unsupported OS). Distinct from a store that failed.
 * missing: the tool to install for one ('secret-tool': Linux without libsecret-tools); absent when
 * installing a tool would not help (no Secret Service on the bus, unsupported OS, DPAPI unusable).
 */
export class KeyStoreUnavailable extends Error {
  missing?: 'secret-tool';
  constructor(message: string, missing?: 'secret-tool') {
    super(message);
    this.missing = missing;
  }
}

/** Why the vault runs memory-only though nobody asked for it (server.ts → health header, dashboard): the tool to install, or 'none' for no store at all. */
export type NoKeyStore = 'secret-tool' | 'none';
export const noKeyStoreOf = (err: KeyStoreUnavailable): NoKeyStore => err.missing ?? 'none';

/**
 * Where a systemd user service looks for commands when its unit sets no PATH (src/service.ts writes
 * none) and the login session imported none into the user manager (a start at boot under linger,
 * a server): the manager's default, without Nix, Linuxbrew or ~/.local/bin. A desktop session may
 * import more; checking only these errs toward saying too much.
 */
export const SERVICE_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

const onPath = (path: string, cmd: string) => path.split(':').filter(Boolean).some((d) => existsSync(join(d, cmd)));

/**
 * For install: the key store tool is plainly missing where the proxy will look, so it would run
 * memory-only, or not start with a vault already there (vaultExists). Only Linux outside WSL (WSL
 * falls back to DPAPI), only when nothing else is chosen (TRUSTBUTMASK_VAULT, a key file).
 * service: a service manager will run the proxy (SERVICE_PATH); else it runs from this shell (`path`).
 * shellOnly: this shell has it, the service would not. Touches no store: no key is made, no unlock
 * is asked. Having the tool is not having a keyring: that shows only when the proxy starts.
 */
export function keyToolGap(o: { vaultPath: string; mode?: string; service: boolean; path?: string; platform?: NodeJS.Platform; wsl?: boolean }): { shellOnly: boolean; vaultExists: boolean } | undefined {
  if ((o.platform ?? process.platform) !== 'linux' || o.mode === 'memory' || o.mode === 'file' || existsSync(keyFilePath(o.vaultPath))) return undefined;
  if (o.wsl ?? isWsl()) return undefined;
  const shell = onPath(o.path ?? process.env.PATH ?? '', 'secret-tool');
  if (o.service ? onPath(SERVICE_PATH, 'secret-tool') : shell) return undefined;
  return { shellOnly: o.service && shell, vaultExists: existsSync(o.vaultPath) };
}

export interface KeyOptions {
  vaultPath: string;
  /** false: the vault already exists, so a missing key is an error, not a reason to make one. */
  create: boolean;
  /** TRUSTBUTMASK_VAULT: 'file' selects the key file. */
  mode?: string;
  platform?: NodeJS.Platform;
  /** Linux under WSL (DPAPI fallback). Default: detected from the kernel release. */
  wsl?: boolean;
  exec?: Exec;
}

export interface Key {
  key: Buffer;
  /** Human-readable location, for messages. */
  where: string;
  file: boolean;
}

export const keyFilePath = (vaultPath: string): string => join(dirname(vaultPath), 'vault.key');
export const dpapiFilePath = (vaultPath: string): string => join(dirname(vaultPath), 'vault.dpapi');

/**
 * WSL 1 and 2 put "microsoft" in the kernel release, unless a custom kernel is set in .wslconfig; the
 * interop handler is there whenever interop is on (the only case where DPAPI can work anyway).
 */
export function isWsl(): boolean {
  if (existsSync('/proc/sys/fs/binfmt_misc/WSLInterop') || existsSync('/proc/sys/fs/binfmt_misc/WSLInterop-late')) return true;
  try {
    return /microsoft/i.test(readFileSync('/proc/sys/kernel/osrelease', 'utf8'));
  } catch {
    return false;
  }
}

/** TRUSTBUTMASK_VAULT: unset/empty, 'memory' or 'file'. Anything else throws (a typo must not pick a mode). */
export function checkVaultMode(v: string | undefined): 'memory' | 'file' | undefined {
  if (v === undefined || v === '') return undefined;
  if (v === 'memory' || v === 'file') return v;
  throw new Error(t('keystore.badMode', JSON.stringify(v)));
}

const secretAttrs = (vaultPath: string) => ['service', SERVICE, 'account', ACCOUNT, 'vault', resolve(vaultPath)];

/** Where the key is (or would be) kept, without touching it. */
export function keyLocation(o: Omit<KeyOptions, 'create' | 'exec'>): string {
  const file = keyFilePath(o.vaultPath);
  if (o.mode === 'file' || existsSync(file)) return t('keystore.place', 'file', file);
  const platform = o.platform ?? process.platform;
  if (platform === 'darwin') return t('keystore.place', 'keychain', `${SERVICE}/${ACCOUNT}`);
  if (platform === 'linux') {
    const attrs = secretAttrs(o.vaultPath).join(' ');
    if (!(o.wsl ?? isWsl())) return t('keystore.place', 'secret', attrs);
    const dp = dpapiFilePath(o.vaultPath);
    return existsSync(dp) ? t('keystore.place', 'dpapi', dp) : t('keystore.placeEither', attrs, dp);
  }
  return t('keystore.unsupported', platform);
}

function decode(text: string, where: string): Buffer {
  const key = Buffer.from(text.trim(), 'base64');
  if (key.length !== 32) throw new Error(t('keystore.notKey', where));
  return key;
}

const status = (err: unknown) => (err as { status?: number }).status;
const stderr = (err: unknown) => String((err as { stderr?: unknown }).stderr ?? '').trim();
const missingTool = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';
// WSL interop turned off: the kernel cannot run a Windows .exe.
const cannotRun = (err: unknown) => missingTool(err) || (err as NodeJS.ErrnoException).code === 'ENOEXEC';

function fileKey(path: string, create: boolean): Key {
  const where = t('keystore.place', 'file', path);
  if (existsSync(path)) return { key: decode(readFileSync(path, 'utf8'), where), where, file: true };
  if (!create) throw new Error(t('keystore.missing', where));
  const key = randomBytes(32);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // wx: never overwrite a key another process just wrote.
  writeFileSync(path, key.toString('base64'), { mode: 0o600, flag: 'wx' });
  return { key, where, file: true };
}

function keychain(create: boolean, exec: Exec): Key {
  const where = t('keystore.place', 'keychain', `${SERVICE}/${ACCOUNT}`);
  try {
    return { key: decode(exec('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {}), where), where, file: false };
  } catch (err) {
    if (missingTool(err)) throw new KeyStoreUnavailable(t('keystore.noSecurity'));
    // 44 = no such item. Anything else (locked, denied) must not make a new key.
    if (status(err) !== 44) throw new Error(t('keystore.toolFailed', 'security', stderr(err) || (err as Error).message));
  }
  if (!create) throw new Error(t('keystore.missing', where));
  const key = randomBytes(32);
  // The secret goes through stdin (`security -i` reads commands there), not argv: visible to other
  // users in ps. Base64 has no space or quote to escape. Read back, as -i may not fail loudly.
  exec('security', ['-i'], { input: `add-generic-password -s ${SERVICE} -a ${ACCOUNT} -w ${key.toString('base64')}\n` });
  let back: Buffer;
  try {
    back = decode(exec('security', ['find-generic-password', '-s', SERVICE, '-a', ACCOUNT, '-w'], {}), where);
  } catch (err) {
    throw new Error(t('keystore.readBack', where, stderr(err) || (err as Error).message));
  }
  if (!back.equals(key)) throw new Error(t('keystore.changed', where));
  return { key, where, file: false };
}

// No Secret Service to talk to (no session bus, as on WSL or a server; no keyring daemon). A locked
// or dismissed keyring is not this: it is a failure.
const NO_SERVICE = /D-?Bus|org\.freedesktop\.secrets|not provided by any \.service files|No such interface/i;

function secretTool(vaultPath: string, create: boolean, exec: Exec): Key {
  const attrs = secretAttrs(vaultPath);
  const where = t('keystore.place', 'secret', attrs.join(' '));
  const lookup = () => exec('secret-tool', ['lookup', ...attrs], {});
  try {
    // An empty secret is not ours: treat it like a damaged key, not a missing one.
    return { key: decode(lookup(), where), where, file: false };
  } catch (err) {
    if (missingTool(err)) throw new KeyStoreUnavailable(t('keystore.noSecretTool'), 'secret-tool');
    if (NO_SERVICE.test(stderr(err))) throw new KeyStoreUnavailable(t('keystore.noSecretService', stderr(err)));
    // lookup exits 1 silently when nothing matches; a broken store says why on stderr.
    if (status(err) !== 1 || stderr(err)) throw new Error(t('keystore.toolFailed', 'secret-tool', stderr(err) || (err as Error).message));
  }
  if (!create) throw new Error(t('keystore.missing', where));
  const key = randomBytes(32);
  // The secret goes through stdin, not argv (visible to other users in ps).
  exec('secret-tool', ['store', '--label=TrustButMask vault key', ...attrs], { input: key.toString('base64') });
  // store replaces a match, so another process may have stored its own key in between: use only
  // what the store now holds, and only if it is ours.
  let back: Buffer;
  try {
    back = decode(lookup(), where);
  } catch (err) {
    throw new Error(t('keystore.readBack', where, stderr(err) || (err as Error).message));
  }
  if (!back.equals(key)) throw new Error(t('keystore.changed', where));
  return { key, where, file: false };
}

// DPAPI via Windows PowerShell 5.1 (always present on Windows). The script goes as -EncodedCommand so
// no quoting crosses the interop boundary; the secret goes through stdin and stdout, never argv
// (visible in ps on both sides). The entropy ties the blob to this use: another program's DPAPI
// blob does not decrypt as ours, nor ours as theirs, without it.
// A systemd user service may not have the Windows PATH that an interactive shell gets: fall back
// to the default install path under the default drive mount.
const PS = ['powershell.exe', '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'];
const dpapiScript = (op: 'Protect' | 'Unprotect') =>
  "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
  "$e=[Text.Encoding]::UTF8.GetBytes('trustbutmask/vault-key');" +
  `$b=[Security.Cryptography.ProtectedData]::${op}([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()),$e,'CurrentUser');` +
  '[Console]::Out.Write([Convert]::ToBase64String($b))';
const psArgs = (op: 'Protect' | 'Unprotect') =>
  ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(dpapiScript(op), 'utf16le').toString('base64')];

// Interop can hang (no terminal under systemd); a cold PowerShell start takes seconds, not this.
const PS_TIMEOUT = 30_000;

function dpapi(path: string, create: boolean, exec: Exec): Key {
  const where = t('keystore.place', 'dpapi', path);
  const run = (op: 'Protect' | 'Unprotect', input: string): string => {
    for (const ps of PS) {
      try {
        return exec(ps, psArgs(op), { input, timeout: PS_TIMEOUT });
      } catch (err) {
        if (cannotRun(err)) continue;
        const why = (err as NodeJS.ErrnoException).code === 'ETIMEDOUT' ? t('keystore.psTimeout', PS_TIMEOUT / 1000) : stderr(err) || (err as Error).message;
        throw new Error(t('keystore.dpapiFailed', op === 'Protect', why));
      }
    }
    throw new KeyStoreUnavailable(t('keystore.noPowershell'));
  };
  if (existsSync(path)) {
    try {
      return { key: decode(run('Unprotect', readFileSync(path, 'utf8')), where), where, file: false };
    } catch (err) {
      if (!create || err instanceof KeyStoreUnavailable) throw err;
      // No vault uses this key, but deleting a key on our own is not ours to do: say how to.
      throw new Error(t('keystore.deleteToRetry', (err as Error).message.replace(/\.+$/, ''), path));
    }
  }
  if (!create) throw new Error(t('keystore.missing', where));
  // Nothing to orphan yet: PowerShell blocked by policy (Constrained Language, -EncodedCommand
  // refused), interop broken or hung are all "no store here", not a store to unlock and retry.
  let key: Buffer, blob: string;
  try {
    key = randomBytes(32);
    blob = run('Protect', key.toString('base64')).trim();
    // Prove the round trip before keeping a blob nothing could open.
    if (!decode(run('Unprotect', blob), where).equals(key)) throw new Error(t('keystore.roundTrip'));
  } catch (err) {
    if (err instanceof KeyStoreUnavailable) throw err;
    throw new KeyStoreUnavailable(t('keystore.noDpapi', (err as Error).message));
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  // Whole file or none: write a temp file, then link it in (EEXIST if another process won).
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, blob, { mode: 0o600 });
  try {
    linkSync(tmp, path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(t('keystore.raced', where));
    throw err;
  } finally {
    unlinkSync(tmp);
  }
  return { key, where, file: false };
}

function linuxKey(o: KeyOptions, exec: Exec): Key {
  const wsl = o.wsl ?? isWsl();
  const dp = dpapiFilePath(o.vaultPath);
  if (wsl && existsSync(dp)) return dpapi(dp, o.create, exec);
  try {
    return secretTool(o.vaultPath, o.create, exec);
  } catch (err) {
    // Only "no Secret Service at all" falls back; a locked keyring or a missing item does not.
    if (wsl && err instanceof KeyStoreUnavailable) return dpapi(dp, o.create, exec);
    throw err;
  }
}

/**
 * For `install.mjs uninstall --purge`: takes the vault key out of the OS key store (Keychain, Secret
 * Service). Key files (vault.key, vault.dpapi) are files next to the vault; the caller removes those
 * with the rest. Every item of ours goes, not only this vault's: the Keychain item is one for all
 * vaults anyway, and a Secret Service item stored for an earlier vault path would be left behind.
 * Returns where it removed a key, undefined when there was none or no store to ask. A store that
 * fails (locked, denied) throws: the caller says the key is still there.
 */
export function deleteKey(o: { platform?: NodeJS.Platform; exec?: Exec }): string | undefined {
  const platform = o.platform ?? process.platform;
  const exec = o.exec ?? realExec;
  if (platform === 'darwin') {
    let removed = false;
    // One item each call; a second one left by hand would stay without the loop. 44 = no such item.
    for (let i = 0; i < 10; i++) {
      try {
        exec('security', ['delete-generic-password', '-s', SERVICE, '-a', ACCOUNT], {});
        removed = true;
      } catch (err) {
        if (missingTool(err)) return undefined;
        if (status(err) === 44) break;
        throw new Error(t('keystore.toolFailed', 'security', stderr(err) || (err as Error).message));
      }
    }
    return removed ? t('keystore.place', 'keychain', `${SERVICE}/${ACCOUNT}`) : undefined;
  }
  if (platform === 'linux') {
    const attrs = ['service', SERVICE, 'account', ACCOUNT];
    try {
      // lookup first: clear exits 0 whether or not anything matched.
      exec('secret-tool', ['lookup', ...attrs], {});
    } catch (err) {
      if (missingTool(err) || NO_SERVICE.test(stderr(err))) return undefined;
      if (status(err) === 1 && !stderr(err)) return undefined;
      throw new Error(t('keystore.toolFailed', 'secret-tool', stderr(err) || (err as Error).message));
    }
    try {
      exec('secret-tool', ['clear', ...attrs], {});
    } catch (err) {
      throw new Error(t('keystore.toolFailed', 'secret-tool', stderr(err) || (err as Error).message));
    }
    return t('keystore.place', 'secret', attrs.join(' '));
  }
  return undefined;
}

export function openKey(o: KeyOptions): Key {
  const file = keyFilePath(o.vaultPath);
  if (o.mode === 'file' || existsSync(file)) return fileKey(file, o.create);
  const platform = o.platform ?? process.platform;
  const exec = o.exec ?? realExec;
  if (platform === 'darwin') return keychain(o.create, exec);
  if (platform === 'linux') return linuxKey(o, exec);
  throw new KeyStoreUnavailable(t('keystore.noStore', platform));
}
