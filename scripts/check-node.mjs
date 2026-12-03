// Stops with a plain message on a Node that cannot run the .ts sources correctly, before any of
// them load: older Node fails on the .ts extension, and Node 22 on regex modifiers in
// src/detect.ts, both with errors that do not say "update Node". Worse, the V8 in Node 23,
// 24.0-24.11 and 25.0-25.3 parses modifiers but partly drops the flag when the group holds an
// alternation ((?i:name|url) does not match "NAME", nor (?i:pub(?:lic)?) "PUBLIC"), so detection
// rules silently miss values there.
// Plain JS on purpose (no .ts, no modern syntax).
// Run as `node scripts/check-node.mjs` (npm pre-scripts) or import checkNode().
import { fileURLToPath } from 'node:url';
import { report, shellArg, tilde } from './term.mjs';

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

// Also lands in the service log (src/server.ts runs this at startup): unstyled there, still readable.
export function checkNode(version = process.versions.node) {
  const old = tooOld(version);
  if (!old && regexModifiersWork()) return;
  const { fail } = report(process.stderr);
  fail(
    old
      ? `TrustButMask는 Node ${MIN_NODE.join('.')} 이상이 필요합니다(25는 25.4 이상). 지금 Node는 ${version}입니다.`
      : `이 Node(${version})는 정규식 수식자를 바르게 처리하지 않아 일부 값을 놓칩니다.`,
    `경로 ${tilde(process.execPath)}`,
    ...(old ? ['이전 버전은 정규식 처리 차이로 일부 값을 놓칩니다.'] : []),
    'Node LTS 최신판을 설치한 뒤 다시 실행하세요. 쓰는 설치 도구에 맞는 것 하나면 됩니다.',
    ['nvm install --lts'],
    ['fnm install --lts'],
    ['brew install node'],
    // install.mjs picks the node the service runs (nodePath): an upgrade alone leaves it on the old one.
    '상시 실행 서비스를 쓴다면 Node를 설치한 뒤 이것도 다시 실행하세요. 서비스가 쓸 Node는 설치할 때 정해집니다.',
    // A rerun without the env the install was given moves the service to the default vault and profile.
    '설치할 때 TRUSTBUTMASK_로 시작하는 환경변수나 CLAUDE_CONFIG_DIR를 붙였다면 같은 값을 앞에 붙이세요.',
    [`node ${shellArg(fileURLToPath(new URL('./install.mjs', import.meta.url)))}`],
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) checkNode();
