// Which Claude Code session a session id (stats.ts SessionHits) is, for the dashboard: its working
// folder and title, read from Claude Code's own transcript (<config dir>/projects/<folder>/<id>.jsonl).
// Nothing is stored: the stats keep the id only, so a folder or title that holds a confidential name
// never lands in the unencrypted stats file. A transcript gone (cleaned up, another profile) leaves
// the id alone on the page. A folder that is a git worktree has its .git file read too (one line
// naming the main checkout), so the page can list the session under its repository. A session of the
// Claude desktop app's Cowork is named from the file the app keeps for it instead (readCoworkInfo).

import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

export interface SessionInfo {
  cwd?: string;
  title?: string;
  /**
   * With cwd a git worktree (its .git a file naming <root>/.git/worktrees/<name>): the main
   * checkout's folder and the worktree's name, so the page lists the session under the repository.
   */
  root?: string;
  worktree?: string;
}

const HEAD = 64 * 1024; // the first lines carry cwd
const TAIL = 256 * 1024; // titles are appended as the conversation goes: the last one is near the end
const LIST_MS = 30_000; // the transcripts are indexed again after this, when one is missing
const REREAD_MS = 15_000; // a transcript found is checked for changes at most this often
const CACHE_MAX = 1000;

const STRING = String.raw`("(?:[^"\\]|\\.)*")`;
const CWD = new RegExp(String.raw`"cwd":${STRING}`);
// A title the user gave (/rename) wins over the one Claude Code generated.
const CUSTOM = new RegExp(String.raw`"customTitle":${STRING}`, 'g');
const AI = new RegExp(String.raw`"aiTitle":${STRING}`, 'g');

function readAt(fd: number, start: number, length: number): string {
  const buf = Buffer.alloc(length);
  const n = readSync(fd, buf, 0, length, start);
  return buf.subarray(0, n).toString('utf8');
}

