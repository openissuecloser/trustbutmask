// @ts-check
// English screen text for the hooks, the commands and the server (hooks/i18n.mjs t()). A key names the
// place it is shown (`notice.exposedAtStart`); a value is the text or a function making it from values,
// plurals decided inside the function. Keys are not joined into sentences: word order differs between
// languages. Wording follows docs/i18n.md "English terms" and the rules of CONTRIBUTING for screen text.

/**
 * A count with its noun: "1 value", "2 values".
 * @param {number} n
 * @param {string} one
 * @param {string} [many]
 */
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A text with its first letter capitalized, for a phrase that starts a sentence.
 * @param {string} s
 */
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The English guide in place of the Korean doc a caller names (its path ends in docs/guide.md,
 * operations.md or configuration.md): the sections the English text points to are in docs/en/guide.md
 * under the titles it quotes (test/en-docs.test.ts checks they are there).
 * @param {unknown} doc
 */
const enGuide = (doc) => String(doc).replace(/docs([\\/])(?:guide|operations|configuration)\.md/, 'docs$1en$1guide.md');

/**
 * A command and where to run it (hooks/notice.mjs runOf), after "Run": "trustbutmask … in a terminal".
 * @param {{ cmd: string, inRepo: boolean }} run
 */
const place = (run) => `${run.cmd} ${run.inRepo ? 'in the TrustButMask folder' : 'in a terminal'}`;

/**
 * The kinds' names (src/detect.ts Kind) as the dashboard names them (src/dashboard/text-en.js
 * KIND_NAMES: test/i18n.test.ts checks they are the same). IP is not here: the old kind's name differs
 * by place (IP_NAME).
 * @type {Record<Exclude<import('../src/detect.ts').Kind, 'IP'>, string>}
 */
export const KIND_NAMES = {
  SECRET: 'Password or key', RRN: 'Korean resident ID', DRIVER_LICENSE: "Driver's license", PASSPORT: 'Passport number', HEALTH_INS: 'Korean health insurance ID', BANK_ACCOUNT: 'Bank account number', BRN: 'Korean business number', PHONE: 'Phone number', EMAIL: 'Email', CARD: 'Card number',
  DICT: 'Word', DOMAIN: 'Domain', PRIVATE_IP: 'Private IP', PUBLIC_IP: 'Public IP', ECOM_REG: 'Korean online seller number', SSN: 'US Social Security number', ITIN: 'US ITIN', EIN: 'US EIN', MBI: 'US Medicare number', AADHAAR: 'Indian Aadhaar number', PAN: 'Indian PAN', GSTIN: 'Indian GSTIN', EPIC: 'Indian voter ID number', UPI: 'Indian UPI ID', NINO: 'UK National Insurance number', NHS: 'UK NHS number', VAT: 'VAT number', UTR: 'UK Unique Taxpayer Reference', TFN: 'Australian Tax File Number', ABN: 'Australian Business Number', MEDICARE: 'Australian Medicare number', IHI: 'Australian Individual Healthcare Identifier', SIN: 'Canadian Social Insurance Number', BN: 'Canadian Business Number', HCN: 'Canadian health card number',
  WALLET: 'Wallet address', AWS_ACCOUNT: 'AWS account', MAC: 'MAC address', HANDLE: 'Chat or social account', LINK_ID: 'Link ID', USERNAME: 'Username', HOSTNAME: 'Computer name', ADDRESS: 'Address', NAME: "Person's name", ORG: 'Organization name', PLATE: 'License plate', INTERNAL_ID: 'Internal number', LITERAL: 'Text written like a placeholder',
};

/** IP where it stands for its three kinds: the Types to protect switch and the allow refusals (src/dashboard/text-en.js skipName). */
const IP_NAME = 'IP address';

/**
 * A kind's name; IP as IP_NAME, one this version does not know as its code.
 * @param {string} kind
 */
const kindName = (kind) => (kind === 'IP' ? IP_NAME : Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[/** @type {keyof typeof KIND_NAMES} */ (kind)] : kind);

/**
 * What the shadow-mode models look for (src/shadow-watch.ts SHADOW_MASK_KIND): the first model's kinds, the second's,
 * as they read in a sentence. The same kinds as KIND_NAMES NAME, ADDRESS, ORG and SECRET, INTERNAL_ID: renaming one
 * of those means checking these, and server.shadow.on, server.shadow.noSecond, modelSetup.help, modelSetup.filesBoth
 * and modelSetup.turnOn.
 */
const FIRST_MODEL = "people's names, addresses and organization names";
const SECOND_MODEL = 'passwords, keys and internal numbers';

/**
 * What happens to images and PDFs while the OCR inspector is not set up (config "inspectFail"), after
 * "so TrustButMask".
 * @type {Record<string, string>}
 */
// imageBlock, pdfBlock: one kind of file refused, the other left out (inspectBinary and inspectPdf differ)
const FILES = { strip: 'leaves out images and PDFs', block: 'blocks requests with images or PDFs', send: 'sends images and PDFs without checking them', imageBlock: 'blocks requests with images and leaves out PDFs', pdfBlock: 'blocks requests with PDFs and leaves out images' };

const MEMORY_ONLY = 'remembered values are kept in memory only. Each time TrustButMask restarts, placeholder numbers start over and no stats are kept';

const REMOVE = 'Take it out of the conversation (/rewind or /clear)';
const STAYS = 'Unless the setting is changed, the next requests are blocked too while that file stays in the conversation.';
/**
 * As hooks/text-ko.mjs WHAT_FILE, WHAT_ROW: the files a refusal is for, and the Settings tab row that lets them be left out instead.
 * @type {Record<string, string>}
 */
const WHAT_FILE = { image: 'an image', pdf: 'a PDF', both: 'an image and a PDF' };
/** @type {Record<string, string>} */
const WHAT_FILES = { image: 'images', pdf: 'PDFs', both: 'images and PDFs' };
/** @type {Record<string, string>} */
const WHAT_ROW = { image: 'Images that show values', pdf: 'PDFs that show values', both: 'Images that show values and PDFs that show values' };
const leaveOut = (/** @type {string} */ what, /** @type {string} */ dashboard) => `choose "Leave out and send" under ${WHAT_ROW[what] ?? WHAT_ROW.both} in the Settings tab of the dashboard (${dashboard})`;

/**
 * Why an image's or PDF's metadata could not be cleaned. The dashboard has its own copy (src/dashboard/text-en.js
 * UNCLEAN: test/i18n.test.ts checks they are the same).
 * @type {Record<import('../src/binmeta.ts').UncleanReason, string>}
 */
export const UNCLEAN = {
  'unknown-format': 'a format it cannot clean',
  malformed: "could not read the file's structure",
  encrypted: 'an encrypted PDF',
  packed: "the PDF's metadata is inside a compressed object",
  unsupported: "cannot overwrite the encoding of the PDF's metadata",
};

/**
 * Why an image's or PDF's text could not be read.
 * @type {Record<import('../src/inspect.ts').InspectFailure, string>}
 */
const FAILED = {
  unavailable: 'the OCR inspector is not installed',
  pending: 'still checking',
  timeout: 'did not finish in time',
  'too-slow': 'did not finish in time, twice',
  crashed: 'the OCR inspector stopped',
  'bad-request': 'the file did not arrive',
  'unsupported-type': 'a format it cannot read',
  unreadable: 'could not open the file',
  'too-large': 'an image or PDF that is too large',
  animated: 'an animated image',
  encrypted: 'an encrypted PDF',
  'too-many-pages': 'a PDF with too many pages',
  attachment: 'a PDF with an attachment it cannot read',
  'models-missing': 'the OCR models are missing',
  internal: 'OCR inspector error',
};

/**
 * What happens next to a file that could not be read (src/mask.ts checkInspections): still being
 * read, read again with the next request, or blocking while it stays in the conversation.
 * @type {Record<'pending' | 'again' | 'stays', string>}
 */
const FAILED_NEXT = {
  pending: 'The check is still running: send again in a moment and its result will be used.',
  again: 'It is checked again with the next request.',
  stays: STAYS,
};

/**
 * An entry of the user's lists by its place (src/proxy.ts placeOf): in a shared file, or the n-th of
 * the user's own Words to mask (dictionary) or Masking exceptions (allow), as the settings page counts.
 * @param {{ list: string, n: number, file?: string }} at
 */
const entry = (at) => (at.file ? `entry ${at.n} of ${at.list} in the shared file ${at.file}` : `entry ${at.n} of ${at.list === 'dictionary' ? 'Words to mask' : 'Masking exceptions'}`);

/**
 * Where to fix a slow entry: the shared file, or the dashboard's Settings tab.
 * @param {{ file?: string }} at
 * @param {string} dashboard the dashboard's command
 */
const fixEntry = (at, dashboard) => (at.file ? 'Fix that file' : `Fix or remove that entry in the Settings tab of the dashboard (${dashboard})`);

/**
 * The install command, with where to run it when that is the TrustButMask folder.
 * @param {{ cmd: string, inRepo: boolean }} run
 */
export const installAt = (run) => (run.inRepo ? `${run.cmd} in the TrustButMask folder` : run.cmd);

const NOT_REQUIRED = 'To accept requests without the token, put "requireRequestToken": false in the config file and restart TrustButMask';

/**
 * The upstream could not be reached, with the error's code when there is one.
 * @param {string | undefined} code
 */
const unreachable = (code) => `Could not connect to the API server (${code ?? 'no error code'})`;

/**
 * Why values were forgotten one by one (src/proxy.ts apply), when not a kind forgotten whole (shown as its code).
 * @type {Record<string, string>}
 */
const FORGET_WHAT = { allowed: 'Masking exceptions', unlisted: 'removed entries', zero: 'numbers with only zeros', unmask: "Don't mask" };

/**
 * A change a dashboard save made (src/settings.ts SettingChange), for the log.
 * @param {[string, any, any?]} c
 */
const changeOf = ([key, v, to]) => {
  if (key === 'dictionary' || key === 'domains' || key === 'allow') return `${key} ${v}→${to}`;
  if (key === 'binaryCleanFail' || key === 'inspectBinary' || key === 'inspectPdf') return `${key} ${v}`;
  if (key === 'skipKinds') return `skipKinds ${v.join(',') || 'none'}`;
  if (key === 'upstream') return v ? 'upstream back to default' : 'upstream changed';
  return `${key} ${v ? 'on' : 'off'}`;
};

/**
 * What a save changed, for the log: none when nothing did.
 * @param {[string, any, any?][]} changes
 */
const changesOf = (changes) => changes.map(changeOf).join(', ') || 'nothing changed';

// A JudgeProblem's code (src/sandbox.ts) in words: the judge server's log and its setup.
/** @param {string} why */
const judgeWhy = (why, folder = '') => (why === 'sandbox' ? 'no sandbox tool' : why === 'platform' ? 'no sandbox on this system' : why === 'socket' ? 'the socket path is too long' : why === 'missing' ? 'a fetched file is missing' : why === 'wide' ? `a judge server folder (${folder}) takes in the home folder or a folder with secrets` : why);
/**
 * Why the OCR inspector (or the shadow-mode model, which runs the same way) cannot start
 * (src/sandbox.ts LaunchProblem). wide: the setup command naming another Python.
 * @param {{ why: string, platform?: string, folder?: string, tool?: string }} p
 * @param {string} wide
 */
const launchProblem = (p, wide) => {
  if (p.why === 'python') return 'The OCR inspector is not installed';
  if (p.why === 'platform') return `There is no sandbox to contain the OCR inspector on this operating system (${p.platform}), so it is not started`;
  if (p.why === 'wide') return `The folder holding the OCR inspector's Python (${p.folder}) contains the home folder or a folder holding the vault file, config or key, so the sandbox cannot shut it off and it is not started. Install again with a Python installed elsewhere (for example ${wide}; with uv, uv fetches one)`;
  return p.tool === 'bwrap'
    ? "There is no sandbox (bubblewrap) to contain the OCR inspector, so it is not started. Install your distribution's package (for example sudo apt install bubblewrap or sudo dnf install bubblewrap)"
    : `There is no sandbox (${p.tool}) to contain the OCR inspector, so it is not started`;
};

/**
 * The lists by the names the settings page shows them under.
 * @type {Record<string, string>}
 */
const LIST_NAMES = { dictionary: 'Words to mask', allow: 'Masking exceptions', domains: 'Domains to mask' };

/**
 * A tally for the diagnostics summary, as it is given (the largest first, where that matters): none when empty.
 * @param {[string, number][]} pairs
 */
const tally = (pairs) => pairs.map(([k, n]) => `${k} ${n}`).join(', ') || 'none';

/** @type {Record<string, string>} */
const DIAG_INSPECT = { off: 'no OCR check', strip: 'leave out an image showing a value', block: 'block the request when an image shows a value', redact: 'redact only where a value shows in an image' };
/** @type {Record<string, string>} */
const IMAGE_DONE = { strip: 'Images showing values to mask are left out of requests', block: 'Requests with images showing values to mask are blocked', redact: 'Images showing values to mask are sent with those spots redacted in black (left out when they cannot be)' };
/** @type {Record<string, string>} */
const PDF_DONE = { strip: 'such PDFs are left out.', block: 'requests with such PDFs are blocked.' };
/** @type {Record<string, string>} */
const DIAG_PDF = { strip: 'leave out such a PDF', block: 'block the request for such a PDF' };
/** @type {Record<string, string>} */
const DIAG_INSPECT_FAIL = { send: 'send when it cannot check', block: 'block when it cannot check' };
/** @type {Record<string, string>} */
const DIAG_FILES = { strip: 'images and PDFs left out', block: 'requests with images or PDFs blocked', send: 'images and PDFs sent without checking', imageBlock: 'requests with images blocked, PDFs left out', pdfBlock: 'requests with PDFs blocked, images left out' };

/**
 * How images and PDFs go when allowed, for the diagnostics summary: the text check and its failure
 * rule (only when it runs), then the metadata cleanup's.
 * @param {{ inspectBinary?: string, inspectPdf?: string, inspectFail?: string, binaryCleanFail?: string }} s
 */
const binaryWay = (s) => {
  const mode = s.inspectBinary ?? 'off';
  const parts = [DIAG_INSPECT[mode] ?? mode];
  if (mode !== 'off') parts.push(DIAG_PDF[s.inspectPdf ?? 'strip'] ?? String(s.inspectPdf), DIAG_INSPECT_FAIL[s.inspectFail ?? 'block'] ?? String(s.inspectFail));
  parts.push(`if not cleaned: ${s.binaryCleanFail ?? 'send'}`);
  return parts.join(', ');
};

/**
 * What an allow regex would let through, by the refusal's names (src/broad-allow.ts PROBES name)
 * that are key formats; the others are kinds (kindName).
 * @type {Record<string, string>}
 */
