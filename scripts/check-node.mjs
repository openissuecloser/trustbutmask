// Stops with a plain message on a Node that cannot run the .ts sources correctly, before any of
// them load: older Node fails on the .ts extension, and Node 22 on regex modifiers in
// src/detect.ts, both with errors that do not say "update Node". Worse, the V8 in Node 23,
// 24.0-24.11 and 25.0-25.3 parses modifiers but partly drops the flag when the group holds an
// alternation ((?i:name|url) does not match "NAME", nor (?i:pub(?:lic)?) "PUBLIC"), so detection
// rules silently miss values there. A Node past that floor whose V8 still has the rest of the modifier
// bug (fixed in 26.14.0, regexModifiersFixed) gets a warning only: the built-in rules avoid it.
// Plain JS on purpose (no .ts, no modern syntax).
// Run as `node scripts/check-node.mjs` (npm pre-scripts) or import checkNode().
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { report, runRecords, shellArg, tilde } from './term.mjs';

export const MIN_NODE = [24, 12];

/** True for a version string (with or without a leading v) below 24.12, or 25.0-25.3 (same V8 bug). */
export function tooOld(version) {
  const [major, minor] = String(version).replace(/^v/, '').split('.').map(Number);
  if (major === 25) return minor < 4;
  return major < MIN_NODE[0] || (major === MIN_NODE[0] && minor < MIN_NODE[1]);
}

/** True when this Node's regex engine applies a modifier across an alternation (built at run time: older Node cannot parse it). */
export function regexModifiersWork() {
  try {
    const t = (re, s) => new RegExp(re).test(s);
    return t('^(?i:name|url)$', 'NAME') && t('^(?i:name|url)$', 'URL') && t('^(?i:pub(?:lic|lishable)?)$', 'PUBLIC');
  } catch {
    return false;
  }
}

/**
 * False on a Node whose V8 has the modifier bug fixed in Node 26.14.0 (nodejs/node#66277, still in
 * the 24.12+ the floor lets through): a modifier group can get the wrong case, in a fresh process
 * for some shapes ((?i:x|[a]) misses "A"), and for any modifier group compiled once the process has
 * made enough regex code. The built-in rules keep "|" out of modifier groups, the shape seen to go
 * wrong in a long run (test/regex-modifiers.test.ts); a user's dictionary or allow regex is as
 * written (dictionary can miss a value; allow only exempts less), so install and the server warn (checkNode's warnModifiers). Not every script: Node 24 has
 * no fixed release yet, and a warning on every command would be read past.
 */
export function regexModifiersFixed() {
  try {
    const m = (re, flags, s) => {
      const r = new RegExp(re, flags).exec(s);
      return r ? r[0] : null;
    };
    return (
      m('(?i:x|[a])', '', 'A') === 'A' &&
      m('(?-i:x|[a])', 'i', 'A') === null &&
      m('(?i:[a]??)x', '', 'Ax') === 'Ax' &&
      // Over 20 KB of source, V8 compiles without regexp optimization: the path every modifier group
      // compiled later takes once a long-running process has made enough regex code.
      m(`x?(?i:a?)${'(?:)'.repeat(5118)}`, '', 'A') === 'A'
    );
  } catch {
    return false;
  }
}

/**
 * The Node install commands to show: only those of the version managers found here (nvm, fnm,
 * Homebrew), so nobody is handed a command they do not have. None found: an empty list, and the
 * message points at nodejs.org instead.
 */
export function nodeInstallCommands({ env = process.env, home = homedir() } = {}) {
  const onPath = (name) => String(env.PATH || '').split(delimiter).some((d) => d && existsSync(join(d, name)));
  const cmds = [];
  // nvm is a shell function, not a file on PATH.
  if (env.NVM_DIR || existsSync(join(home, '.nvm', 'nvm.sh'))) cmds.push('nvm install --lts');
  if (onPath('fnm')) cmds.push('fnm install --lts');
  if (onPath('brew')) cmds.push('brew install node');
  return cmds;
}

// Also lands in the service log (src/server.ts runs this at startup): unstyled there, still readable.
// warnModifiers: also warn on the rest of the modifier bug (regexModifiersFixed; modifiersFixed for tests).
export function checkNode(version = process.versions.node, { env = process.env, platform = process.platform, home = homedir(), warnModifiers = false, modifiersFixed = undefined } = {}) {
  const old = tooOld(version);
  if (!old && regexModifiersWork()) {
    if (warnModifiers && !(modifiersFixed ?? regexModifiersFixed())) {
      report(process.stderr).warn(
        `이 Node(${version})의 정규식 엔진에는 수식자 그룹((?i:…))의 대소문자를 가끔 틀리게 처리하는 버그가 있습니다. 내장 탐지 규칙은 이 버그를 피하도록 고쳤지만, 설정의 dictionary(마스킹할 단어) 정규식에 (?i:…)를 썼다면 그 값을 놓칠 수 있습니다.`,
        `경로 ${tilde(process.execPath)}`,
        'Node 26.14.0부터 고쳐졌습니다.',
        ...installLines(nodeInstallCommands({ env, home }), platform),
        ...rerunLines(home),
      );
    }
    return;
  }
  const { fail } = report(process.stderr);
  fail(
    old
      ? `TrustButMask는 Node ${MIN_NODE.join('.')} 이상이 필요합니다(25는 25.4 이상). 지금 Node는 ${version}입니다.`
      : `이 Node(${version})는 정규식 수식자를 바르게 처리하지 않아 일부 값을 놓칩니다.`,
    `경로 ${tilde(process.execPath)}`,
    ...(old ? ['이전 버전은 정규식 처리 차이로 일부 값을 놓칩니다.'] : []),
    ...installLines(nodeInstallCommands({ env, home }), platform),
    ...rerunLines(home),
  );
}

/** The install rerun that moves the service onto the new Node. */
function rerunLines(home) {
  return [
    // install.mjs picks the node the service runs (nodePath): an upgrade alone leaves it on the old one.
    '상시 실행 서비스를 쓴다면 Node를 설치한 뒤 이것도 다시 실행하세요. 서비스가 쓸 Node는 설치할 때 정해집니다.',
    // A rerun without the env the install was given moves the service to the default vault and profile;
    // without its flags it adds the service (--no-service) or guards the repo folder again (--dev).
    // This check knows no profile: the run records hold both, for installs since they were added.
    `설치할 때 붙인 옵션(--no-service·--dev 등)과 환경변수(TRUSTBUTMASK_로 시작하는 것, CLAUDE_CONFIG_DIR)를 그대로 붙여 실행하세요. 최근 버전으로 설치했다면 ${runRecords(home)}에 남아 있습니다.`,
    [`node ${shellArg(fileURLToPath(new URL('./install.mjs', import.meta.url)))}`],
  ];
}

function installLines(cmds, platform) {
  if (cmds.length) return [`Node LTS 최신판을 설치한 뒤 다시 실행하세요. 이 컴퓨터에 있는 설치 도구의 명령입니다${cmds.length > 1 ? '. 쓰는 것 하나면 됩니다' : ''}.`, ...cmds.map((c) => [c])];
  return [
    'Node LTS 최신판을 https://nodejs.org 에서 받아 설치한 뒤 다시 실행하세요.',
    // Ubuntu 24.04 and Debian 12 ship Node 18: the obvious apt install gives one that stops here again.
    ...(platform === 'linux' ? ['배포판 패키지(apt·dnf)의 nodejs는 대개 너무 오래돼 쓸 수 없습니다. nodejs.org의 Linux 안내(nvm 등)를 따르세요.'] : []),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) checkNode();
