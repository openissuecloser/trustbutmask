// @ts-check
// Korean screen text for the hooks, the commands and the server (hooks/i18n.mjs t()). A key names the
// place it is shown (`notice.exposedAtStart`); a value is the text or a function making it from values,
// particles (을/를) and plurals decided inside the function. Keys are not joined into sentences: word
// order differs between languages. Wording follows CONTRIBUTING "문서 문구"·"화면 문구 말투".

/**
 * A command and where to run it (hooks/notice.mjs runOf): "터미널에서 trustbutmask …".
 * @param {{ cmd: string, inRepo: boolean }} run
 */
const place = (run) => `${run.inRepo ? 'TrustButMask 폴더에서' : '터미널에서'} ${run.cmd}`;

/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // hooks/notice.mjs: secrets that went out before they were remembered
  'notice.where': place, // for session-status.mjs until its text moves here: its sentences will take the run too
  'notice.exposedAtStart': (count, run) => `\n⚠️ Anthropic에 노출된 비밀이 ${count}개 있습니다. 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,
  'notice.exposedListed': (count, run) => `⚠️ TrustButMask: Anthropic에 노출된 비밀이 ${count}개 있습니다. 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,
  'notice.exposedSince': (count, run) => `⚠️ TrustButMask: Anthropic에 노출된 비밀을 새로 찾았습니다(모두 ${count}개). 키를 교체하세요. ${place(run)}을 실행하면 목록이 보입니다`,
};