const KEY_FORMATS = { PASSWORD: 'Password', AWS_KEY: 'AWS key', GITHUB_TOKEN: 'GitHub token', SLACK_TOKEN: 'Slack token', GOOGLE_KEY: 'Google API key', JWT: 'JWT', HEX_KEY: 'Hex API key' };
const ALLOW_AFTER = 'As it is, such values are not masked, and remembered values like them are forgotten at start or when saving (removing the entry does not bring them back).';
const ALLOW_FIX = 'Narrow it to match only the shape of the values not to mask (fixed characters at the start, or a set number of characters). For a single value, add it as a plain string entry instead of a regex.';

const SLOW_REGEX = 'the regex gets very slow on some text (as the text grows, the time grows much faster than its length). As it is, one long text would stall TrustButMask for a long time.';
/** @type {Record<string, string>} */
const SLOW_FIX = {
  dictionary:
    'Do not put a repetition (+ or *) inside another repetition. \\w+, .* or […]+ with no fixed characters before them read to the end from every position, so give them an upper bound such as {1,64}, or put fixed characters or a start boundary such as \\b or (?<![…]) before them. Emails and host names can also go in Domains to mask (domains).',
  allow: 'Do not put a repetition (+ or *) inside another repetition.',
};

/**
 * Where the vault key is kept (src/keystore.ts), by kind; the path or item follows.
 * @type {Record<string, string>}
 */
const KEY_PLACES = { file: 'key file', keychain: 'Keychain item', secret: 'Secret Service item', dpapi: 'DPAPI key file' };

const KEEP_OPEN = 'With only the desktop app open, WSL may shut down: keep a WSL terminal open';
const SERVICE_NONE = 'none registered';

/**
 * What happens when the folder or the Node an install named is gone (scripts/launcher.mjs goneLines).
 * @param {string} what
 */
const goneEffect = (what) => `Hooks that use ${what} (including the check for leftover placeholders) do not run, and if the background service used ${what} too, TrustButMask is off or cannot start next time, so requests fail.`;
/** @param {string} records */
const goneAgain = (records) => `The options and environment variables you installed with are in ${records}.`;

/** install.mjs: what the proxy does to a request without the request token (src/request-token.ts). */
const REFUSED = " As it is, TrustButMask blocks Claude Code's requests.";
/**
 * install.mjs readSettings: what each settings key it edits must be.
 * @type {Record<string, string>}
 */
const SETTINGS_SHAPES = {
  hooks: 'hooks must be an object',
  'hooks.PreToolUse': 'hooks.PreToolUse must be an array',
  'hooks.SessionStart': 'hooks.SessionStart must be an array',
  'hooks.UserPromptSubmit': 'hooks.UserPromptSubmit must be an array',
  env: 'env must be an object',
  'env.ANTHROPIC_BASE_URL': 'env.ANTHROPIC_BASE_URL must be a string',
  'env.ANTHROPIC_CUSTOM_HEADERS': 'env.ANTHROPIC_CUSTOM_HEADERS must be a string (one header per line)',
  permissions: 'permissions must be an object',
  'permissions.deny': 'permissions.deny must be an array',
};
/**
 * install.mjs: Linux with no secret-tool where the proxy looks for it (shellOnly: in this shell, not
 * on the service's PATH), and what to do (doc: docs/operations.md under ~).
 * @param {boolean} shellOnly
 */
const keyToolWhere = (shellOnly) => (shellOnly ? 'secret-tool is in this shell but not where the service looks for it (/usr/bin and so on)' : 'The secret-tool command is missing');
/** @param {string} doc */
const keyToolFix = (doc) =>
  `On a computer you log in to with a desktop, install the libsecret-tools package (Debian and Ubuntu: sudo apt install libsecret-tools) and a keyring (GNOME Keyring or KWallet), then restart TrustButMask. On a computer used only as a server or over SSH, no keyring can be used: keep the key in a file as ${enGuide(doc)} "Where the key is kept" says.`;
/** install.mjs: claude.ai connectors left on, said before what to do about it. */
const CONNECTORS_ON = "claude.ai connectors (Google Drive and others) are on. Connector results pass through Anthropic's relay as original text, before TrustButMask can mask them.";

/**
 * "There is 1 secret" or "There are 2 secrets", exposed to Anthropic.
 * @param {number} count
 */
const exposed = (count) => `${count === 1 ? 'there is 1 secret' : `there are ${count} secrets`} exposed to Anthropic. Replace ${count === 1 ? 'that key' : 'those keys'}`;