const unquote = (s: string | undefined): string | undefined => {
  if (s === undefined) return undefined;
  try {
    const v = JSON.parse(s);
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
};

/** `gitdir: <root>/.git/worktrees/<name>` (git worktree add writes it into the worktree's .git file). */
const GITDIR = /^gitdir: (.+)[\\/]\.git[\\/]worktrees[\\/]([^\\/\r\n]+)\s*$/;
const GIT_FILE_MAX = 4096; // a .git file is one line: anything longer is not one

/**
 * The main checkout and the worktree's name when cwd is a linked worktree; nothing otherwise (a plain
 * checkout, no git, unreadable). The path git writes is relative to cwd with worktree.useRelativePaths.
 * A worktree already removed (the usual end of a task) has no .git left to read: one where Claude Code
 * puts them (<root>/.claude/worktrees/<name>) is still put under its repository by the path alone.
 */
export function worktreeOf(cwd: string): { root: string; worktree: string } | undefined {
  try {
    const path = join(cwd, '.git');
    const st = statSync(path);
    if (!st.isFile() || st.size > GIT_FILE_MAX) return undefined;
    const m = GITDIR.exec(readFileSync(path, 'utf8'));
    return m ? { root: isAbsolute(m[1]) ? m[1] : resolve(cwd, m[1]), worktree: m[2] } : undefined;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? goneWorktree(cwd) : undefined;
  }
}

/** <root>/.claude/worktrees/<name> with nothing there any more. */
function goneWorktree(cwd: string): { root: string; worktree: string } | undefined {
  const parent = dirname(cwd);
  if (basename(parent) !== 'worktrees' || basename(dirname(parent)) !== '.claude') return undefined;
  try {
    statSync(cwd);
    return undefined; // still there, just not a worktree
  } catch {
    return { root: dirname(dirname(parent)), worktree: basename(cwd) };
  }
}

const lastOf = (re: RegExp, text: string): string | undefined => {
  let found: string | undefined;
  for (const m of text.matchAll(re)) found = m[1];
  return found;
};

/** cwd and title from a transcript file; undefined when it cannot be read. */
export function readSessionInfo(path: string): SessionInfo | undefined {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return undefined;
  }
  try {
    const size = fstatSync(fd).size;
    const head = readAt(fd, 0, Math.min(HEAD, size));
    const tail = size > HEAD ? readAt(fd, Math.max(HEAD, size - TAIL), Math.min(TAIL, size - HEAD)) : '';
    const info: SessionInfo = {};
    // The tail too: a first line longer than HEAD (a long pasted message) holds none in the head.
    const cwd = unquote(CWD.exec(head)?.[1]) ?? unquote(CWD.exec(tail)?.[1]);
    if (cwd) {
      info.cwd = cwd;
      const wt = worktreeOf(cwd);
      if (wt) Object.assign(info, wt);
    }
    // A piece cut at the tail's start may be half a line: only whole strings match the patterns.
    const title = unquote(lastOf(CUSTOM, tail) ?? lastOf(CUSTOM, head)) ?? unquote(lastOf(AI, tail) ?? lastOf(AI, head));
    if (title) info.title = title;
    return info;
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

const COWORK_MAX = 4 * 1024 * 1024; // a session file is tens of KB (the system prompt): far more is not one
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The parsed session file of the Claude desktop app's Cowork, undefined when it cannot be read. */
function readCowork(path: string): Record<string, unknown> | undefined {
  try {
    // A regular file only: a FIFO or a device (by a link) would never end and hold the proxy up.
    const st = statSync(path);
    if (!st.isFile() || st.size > COWORK_MAX) return undefined;
    const v: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Folder and title of a Cowork session, from the file the app keeps for it
 * (<root>/<account>/<org>/local_<app's id>.json): Claude Code's own transcript there has neither (its
 * cwd is a placeholder folder, the app makes the title itself). The folder is the first the user chose
 * for the session; with none, root, so such sessions stand together under the app's folder instead of
 * among the ones whose transcript is gone.
 */
export function readCoworkInfo(path: string, root: string): SessionInfo | undefined {
  const j = readCowork(path);
  if (!j) return undefined;
  const folders = Array.isArray(j.userSelectedFolders) ? j.userSelectedFolders : [];
  const folder = folders.find((f): f is string => typeof f === 'string' && f.trim() !== '');
  const info: SessionInfo = { cwd: folder ?? root };
  if (folder) {
    const wt = worktreeOf(folder);
    if (wt) Object.assign(info, wt);
  }
  if (typeof j.title === 'string' && j.title.trim()) info.title = j.title.trim();
  return info;
}

/** The Claude Code session id a Cowork session file names (lower case), or undefined. */
function coworkSessionId(path: string): string | undefined {
  const id = readCowork(path)?.cliSessionId;
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : undefined;
}

/** <root>/<account>/<org>/local_*.json; whatever cannot be listed is left out. */
function coworkFiles(root: string): string[] {
  const dirs = (dir: string): string[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
    } catch {
      return [];
    }
  };
  const out: string[] = [];
  for (const org of dirs(root).flatMap(dirs)) {
    try {
      for (const n of readdirSync(org)) if (n.startsWith('local_') && n.endsWith('.json')) out.push(join(org, n));
    } catch {
      // removed meanwhile
    }
  }
  return out;
}

/** Where a session's info is read from, and how. */
interface Source {
  path: string;
  read: (path: string) => SessionInfo | undefined;
}

/**
 * A lookup over the config folders configDirs gives (each holding projects/), and over the Claude
 * desktop app's Cowork session folders coworkRoots gives (<root>/<account>/<org>/local_*.json):
 * session id → info, cached by the file's size and time so a page refresh reads nothing new. The
 * files are indexed at most every LIST_MS, and only when an id is not found (a new session, one
 * removed); a Cowork file is parsed for its session id only when it changed since the last index.
 * now: tests.
 */
export function sessionFinder(
  configDirs: () => string[],
  now: () => number = Date.now,
  coworkRoots: () => string[] = () => [],
): (id: string) => SessionInfo | undefined {
  const cache = new Map<string, Source & { stamp: string; info: SessionInfo; at: number }>();
  let index: { at: number; sources: Map<string, Source> } | undefined;
  let coworkIds = new Map<string, { stamp: string; id: string | undefined }>();

  const reindex = (): Map<string, Source> => {
    if (index && now() - index.at < LIST_MS) return index.sources;
    const sources = new Map<string, Source>();
    for (const dir of new Set(configDirs())) {
      const projects = join(dir, 'projects');
      let folders: string[];
      try {
        folders = readdirSync(projects, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
      } catch {
        continue; // no such profile folder
      }
      for (const f of folders) {
        try {
          for (const n of readdirSync(join(projects, f))) {
            const id = n.endsWith('.jsonl') ? n.slice(0, -'.jsonl'.length).toLowerCase() : undefined;
            if (id && !sources.has(id)) sources.set(id, { path: join(projects, f, n), read: readSessionInfo });
          }
        } catch {
          // removed meanwhile
        }
      }
    }
    const seen = new Map<string, { stamp: string; id: string | undefined }>();
    for (const root of new Set(coworkRoots())) {
      const read = (path: string) => readCoworkInfo(path, root);
      for (const path of coworkFiles(root)) {
        const stamp = stampOf(path);
        if (!stamp) continue;
        const known = coworkIds.get(path);
        const id = known?.stamp === stamp ? known.id : coworkSessionId(path);
        seen.set(path, { stamp, id });
        if (id && !sources.has(id)) sources.set(id, { path, read });
      }
    }
    coworkIds = seen;
    index = { at: now(), sources };
    return sources;
  };

  const stampOf = (path: string): string | undefined => {
    try {
      const st = statSync(path);
      return `${st.size}:${st.mtimeMs}`;
    } catch {
      return undefined;
    }
  };

  return (id) => {
    const hit = cache.get(id);
    if (hit) {
      // A running session's transcript grows all the time: read again at most every REREAD_MS.
      if (now() - hit.at < REREAD_MS) return hit.info;
      const stamp = stampOf(hit.path);
      if (stamp === hit.stamp) {
        hit.at = now();
        return hit.info;
      }
      cache.delete(id);
      if (stamp) {
        const info = hit.read(hit.path) ?? hit.info;
        cache.set(id, { ...hit, stamp, info, at: now() });
        return info;
      }
      // moved or removed: look again
    }
    const source = reindex().get(id.toLowerCase());
    const stamp = source && stampOf(source.path);
    const info = source && stamp ? source.read(source.path) : undefined;
    if (!source || !stamp || !info) return undefined;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(id, { ...source, stamp, info, at: now() });
    return info;
  };
}