/** @type {Record<string, string | ((...args: any[]) => string)>} */
export default {
  // a kind that can be left unprotected, by its switch's name; one not known here as its code
  'kind.skipName': (kind) => kindName(kind),

  // hooks/session-status.mjs: the line at session start (doc: docs/operations.md's full path)
  'status.provider': (name, envVar, doc) => `🔴 TrustButMask: this session sends straight to ${name} without going through the proxy (${envVar} is on). TrustButMask supports only sending to the Anthropic API directly (${enGuide(doc)})`,
  'status.noBaseUrl': '🔴 TrustButMask: this session does not go through the proxy because ANTHROPIC_BASE_URL is not set',
  'status.notLocal': '🔴 TrustButMask: this session does not go through the proxy because ANTHROPIC_BASE_URL is not the proxy on this computer',
  'status.proxyVar': (via, host, doc) => `🔴 TrustButMask: because of the environment variable ${via}, Claude Code sends its requests, before they are masked, along with its login details, to that proxy in plain text. Add ${host} to NO_PROXY (to the NO_PROXY in settings.json's env, if it has one) and restart Claude Code (${enGuide(doc)} "Status at session start")`,
  'status.down': (host) => `🟡 TrustButMask: not responding (${host}). Until it does, every request fails. Check the service's status (docs/en/guide.md "If something is blocked")`,
  'status.unexpected': (host, status) => `🔴 TrustButMask: unexpected response from ${host} (HTTP ${status}). If it is not TrustButMask, requests may go out without protection. If you updated TrustButMask, restart it (docs/en/guide.md "Restarting and stopping TrustButMask")`,
  'status.moved': (port, doc) => `\n⚠️ TrustButMask answers on 127.0.0.1:${port}. If this is after an update that changed the default port, run the install script again in the TrustButMask folder, with the options and environment variables you installed with (${enGuide(doc)} "Updating")`,
  'status.protected': (host) => `🟢 TrustButMask: Protected. Masking personal data and secrets before sending (${host})`,
  'status.restart': (doc) => `\n⚠️ The updated code is not running yet. Restart TrustButMask (${enGuide(doc)} "Restarting and stopping TrustButMask")`,
  'status.inspector.unavailable': (files, run) => `\n⚠️ The OCR inspector is not installed, so TrustButMask ${FILES[files]}. Run ${place(run)}`,
  'status.inspector.modelsMissing': (files, run) => `\n⚠️ The OCR models are missing, so TrustButMask ${FILES[files]}. Run ${place(run)} again`,
  'status.keystore.secretTool': (doc) => `\n⚠️ The key store command (secret-tool) is missing, so ${MEMORY_ONLY}. If you log in to a desktop, install the libsecret-tools package and a keyring (GNOME Keyring or KWallet), then restart TrustButMask. On a server or over SSH, keep the key in a file: ${enGuide(doc)} "Where the key is kept"`,
  'status.keystore.none': (doc) => `\n⚠️ There is no key store, so ${MEMORY_ONLY}. To keep the key in a file or turn off this notice: ${enGuide(doc)} "Where the key is kept"`,
  'status.skip': (names) => `\n⚠️ Unprotected types: ${names.join(', ')}. Values of these types are sent as real values. To protect them again, turn them on under Types to protect in the dashboard's Settings tab`,
  'status.off': (run) => `⚪ TrustButMask disconnected: this session does not go through the proxy and sends to Anthropic directly, without protection. To reconnect, use the dashboard's Manage tab or run ${place(run)}`,
  'status.offResumed': '\n⚠️ This is a resumed conversation, so its earlier messages also go out without protection. To continue through TrustButMask, reconnect before sending a message. Reconnecting applies to this session right away',

  // hooks/notice.mjs: secrets that went out before they were remembered
  'notice.exposedAtStart': (count, run) => `\n⚠️ ${cap(exposed(count))}. Run ${place(run)} to see the list`,
  'notice.exposedListed': (count, run) => `⚠️ TrustButMask: ${exposed(count)}. Run ${place(run)} to see the list`,
  'notice.exposedSince': (count, run) => `⚠️ TrustButMask: ${count === 1 ? 'found a secret exposed to Anthropic. Replace that key' : `more secrets were found exposed to Anthropic (${count} in all). Replace the newly listed keys`}. Run ${place(run)} to see the list`,

  // src/mask.ts: why a request was blocked, shown in Claude Code (dashboard: the dashboard's command)
  'block.systemShape': "Blocked the request because its system field is neither a string nor an array. This is a problem in the program that sent it (the client).",
  'block.binaryOff': (dashboard) => `Blocked the request because images and PDFs are set not to be sent. ${REMOVE}, or choose a way to send them under Images & PDFs in the Settings tab of the dashboard (${dashboard}). While the image stays in the conversation, the next requests are blocked too.`,
  'block.valueTooLong': 'One value to mask is too long. Blocked the request because it cannot be masked. Take that text out of the conversation (/rewind or /clear).',
  'block.tooManyValues': (dashboard) => `There are too many values to mask, counting the remembered values. Blocked the request because they cannot be masked. If you read a text holding a great many values, take it out of the conversation (/rewind or /clear). Otherwise, forget remembered values in the dashboard (${dashboard}): under Remembered values in the Manage tab, by type or all of them.`,
  'block.tooManyEscapes': 'One string holds too many separate encoded pieces (%XX, &…;, full-width characters, invisible characters, terminal color codes and so on). Blocked the request because they cannot all be checked. Take such large files or output out of the conversation (/rewind or /clear).',
  'block.egress': "The final check just before sending found a value that was not masked, so the request was blocked. This is a TrustButMask bug: please copy the diagnostic summary from the dashboard's Manage tab and report it (it holds no values). If the summary has no final check diagnostics or you cannot open the dashboard, please report the [block] line at this time in the TrustButMask log, up to [diag: …].",
  'block.unclean': (/** @type {import('../src/binmeta.ts').UncleanReason} */ reason) => `Blocked the request because the metadata of an image or PDF could not be cleaned (${UNCLEAN[reason]}). ${REMOVE}, or change "binaryCleanFail" to "send" in the config file. ${STAYS}`,
  // kinds: the kinds found, as codes (named here as the dashboard names them); what: the files refused
  // (src/mask.ts RefusedWhat); dashboard: its command.
  'block.fileValues': (/** @type {string[]} */ kinds, /** @type {string} */ what, /** @type {string} */ dashboard) => {
    const retake = what === 'image' ? ', send a new capture in which the values do not show' : '';
    return `Blocked the request because values to mask (${kinds.map(kindName).join(', ')}) show in the text of ${WHAT_FILE[what] ?? WHAT_FILE.both}. Text inside ${WHAT_FILES[what] ?? WHAT_FILES.both} cannot be replaced with placeholders. ${REMOVE}${retake}, or ${leaveOut(what, dashboard)}. ${STAYS}`;
  },
  // failed: why (FAILED), next: FAILED_NEXT, setup: the OCR inspector's setup command, what and dashboard
  // as block.fileValues. Not set up: on by default, so this is what a user who never set it up meets first.
  'block.inspectFailed': (/** @type {import('../src/inspect.ts').InspectFailure} */ failed, /** @type {keyof typeof FAILED_NEXT} */ next, /** @type {string} */ setup, /** @type {string} */ what, /** @type {string} */ dashboard) => {
    const why = failed === 'models-missing' ? `${FAILED[failed]}; run ${setup} again` : FAILED[failed];
    const fix = next === 'pending' ? ''
      : failed === 'unavailable'
        ? `Install the OCR inspector with ${setup}, or, to send without a check, add "inspectBinary": "off" and "allowBinary": true to the config file. `
        : `${REMOVE}, or ${leaveOut(what, dashboard)}. To send it unchecked, change "inspectFail" to "send" in the config. `;
    return `Blocked the request because the text in ${WHAT_FILE[what] ?? WHAT_FILE.both} could not be checked (${why}). ${fix}${FAILED_NEXT[next]}`;
  },
  'block.withheldPlace': 'Blocked the request because an image or PDF that should be left out is in a place that cannot be changed. Take it out of the conversation (/rewind or /clear).',

  // src/config.ts: what is wrong in the config file, after "<file>: " (a shared file's: "include <path>: "),
  // or in TRUSTBUTMASK_PORT (alone). On the dashboard it comes without the file, and a text that starts
  // with "dictionary", "allow" or "domains" (quoted or not) gets the list's screen name in its place
  // (src/settings.ts onScreen): keep those keys first. key: a key's name, quoted here; keys, kind,
  // value: as written in JSON, quoted already; allowed: names, unquoted
  'config.notObject': 'It must be a JSON object.',
  'config.unknownKeys': (keys, allowed) => `Unknown ${keys.length === 1 ? 'key' : 'keys'}: ${keys.join(', ')} (keys you can use: ${allowed.join(', ')}).`,
  'config.port': '"port" must be an integer from 1 to 65535.',
  'config.upstream': '"upstream" must be a string.',
  'config.boolean': (key) => `"${key}" must be true or false.`,
  'config.sendOrBlock': (key) => `"${key}" must be "send" or "block".`,
  'config.inspectBinary': '"inspectBinary" must be one of "off", "strip", "block" or "redact".',
  'config.inspectPdf': '"inspectPdf" must be "strip" or "block".',
  'config.notArray': (key) => `"${key}" must be an array.`,
  'config.skipKinds': (kind, allowed) => `"skipKinds" cannot hold this type: ${kind} (types it can hold: ${allowed.join(', ')}).`,
  'config.domainsItems': '"domains" entries must be strings.',
  'config.notPath': (key, value) => `"${key}" entries must be paths starting with / or ~/: ${value}.`,
  'config.teamKeys': (keys) => `A shared file can hold only dictionary, domains and allow: ${keys.join(', ')}.`,
  'config.envPort': (value) => `TRUSTBUTMASK_PORT is not valid (${value}). It must be an integer from 1 to 65535.`,

  // src/server.ts: the server's log, after its tag ([fatal], [warn], …), and the error a request gets.
  // server.renumber is src/proxy.ts's too. reason: an error's message (Node's, in English, or src/keystore.ts's)
  'server.noArgs': 'npm start takes no options. Set the port and the like in the config file or with environment variables (docs/configuration.md, in Korean).',
  // where: the key's place (src/keystore.ts keyLocation). The files to delete follow, one per line
  'server.keyOpen': (reason, where) => `Could not open the vault file's key: ${reason}\nRestore the key: ${where}\nTo start over from scratch, delete the files below (remembered values will be forgotten).`,
  'server.keyRead': (reason) => `Could not read the key from the key store: ${reason}\nUnlock it and restart.\nTo run without remembering values, set: TRUSTBUTMASK_VAULT=memory`,
  'server.noKeyStore': (reason) => `There is no key store (${reason}). Remembered values are lost on restart.\nTo keep the key in a file next to the vault file (weaker protection): TRUSTBUTMASK_VAULT=file\nTo turn off this warning: TRUSTBUTMASK_VAULT=memory`,
  'server.keyInFile': (where) => `The vault file's key is in a file. Anyone who can read that folder can decrypt the vault file.\nLocation: ${where}`,
  'server.vaultOpen': (path) => `Could not decrypt the vault file: ${path}\nTo start over from scratch, delete this file (remembered values will be forgotten).`,
  'server.dashboardToken': (reason) => `Could not write the dashboard token, so the dashboard is off: ${reason}`,
  // required: the token is required (config "requireRequestToken"), so every request is refused
  'server.requestToken': (reason, required) => `Could not write the request token file: ${reason}${required ? '\nThe token is required, so every request from Claude Code is blocked. Check the folder permissions and disk space, then restart TrustButMask.' : ''}`,
  'server.ipRanges': 'The config key ipRanges is no longer used. Every IP is masked except addresses that point to no particular device (0.0.0.0, loopback, broadcast and so on). Remove it from the config.',
  'server.allowLookaround': (pattern) => `The allow regex ${pattern} looks outside the value (a lookbehind at the start or a lookahead at the end). Only the value itself is checked, so that part has no effect.`,
  'server.renumber': (reason) => `Could not save the numbering generation: ${reason}`,
  'server.activityRemove': (reason) => `Could not delete the request log: ${reason}`,
  'server.inspector.ready': 'OCR check ready',
  'server.inspector.modelsMissing': (setup) => `The OCR models are missing.\nRun this again (no need to restart TrustButMask): ${setup}`,
  // files: what happens to images and PDFs meanwhile (FILES)
  'server.inspector.unavailable': (files, setup) => `The OCR inspector is not installed, so TrustButMask ${FILES[files]}.\nTo install it (no need to restart TrustButMask): ${setup}\nTo send them without checking, put this in the config: "inspectBinary": "off", "allowBinary": true`,
  // reason: the inspector's state as a code (crashed, timeout, …), not a sentence
  'server.inspector.notReady': (reason) => `The OCR inspector is not ready (${reason}).\nCheck the [inspector] lines above. It starts again when the next file comes.`,
  'server.shadow.fileRemove': (code) => `Could not delete the AI watch mode candidates file: ${code}`,
  'server.shadow.noModel': (setup) => `AI watch mode is on, but the detection model is not installed. Install it (you do not need to restart TrustButMask afterwards): ${setup}`,
  // second: the second model (secrets, internal numbers) is set up. kept: candidates are saved encrypted
  'server.shadow.on': (second, kept) => `AI watch mode is on. It looks in the text sent for values that look like ${second ? `${FIRST_MODEL} or ${SECOND_MODEL}` : FIRST_MODEL} and shows them in the dashboard's Stats tab. Candidates are ${kept ? 'kept encrypted next to the vault file' : 'kept in memory only'}.`,
  'server.shadow.noSecond': (setup) => `The second detection model, which looks for ${SECOND_MODEL}, is not installed, so it is not used. To use it, install it, then turn AI watch mode off and on in the dashboard or restart TrustButMask: ${setup}`,
  'server.heldRemove': (code) => `Could not delete the record file of the Excluded files list: ${code}`,
  'server.streamEnded': (code) => `The response stream ended early (${code}).`,
  // the error Claude Code shows, after "[TrustButMask] "
  'server.internalError': 'An internal error occurred. Check the [error] lines in the TrustButMask log.',
  // fromEnv: the port came from TRUSTBUTMASK_PORT. recorded: the rerun command below carries the
  // install's options. The command follows on the next line.
  'server.portBusy': (port, fromEnv, recorded) => {
    const flags = recorded ? '' : ' If you installed with options, add the same ones.';
    const change = fromEnv
      ? `Stop it. To use another port, run the install script again with TRUSTBUTMASK_PORT=<another port> before the command below.${flags}`
      : `Stop it, or change "port" in the config to another value.\nIf you changed the port, run the install script again with the command below so Claude Code uses the new port.${flags}`;
    return `Port ${port} on 127.0.0.1 is already in use. Another TrustButMask (or another program) is running.\n${change}`;
  },
  'server.listenFailed': (port, reason) => `Could not accept connections on 127.0.0.1:${port}: ${reason}`,
  'server.error': (reason) => `Server error: ${reason}`,
  // remembered: the count of remembered values, undefined when they are kept in memory only;
  // connect: the command line to connect without installing
  'server.started': (port, remembered, dashboard, connect) =>
    `TrustButMask started: http://127.0.0.1:${port} (remembered values: ${remembered === undefined ? 'in memory only' : remembered})\n` +
    `Dashboard: ${dashboard}\n` +
    `Only to connect without installing: ${connect}`,
  // note: hooks/i18n.mjs languageNote (both languages)
  'server.language': (note) => `Language: ${note}`,

  // src/proxy.ts: what a request gets back when it failed, shown in Claude Code (clientGone: to a client
  // already gone, seen by no one). reason: the error's message (Node's, in English), code: its code
  // (ECONNRESET, …) or undefined
  'reply.unreachable': (reason, code) => `Could not connect to the API server: ${reason}${code ? ` (${code})` : ''}. If it was a brief drop, Claude Code retries. If it goes on, check your internet connection and VPN, and the API address (upstream) in the dashboard's Manage tab.`,
  'reply.clientGone': 'The client closed the connection.',
  'reply.restoreFailed': (reason) => `Could not restore the placeholders in the response to their original values: ${reason}`,
  'reply.contentType': (type) => `The API response is not in the expected format (content-type: ${type}).`,

  // src/proxy.ts: why a request was refused, shown in Claude Code. at: the slow entry (entry),
  // dashboard: the dashboard's command
  'block.slowDictionary': (at, dashboard) => `${cap(entry(at))} (a regex) is too slow on this request's text, so the request was blocked. ${fixEntry(at, dashboard)}. Until it is fixed, every request is blocked while that text stays in the conversation.`,
  'block.slowAllow': (at, dashboard) => `${cap(entry(at))} (a regex) is too slow, so this request was blocked. That entry is now skipped, and values that entry would have exempted are masked too, so you can send again. ${fixEntry(at, dashboard)}.`,
  'block.slowRule': (rule) => `The built-in detection rule (${rule}) is too slow on this request's text, so the request was blocked. Take that text out of the conversation (/rewind or /clear). This is a TrustButMask problem: please report it as an issue on the repository, leaving out the text.`,
  'block.slowText': 'The request has so much text that finding values to mask took too long, so the request was blocked. Take large files or output out of the conversation (/rewind or /clear).',
  // header: the token's header name, install: the install command (installAt), connect: the connect command
  'block.tokenMissing': (header, install, connect) => `Blocked the request because it has no request token (${header} header). For Claude Code, run the install again (${installAt(install)}, with the options you installed with). Once the install puts the token in settings.json, it goes with the next request. If you disconnected the proxy, reconnect (${connect}). For the Claude desktop app, put the request token in the custom inference headers of its connection settings (the Cowork section of the guide). ${NOT_REQUIRED}.`,
  'block.tokenWrong': (header, install) => `Blocked the request because its request token (${header} header) does not match. Run the install again (${installAt(install)}, with the options you installed with). If you started TrustButMask yourself, restart it. If the token line is in your shell or in settings you wrote yourself, change that value to the current token; for the Claude desktop app, change the header value in the custom inference headers of its connection settings.`,
  'block.tokenUnavailable': `Blocked the request because the request token file could not be created. Find the cause in the [warn] lines of the TrustButMask log, fix it and restart TrustButMask (the token is read at start). ${NOT_REQUIRED}.`,
  'block.browser': 'Requests from a browser are not accepted.',
  'block.notAccepted': (method, path) => `This request is not accepted (${method} ${path}).`,
  'block.notJson': 'The request body is not JSON. This is a problem in the program that sent it (the client).',
  'block.maskError': (reason) => `Blocked the request because of an internal error while masking (${reason}).`,
  'block.vaultSave': (code) => `Blocked the request because the vault file could not be saved${code ? ` (${code})` : ''}. Check the disk space and folder permissions. Once it saves, the next request goes through. The TrustButMask log has the details.`,

  // src/proxy.ts: the dashboard's Settings tab, when a save or Don't mask is refused or half done
  // at: the slow entry (entry) or undefined, rule: the slow built-in rule or undefined
  'settings.slow': (at, rule) => {
    const what = at ? `${entry(at)} (a regex) is too slow` : rule !== undefined ? `the built-in detection rule (${rule}) is too slow` : 'finding values to mask took too long';
    return `Could not apply: ${what}. If a regex entry in Words to mask or Masking exceptions is very slow, fix or remove it.`;
  },
  'settings.inspectOff': 'The OCR check is turned off in the config file ("inspectBinary": "off"), so images and PDFs cannot be set to send from the dashboard.',
  // why: start (the OCR check was off at startup), off (turning it off), redact (no painter to cover with)
  'settings.inspectRestart': (why) => (why === 'start'
    ? 'TrustButMask started with the OCR check off ("off"), so the dashboard cannot change how files are checked. Change the config file and restart TrustButMask.'
    : why === 'off'
      ? 'Turning the OCR check off ("off") cannot be done from the dashboard. Change the config file and restart TrustButMask.'
      : 'TrustButMask started without a way to redact ("redact"), so the dashboard cannot choose it. Restart TrustButMask.'),
  'settings.inspectChecking': 'Still checking the OCR inspector. Try again in a moment.',
  'settings.inspectFailed': 'The OCR inspector could not start, so images and PDFs cannot be sent. Check the [inspector] lines in the TrustButMask log.',
  'settings.inspectMissing': (modelsMissing, setup) => `The OCR inspector is ${modelsMissing ? 'installed without its OCR models' : 'not installed'}, so images and PDFs cannot be sent. Run ${setup} in a terminal.`,
  'settings.shadowMissing': (setup) => `The detection model of AI watch mode is not installed, so it cannot be turned on. Run ${setup} in a terminal.`,
  'settings.twinsFailed': 'Could not remember the decoded forms of passwords remembered while encoded: the vault file could not be written (see the log). Saving again tries again.',
  'settings.allowedFailed': 'Could not forget the remembered values that match Masking exceptions, so they are still masked: the vault file could not be written (see the log).',
  'settings.machineFailed': "Could not remember this computer's username, computer name and git name, so they are not masked: the vault file could not be written (see the log). Saving again tries again.",
  'settings.allowedUnsure': 'Checking Masking exceptions took too long, so some remembered values are not forgotten and are still masked. If a regex entry in Masking exceptions is very slow, fix it (see the log).',
  'settings.unlistedUnsure': "Checking some values remembered through removed words or domains took too long, so they are not forgotten and are still masked. In Masked values, press Don't mask on such a value.",
  'settings.unlistedFailed': "Could not forget the values remembered through removed words or domains, so they are still masked: the vault file could not be written (see the log). Saving again does not try again, so in Masked values, press Don't mask on such a value.",
  'settings.literalAllow': 'Text shaped like a placeholder cannot go in Masking exceptions.',
  'settings.overlap': "This value was masked as one with another value it overlaps, so Don't mask cannot apply to it directly. First choose Don't mask for each overlapping value, then choose this value again.",

  // src/proxy.ts: the server's log, after its tag ([warn], [forget], …)
  'proxy.dumpFailed': (reason) => `Could not write the dump: ${reason}`,
  'proxy.forgetStats': (reason) => `Could not save the stats after forgetting: ${reason}`,
  // what: a kind forgotten whole, or why values were (FORGET_WHAT)
  'proxy.forgot': (what, values, hits) => `${Object.hasOwn(FORGET_WHAT, what) ? FORGET_WHAT[what] : what}: ${plural(values, 'value')}, ${plural(hits, 'stats placeholder')}`,
  'proxy.forgotAll': (values) => `All: ${plural(values, 'value')}`,
  'proxy.slowAllowSkipped': (at) => `${cap(entry(at))} (a regex) is too slow, so it is skipped. Values that entry would have exempted are masked too. Fix that entry in the settings (saving the settings or restarting uses it again).`,
  'proxy.shadowPrune': (reason) => `Could not prune the AI watch mode candidates: ${reason}`,
  'proxy.shadowForget': (reason) => `Could not forget the AI watch mode candidates: ${reason}`,
  'proxy.shadowMasked': (/** @type {(typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND)[keyof typeof import('../src/shadow-watch.ts').SHADOW_MASK_KIND]} */ kind) => `Moved a candidate to remembered values (${KIND_NAMES[kind]}).`,
  'proxy.shadowSet': (on, reason) => `Could not turn AI watch mode ${on ? 'on' : 'off'}: ${reason}`,
  'proxy.shadowFeed': (reason) => `Could not pass the sent text to the detection model: ${reason}`,
  'proxy.promptsFeed': (reason) => `Could not pass the typed prompts on: ${reason}`,
  'proxy.forgetAllowedFailed': (reason) => `Could not forget the remembered values that match Masking exceptions: ${reason}`,
  'proxy.forgetUnlistedFailed': (reason) => `Could not forget the values remembered through removed entries: ${reason}`,
  'proxy.statsSave': (reason) => `Could not save the stats: ${reason}`,
  'proxy.learnNoRoom': (count) => `Importing ${plural(count, 'value')} from files would take the remembered values past 1 million characters, so nothing was remembered. Read fewer files in Import from files, or forget remembered values in the dashboard.`,
  'proxy.learnFailed': (reason) => `Could not import from files, so nothing was remembered: ${reason}`,
  'proxy.learnedMachine': (count) => `This computer: ${plural(count, 'name')}`,
  'proxy.machineNoRoom': "The remembered values would go past 1 million characters, so this computer's names cannot be masked. Requests holding those names are blocked: forget remembered values in the dashboard.",
  'proxy.machineFailed': (reason) => `Could not remember this computer's names: ${reason}`,
  'proxy.twinsNoRoom': (count) => `${plural(count, 'decoded form')} would take the remembered values past 1 million characters, so they were not remembered. Forget remembered values in the dashboard.`,
  'proxy.learnedTwins': (count) => `Decoded forms: ${count}`,
  'proxy.twinsFailed': (reason) => `Could not remember the decoded forms: ${reason}`,
  'proxy.allowUnsure': 'Checking Masking exceptions took too long, so some remembered values could not be checked and are still masked.',
  'proxy.zeroFailed': (reason) => `Could not forget the numbers with only zeros: ${reason}`,
  // state: missing, wrong or unavailable (no token file); message: the whole text the request got back
  // (block.token*), set after this one where the language puts the next sentence
  'proxy.tokenRefused': (state, message) => `Blocked a request ${state === 'missing' ? 'without a request token' : state === 'wrong' ? 'with a wrong request token' : 'whose request token could not be checked'} (logged only the first time in this run). ${message}`,
  'proxy.tokenLetThrough': (state, cowork) => `A request ${state === 'missing' ? 'without a request token' : 'with a wrong request token'} (${cowork ? 'Cowork' : 'not Cowork'}): accepted because "requireRequestToken" is false in the config. Logged only the first time in this run.`,
  'proxy.newShapes': (shapes) => `Request shapes not seen before: ${shapes.join(', ')} (Claude Code or the API may have changed. Masking goes on as before)`,
  // changes: what the save changed (src/settings.ts describeChange, worded by changesOf); team: the
  // shared files' counts before and after, when their entries changed
  'proxy.saved': (changes, team) => `Saved from the dashboard: ${changesOf(changes)}${team ? `, shared files ${team[0]}→${team[1]} (entries changed)` : ''}`,
  'proxy.switched': (on, state) => `Proxy ${on ? 'connected' : 'disconnected'} (${state})`,
  'proxy.browser': (origin) => `A request from a browser (origin ${origin})`,
  'proxy.notAccepted': 'A request not accepted',
  'proxy.refusalsLeftOut': (n) => `${n} more ${n === 1 ? 'request' : 'requests'} refused for the same reason ${n === 1 ? 'was' : 'were'} not written here (up to 20 lines a minute).`,
  'proxy.forwardFailed': (method, code) => `${method} forwarding: ${unreachable(code)}`,
  'proxy.upstreamFailed': (code) => unreachable(code),
  'proxy.vaultSaveFailed': (reason) => `Could not save the vault file: ${reason}`,
  'proxy.apiError': (status, type) => `API error: HTTP ${status}${type ? ` (${type})` : ''}`,
  // counts: KIND=n pairs
  'proxy.unrestored': (counts) => `Placeholders not restored: ${counts}`,

  // src/config.ts and the modules checking its lists (src/detect.ts, src/patterns.ts, src/slow-regex.ts,
  // src/broad-allow.ts): what is wrong in a list. key, where: the list's config key ('' for a regex
  // tried alone), n: the entry's place from 1. On the dashboard the key at the start gets the list's
  // screen name (src/settings.ts onScreen): keep it first
  'config.entryTooLarge': (key, n, length) => `${key} entry ${n} (${plural(length, 'character')}) is too large to run as a regex. Shorten it or split it into several entries.`,
  'config.listsTooLarge': 'The regex combining Words to mask, Masking exceptions and Domains to mask is too large to run. Use fewer entries.',
  'config.slowEntry': (where, n) => `${where} entry ${n}: ${SLOW_REGEX} ${SLOW_FIX[where]}`,
  'patterns.notArray': (where) => `${where} must be an array.`,
  // entry, pattern: as written in JSON (quoted)
  'patterns.badEntry': (where, entry) => `${where} entry is not valid: ${entry}. It must be a string or { "pattern": string, "regex": true }.`,
  'patterns.badRegexEntry': (where, entry) => `${where} regex entry is not valid: ${entry}.`,
  // reason: the regex engine's own message (English)
  'patterns.badRegex': (where, pattern, reason) => `${where} regex ${pattern} is not valid: ${reason}`,
  // long: past what DNS allows, shown by its start and length
  'patterns.notDomain': (dn, long) => `domains entry is not shaped like a domain: ${long ? `${dn.slice(0, 20)}… (${dn.length} characters)` : dn}.`,
  // src/broad-allow.ts: an allow regex refused (n: its place); names: the probes' codes it lets through (KEY_FORMATS, or kinds)
  'allow.slowCheck': (n) => `allow entry ${n}: checking which values the regex matches takes too long. ${ALLOW_FIX}`,
  'allow.empty': (n) => `allow entry ${n}: the regex also matches an empty value (every part of it can be left out). That usually matches far more values than meant. ${ALLOW_AFTER} ${ALLOW_FIX}`,
  'allow.broad': (n, names) => {
    const words = names.map((/** @type {string} */ c) => (Object.hasOwn(KEY_FORMATS, c) ? KEY_FORMATS[c] : kindName(c)));
    const shown = words.length > 4 ? `${words.slice(0, 4).join(', ')} and ${words.length - 4} more` : words.join(', ');
    return `allow entry ${n}: the regex is too broad. It matches ${words.length === 1 ? 'values such as' : 'all of these'}: ${shown}. ${ALLOW_AFTER} ${ALLOW_FIX}`;
  },
  // src/ip.ts: a built-in range written wrong (a bug, at load)
  'ip.badRange': (range) => `Invalid IP range: ${range}.`,

  // src/error-text.ts: a config or shared file that is not JSON (line, column: from 1)
  'json.bom': 'Invalid JSON syntax. The file starts with a BOM: save it as UTF-8 without a BOM.',
  'json.empty': 'Invalid JSON syntax. The file is empty.',
  'json.at': (line, column) => `Invalid JSON syntax (line ${line}, character ${column}).`,
  'json.end': 'Invalid JSON syntax. The file ends early: check the closing brackets and quotes.',
  'json.other': 'Invalid JSON syntax. Check the commas, quotes and brackets.',

  // src/settings.ts: the dashboard's Settings tab, when a save is refused or warned about
  'settings.linkLoop': 'Too many symbolic links in a row.',
  // key: dictionary, allow or domains
  'settings.listName': (key) => LIST_NAMES[key],
  'settings.notObject': 'The settings must be an object.',
  'settings.notEditable': (keys) => `These cannot be changed from the dashboard: ${keys.join(', ')}.`,
  // term, pattern: as written in JSON (quoted)
  'settings.termTooShort': (term) => `A word to mask must be at least 2 characters long: ${term}.`,
  'settings.emptyEntry': (key) => `${key === 'dictionary' ? 'Words to mask' : 'Masking exceptions'} has an empty entry.`,
  'settings.lookaround': (pattern) => `Masking exceptions regex ${pattern}: only the value itself is checked, so the parts looking before or after it have no effect.`,

  // src/sandbox.ts: why the OCR inspector cannot start (p: LaunchProblem; wide: the setup command
  // naming another Python, for why "wide")
  'sandbox.problem': (p, wide) => launchProblem(p, wide),
  // src/inspect.ts: the server's log, after [inspector]. setup: the inspector's setup command
  'inspector.timeout': 'Did not finish in time; starting it again.',
  'inspector.launchFailed': (name) => `Could not build the start command: ${name}`,
  'inspector.problem': (p, setup, wide) => `${launchProblem(p, wide)}. ${p.why === 'python' ? `Install it with ${setup}` : `To check, run ${setup}`}.`,
  // command: the inspector's Python
  'inspector.missing': (command, setup) => `${command} is missing. Install it with ${setup}.`,
  'inspector.startFailed': (reason) => `Could not start: ${reason}`,
  'inspector.exited': (code, setup) => `The OCR inspector exited without answering (exit code ${code}). Check the [inspector] lines above and run ${setup}.`,
  'inspector.tooLong': 'The answer was too long; starting it again.',
  'inspector.otherLines': (setup) => `The OCR inspector printed other diagnostic lines (their content is not logged, as the file could be in it). If it is a setup problem, ${setup} says more.`,

  // src/shadow.ts, src/shadow-watch.ts, src/shadow-slot.ts: the server's log, after [shadow]
  'shadow.timeout': 'Did not finish in time; starting it again.',
  'shadow.launchFailed': (name) => `Could not build the start command: ${name}`,
  // why: a LaunchProblem's code (python, platform, wide, sandbox)
  'shadow.notLaunched': (why) => `The detection model is not started (${why}). See docs/model-shadow.md (in Korean).`,
  'shadow.startFailed': 'Could not start the detection model.',
  'shadow.unknownLine': 'The detection model printed an unknown diagnostic line (its content is not logged, as text sent could be in it).',
  'shadow.startError': (code) => `Could not start the detection model: ${code}`,
  'shadow.exited': (code) => `The detection model exited without answering (exit code ${code}).`,
  'shadow.tooLong': 'The answer was too long; starting it again.',
  'shadow.unusable': 'The detection model cannot be used (packages missing or the sandbox check failed). Check the [shadow] lines above.',
  'shadow.candidatesRead': (name) => `Could not read the candidates file, so starting with none (${name}).`,
  'shadow.candidatesSave': (code) => `Could not save the candidates file (${code}). It is saved again next time.`,
  'shadow.sessionsSave': (name) => `Could not record the sessions (${name}).`,
  // kept: the candidates are kept (the vault is on file)
  'shadow.off': (kept) => (kept ? 'AI watch mode is off. The candidates are kept and show again when you turn it back on.' : 'AI watch mode is off. Values are remembered in memory only, so the candidates and judgments were dropped too.'),

  // src/judge-server.ts: the server's log, after [judge]. why: a JudgeProblem's code (src/sandbox.ts)
  'judge.timeout': 'A judgment did not finish in time; closing the judge server.',
  'judge.launchFailed': (name) => `Could not build the judge server's start command: ${name}`,
  'judge.notLaunched': (why, folder) => `The judge server is not started (${judgeWhy(why, folder)}). ${why === 'missing' ? 'Run npm run judge-setup to install it.' : 'See docs/context-block.md (in Korean).'}`,
  'judge.startError': (code) => `Could not start the judge server: ${code}`,
  'judge.exited': (code) => `The judge server exited before it was ready (exit code ${code}).`,
  'judge.notReady': 'The judge server was not ready in time; closing it.',

  // src/redact.ts: the server's log, after [redact]
  'redact.otherLines': 'The process redacting an image printed other diagnostic lines (their content is not logged, as the file could be in it).',

  // src/shadow-models.ts: why a shadow-mode model could not be fetched (after "<file>: " for one file)
  'models.noRepo': 'No repository to download from',
  'models.notFound': 'Could not find the model on Hugging Face. Check your internet connection (behind a proxy, set both HTTPS_PROXY and NODE_USE_ENV_PROXY=1: Node does not use HTTPS_PROXY without NODE_USE_ENV_PROXY)',
  'models.gone': (name) => `The ${name} model pinned on Hugging Face is not there. It may have been taken down or moved`,
  // why: an error code, or "HTTP <status>"
  'models.fetchFailed': (why) => `Could not download (${why})`,
  'models.size': 'Not downloaded: the size differs from the pinned one',
  'models.cut': (name) => `The download was cut off (${name})`,
  'models.hash': 'Discarded: the hash differs from the pinned one',
  // code: the system's error code (ENOSPC: the disk is full)
  'models.write': (code) => `Could not write what was fetched to the file (${code}). Check the disk space`,

  // src/sent-files.ts: the server's log, after [warn] (the records of the images/PDFs left out)
  // code: the read error's code, undefined when it was read but not understood (name: the error's)
  'held.loadFailed': (code, name) => `${code ? "Could not read the record file of the Excluded files list. This run's records are not saved" : 'Could not make sense of the record file of the Excluded files list, so starting with no records. It is written anew at the next change'}: ${code ?? name}`,
  'held.cleared': "Deleted the record file of the Excluded files list so no forgotten value stays in it (this run's records are written at the next change)",
  'held.hmacLeft': (code) => `HMACs of forgotten values remain in the record file of the Excluded files list (it could be neither written nor deleted): ${code}`,
  'held.saveFailed': (code) => `Could not save the records of the Excluded files list (they are saved again at the next change): ${code}`,

  // src/stats.ts: the server's log, after [warn]. path: the stats file
  'stats.resetFailed': (reason) => `Could not reset the stats: ${reason}`,
  'stats.ackDropped': 'Could not read the numbering generation file, so the acknowledgments of exposed secrets are dropped (the warning list is kept).',
  'stats.exposedDropped': (path) => `Remembered secrets were renumbered, so the list of exposed secrets in ${path} is dropped.`,
  'stats.badShape': (path) => `${path} is not in the expected format, so the stats start over.`,
  'stats.readFailed': (path) => `Could not read ${path}, so the stats start over.`,

  // src/learn.ts: the [learn] log line, counts only (r: LearnReport, its missing a count and its added
  // "KIND+n" pairs joined; max: where a pattern's walk stops)
  'learn.summary': (r, max) => {
    const skipped = [r.known && `already remembered ${r.known}`, r.onSight && `caught anyway when they appear ${r.onSight}`, r.weak && `too weak ${r.weak}`].filter(Boolean).join(', ');
    const files = `${r.projects !== undefined ? `${plural(r.projects, 'project')}, ` : ''}${r.credentials !== undefined ? `${plural(r.credentials, 'credential file')}, ` : ''}${plural(r.files, 'file')}${r.missing ? `, ${plural(r.missing, 'pattern')} with no matching file` : ''}${r.skippedFiles ? `, ${plural(r.skippedFiles, 'file')} skipped` : ''}${r.samples ? `, ${plural(r.samples, 'example file')} not read` : ''}${r.truncated ? `, ${plural(r.truncated, 'pattern')} stopped at ${max} entries (too broad)` : ''}`;
    return `${files}: ${r.added || 'no new values imported'}${skipped ? ` (not imported: ${skipped})` : ''}`;
  },

  // src/report.ts: a seed phrase on the dashboard, by its word count
  'report.words': (n) => plural(n, 'word'),

  // src/diagnostics.ts: the diagnostics summary the user copies into a report (no values, entries or addresses)
  'diag.title': 'TrustButMask diagnostic summary (no values, config entries or addresses)',
  // version: the package's, or { running, disk } when updated but not restarted; system: "platform release (arch)"
  'diag.version': (version, system, node) => `Version ${typeof version === 'string' ? version : `${version.running} (${version.disk} on disk, not restarted)`} · ${system} · Node ${node}`,
  // keyStore: why there is no key store, when memory-only for that; since: the oldest record, shown when
  // it is not the start (other)
  'diag.memory': (persistent, keyStore, started, since, other) => `Remembered values ${persistent ? 'in the vault file (kept across restarts)' : keyStore ? `in memory only (no key store: ${keyStore})` : 'in memory only'} · started ${started}${other ? ` · records since ${since}` : ''}`,
  'diag.counts': (requests, blocked, upstream, restore) => `Requests ${requests} · blocked ${blocked} · API errors ${upstream} · response restore errors ${restore}`,
  // pairs: [what, count], worded by tally
  'diag.reasons': (n, pairs) => `Reasons for ${plural(n, 'block or error', 'blocks and errors')}: ${tally(pairs)}`,
  'diag.unresolved': (pairs) => `Placeholders not restored (records total): ${tally(pairs)}`,
  'diag.late': (n) => `Text sent earlier without masking (holding values learned later, records total): ${n}`,
  'diag.kinds': (pairs) => `Remembered values (by type): ${tally(pairs)}`,
  // more: [how many, how many shown] when not all are shown
  'diag.egress': (more) => `Final check diagnostics (most recent first${more ? `, ${more[1]} of ${more[0]}` : ''}):`,
  'diag.metadata': (removed, unclean, why) => `Image and PDF metadata (records total): removed categories ${removed.join(', ') || 'none'} · not cleaned ${unclean}${why.length ? ` (${tally(why)})` : ''}`,
  // s: src/diagnostics.ts DiagnosticsInput settings (counts and switches)
  'diag.settings': (s) => `Settings (including ${plural(s.include, 'shared file')}): Words to mask ${s.dictionary} · Domains to mask ${s.domains} · Masking exceptions ${s.allow} · images and PDFs ${s.allowBinary ? `sent (${binaryWay(s)})` : 'blocked'} · importing credential files ${s.learnCredentials ? 'on' : 'off'} · importing project secret files ${s.learnProjects ? 'on' : 'off'} · unprotected types ${s.skipKinds?.length ? s.skipKinds.join(',') : 'none'} · API address ${s.customUpstream ? 'changed' : 'default'}`,
  // problem: the inspector's state as a code; files: inspectFail as it applies (DIAG_FILES)
  'diag.inspector': (problem, files) => `OCR inspector: not ready (${problem}) · meanwhile ${DIAG_FILES[files] ?? files}`,
  'diag.shapes': (shapes) => `Request shapes not seen before (this run): ${shapes.join(', ')}`,
  // required: requests without the token are refused; a: per state, { n, cowork, refused } counts
  'diag.token': (required, a) => {
    const cowork = (/** @type {{ cowork: number }} */ x) => (x.cowork ? ` (Cowork ${x.cowork})` : '');
    return required
      ? `Request token (this run, blocked without it): matching ${a.ok.n}${cowork(a.ok)} · blocked (missing) ${a.missing.refused} · blocked (wrong) ${a.wrong.refused}${a.unavailable.refused ? ` · blocked (no token file) ${a.unavailable.refused}` : ''}`
      : `Request token (this run, check off): matching ${a.ok.n}${cowork(a.ok)} · missing ${a.missing.n}${cowork(a.missing)} · wrong ${a.wrong.n}${cowork(a.wrong)}`;
  },
  // sh: the shadow-mode counts; kinds: each kind shown with its candidates and judgments (name: judged
  // one, not, unsure, masked). The first counts are this run's, the candidates are kept across runs
  'diag.shadow': (sh, kinds) => {
    const kind = (/** @type {Record<string, any>} */ k) => `${kindName(k.kind)} candidates ${k.candidates} (judged yes ${k.name ?? 0}, no ${k.not ?? 0}, unsure ${k.unsure ?? 0}, masked ${k.masked ?? 0})`;
    return `AI watch mode: texts received this run ${sh.queued} · read ${sh.readSecond ? `by first model ${sh.read}, by second model ${sh.readSecond}` : sh.read} · dropped ${sh.dropped} · failed ${sh.failed} · ${kinds.map(kind).join(' · ')}${sh.problem ? ` · detection model not ready (${sh.problem})` : ''}`;
  },
  'diag.learned': (l) => `Import from files: paths ${l.patterns} · files read ${l.files} · values imported ${l.added} · paths not found ${l.missing} · files skipped ${l.skippedFiles}`,

  // src/keystore.ts: where the vault key is and why it cannot be used. kind: file, keychain, secret or
  // dpapi (KEY_PLACES); id: its path or item. where: a place as keystore.place words it. why: the
  // tool's own message (English), or for DPAPI one of these entries (keystore.psTimeout, notKey…)
  'keystore.place': (kind, id) => `${KEY_PLACES[kind]} ${id}`,
  // WSL before a key exists: the keyring's item, or else the DPAPI file
  'keystore.placeEither': (secret, dpapi) => `${KEY_PLACES.secret} ${secret} or ${KEY_PLACES.dpapi} ${dpapi}`,
  'keystore.unsupported': (platform) => `key store (not supported on ${platform})`,
  // value: as written in JSON (quoted)
  'keystore.badMode': (value) => `TRUSTBUTMASK_VAULT must be "memory" or "file" (now: ${value})`,
  'keystore.notKey': (where) => `${where} is not a 32-byte key`,
  'keystore.missing': (where) => `${where} is missing, so the vault file cannot be decrypted`,
  'keystore.noSecurity': 'no `security` command',
  'keystore.toolFailed': (tool, why) => `The ${tool} command failed: ${why}`,
  'keystore.readBack': (where, why) => `Could not read ${where} back after saving it: ${why}`,
  'keystore.changed': (where) => `Another process changed ${where} while it was being created. Restart`,
  'keystore.noSecretTool': 'no `secret-tool` command; install libsecret-tools',
  'keystore.noSecretService': (why) => `no Secret Service: ${why}`,
  'keystore.psTimeout': (seconds) => `no response within ${plural(seconds, 'second')}`,
  // protect: encrypting (else decrypting)
  'keystore.dpapiFailed': (protect, why) => `DPAPI ${protect ? 'encryption' : 'decryption'} failed: ${why}`,
  'keystore.noPowershell': 'cannot run `powershell.exe` (WSL interop is off, or it is neither on the PATH nor under /mnt/c)',
  // why: the failure, its final periods taken off; path: the DPAPI key file no vault uses yet
  'keystore.deleteToRetry': (why, path) => `${why}. No vault file uses ${path}, so to create a new key, delete this file`,
  'keystore.roundTrip': 'DPAPI did not return the key unchanged',
  'keystore.noDpapi': (why) => `cannot use DPAPI: ${why}`,
  'keystore.raced': (where) => `Another process created ${where} meanwhile. Restart`,
  'keystore.noStore': (platform) => `no supported key store on ${platform}`,

  // src/service.ts: the always-on service as install and uninstall report it (name: the launchd label
  // or systemd unit; why: the failure, as the program said it or as service.wslWhy words it)
  'service.bootstrapFailed': (why) => `launchctl bootstrap kept failing for 30 seconds: ${why}`,
  // target: the launchd service target (gui/<uid>/<label>)
  'service.notStopped': (target) => `The registered service (launchd agent) did not stop within 25 seconds. Check it with launchctl print ${target}, stop it with launchctl bootout ${target}, then run this again`,
  'service.started': (name) => `${name} started`,
  // where: the log file, or the command that shows it
  'service.log': (where) => `Log ${where}`,
  'service.removed': (name) => `${name} stopped and removed`,
  'service.none': SERVICE_NONE,
  // value: as written in JSON (quoted)
  'service.newline': (value) => `A systemd unit cannot hold a line break: ${value}`,
  'service.noSystemctl': 'no systemctl command',
  'service.noSystemd': (why) => `Cannot use systemd --user (${why}). On WSL, put systemd=true under [boot] in /etc/wsl.conf and restart WSL`,
  // wsl: under WSL, where it keeps the proxy up with the distro
  'service.linger': (wsl) => (wsl ? 'To start TrustButMask whenever WSL starts: loginctl enable-linger (recommended)' : 'To keep it running after you log out: loginctl enable-linger'),
  // uninstall without a unit, when the WSL keep-awake was there: warn, something could not be taken
  // out or checked; removed, something was
  'service.keepLeft': (warn, removed) => (warn ? (removed ? 'WSL keep-awake removed only in part' : 'Could not remove or check WSL keep-awake') : removed ? 'Only WSL keep-awake was left; removed it' : SERVICE_NONE),
  // why a Windows program failed: its exit code when it ran, else whether it timed out
  'service.wslWhy': (code, timedOut) => (code !== undefined ? `exit code ${code}` : timedOut ? 'no response' : 'cannot run Windows programs'),
  'service.keepNotHome': (home) => `WSL keep-awake not added: HOME (${home}) is not the account's home folder. ${KEEP_OPEN}`,
  'service.keepBadName': `WSL keep-awake not added: the distribution name (WSL_DISTRO_NAME) or the user name is empty or has characters that cannot go in a command. ${KEEP_OPEN}`,
  'service.keepFailed': (why) => `Could not add WSL keep-awake (${why}). ${KEEP_OPEN}`,
  // value: the Run key's value name, as the startup apps list shows it
  'service.keepAdded': (value) => `Keeps WSL awake when you log in to Windows (${value} in Startup apps)`,
  'service.keepNotNow': (why) => `Could not start it now (${why}). Keep a WSL terminal open until you next log in to Windows`,
  // retry: say first to remove it again from a WSL terminal
  'service.keepUnsure': (why, retry, value) => `Could not check whether WSL keep-awake is left (${why}). ${retry ? 'Remove it again from a WSL terminal, or turn' : 'Turn'} off ${value} in Startup apps in Windows Settings if it is there`,
  'service.notHome': (home) => `HOME ${home} is not the account's home folder`,
  'service.noDistro': 'the distribution name WSL_DISTRO_NAME is not known',
  'service.keepRemoved': (value) => `WSL keep-awake removed (${value} in Startup apps)`,
  'service.keepRemoveFailed': (why, value) => `Could not remove WSL keep-awake (${why}). Turn off ${value} in Startup apps in Windows Settings`,
  'service.keepStopped': 'Stopped the process keeping WSL awake',
  // no service manager: how to stop or restart, and where the log is
  'service.manual': '(if started with npm start: stop it with Ctrl-C in that terminal)',
  'service.manualLogs': '(the terminal where npm start runs)',
  'service.noManager': (platform) => `No supported service manager on ${platform}`,
  'service.noneHere': 'nothing registered on this platform',

  // src/update.ts: `trustbutmask update`. The ✗ before a stop and the indent of a line under it stay in
  // code. from, to: versions ('' when not known); self: the command to run again; why: git's first line
  'update.notGit': 'This folder was not cloned with git, so it cannot be updated. Download the new version and run the install script again.',
  'update.detached': 'Not updated: a commit is checked out instead of a branch (detached HEAD).',
  'update.detachedFix': 'Go back to main, then run this again: git checkout main',
  'update.changed': 'Not updated: files in this folder have changes. Stopped so as not to overwrite them.',
  'update.changedFix': 'If you do not need the changes, undo them with git checkout -- . and run this again.',
  'update.noUpstream': (branch) => `The ${branch} branch follows no remote branch, so there is nowhere to update from.`,
  'update.cannotAsk': 'Cannot ask for confirmation. To continue without asking, add --yes.',
  'update.confirm': 'Continue? [y/N] ',
  'update.nothingChanged': 'Nothing was changed.',
  // label: the install's profile
  'update.installFailed': (label) => `The install script failed (${label}). The new version is already downloaded.`,
  'update.installFailedFix': 'Fix the error above and run this again: it runs the install script again. Do not go back to the earlier version: it may not read the vault file the new version wrote, and every request may be blocked.',
  'update.restartFailed': 'Could not restart TrustButMask with the new code. Restart it yourself (docs/en/guide.md "Restarting and stopping TrustButMask").',
  // pull: the plan runs after a pull, else it finishes what an earlier update left; labels: the profiles
  'update.restartOnly': (pull) => `No profile to install again, so only the background service is restarted${pull ? ' after downloading' : ''}.`,
  'update.reinstall': (pull, labels) => `${pull ? 'After downloading, the install script runs again for' : 'To finish, the install script runs again for'}: ${labels.join(', ')}`,
  'update.legacy': "Profiles installed with an earlier version have no record of their install options, so they are installed again with the default options and with the environment variables set in the service (with no service, only the port in the settings' address). If you installed with --no-settings, --dev or other environment variables, run the install again yourself with them once this finishes.",
  'update.noRecord': (pull) => `No install records, so ${pull ? 'it only downloads' : 'there is nothing to do'}. If you run TrustButMask with npm start, start it again.`,
  'update.skipped': (labels) => `Skipped (no settings file; the profile was deleted): ${labels.join(', ')}`,
  // upstream: the remote branch followed
  'update.ownCommits': (upstream) => `Not updated: this folder has commits that are not in ${upstream}. Stopped so as not to overwrite them.`,
  'update.ownCommitsFix': (upstream) => `Sort them out yourself: git log ${upstream}..HEAD`,
  'update.unfinished': (from) => `The install of the downloaded version${from ? ` (${from})` : ''} did not finish.`,
  'update.oldNode': 'The downloaded version cannot run on this Node. Install Node as shown above and run the install script again.',
  'update.checking': (upstream) => `Checking for a new version (${upstream}).`,
  'update.checkFailed': (why) => `Could not check for a new version: ${why}`,
  'update.resumed': (from) => `Finished the update${from ? `: ${from}` : ''}.`,
  'update.resumedOffline': (from, self) => `Finished the update${from ? `: ${from}` : ''}. Could not check for a newer version. When the network is back, run ${self} again.`,
  'update.fetchFailed': (why) => `Could not download the new version: ${why}`,
  'update.fetchFailedFix': 'Check the network, then run this again.',
  'update.upToDate': (from) => `Already up to date${from ? ` (${from})` : ''}.`,
  // count: the new commits
  'update.versions': (from, to, count) => `${from && to && from !== to ? `${from} → ${to}` : `${to || from || 'new commits'}`} (${plural(count, 'commit')})`,
  'update.todo': 'To do when updating (CHANGELOG):',
  'update.owedToo': 'The install of the downloaded version did not finish, so it is done together with the new version after downloading.',
  'update.pullFailed': (why) => `Could not download: ${why}`,
  'update.undoFailed': (why) => `The new version cannot run on this Node, and going back to the earlier version failed: ${why}`,
  // commit: the one to go back to
  'update.undoFix': (commit) => `Go back yourself: git reset --keep ${commit}`,
  'update.undone': (from) => `The new version cannot run on this Node, so it was rolled back to the earlier version${from ? ` (${from})` : ''}.`,
  'update.undoneFix': (self) => `Install Node as shown above, run the install script again (that sets the Node the trustbutmask command uses), then run ${self} again.`,
  'update.resumedOld': (from) => `Finished installing the downloaded version${from ? ` (${from})` : ''}. Download the new version after upgrading Node.`,
  'update.done': (from, to) => `Updated${from && to && from !== to ? `: ${from} → ${to}` : ''}. CHANGELOG.md has what changed.`,

  // The commands' usage (scripts/help.ts and each command's --help): the labels, the argument
  // placeholders in a usage line, and the refusal of an unknown argument
  'usage.label': 'Usage:',
  'usage.options': 'Options',
  'usage.argOptions': '[options]',
  'usage.argCommand': '<command>',
  'usage.argName': '<name>',
  'usage.argFile': '<file>',
  'usage.line': (usage) => `Usage: ${usage}`,
  // arg: an option (it starts with -) or a stray word
  'usage.unknownArg': (arg) => `Unknown ${arg.startsWith('-') ? 'option' : 'argument'}: ${arg}`,
  'usage.helpFlag': 'Add --help for details.',

  // scripts/check-node.mjs: a Node that cannot run TrustButMask (version: this Node's; min: the
  // floor; path: where this Node is). Loaded on any Node: keep this table plain old JS
  'node.modifierBug': (version) => `The regex engine of this Node (${version}) has a bug that sometimes gets the case wrong in modifier groups ((?i:…)). The built-in detection rules were changed to avoid it, but if you used (?i:…) in a dictionary (Words to mask) regex in the config, its values may be missed.`,
  'node.path': (path) => `Path ${path}`,
  'node.fixedIn': 'Fixed in Node 26.14.0 and later.',
  'node.tooOld': (min, version) => `TrustButMask needs Node ${min} or later (25.4 or later for 25). This Node is ${version}.`,
  'node.modifiers': (version) => `This Node (${version}) does not handle regex modifiers correctly, so some values are missed.`,
  'node.olderMiss': 'Earlier versions miss some values because they handle regexes differently.',
  'node.rerunService': 'If you use the background service, run this again too after installing Node. The Node the service uses is set at install.',
  // records: where the install records are (they hold the options and env it was given)
  'node.rerunAsInstalled': (records) => `Run it with the same options (--no-service, --dev and so on) and environment variables (those starting with TRUSTBUTMASK_, and CLAUDE_CONFIG_DIR) you installed with. If you installed with a recent version, they are kept in ${records}.`,
  // several: more than one version manager's command follows
  'node.installWith': (several) => `Install the latest Node LTS, then run this again. These are the commands of the installers on this computer${several ? ': you need only the one you use' : ''}.`,
  'node.installFromSite': 'Download the latest Node LTS from https://nodejs.org, install it, then run this again.',
  'node.aptTooOld': "The nodejs of distribution packages (apt, dnf) is usually too old to use. Follow nodejs.org's instructions for Linux (nvm and so on).",

  // scripts/check-user.mjs: run as another user than the one it would install for (via: sudo, doas
  // or pkexec; user: the one who ran it, when known)
  'user.homeOwner': (home) => `Stopped: the home folder (${home}) is not owned by the current user.`,
  'user.homeOwnerWhy': "Running as another user while keeping the home folder (sudo -E, su -m and so on) leaves files owned by the current user in that home, and the Claude Code of that home's owner is not protected.",
  'user.homeOwnerFix': "Log in as the home folder's owner and run the same command again.",
  'user.via': (via, user) => `Stopped because it was run with ${via}. Run TrustButMask as the user who uses Claude Code${user ? ` (${user})` : ''}.`,
  'user.viaWhy': "Run as root, it installs into root's home or leaves files owned by root in the user's home, and that user's Claude Code is not protected.",
  'user.viaFix': (via) => `Run the same command again without ${via}.`,
  'user.nothingChanged': 'Nothing was changed.',

  // scripts/cli.mjs: `trustbutmask help` (each command's line) and its refusals
  'cli.status': 'Shows whether Claude Code goes through the proxy',
  'cli.dashboard': 'Shows the dashboard address (--open: open it in a browser)',
  'cli.connect': 'Connects to the proxy again',
  'cli.disconnect': 'Disconnects from the proxy (new sessions send without protection)',
  'cli.update': 'Downloads the new version and installs it again with the options you installed with',
  'cli.install': 'Runs the install script',
  'cli.uninstall': 'Uninstalls TrustButMask',
  'cli.inspectorSetup': 'Installs the OCR inspector, which reads text in images and PDFs',
  'cli.shadowSetup': 'Installs the detection models of AI watch mode',
  'cli.coworkPlugin': 'Creates the plugin file to upload to Cowork in the Claude desktop app',
  'cli.language': 'Shows or changes the screen language (ko, en)',
  'cli.version': 'Shows the version',
  // example: a command's --help; guide: the user guide's path
  'cli.more': (example, guide) => `Add --help after a command to see its usage (for example ${example}).\nGuide: ${enGuide(guide)}`,
  // command: one of the list, given after help or version
  'cli.helpOf': (command) => `For the usage of ${command}, run trustbutmask ${command} --help.`,
  'cli.versionHelp': 'Shows the TrustButMask version.',
  'cli.unknownCommand': (command) => `Unknown command: ${command}`,
  'cli.seeList': 'Run trustbutmask help for the list of commands.',
  'cli.runFailed': (why) => `Could not run: ${why}`,

  // scripts/launcher.mjs goneLines: the folder or the Node an install named is gone (path: under ~;
  // command: the install script's, to copy; records: where the install records are)
  'gone.repo': (path) => `The installed folder (${path}) is gone. ${goneEffect('that folder')}`,
  'gone.repoMoved': (command, records) => `If you moved the folder, run the install script again in the new folder (${command}). ${goneAgain(records)}`,
  'gone.repoDeleted': (command) => `If you deleted it, clone it again and run the install script again in the cloned folder, or, to stop using it, uninstall from that folder (${command}).`,
  'gone.node': (path) => `The Node set at install (${path}) is gone. ${goneEffect('that Node')}`,
  'gone.nodeFix': (command, records) => `Install Node, then run the install script again (${command}). ${goneAgain(records)}`,

  // scripts/update.ts: `trustbutmask update --help` and its refusal
  'update.help': "Downloads the new version and, for each installed profile, runs the install script again with the options and environment variables it was installed with. Before downloading, it shows the version change and the new version's to-do items and asks whether to go on. If files in the TrustButMask folder were changed or there are commits not on the remote, it stops so as not to overwrite them, and if the new version does not run on this Node, it undoes the download.",
  'update.yesHelp': 'Continues without asking',
  'update.onlyYes': 'The only option is --yes (continue without asking).',

  // scripts/switch.ts: `trustbutmask status | connect | disconnect`. settings: a profile's settings
  // file; command: one to copy. The "  ! " and "- " before a line stay in code
  // profiles: some are installed; since: when it was cut (local time)
  /** @param {'on' | 'off' | 'mixed' | 'none'} state @param {boolean} profiles @param {string} [since] */
  'switch.status': (state, profiles, since) =>
    `Proxy connection: ${{ on: 'Connected', off: 'Disconnected · Not protected', mixed: 'Disconnected for some profiles', none: profiles ? 'No profile to connect or disconnect' : 'Not installed' }[state]}${since ? ` (since ${since})` : ''}`,
  'switch.otherUrl': (settings) => `${settings}: left as is because ANTHROPIC_BASE_URL points to another address.`,
  // recorded: the install's options are known, so the command below has them
  'switch.noHooks': (settings, recorded) => `${settings}: left as is because it has no TrustButMask hooks. Run the install script again${recorded ? '' : ', with the options and environment variables you installed with, if any'}.`,
  'switch.gone': (settings) => `${settings}: left as is because the file is missing.`,
  'switch.unreadable': (settings) => `${settings}: left as is because it is not a valid settings file.`,
  'switch.failed': (why) => `Could not switch: ${why}`,
  'switch.noneToSwitch': (records) => `No profile can be connected or disconnected. Fix the reasons above, then run the install script again for that profile, with the options and environment variables you installed with. If you installed with a recent version, they are kept in ${records}.`,
  'switch.notInstalled': (command) => `No profile is installed. Install first with ${command}.`,
  'switch.offNew': 'New Claude Code sessions do not go through the proxy and send to Anthropic directly, without protection.',
  'switch.offOpen': 'Open sessions still go through it and are masked. To use them disconnected, close and reopen them.',
  'switch.offResume': 'If you resume an earlier conversation while disconnected (--resume, --continue), its earlier messages also go out without protection.',
  'switch.offReconnect': (command) => `To reconnect: ${command} (the dashboard's Manage tab works too)`,
  // via: the proxy variable set; host: the proxy's address NO_PROXY should name
  'switch.proxyRisk': (settings, via, host) => `${settings}: the environment variable ${via} is set and NO_PROXY does not exempt this address (${host}). Claude Code sends its requests, before they are masked, along with its login details, to that proxy in plain text instead of TrustButMask.`,
  // inSettings: NO_PROXY or no_proxy, when that settings file's env has one (it replaces the shell's)
  'switch.proxyFix': (settings, inSettings, host) => `Add ${host} to ${inSettings ? `env.${inSettings} in ${settings}` : 'NO_PROXY in the shell settings that start Claude Code'} and restart Claude Code (docs/en/guide.md "Status at session start").`,
  'switch.cutUntilFixed': (disconnect, connect) => `Until it is fixed, disconnect with ${disconnect}. Open Claude Code sessions keep sending plain text to that proxy even when disconnected, so close them too. Once it is fixed, reconnect with ${connect}.`,
  'switch.onOpen': 'Open sessions also go through the proxy and are masked from their next message.',
  // connect: asked to connect (else to disconnect)
  'switch.notAll': (connect) => (connect ? 'Some profiles are still disconnected. Check the reasons above.' : 'Some profiles are still connected. Check the reasons above.'),
  'switch.otherProxy': 'Connected, but Claude Code sends to another proxy. Follow the steps above.',

  // scripts/dashboard.ts: `trustbutmask dashboard`
  'dash.help': 'Shows the dashboard address. The address holds the token that opens the dashboard, so do not send it to anyone. Even when TrustButMask is not responding, it shows the address if the dashboard token exists, and says what to do.',
  'dash.openHelp': 'Also opens it in a browser',
  'dash.onlyOpen': 'The only option is --open (open it in a browser).',
  'dash.startProxy': 'Start TrustButMask.',
  // loaded: the service is loaded, so it is restarted (else started); the labels go before its commands
  'dash.startService': (loaded) => `${loaded ? 'Restart' : 'Start'} the background service. If that does not help, check the log.`,
  'dash.restartLabel': 'Restart',
  'dash.startLabel': 'Start',
  'dash.logLabel': 'Log',
  'dash.badConfig': 'Cannot read the config.',
  'dash.fixConfig': 'Fix the config file, then run this again.',
  'dash.noToken': (path) => `There is no dashboard token (${path}).`,
  'dash.tokenMade': 'TrustButMask creates it when it first starts.',
  'dash.notAnswering': (port) => `The dashboard is not responding on port ${port}. The address below opens once TrustButMask is up.`,
  'dash.openFailed': 'Could not open a browser. Open the address above yourself.',

  // scripts/language.mjs: `trustbutmask language`, and the OS-language line of install and the server
  'lang.help': 'Shows or changes the language of the dashboard, the commands, the hooks and the block messages. Without a language, shows the current one and why it is that one. A new language is used at once, without restarting TrustButMask; an open dashboard changes when you reload it.',
  'lang.values': 'Languages',
  'lang.onlyValues': 'The only values are ko (Korean) and en (English).',
  // lang: ko | en; why: chosenLanguage's (file, installed, os, unread)
  'lang.current': (lang, /** @type {'file' | 'installed' | 'os' | 'unread'} */ why) =>
    `The language is ${lang === 'ko' ? 'Korean' : 'English'} (${{ file: 'saved in the language file, by install, this command or the dashboard', installed: 'installed with a version from before the language choice', os: 'from your OS language', unread: 'the language file or state folder could not be read, so Korean for now' }[why]}).`,
  'lang.change': (command) => `To change it: ${command}`,
  'lang.set': (lang) => `Language set to ${lang === 'ko' ? 'Korean' : 'English'}. An open dashboard changes when you reload it.`,
  'lang.writeFailed': (why) => `Could not write the language file: ${why}`,
  // The line install and the server show when the language came from the OS, with lang.useThis of the other table
  'lang.fromOs': 'English (from your OS language).',
  // command: trustbutmask language (or the npm form); the way to switch to this table's language
  'lang.useThis': (command) => `For English: ${command} en`,

  // scripts/cowork-plugin.mjs and cowork-files.mjs: `trustbutmask cowork-plugin`
  'cowork.help': 'Creates the plugin file (zip) to upload to Cowork in the Claude desktop app. The plugin is the same hook as the one installed for Claude Code: it stops tool runs that hold placeholders not restored. If you move the repository folder or change Node, create it and upload it again. Run on WSL, it creates the file for the app on Windows.',
  // wsl: made for Windows (name: the zip's in the Downloads folder); path: the default out, elsewhere
  'cowork.outHelp': (wsl, name, path) => `Path of the file to create (default: ${wsl ? `${name} in the Windows Downloads folder` : path})`,
  'cowork.onlyOut': 'The only option is --out (path of the file to create).',
  'cowork.outMissing': 'Write the path of the file to create after --out.',
  'cowork.outWindows': 'Give --out a WSL path, not a Windows path.',
  'cowork.outWindowsExample': `For example, C:\\Users\\<user>\\Downloads is /mnt/c/Users/<user>/Downloads.`,
  'cowork.platform': 'A Cowork plugin can be created only on macOS or WSL.',
  'cowork.platformWhy': 'The Claude desktop app on Windows connects to TrustButMask installed in WSL. The steps are in the Cowork section of the guide.',
  'cowork.noDistro': 'Could not determine the WSL distribution name (WSL_DISTRO_NAME).',
  'cowork.noDistroFix': 'Run it directly in a WSL terminal.',
  'cowork.noWinHome': 'Could not find the Windows user folder.',
  // example: a path to give, with cowork.userArg for the user's folder
  'cowork.noWinHomeFix': (example) => `Set the path of the file to create with --out (for example --out ${example}).`,
  'cowork.userArg': '<user>',
  'cowork.notZip': 'The --out file name must end in .zip.',
  'cowork.noFolder': (path) => `No such folder: ${path}`,
  'cowork.noFolderFix': 'Set --out to a path in an existing folder.',
  'cowork.homeDiffers': (home, own) => `HOME (${home}) differs from this user's home folder (${own}).`,
  'cowork.homeDiffersFix': 'Run it in a WSL terminal where HOME is not changed.',
  'cowork.badNames': 'The WSL distribution name and the user name cannot go in the hook command if they have characters other than letters, digits, . _ and -.',
  // value: as written in JSON (quoted)
  'cowork.badHookArg': (value) => `This value has characters that cannot go in the hook command: ${value}`,
  'cowork.writeFailed': (code) => `Could not create the plugin file: ${code}`,
  // path: the zip, as Windows writes it on WSL
  'cowork.made': (path) => `Created the Cowork plugin file: ${path}`,
  // distro: the WSL distribution the hook calls (on WSL only)
  'cowork.upload': (distro) => `Upload this file on the plugins screen of the Claude desktop app. The hook works in the Cowork sessions started after installing it.${distro ? ` The hook calls TrustButMask in the WSL distribution ${distro}: if you delete or rename that distribution, create the file and upload it again.` : ''} The steps are in the Cowork section of the guide.`,

  // src/dashboard.ts: the server's log, after [warn] (the activity record the dashboard shows)
  'activity.readFailed': (why) => `Could not read the request log, so it starts over: ${why}`,
  'activity.saveFailed': (why) => `Could not save the request log: ${why}`,

  // scripts/inspector-setup.mjs and shadow-setup.mjs alike: the steps' titles and what fails in both
  'setup.stepPackages': 'Packages',
  'setup.stepSandbox': 'Sandbox',
  'setup.sandboxDetail': 'Starts it once with the network, writing and the home folder shut off, as TrustButMask does.',
  'setup.pipFailed': 'Could not install the packages. Check the errors above.',
  // code: the error's code, else its name
  'setup.portFailed': (code) => `Could not open a port to check the sandbox (${code}).`,
  'setup.reportIfAgain': 'If it happens again, please report it to the project.',

  // scripts/inspector-setup.mjs: `trustbutmask inspector-setup`. path: the --python value (a name,
  // path or version, uv takes 3.12), or python3; offFix's is the config file's. Paths are under ~
  'ocrSetup.help': (venv, venvCommand) => `Installs the OCR inspector, which reads text in images and PDFs (config inspectBinary). It creates a Python virtual environment in ${venv}, installs packages pinned by version and hash, downloads the OCR models ahead of time, then starts it once in the same sandbox as TrustButMask to check it. It uses uv if you have it, otherwise ${venvCommand} and pip. Without uv, an existing Python environment is used as it is.`,
  'ocrSetup.pythonHelp': 'Sets the Python to use (3.11 or later) by name or path (with uv, a version such as 3.12 works too)',
  'ocrSetup.onlyPython': 'The only option is --python (the Python to use).',
  'ocrSetup.pythonMissing': 'Write the name or path of the Python to use after --python.',
  // inspector.py warm_up's English line, as printed above
  'ocrSetup.checkLine': "If 'did not read its check line' shows above, the OCR engine could not read the digits of its test line. If it happens again, please report it to the project.",
  'ocrSetup.pythonNotFound': (path) => `Cannot find the Python given with --python (${path}).`,
  'ocrSetup.pythonNotFoundFix': 'Check the name or path, then run this again.',
  'ocrSetup.venvFailed': 'Could not create the Python environment. Check the errors above.',
  'ocrSetup.title': 'TrustButMask OCR inspector setup',
  'ocrSetup.stepPython': 'Python environment',
  'ocrSetup.uvNotFound': (path) => `If uv could not find the Python given with --python (${path}), change the name or version and run this again.`,
  'ocrSetup.noPython': 'Cannot find uv or python3.',
  'ocrSetup.noPythonFix': 'Install uv (https://docs.astral.sh/uv/) or Python 3.11 or later, then run this again. uv fetches a matching Python itself.',
  'ocrSetup.unknownVersion': (path) => `Could not determine the Python version of ${path}. Check that it is Python.`,
  'ocrSetup.tooOld': (path, version) => `Python 3.11 or later is needed (${path}: ${version}).`,
  'ocrSetup.tooOldFix': 'Install uv, or give Python 3.11 or later with --python, and run this again.',
  'ocrSetup.venvKept': 'The Python environment already exists; using it as it is.',
  'ocrSetup.stepModels': 'OCR models',
  'ocrSetup.modelsDetail': 'Starts the OCR inspector once to download them. The first time, this downloads tens of MB.',
  'ocrSetup.modelsMissing': 'Could not download the OCR models. Check the errors above.',
  'ocrSetup.modelsMissingFix': 'Run this again while connected to the internet.',
  'ocrSetup.unavailable': 'A package the OCR inspector needs is missing, or the OCR could not read the test text. Check the errors above.',
  'ocrSetup.unavailableFix': 'If a package is missing, running this again installs it.',
  // error: the inspector's own code (English), when it gave one
  'ocrSetup.notReady': (error) => `The OCR inspector is not ready${error ? ` (${error})` : ''}. Check the errors above.`,
  'ocrSetup.installThenRerun': 'Install it, then run this again.',
  // bwrap's own English errors, as printed above
  'ocrSetup.bwrapUserns': 'If bubblewrap could not start on Linux ("setting up uid map", "No permissions to create new namespace" or "Operation not permitted" above), this system does not let ordinary users create user namespaces.',
  'ocrSetup.bwrapApparmor': "From Ubuntu 23.10, AppArmor blocks it (kernel.apparmor_restrict_unprivileged_userns is 1). Check that you use your distribution's bubblewrap package (/usr/bin/bwrap), and that an administrator has not set user.max_user_namespaces or kernel.unprivileged_userns_clone (Debian-based systems) to 0.",
  'ocrSetup.sandboxNotReady': (error) => `The OCR inspector is not ready inside the sandbox${error ? ` (${error})` : ''}. Check the errors above.`,
  'ocrSetup.notBlocking': "If 'the sandbox does not block' shows above, the sandbox failed to block something it should. If it happens again, please report it to the project.",
  'ocrSetup.startFailed': (code) => `Could not start the OCR inspector (${code}).`,
  'ocrSetup.unknownReply': 'The OCR inspector sent an unrecognized reply.',
  // line: the start of what it printed (the ping holds no values)
  'ocrSetup.gotLine': (line) => `Line received: ${line}`,
  'ocrSetup.exited': (code) => `The OCR inspector exited without answering (exit code ${code}). Check the errors above.`,
  'ocrSetup.ready': 'OCR inspector ready',
  // before the service's restart command
  'ocrSetup.restartLabel': 'Restart',
  'ocrSetup.off': 'inspectBinary is "off" in the config, so TrustButMask does not use this OCR inspector.',
  'ocrSetup.offFix': (path) => `To use it, remove inspectBinary from ${path} or change it to "strip", then restart TrustButMask.`,
  // mode: the config's inspectBinary, strip, block or redact, and pdf its PDFs' (config.ts pdfMode); undefined when the config could not be read
  'ocrSetup.done': (mode, pdf) =>
    `Text in images and PDFs is now read. ${Object.hasOwn(IMAGE_DONE, mode) && Object.hasOwn(PDF_DONE, pdf) ? `${IMAGE_DONE[mode]}; ${PDF_DONE[pdf]}` : 'Files showing values to mask are left out, or their requests blocked, as the config (inspectBinary, inspectPdf) says.'}`,
  'ocrSetup.allBlocked': "However, allowBinary is false in the config, so for now every request with an image or PDF is blocked. Turn on Images & PDFs in the dashboard's Settings tab to check and send them.",
  'ocrSetup.noRestart': 'A running TrustButMask also uses it from the next file. No need to restart.',

  // scripts/shadow-setup.mjs: `trustbutmask shadow-setup` (names: the models', joined with ", ")
  // setup: inspector-setup's command; hub: "Hugging Face"; first, second: the two models' names
  'modelSetup.help': (setup, hub, first, second) => `Installs the detection models of AI watch mode. The OCR inspector must be installed first (${setup}). It downloads the model files at pinned versions from ${hub}, checks their SHA-256, and starts each model once in the same sandbox as TrustButMask to check it. By default it installs both models: ${first} (${FIRST_MODEL}) and ${second} (${SECOND_MODEL}).`,
  'modelSetup.modelHelp': (names) => `Installs one model only (${names})`,
  'modelSetup.onlyModel': 'The only option is --model (a model name).',
  'modelSetup.modelMissing': (names) => `Write a model name after --model: ${names}`,
  'modelSetup.title': 'TrustButMask AI watch mode detection model setup',
  'modelSetup.noInspector': 'The OCR inspector is not installed. The detection models share its Python environment and sandbox.',
  'modelSetup.noInspectorFix': 'Install it first, then run this again.',
  'modelSetup.noPip': "The OCR inspector's Python environment has no pip (it may have been created with uv).",
  'modelSetup.noPipFix': 'Install uv or add pip, then run this again.',
  'modelSetup.stepFiles': 'Model files',
  'modelSetup.filesBoth': `Downloading both models. The second (${SECOND_MODEL}) is about 300 MB.`,
  // size: the file's, in MB
  'modelSetup.fileKept': (size) => `${size}, hash matches`,
  'modelSetup.allKept': 'Already downloaded (hashes match).',
  'modelSetup.fetchFailed': (why) => `Could not download the model: ${why}.`,
  'modelSetup.filesMissing': 'Could not read the detection model files. Check the errors above.',
  'modelSetup.filesMissingFix': 'Running this again checks the files again.',
  'modelSetup.unavailable': 'A package the detection model needs is missing, or the sandbox failed to block something it should. Check the errors above.',
  // error: the model process's own code (English), or modelSetup.unknownReply or noReply
  'modelSetup.notReady': (error) => `The detection model is not ready inside the sandbox (${error}). Check the errors above.`,
  'modelSetup.ready': 'Detection model ready',
  // second: the second model was set up (a running proxy loads it only when it starts)
  'modelSetup.turnOn': (second) => `To turn it on, put "shadowMode": true in the config and restart TrustButMask (${second ? `even if it is already on, the second model, which looks for ${SECOND_MODEL}, is used only after a restart` : 'if it is already on, it reads from the next text without a restart'}).`,
  'modelSetup.unknownReply': 'an unrecognized reply',
  'modelSetup.noReply': (code) => `ended without answering, exit code ${code}`,

  // scripts/judge-setup.mjs (npm run judge-setup). github, hub: the sites' names; first: the default model
  'judgeSetup.help': (github, hub, first) => `Sets up the judge server for judging defined secrets (a feature being built, docs/context-block.md, in Korean). Fetches llama.cpp's pinned build from ${github} and a Gemma 4 model file at a pinned revision from ${hub}, checks their SHA-256, and starts the server once in the sandbox TrustButMask will use. The default model is ${first}; the model set up last is the one used.`,
  'judgeSetup.modelHelp': (names) => `The model to set up (${names}). gemma-4-26b-a4b is for computers with 32GB of memory or more`,
  'judgeSetup.title': 'TrustButMask judge server setup',
  'judgeSetup.unsupported': (system) => `There is no llama.cpp build for this system (${system}). Only macOS (Apple Silicon) and Linux (x64, arm64) are supported.`,
  'judgeSetup.stepBuild': 'Server',
  'judgeSetup.stepModel': 'Model file',
  'judgeSetup.checking': 'Checking the hash of a file fetched before, if any (tens of seconds for a model).',
  'judgeSetup.progress': (pct, got, total) => `${pct}% (${got}/${total}MB)`,
  'judgeSetup.fetchFailed': (why) => `Could not fetch it: ${why}.`,
  'judgeSetup.unpackFailed': 'Could not unpack the server. See the error above.',
  'judgeSetup.sandboxDetail': 'Starts it with a socket instead of the network, writing only in that folder.',
  'judgeSetup.notLaunched': (why, folder) => `The judge server cannot be started (${judgeWhy(why, folder)}).`,
  'judgeSetup.notReady': (error) => `The judge server did not answer in the sandbox (${error}).`,
  'judgeSetup.ready': 'Judge server ready',
  'judgeSetup.next': 'Recording what is judged is still being built, so for now this only sets it up (docs/context-block.md, in Korean).',

  // scripts/install.mjs: install and uninstall. path: under ~ unless said (settings: the profile's
  // settings.json; doc: a file in docs/); command: one to copy; why: an error's message as a
  // sentence; code: an error's code, else its name. Labels go before a status line or a command,
  // padded in code (status labels to 12 columns, command labels to 10 or 14: keep them short)
  'install.help': (services) => `Sets up this computer to use TrustButMask. It registers a background service (${services}) that starts TrustButMask when you log in, adds the proxy address, hooks and file guard rules to the Claude Code settings, and creates the trustbutmask command. uninstall undoes this.`,
  'install.optNoService': 'Does not register or remove the background service',
  'install.optNoSettings': 'Does not change the Claude Code settings',
  'install.optHarden': (command) => `Also adds settings that turn off Claude Code traffic that does not go through the proxy, and auto-updates (with auto-updates off, update with ${command})`,
  'install.optUnharden': 'Removes only the settings --harden added (leaves the rest)',
  'install.optDev': 'Used when changing this repository with Claude Code (leaves the repository folder out of the file guard rules)',
  'install.optPurge': 'With uninstall: also deletes what TrustButMask left (the vault file, the key in the key store, the state folder with the stats, dashboard token, OCR inspector and AI watch mode models, the TrustButMask config file, logs)',
  'install.optYes': 'With --purge: deletes without asking (for unattended runs)',
  'install.helpNotes': '--harden and --unharden cannot be used together, nor with --no-settings.\nWhere there is nowhere to register a background service (Windows, WSL without systemd), that step is skipped.\nSettings are merged into ~/.claude/settings.json (with CLAUDE_CONFIG_DIR, the settings.json in that folder), not overwritten. The file as it was before the first install is kept as settings.json.bak.',
  'install.guide': (path) => `Guide: ${enGuide(path)}`,
  // options: the ones it takes, joined with ", "
  'install.known': (options) => `Valid options: ${options}.`,
  'install.configDirRelative': (dir) => `CLAUDE_CONFIG_DIR is not an absolute path (${dir}). Claude Code resolves it differently from each folder it starts in, so there is no telling which settings.json to change. Change it to an absolute path and run this again.`,
  'install.hardenWith': '--harden cannot be used with uninstall or --unharden.',
  'install.unhardenUninstall': '--unharden cannot be used with uninstall. uninstall removes the --harden keys too.',
  'install.purgeOnlyUninstall': '--purge goes only with uninstall.',
  'install.purgeHow': (command) => `To delete: ${command}`,
  'install.purgeAlone': '--purge must remove both the background service and the settings before it can delete, so it cannot be used with other options.',
  'install.yesOnlyPurge': '--yes goes only with --purge.',
  // home: HOME as JSON (quoted)
  'install.noHome': (home) => `Could not determine the home folder (HOME=${home}), so nothing was deleted.`,
  // option: --harden or --unharden
  'install.settingsOnly': (option) => `${option} changes only settings.json, so it cannot be used with --no-settings.`,
  'install.recordsFailed': (path, code) => `Could not tidy the install records in ${path} (${code}). Check the folder permissions and run this again.`,
  'install.stateDirOpen': (path) => `Other accounts can see the ${path} folder, and its permissions could not be narrowed. Check the folder's owner and change its permissions so only you can read and write it (700).`,
  'install.fixConfig': 'Fix the config and run this again. Nothing was changed.',
  // name: the environment variable; value: as given, unexpanded
  'install.tildePath': (name, value) =>
    `${name} starts with ~ (${value}). A ~ inside quotes is not turned into your home folder, so it would point at a folder named ~ under the folder this is run in. Change it to "$HOME/…" or an absolute path and run this again.`,
  'install.relativePath': (name, value) =>
    `${name} is not an absolute path (${value}). A relative path names a different file depending on the folder the command is run in. Change it to an absolute path and run this again.`,
  'install.configMissing': (path) =>
    `The config file TRUSTBUTMASK_CONFIG names is not there (${path}). As it is, TrustButMask runs on the default settings, without the words and domains to mask you meant that file to hold. If the path is wrong, fix it and run this again. If it is right, the file is made when you save settings in the dashboard.`,
  // removed: an uninstall removed them; otherwise the install script's command stands in their place.
  // count: how many such commands
  'install.hookByHand': (backup, removed, count) =>
    `${count === 1 ? 'A TrustButMask hook command put in or changed by hand was' : `${count} TrustButMask hook commands put in or changed by hand were`} ${removed ? 'removed' : `replaced with the install script's ${count === 1 ? 'command' : 'commands'}`}. Anything you had added to ${count === 1 ? 'it' : 'them'} is in the copy of settings from before the change (${backup})${removed ? '' : '. To keep using it, put it in a hook of its own'}. The copy may hold the request token, so only you can read it.`,
  // off: the profile is disconnected (src/switch.ts), so the leak comes when it is connected again;
  // inSettings: NO_PROXY or no_proxy, when settings' env has one (it replaces the shell's)
  'install.proxyRisk': (via, off, settings, inSettings, doc) =>
    `The environment variable ${via} is set and NO_PROXY does not exempt 127.0.0.1. ${off ? 'Once reconnected' : 'As it is'}, Claude Code sends its requests, before they are masked, along with its login details, to that proxy in plain text instead of TrustButMask. Add 127.0.0.1 to ${inSettings ? `env.${inSettings} in ${settings}` : 'NO_PROXY in the shell settings that start Claude Code'} and restart Claude Code (${enGuide(doc)} "Status at session start").`,
  'install.labelService': 'Service',
  'install.serviceFailed': (why) => `Could not register the background service: ${why}`,
  'install.serviceFailedWhy': 'The settings were not changed. While TrustButMask is off, every Claude Code request fails.',
  'install.startLabel': 'Start',
  'install.logLabel': 'Log',
  'install.notAtLogin': 'Could not register it to start at login.',
  // key: the settings key of the wrong shape (one of SETTINGS_SHAPES); settings: its full path
  'install.badShape': (settings, key) => `${settings}: ${SETTINGS_SHAPES[key]}. Fix it and run this again.`,
  'install.nothingServiceOnly': 'Nothing was changed. To remove only the background service, run this again with --no-settings.',
  // settings: its full path
  'install.notJsonObject': (settings) => `${settings} is not a valid JSON object. Fix it and run this again.`,
  // key: a --harden key (env.X, or a settings key); value: the user's, as JSON
  'install.keptValue': (key, value) => `${key} is already set to ${value}, so it was left as is.`,
  'install.labelSettings': 'Settings',
  'install.settingsDone': (settings, changed) => `${settings}: ${changed ? 'updated' : 'nothing to change'}`,
  'install.labelSwitch': 'Connection',
  'install.switchedOff': 'Left disconnected, as it was. New sessions do not go through the proxy and send without protection.',
  'install.reconnect': (command) => `To reconnect, use the dashboard's Manage tab or ${command}`,
  'install.labelGuard': 'File guard',
  // count: the permissions.deny rules in place
  'install.guardOn': (count) => `Claude cannot read the dashboard token or keys, or change the TrustButMask config, records or code (${plural(count, 'permissions.deny rule')})`,
  'install.guardDev': (path) => `--dev: this repository folder is left out (${path})`,
  'install.hardenOn': (count) => `${count} on`,
  // dir: the CLAUDE_CONFIG_DIR in that settings file's env; run: what this run does, to do there too
  /** @param {string} settings @param {string} dir @param {'install' | 'uninstall' | 'unharden'} run */
  'install.otherConfigDir': (settings, dir, run) =>
    `${settings} has CLAUDE_CONFIG_DIR (${dir}) in its env. If Claude Code reads the settings.json in that folder, ${{ uninstall: 'uninstall from that folder too', unharden: 'remove the --harden settings from that folder too', install: 'install into that folder too' }[run]}.`,
  // url: the ANTHROPIC_BASE_URL found; restart: this run does not restart a running proxy
  'install.baseKept': (url, settings, restart) =>
    `env.ANTHROPIC_BASE_URL is already set to ${url}, so it was left as is. As it is, requests do not go through the proxy. To keep sending to that address, copy it to upstream in the TrustButMask config, remove this value from ${settings}, and run this again${restart ? '. This install does not restart a running TrustButMask, so restart it yourself for upstream to apply' : ''} (docs/configuration.md, in Korean).`,
  // required: the proxy refuses requests without the token (the config's requireRequestToken)
  'install.tokenFileFailed': (code, required) => `Could not write the request token file, so the request token was not put in settings.json (${code}).${required ? REFUSED : ''} Make the folder of the vault file writable and run this again.`,
  // header: the request token header's name; tokenFile: where the token is
  'install.headersInShell': (settings, required, header, tokenFile) =>
    `ANTHROPIC_CUSTOM_HEADERS is set outside ${settings} (in the shell or elsewhere), so the request token was not put in settings.json (if it were, the value in settings.json would replace the shell's and drop the headers set there).${required ? `${REFUSED} Add the line ${header}: <contents of ${tokenFile}> to that value, or put "requireRequestToken": false in the config file.` : ' "requireRequestToken" is false in the config, so requests without the token are accepted too.'}`,
  'install.chmodFailed': (settings, code) => `Could not make ${settings}, which holds the request token, readable only by you (${code}). If other OS users on this computer can read that file, narrow its permissions yourself (chmod 600).`,
  // command: the trustbutmask command's path; records: the unnamed ones, joined; dir: the state folder
  'install.unnamedKeptCommand': (command, records, dir) => `Install records of an unknown profile remain, so ${command} was kept: ${records} (${dir}). Uninstall with that profile's CLAUDE_CONFIG_DIR.`,
  'install.serviceLeft': 'The background service remains, so TrustButMask keeps running. If you do not use it, remove the background service too.',
  'install.labelCommand': 'Command',
  // what: a path, or the key store keystore.place names
  'install.removed': (what) => `Deleted ${what}`,
  'install.removeFailed': (path, why) => `Could not delete ${path}: ${why}`,
  // path: settings.json's full path when that write failed
  'install.writeFailed': (path, why) => `Could not write ${path}: ${why}`,
  'install.useNpm': (path) => `Run it with npm run in this folder instead (${path}).`,
  'install.foreign': (path) => `${path} is a file TrustButMask did not make, so it was left as is.`,
  // same: the command was there already as it would be written
  'install.launcherDone': (same) => `trustbutmask: ${same ? 'nothing to change' : 'created'}`,
  // dir: the command's folder; path: the command
  'install.notOnPath': (dir, path) => `${dir} is not on PATH, so trustbutmask cannot run by name alone. Add this line to your shell settings (~/.zshrc or the like) and open a new terminal. Until then, run it by its full path (${path}).`,
  // --no-settings: settings, when its env has ANTHROPIC_CUSTOM_HEADERS (else the line goes where the
  // URL went); failed: the token file could not be written (its code)
  'install.noSettingsToken': (settings, header, tokenFile, failed) =>
    `With --no-settings, the request token was not put in the Claude Code settings. Add this line to ${settings !== undefined ? `ANTHROPIC_CUSTOM_HEADERS in ${settings} (it takes precedence over the shell's)` : 'ANTHROPIC_CUSTOM_HEADERS where you set ANTHROPIC_BASE_URL'}: ${header}: <contents of ${tokenFile}>${failed ? ` (that file could not be written: ${failed}. Make the folder of the vault file writable and run this again)` : ''}. Without it, TrustButMask blocks the requests. To skip the check, put "requireRequestToken": false in the config file.`,
  'install.otherProfiles': 'Nothing was deleted: TrustButMask is also installed for other Claude Code profiles. All profiles share the vault file, and their install records are in this folder too. Remove those profiles first, then run this again.',
  'install.unnamedRecords': (records, dir, command) => `Install records of an unknown profile: ${records} (${dir}). Run ${command} with that profile's CLAUDE_CONFIG_DIR.`,
  /** @param {'purge' | 'uninstall' | 'unharden' | 'harden' | 'install'} run */
  'install.title': (run) =>
    ({ purge: 'Uninstall TrustButMask (--purge)', uninstall: 'Uninstall TrustButMask', unharden: 'Remove the TrustButMask --harden settings', harden: 'Install TrustButMask (--harden)', install: 'Install TrustButMask' })[run],
  'install.purgeList': 'After removing the background service and the settings, this deletes the following. It cannot be undone.',
  // after a folder's path and its slash
  'install.ifEmpty': '(only if empty)',
  // mac: the key store is the Keychain (else Secret Service)
  'install.purgeKey': (mac) => `The TrustButMask key in ${mac ? 'the Keychain' : 'Secret Service'} (if any). Vault files at other paths, if any, can no longer be opened either.`,
  'install.purgeLeft': (paths) => `Kept, as their names are common and they may be your own files (they hold no values): ${paths}`,
  'install.cannotAsk': 'Cannot ask whether to delete. To delete without confirming, add --yes.',
  'install.askPurge': 'Delete all of it? [y/N] ',
  'install.settingsUnchanged': 'The settings and install records are unchanged. Fix the problem and run this again.',
  'install.labelRecord': 'Records',
  'install.labelLanguage': 'Language',
  // command: the language command to change it with (trustbutmask language, or the npm form)
  'install.languageUnread': (command) => `The language was not written: the language file or state folder could not be read. Text is in Korean for now. To set it: ${command} [ko|en]`,
  'install.languageFailed': (path, reason) => `Could not write the language file (${path}): ${reason}`,
  'install.languageStopped': 'The settings and the background service are unchanged. Fix the problem and run this again.',
  'install.stillUp': (port) => `Nothing was deleted: TrustButMask still responds on port ${port} (started with npm start, for example). The background service and settings are already removed. Stop TrustButMask, then run this again.`,
  'install.rerunLabel': 'Rerun',
  'install.labelPurged': 'Deleted',
  'install.places': (count) => plural(count, 'place'),
  'install.purgeFailed': (path, code) => `Could not delete ${path} (${code}).`,
  'install.labelKey': 'Key',
  'install.keyKept': 'The vault file could not be deleted, so the key in the key store was kept.',
  'install.noKeyLeft': 'No key left in the key store',
  'install.keyRemoveFailed': (why) => `Could not delete the key from the key store: ${why}`,
  'install.keyLeft': (doc) => `The TrustButMask key remains in the key store. To delete it yourself, see ${enGuide(doc)} "Deleting the vault file and key".`,
  'install.purgeFilesLeft': 'Some files could not be deleted. Check the permissions, then delete them yourself or run this again.',
  // settings: another profile's (full path); off: it is disconnected
  'install.otherProfileLeft': (settings, off) =>
    off ? `${settings} is a disconnected profile, so it does not go through the proxy now, but its hooks and install records remain. To remove that profile too, run this.` : `${settings} still points to this proxy. To remove that profile too, run this.`,
  // Linux with no secret-tool (keyToolWhere): a vault there already (it cannot start), or none yet
  'install.keyCannotOpen': (shellOnly, doc) => `${keyToolWhere(shellOnly)}, so the key of the vault file cannot be opened and TrustButMask does not start. Meanwhile, every Claude Code request fails. ${keyToolFix(doc)}`,
  'install.keyNowhere': (shellOnly, doc) => `${keyToolWhere(shellOnly)}, so there is nowhere to keep the key of the vault file. As it is, remembered values are kept in memory only. Each time TrustButMask restarts, placeholder numbers start over and no stats are kept. ${keyToolFix(doc)}`,
  'install.notesTitle': 'Notes',
  'install.startByHand': 'Start TrustButMask. Until it is up, every Claude Code request fails.',
  'install.reconnectStep': 'Reconnect to the proxy. While disconnected, new sessions do not go through the proxy and send without protection.',
  'install.restartSessions': 'Restart open Claude Code sessions so the settings apply.',
  // service: this run takes the service out too (without --no-service), so open sessions would send
  // to nothing
  'install.restartSessionsUninstall': (service) => `Restart open Claude Code sessions.${service ? ' Left as they are, they send to a stopped TrustButMask and every request fails.' : ''}`,
  // --no-settings uninstall, settings still holding our URL. removed: the service was taken out now
  'install.stillPoints': (removed, settings) =>
    `settings.json was not changed, so Claude Code still sends requests to ${removed ? 'a stopped TrustButMask' : 'TrustButMask'}. ${removed ? 'Requests from open and new sessions fail' : 'While TrustButMask is off, requests from open and new sessions fail'}: remove TrustButMask from the settings too and restart the sessions (${settings}).`,
  'install.offStillPoints': (removed, settings) =>
    `This profile is disconnected, so it does not go through the proxy now, but once reconnected ${removed ? 'it sends to a stopped TrustButMask and requests fail' : 'it sends to TrustButMask, and requests fail while it is off'}. To remove the remaining hooks and install records too, run this (settings: ${settings}).`,
  // No example number here: a screenshot of this output would itself be left out for holding one.
  'install.checkItWorks': 'Check that it works: put any phone number in Masking preview on the dashboard, and it should turn into a placeholder.',
  'install.nextTitle': 'Next steps',
  'install.recommendTitle': 'Recommended',
  // claude.ai connectors left on: by a value in settings' env (set), or by nothing turning them off
  'install.connectorsSet': (settings) => `${CONNECTORS_ON} If you do not use connectors, change env.ENABLE_CLAUDEAI_MCP_SERVERS in ${settings} to "false".`,
  'install.connectorsUnset': `${CONNECTORS_ON} If you do not use connectors, run the install again with --harden to turn them off. That also turns off other traffic that does not go through the proxy, and auto-updates.`,
  'install.moreLabel': 'More',
  // path: docs/security-review.md, which is in Korean only
  'install.securityDoc': (path) => `${path} (in Korean)`,
  'install.leftTitle': 'Left behind',
  'install.notDeleted': 'TrustButMask does not delete these.',
  'install.leftHistory': 'Claude Code conversation history',
  'install.leftHistoryWhy': 'It holds the original text from before masking, in plain text. Delete it with claude purge.',
  'install.leftJournal': "The trustbutmask entries in journalctl (no values) are deleted once the journal's retention period passes.",
  'install.leftBak': (path) => `The copy of settings from before install (${path}).`,
  'install.leftHooksBak': (path) => `The copy of settings from before a hook command put in or changed by hand was replaced or removed (${path}).`,
  'install.leftRepoLabel': 'This folder',
  'install.leftRepo': (path) => `${path}. You can delete it now. If you used TRUSTBUTMASK_DUMP_DIR for debugging, delete that folder too.`,
  'install.historyDoc': (doc) => `${enGuide(doc)} "Cleaning up local conversation history"`,
  'install.keptForReinstall': 'The vault file, key, dashboard token and config file were kept. If you install again, they are used as before.',
  'install.purgeAllLabel': 'To delete all',
  'install.updateLabel': 'To update',
  'install.uninstallLabel': 'To uninstall',
};
