// The dashboard's English text (docs/i18n.md, the section on text tables): app.js reads it through t(key, ...args).
// A plain script before app.js (app.js is not a module, so it cannot import hooks/text-en.mjs, the
// server's table). Only TEXT is global; the helpers stay inside. A value is text, or a function
// making it from what app.js passes (plurals are picked here, never in app.js).
'use strict';

// eslint-disable-next-line no-unused-vars
const TEXT = (() => {
  /** Type names (src/detect.ts Kind), as every tab shows them: the same as hooks/text-en.mjs KIND_NAMES (test/i18n.test.ts). */
  const KIND_NAMES = {
    SECRET: 'Password or key', RRN: 'Korean resident ID', DRIVER_LICENSE: "Driver's license", PASSPORT: 'Passport number', HEALTH_INS: 'Korean health insurance ID', BANK_ACCOUNT: 'Bank account number', BRN: 'Korean business number', PHONE: 'Phone number', EMAIL: 'Email', CARD: 'Card number',
    DICT: 'Word', DOMAIN: 'Domain', IP: 'IP (old version)', PRIVATE_IP: 'Private IP', PUBLIC_IP: 'Public IP', ECOM_REG: 'Korean online seller number', SSN: 'US Social Security number', ITIN: 'US ITIN', EIN: 'US EIN', MBI: 'US Medicare number', AADHAAR: 'Indian Aadhaar number', PAN: 'Indian PAN', GSTIN: 'Indian GSTIN', EPIC: 'Indian voter ID number', UPI: 'Indian UPI ID', NINO: 'UK National Insurance number', NHS: 'UK NHS number', VAT: 'VAT number', UTR: 'UK Unique Taxpayer Reference', TFN: 'Australian Tax File Number', ABN: 'Australian Business Number', MEDICARE: 'Australian Medicare number', IHI: 'Australian Individual Healthcare Identifier', SIN: 'Canadian Social Insurance Number', BN: 'Canadian Business Number', HCN: 'Canadian health card number',
    WALLET: 'Wallet address', AWS_ACCOUNT: 'AWS account', MAC: 'MAC address', HANDLE: 'Chat or social account', LINK_ID: 'Link ID', USERNAME: 'Username', HOSTNAME: 'Computer name', ADDRESS: 'Address', NAME: "Person's name", ORG: 'Organization name', PLATE: 'License plate', INTERNAL_ID: 'Internal number', LITERAL: 'Text written like a placeholder',
  };
  const RETRY = 'Try again in a moment';
  /** The install rerun as the refusals name it (src/proxy.ts installHint, hooks/text-en.mjs installAt): no npm script runs install. */
  const installAt = (cli) => (cli ? 'trustbutmask install' : 'node scripts/install.mjs in the TrustButMask folder');
  /** How to turn images and PDFs on (reason.binaryOffFix). */
  const binaryOn = (state, send, command) => {
    if (state === 'ready') return `choose "${send}" under Images & PDFs in the Settings tab`;
    if (state === 'off') return 'change "allowBinary" to true in the config file';
    if (state === 'checking') return 'in a moment, choose a sending option under Images & PDFs in the Settings tab';
    if (state === 'failed') return 'check the [inspector] lines in the TrustButMask log, then choose a sending option under Images & PDFs in the Settings tab';
    return `install the OCR inspector with ${command}, then choose a sending option under Images & PDFs in the Settings tab`;
  };
  const REWIND = ' (/rewind, /clear)';
  /** As text-ko.js WHAT_FILE, WHAT_ROW. A reason that does not say (an older one): either. */
  const WHAT_FILE = { image: 'an image', pdf: 'a PDF', both: 'an image and a PDF' };
  const EITHER_FILE = 'an image or PDF';
  const WHAT_ROW = { image: 'Images that show values', pdf: 'PDFs that show values', both: 'Images that show values and PDFs that show values' };
  /** Why the API refused, and what to do, by HTTP status. */
  const HTTP_WHY = {
    400: ['Request rejected'], 401: ['Authentication failed', 'Log in again in Claude Code (/login)'], 403: ['No permission'], 404: ['Address not found', 'Check the API address in the Manage tab'],
    413: ['Request too large', `Remove large files or output from the conversation${REWIND}`], 429: ['Usage limit reached', 'Wait until the limit resets'],
    500: ['Server problem', RETRY], 502: ['Server problem', RETRY], 503: ['Server temporarily unavailable', RETRY], 504: ['No response from the server', RETRY], 529: ['Server overloaded', RETRY],
  };
  /** Why a file could not be cleaned (src/binmeta.ts UncleanReason), as hooks/text-en.mjs UNCLEAN says it. */
  const UNCLEAN = {
    'unknown-format': 'a format it cannot clean', malformed: "could not read the file's structure", encrypted: 'an encrypted PDF',
    packed: "the PDF's metadata is inside a compressed object", unsupported: "cannot overwrite the encoding of the PDF's metadata",
  };
  /** Why the upstream could not be reached, by the cause app.js finds in the system error code. */
  const CONNECT_WHY = {
    dns: 'Address not found in DNS', timeout: 'Connection timed out', refused: 'Connection refused', reset: 'Connection reset',
    network: 'Network unreachable', blocked: 'Connection blocked on this computer', cert: 'Could not verify the HTTPS certificate',
  };

  /** Numbers as the page writes them (app.js n). */
  const fmt = new Intl.NumberFormat('en-US');
  const n = (v) => fmt.format(v);
  /** A count with its noun: "1 value", "2 values". */
  const nOf = (count, one, many) => `${n(count)} ${count === 1 ? one : many}`;
  const chars = (length) => nOf(length, 'character', 'characters');
  /** "1 image or PDF", "2 images or PDFs". */
  const files = (count) => nOf(count, 'image or PDF', 'images or PDFs');
  const kindName = (kind) => (Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : kind);
  /** A type's name inside a sentence: lower case, except an acronym or a country's adjective at its start (AWS account, IP, US ..., Korean ..., Indian ...). */
  const lower = (name) => {
    const text = String(name);
    return /^(?:[A-Z]{2}|Korean\b|Indian\b)/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1);
  };
  /** A type's name in a sentence with its article: "an email", "a password or key", "an AWS account". */
  const aName = (name) => {
    const word = lower(name);
    return `${/^(?:[aeio]|AWS|IP)/i.test(word) ? 'an' : 'a'} ${word}`;
  };
  const cap = (text) => String(text).charAt(0).toUpperCase() + String(text).slice(1);
  /** A time from app.js when() inside a sentence: "today 22:31" (a dated one starts with a digit and stays as it is). */
  const mid = (at) => String(at).charAt(0).toLowerCase() + String(at).slice(1);
  /** What app.js metricCard counts (its unit code), after a number: [one, many]. */
  const UNITS = { value: ['value', 'values'], request: ['request', 'requests'] };
  /** What the rows of a card are (metricCard rest), in the line summing those past its bars: [one, many]. */
  const RESTS = { kind: ['other type', 'other types'] };
  /** A count with a UNITS noun, or the bare number without one. */
  const amount = (count, unit) => (unit && Object.hasOwn(UNITS, unit) ? nOf(count, ...UNITS[unit]) : n(count));
  const SEE_VALUES = 'Turn on Show real values to';
  /** Why a file was not read for values (src/learn.ts LearnedFile skipped). */
  const SKIPPED = { big: 'over 1 MB', binary: 'binary', unreadable: 'could not read', limit: 'over the limit of 500 files', project: 'over the limit of 20 per project', slow: 'took too long to search for values' };
  /** What a scan did with each value it found (app.js LEARN_TILES): its name, and why. A one-item array is code. */
  const LEARN_TILES = {
    added: ['Newly remembered', 'A secret not seen before, so it was remembered. From now on it is masked wherever it appears.'],
    known: ['Already remembered', 'A value already remembered because it came up in a conversation.'],
    onSight: ['Recognized by shape', ['Recognized from the value alone, like keys starting with ', ['sk-ant-…'], '. It does not need to be imported from files.']],
    weak: ['Not remembered', ['A value that is short, common or looks like a setting, or the value of an entry whose name does not end in a word like ', ['PASSWORD'], ', ', ['TOKEN'], ' or ', ['SECRET'], '. A value imported from files is masked everywhere, so values like these are masked only when they come up in a conversation with context.']],
  };
  /** The values a scan newly remembered, by type ({ EMAIL: 2 }): "Email (2), ...". */
  const addedList = (added) => Object.entries(added).map(([k, c]) => `${kindName(k)} (${n(c)})`).join(', ');
  const learnSkipped = (count) => (count ? ` Skipped ${nOf(count, 'file', 'files')}.` : '');
  /** What masks less than a fresh install (src/dashboard.ts weakenedSettings), by key: in one line, and a sentence each. */
  const WEAK_TEXT = {
    allow: (c) => nOf(c, 'masking exception', 'masking exceptions'),
    skipKinds: (c) => nOf(c, 'unprotected type', 'unprotected types'),
    inspectBinary: () => 'images and PDFs sent without an OCR check',
    redact: () => 'images sent with only the values found redacted',
    inspectFail: () => 'images and PDFs that could not be checked sent too',
  };
  const WEAK_LINE = {
    allow: (c) => (c === 1 ? 'There is 1 masking exception.' : `There are ${n(c)} masking exceptions.`),
    skipKinds: (c) => (c === 1 ? 'There is 1 unprotected type.' : `There are ${n(c)} unprotected types.`),
    inspectBinary: () => 'Images and PDFs are sent without an OCR check.',
    redact: () => 'Images showing a value are not left out but sent with only those places redacted, so values that text recognition misses in the same image go out as they are.',
    inspectFail: () => 'Images and PDFs that could not be checked are sent as they are too.',
  };
  /** src/dashboard.ts PendingKey, by name only: the overview carries no entry. */
  const PENDING_TEXT = {
    dictionary: 'Words to mask', domains: 'Domains to mask', allow: 'Masking exceptions', allowBinary: 'Sending images and PDFs',
    binaryCleanFail: 'Files whose metadata could not be removed', inspectBinary: 'Images that show values', inspectPdf: 'PDFs that show values', learnCredentials: 'Importing credential files', learnProjects: 'Importing project secret files',
    shadowMode: 'AI watch mode', skipKinds: 'Types to protect', team: 'Shared config files',
  };
  /** What happens to images and PDFs while the OCR inspector is not set up (config "inspectFail"), as hooks/text-en.mjs FILES. */
  const FILES = { strip: 'images and PDFs are left out of requests', block: 'requests with images or PDFs are blocked', send: 'images and PDFs are sent without a check', imageBlock: 'requests with images are blocked and PDFs are left out', pdfBlock: 'requests with PDFs are blocked and images are left out' };
  const EXPOSED_WHY = 'This value was not found as a secret when it first went out, and was remembered later.';
  /** What app.js toManage leads to, for a screen reader. */
  const MANAGE_AREAS = { switch: 'Proxy connection', upstream: 'API address', port: 'Proxy address' };

  /** Why a value was masked when first remembered (report TopRow.basis, detect.ts BASES): one sentence
   * on an opened value, no heading, with the type's name in it (k) where it says what was looked at.
   * Facts only: what was seen, never what the value is or how likely. A wallet, and a seed phrase or
   * wallet key (SECRET), check a checksum; a GSTIN a check character; the rest a check digit
   * (detection.md's words). A placeholder-like text never shows (stats leave LITERAL out), its
   * sentence kept so that every basis has one. */
  const BASIS_TEXT = {
    both: (k) => `Masked because the ${lower(k)} check digit is valid and there is context around it.`,
    checksum: (k) => `Masked because the ${lower(k)} check digit is valid.`,
    format: () => 'Masked because it matches a known key format.',
    keyword: (k) => `Masked as ${aName(k)} based on the context around it.`,
    shape: (k) => `Masked because it has the shape of ${aName(k)}.`,
    dictionary: () => 'Masked because it matches an entry in Words to mask.',
    domain: () => 'Masked because it matches an entry in Domains to mask.',
    literal: () => 'Masked because it is text written like a placeholder.',
    learned: () => 'A value that Import from files read and remembered.',
    candidate: () => 'A value remembered by clicking Mask on a possible missed value.',
    // A one-word git name that looks like an account is kept as a user name (machine.ts).
    machine: (k, kind) => MACHINE_TEXT[kind] ?? 'Masked because it is a name read from this computer.',
    // variantOf: only an encoded form (base64, hex, dump) holds a value of another kind.
    variant: (k, kind, of) => (of ? `Masked because it is an encoded form containing ${aName(kindName(of))}.` : 'Masked because it is another way of writing a value already remembered.'),
    run: () => 'Masked as one because remembered values overlapped.',
  };
  const MACHINE_TEXT = {
    USERNAME: "Masked because it is this computer's username or a name in the git config.",
    HOSTNAME: "Masked because it is this computer's name.",
    NAME: 'Masked because it is a name in the git config.',
  };
  const CHECKSUM_TEXT = {
    checksum: { WALLET: 'Masked because the wallet address checksum is valid.', SECRET: 'Masked because the seed phrase or wallet key checksum is valid.', GSTIN: 'Masked because the Indian GSTIN check character is valid.' },
    both: { WALLET: 'Masked because the wallet address checksum is valid and there is context around it.', SECRET: 'Masked because the seed phrase checksum is valid and there is context around it.' },
  };
  /** After a sentence about a secret seen gone (count: how many values, 1 when one): what to do. */
  const keyTip = (kind, count = 1) => (kind === 'SECRET' ? (count === 1 ? ' Replace the key.' : ' Replace the keys.') : '');
  /** Where in the requests something came up (src/sources.ts; app.js SOURCES): a name, and a tip for some. */
  const SOURCES = {
    user: ['User message', 'The text of user messages and attached images and PDFs. The CLAUDE.md and memory content that Claude Code inserts also counts here.'],
    system: ['System prompt', 'The instructions Claude Code puts in front of every request.'],
    Read: ['Read result'],
    Bash: ['Bash result'],
    Grep: ['Grep result'],
    tool: ['Other tool results', 'Results of tools not listed above, such as WebFetch, MCP and Agent.'],
    out: ['Earlier replies and tool input', "Claude's earlier replies and tool input (such as Write and Edit content) sent again in the next request. Usually a value read elsewhere that was carried over."],
    other: ['Other', 'Places not listed above, such as answers to questions.'],
    unknown: ['Unknown source'],
  };
  /** A part of the Stats tab as its empty line names it (app.js searchEmpty, listEmpty). */
  const LISTS = { values: 'masked values', covered: 'redacted images', files: 'excluded files', shadow: 'possible missed values', fails: 'blocked requests or errors' };
  const LIST_WHERE = { source: ' from this source', scope: ' in this folder or session', unlisted: ' with a record' };

  /** A value seen in a file sent whole: Exposed for a secret (the Overview warning lists it), Already sent for the rest. */
  const goneWord = (kind) => (kind === 'SECRET' ? 'Exposed' : 'Already sent');
  /** Why a file's text could not be read (inspect.ts InspectFailure): its name, what it means, what to do
   * (a function of the inspector-setup command where it names it: parts, a one-item array is code). */
  const NOTHING_TO_DO = "You don't need to do anything.";
  const AGAIN = `It is checked again on the next request. ${NOTHING_TO_DO}`;
  const FILE_FAILURES = {
    unavailable: ['No OCR inspector', 'The OCR inspector that reads text is not installed.', (command) => ['Run ', [command], ' in a terminal.']],
    'models-missing': ['No OCR models', 'The OCR model files that read text are missing.', (command) => ['Run ', [command], ' again in a terminal.']],
    pending: ['Checking', 'The OCR check had not finished when the request came in.', AGAIN],
    timeout: ['Timed out', 'Could not read all the text in time.', AGAIN],
    'too-slow': ['Timed out (not read again)', 'Could not read all the text in time on both tries, so the same file is not read again.', 'If you need to send it, make it smaller or attach only the part you need.'],
    crashed: ['OCR inspector stopped', 'The OCR inspector stopped while reading.', 'It is checked again on the next request. If it keeps happening, check the TrustButMask log.'],
    internal: ['OCR inspector error', 'An error occurred inside the OCR inspector.', 'It is checked again on the next request. If it keeps happening, check the TrustButMask log.'],
    'bad-request': ['Not received', 'The OCR inspector did not receive the file.', NOTHING_TO_DO],
    'unsupported-type': ['Unreadable format', 'The file is in a format whose text cannot be read.', 'If you need to send it, convert it to PNG, JPEG or PDF and attach it.'],
    unreadable: ['Could not open', 'Could not open the file because it is damaged or not in the format it claims.', 'If you need to send it, save the file again and attach it.'],
    'too-large': ['Image or PDF too large', 'The image or PDF was too large to read.', 'If you need to send it, make it smaller and attach it.'],
    animated: ['Animated image', 'Not every frame of an animated image can be read, so it was not read.', 'If you need to send it, save the frame you need as a still image and attach it.'],
    encrypted: ['Encrypted PDF', 'The PDF is password-protected, so it cannot be opened.', 'If you need to send it, attach a copy with the password removed.'],
    'too-many-pages': ['Too many pages', 'The PDF has more pages than the check allows, so it was not read.', 'If you need to send it, save only the pages you need and attach them.'],
    attachment: ['Unreadable attachment', 'The PDF contains attached files, audio or video that cannot be read as text.', 'If you need to send it, save the PDF without the attachments and attach it.'],
  };
  const failureOf = (reason) => (Object.hasOwn(FILE_FAILURES, reason) ? FILE_FAILURES[reason] : ['Other reason', 'Could not read the text.', NOTHING_TO_DO]);
  /** A candidate's verdict (shadow-watch.ts Verdict): the button's word. "name" is Yes for an address and an organization too. */
  const VERDICTS = { name: 'Yes', not: 'No', unsure: 'Not sure' };
  /** The two models as the settings row and shadow-setup call them. */
  const MODEL_NAMES = ['First detection model', 'Second detection model'];
  /** models-missing is mended by the setup; unavailable may also be no sandbox, a folder too wide or a
   * process that quit (shadow.ts), which the setup does not mend: the log says which. */
  const shadowFix = (problem, command) => (problem === 'models-missing'
    ? ['Run ', [command], ' again in a terminal.']
    : ['Run ', [command], ' in a terminal. If nothing changes after installing, check the [shadow] lines in the TrustButMask log.']);
  const CACHE_COST = 'The next request is a little slower and costs a bit more, because the prompt cache has to be rebuilt once.';
  /** The groups of the refused requests and errors (app.js FAIL_GROUPS), as the Stats tab names them. */
  const FAIL_GROUPS = { blocked: 'Blocked requests', upstream_error: 'API errors', restore_error: 'Response restore errors', cancelled: 'Cancelled' };

  /** The Settings tab's lists (config keys). */
  const ENTRY_LISTS = { dictionary: 'Words to mask', domains: 'Domains to mask', allow: 'Masking exceptions' };
  /** A list with nothing in it (entries.none). */
  const ENTRY_NONE = { dictionary: 'No words to mask.', domains: 'No domains to mask.', allow: 'No masking exceptions.' };
  /** The settings that are on or off, as a change names them. */
  const SWITCHES = { allowBinary: 'Images & PDFs', learnCredentials: 'Importing credential files', learnProjects: 'Importing project secret files', shadowMode: 'AI watch mode' };
  /** A kind on Types to protect: IP stands for its three kinds there. */
  const skipName = (kind) => (kind === 'IP' ? 'IP address' : kindName(kind));
  /** The groups of Types to protect (app.js SKIP_GROUPS): the kinds of no one country or of several, then a country's own. */
  const SKIP_GROUPS = { common: 'Common', kr: 'Korea', us: 'United States', in: 'India', uk: 'United Kingdom', au: 'Australia', ca: 'Canada' };
  /** A kind under its group's title, where the title already says the country in its name. */
  const SKIP_LABELS = { RRN: 'Resident ID', HEALTH_INS: 'Health insurance ID', BRN: 'Business number', ECOM_REG: 'Online seller number', SSN: 'Social Security number', ITIN: 'ITIN', EIN: 'EIN', MBI: 'Medicare number', AADHAAR: 'Aadhaar number', PAN: 'PAN', GSTIN: 'GSTIN', EPIC: 'Voter ID number', UPI: 'UPI ID', NINO: 'National Insurance number', NHS: 'NHS number', UTR: 'Unique Taxpayer Reference', TFN: 'Tax File Number', ABN: 'Business Number', MEDICARE: 'Medicare number', IHI: 'Individual Healthcare Identifier', SIN: 'Social Insurance Number', BN: 'Business Number', HCN: 'Health card number', VAT: 'VAT number' };
  /** What a kind covers, where its name alone does not say: which countries, for a kind that finds several countries' numbers. */
  const SKIP_WHAT = {
    SECRET: 'Passwords, API keys and tokens, cookies, private keys, seed phrases, passwords in connection strings',
    PHONE: 'Korea, US, Canada, India, UK and Australia, and numbers written with a +country code',
    PASSPORT: 'Korea, US, India, UK and Canada',
    DRIVER_LICENSE: 'Korea and UK',
    BANK_ACCOUNT: 'Korea, US, India, UK, Australia and Canada, and international account numbers (IBAN)',
    HCN: 'Ontario, British Columbia and Quebec',
    VAT: 'UK',
    IP: 'Private and public IP together',
    WALLET: "Addresses only. A wallet's private keys and seed phrases are under Password or key",
  };
  /** Entries in a list of changes, a regex one marked ([text, regex] each, app.js changes). */
  const entryWords = (entries) => entries.map(([text, regex]) => (regex ? `${text} (regex)` : text)).join(', ');
  /** What a save did (app.js postSave said: [code, ...args] each), a sentence each before the change took effect. */
  const SAVED = {
    switch: (key, on) => `Turned ${on ? 'on' : 'off'} ${SWITCHES[key]}`,
    skip: (kind, on) => `Turned ${on ? 'on' : 'off'} protection for ${skipName(kind)}`,
    binary: (on) => (on ? 'Chose to send images and PDFs' : 'Chose not to send images and PDFs'),
    binaryStop: () => 'Chose not to send requests with images or PDFs',
    inspect: (mode) => (mode === 'redact' ? 'Chose to send images that show values with those spots redacted' : mode === 'block' ? 'Chose to block requests with images that show values' : 'Chose to leave out images that show values'),
    inspectPdf: (mode) => (mode === 'block' ? 'Chose to block requests with PDFs that show values' : 'Chose to leave out PDFs that show values'),
    add: (key, text) => `Added "${text}" to ${ENTRY_LISTS[key]}`,
    // text: undefined when values are hidden
    remove: (key, text) => `Removed ${text === undefined ? 'an entry' : `"${text}"`} from ${ENTRY_LISTS[key]}`,
    // A value put into Masking exceptions while values are hidden, by its label without brackets
    addHidden: (label) => `Added the value of ${label} to Masking exceptions`,
    allowedAlready: () => 'The value is already in Masking exceptions, so it was only forgotten',
    dropped: () => 'No entry finds the value anymore, so it was only forgotten',
    fileEdits: () => 'Applied the edits in the config file',
  };
  const MOVED = 'The screen changed while the settings were loading. Click again.';
  const LOADING = 'Loading…';
  const SHOW_VALUES = 'Show real values';
  /** What happens to files while the file's choice to send them is not in effect (snapshot inspector.files). */
  const FILES_NOW = { strip: ' For now, images and PDFs are left out of requests.', block: ' For now, requests with images or PDFs are blocked.', send: ' For now, images and PDFs are sent without a check.', imageBlock: ' For now, requests with images are blocked and PDFs are left out.', pdfBlock: ' For now, requests with PDFs are blocked and images are left out.' };
  const CACHE_NOTE = `- If the value is still in an ongoing conversation, it is masked again with a new placeholder on the next request.\n- ${CACHE_COST}`;
  /** Values seen only with context (app.js CONTEXT_KINDS): once forgotten, one without it goes out. */
  const CONTEXT_NOTE = '- Caution: values recognized only with context, such as passwords and account IDs, go out without being masked if they come up without that context after being forgotten. If they are real secrets, cancel. A value from a project secret file is remembered again after forgetting when you click "Import now" under Import from files in the Settings tab.\n';
  /** How a forgotten value comes back on its own (app.js comesBack). */
  const COMES_BACK = {
    machine: '- Usernames and computer names are not detected but remembered in advance, so once forgotten they go out without being masked until TrustButMask next starts or the settings are saved, when they are remembered again. To stop masking them, add them to "Masking exceptions" in the Settings tab.\n',
    name: '- A name in the git config is remembered again the next time TrustButMask starts or the settings are saved. To stop masking it, add it to "Masking exceptions" in the Settings tab.\n',
  };
  /** Why the switch left a settings file alone (src/switch.ts ProfileState): in the Manage tab's line, and the overview's alert with what to do. */
  const LOOSE = {
    other: ['Has another API address', 'has another API address', ['The install script leaves other addresses alone. Remove ', ['ANTHROPIC_BASE_URL'], ' from this settings file and run the install script again. To keep sending to that address, first copy it to ', ['upstream'], ' in the TrustButMask config file and restart TrustButMask (requests from every profile then go to that address).']],
    nohooks: ['No API address or hooks', 'no API address or hooks, so the install script must run again', ['Run the install script again.']],
    unreadable: ['Not a valid settings file', 'not a valid settings file', ['Fix this settings file, then run the install script again.']],
    gone: ['File missing', 'file missing', ['To use this profile, run the install script again.']],
  };
  const looseOf = (state) => (Object.hasOwn(LOOSE, state) ? LOOSE[state] : undefined);
  /** What a Manage tab row's Copy copies (app.js copyValue). */
  const COPIED = { version: 'the version', port: 'the proxy address', upstream: 'the API address', config: 'the config file path', uninstall: 'the "Uninstall and keep remembered values" command', purge: 'the "Uninstall and delete everything" command' };
  const LESS = 'What would mask less';

  return {
    // A type's name (src/detect.ts Kind); undefined for one this version does not know
    'kind.name': (kind) => (Object.hasOwn(KIND_NAMES, kind) ? KIND_NAMES[kind] : undefined),
    // A request's outcome (src/stats.ts); undefined for another
    'outcome.name': (outcome) => ({ ok: 'Forwarded', blocked: 'Blocked', upstream_error: 'API error', restore_error: 'Response restore error', cancelled: 'Cancelled' })[outcome],

    // The upstream not reached. cause: a CONNECT_WHY key, or undefined; code: the system error code
    'connect.what': (cause, code) => (cause ? `${CONNECT_WHY[cause]} (${code})` : `Could not connect to the API server${code ? ` (${code})` : ''}`),
    'connect.fix': (cause) =>
      cause === 'cert'
        ? 'Check whether security software or a company proxy is intercepting HTTPS, and whether the API address in the Manage tab is right'
        : 'If it keeps happening, check your internet connection, VPN and the API address in the Manage tab (if it happened once, Claude Code resends it and there is nothing to do)',

    // A request the API refused (status: its HTTP status), and what to do for the common ones
    'http.why': (status) => (HTTP_WHY[status] ? `${HTTP_WHY[status][0]} (HTTP ${status})` : `HTTP ${status}`),
    'http.fix': (status) => HTTP_WHY[status]?.[1],

    // Why the proxy refused or failed a request (app.js REASONS: the recorded English reason's
    // prefix), and what to do. cli: the trustbutmask command runs this TrustButMask (app.js cmd)
    'reason.browser': 'Request from a browser',
    'reason.endpoint': (path) => `Unsupported request (${path})`,
    'reason.tokenMissing': 'No request token',
    'reason.tokenMissingFix': (cli) => `For Claude Code, run the install again (${installAt(cli)}), and reconnect the proxy if you disconnected it. For the Claude desktop app, put the request token in the custom inference headers of its connection settings`,
    'reason.tokenWrong': 'Request token does not match',
    'reason.tokenWrongFix': (cli) => `Run the install again (${installAt(cli)}). If you started TrustButMask yourself, restart it. Replace any token you set by hand (in a shell, a token line you added, or the header value in the Claude desktop app's connection settings) with the current token`,
    'reason.tokenUnavailable': 'Could not create the request token file',
    'reason.tokenUnavailableFix': 'Find the cause in the [warn] lines of the TrustButMask log, fix it and restart TrustButMask (the token is read at start)',
    'reason.notJson': 'Body is not JSON',
    'reason.badSystem': 'Wrong system format in the body',
    'reason.binaryOff': 'Sending images and PDFs is off',
    // How to turn images and PDFs on, as the Settings tab offers it now (app.js binaryRows: its choice only
    // once the inspector reads files). state: features.inspector; send: the sending choice's name; command: inspector-setup's
    'reason.binaryOffFix': (state, send, command) => `Remove them from the conversation${REWIND} or ${binaryOn(state, send, command)}`,
    // unclean: why the file could not be cleaned (an UNCLEAN key), when the reason says
    'reason.unclean': (unclean) => `Could not clean image or PDF metadata${UNCLEAN[unclean] ? ` (${UNCLEAN[unclean]})` : ''}`,
    'reason.uncleanFix': `Remove it from the conversation${REWIND} or change "binaryCleanFail" to "send" in the config file`,
    // kinds: the types seen in the file, when the reason lists them
    'reason.valuesSeen': (kinds, what) => `Values to mask visible in ${WHAT_FILE[what] ?? EITHER_FILE}${kinds?.length ? ` (${kinds.map(kindName).join(', ')})` : ''}`,
    'reason.valuesSeenFix': (what) => `Remove it from the conversation${REWIND}${what === 'image' ? ', retake it so the values do not show and send it again' : ''}, or choose "Leave out and send" under ${WHAT_ROW[what] ?? WHAT_ROW.both} in the Settings tab`,
    'reason.stillReading': 'Image or PDF OCR check not finished',
    'reason.stillReadingFix': 'Send it again in a moment; the check result will decide',
    'reason.noInspector': 'OCR inspector not installed',
    // command: inspector-setup's
    'reason.noInspectorFix': (command) => `Install it with ${command}, or to send without a check, add "inspectBinary": "off" and "allowBinary": true to the config file`,
    'reason.inspectFailed': (what) => `Could not check the text in ${WHAT_FILE[what] ?? EITHER_FILE}`,
    'reason.inspectFailedFix': (what) => `Remove it from the conversation${REWIND}, or choose "Leave out and send" under ${WHAT_ROW[what] ?? WHAT_ROW.both} in the Settings tab (to send it unchecked, change "inspectFail" to "send" in the config file)`,
    'reason.egress': 'Real value left at Final check (TrustButMask bug)',
    'reason.egressFix': 'A value that was not masked showed up in the check just before sending, so please copy the diagnostic summary from the Manage tab and paste it into a bug issue in the TrustButMask repository (it holds the Final check diagnostics of recently blocked requests, and no values)',
    'reason.escapes': 'Too many encoded pieces',
    'reason.bigInput': `Remove large files or output from the conversation${REWIND}`,
    'reason.valueLong': 'Value to mask too long',
    'reason.valueLongFix': `Remove that text from the conversation${REWIND}`,
    'reason.valuesMany': 'Too many values to mask',
    'reason.valuesManyFix': `If the text holds a great many values, remove it from the conversation${REWIND} or forget remembered values (by type or all, under Remembered values in the Manage tab)`,
    'reason.slowDictionary': 'Slow regex in Words to mask',
    'reason.slowDictionaryFix': 'Find which entry it is in the TrustButMask log, then fix or remove it in the Settings tab or the shared config file',
    'reason.slowAllow': 'Slow regex in Masking exceptions',
    'reason.slowAllowFix': 'Send it again (that entry is now skipped), find which entry it is in the TrustButMask log and fix it in the Settings tab or the shared config file',
    'reason.slowRule': 'Built-in detection rule is slow',
    'reason.slowRuleFix': `Remove that text from the conversation${REWIND} and please report it as an issue in the TrustButMask repository, without the text`,
    'reason.tooLong': 'Too much text: searching for values timed out',
    'reason.internal': 'Internal error while masking',
    'reason.vaultSave': 'Could not save the vault file',
    'reason.vaultSaveFix': 'Check disk space and folder permissions',
    'reason.cancelledInspecting': 'Stopped during the OCR check (Esc or similar)',
    'reason.cancelledInspectingFix': 'The check keeps running; send it again and its result will decide',
    'reason.cancelled': 'Stopped in Claude Code (Esc or similar)',
    'reason.restore': 'Could not restore the response to original values',
    'reason.restoreFix': 'If it keeps happening, find the lines from this time in the TrustButMask log and please report it as an issue in the TrustButMask repository',
    'reason.contentType': 'Unexpected API response format',

    // Shared: a time today or yesterday (app.js when), a count, more and fewer of a list
    'when.today': (time) => `Today ${time}`,
    'when.yesterday': (time) => `Yesterday ${time}`,
    'common.count': (count) => n(count),
    'common.loading': 'Loading…',
    'common.more': (count) => `Show ${n(count)} more`,
    'common.fold': 'Show less',
    'common.detail': 'Details',

    // Links to another tab. label: the card's name; area: a MANAGE_AREAS key
    'go.stats': 'See in the Stats tab →',
    'go.statsLabel': (label) => `See ${label} in the Stats tab`,
    'go.manage': 'See in the Manage tab →',
    'go.manageLabel': (area) => `See ${MANAGE_AREAS[area]} in the Manage tab`,
    'go.keptLabel': 'See Remembered values in the Manage tab',
    'go.settings': 'See in the Settings tab →',
    'go.learnLabel': 'See Import from files in the Settings tab',

    // The Overview tab's cards (app.js metricCard). unit: a UNITS key or ''; rest: a RESTS key or ''.
    // count (English only, optional): the number shown, to pick singular or plural; plural without it
    'card.unit': (unit, count) => UNITS[unit]?.[count === 1 ? 0 : 1],
    'card.amount': (count, unit) => amount(count, unit),
    'card.share': (total, unit, pct) => `${pct} of ${amount(total, unit)}`,
    'card.underOnePct': 'Under 1%',
    'card.rest': (rest, count) => nOf(count, ...(rest && Object.hasOwn(RESTS, rest) ? RESTS[rest] : ['other', 'others'])),
    'card.memoryOnly': 'Not counted because TrustButMask is running in memory-only mode.',
    'card.byKind': 'Count by type',
    'card.kinds': 'Masked values',
    'card.kindsNone': 'No masked values.',
    'card.files': 'Values seen in excluded files',
    'card.covered': 'Values redacted in redacted images',
    'card.coveredImages': (count) => `${n(count)} ${count === 1 ? 'image' : 'images'}`,
    'card.filesNone': 'No excluded files.',
    'card.filesOffBlocked': 'The OCR check is off, and requests with images or PDFs are not sent.',
    'card.filesOffSent': 'The OCR check is off, so images and PDFs are sent without a check.',
    'card.unread': (count) => `${nOf(count, 'unreadable file', 'unreadable files')} left out or blocked with the request`,
    'card.unreadTip': 'Files whose text could not be read, so their values cannot be counted. The Stats tab shows why.',
    'card.unlisted': (count) => `${nOf(count, 'file', 'files')} with no record kept`,
    'card.unlistedTip': 'Files left out or blocked because values showed, with only a count because no record was kept (left out by an earlier version, or beyond the latest 200).',
    'card.failedSentTip': 'Files that could not be checked are set to be sent as they are (inspectFail in the config file).',
    'card.olderSentTip': 'The OCR check was off, or files that could not be checked were set to be sent as they are.',
    'card.shadow': 'Possible missed values',
    'card.shadowNone': 'No possible missed values.',
    'card.shadowSub': 'Count by type · kept after a reset',
    // problem, command: as shadow.fix
    'card.shadowFailed': (problem, command) => ['Could not start the detection model. ', ...shadowFix(problem, command)],
    'card.fails': 'Blocked & errors',
    'card.failsNone': 'No blocked requests or errors.',
    // since: the day counting started (app.js sinceDay), when it differs from the header's; or ''
    'card.failsSub': (since) => `Count by category${since ? ` · since ${since}` : ''}`,

    // Files sent unread, in the same words on the card and over the Stats tab's part
    'files.failedSent': (count) => `${files(count)} that could not be checked, sent as is`,
    'files.olderSent': (count) => `${files(count)} sent by an earlier version without knowing whether ${count === 1 ? 'it was' : 'they were'} checked`,

    // Import from files' last scan (app.js renderLearned). at: when it read (app.js when)
    'learn.now': 'Import now',
    'learn.readAt': (at) => `Last read: ${at}`,
    'learn.tileWhy': (tile) => LEARN_TILES[tile][1],
    'learn.tileCount': (tile, count) => `${LEARN_TILES[tile][0]} ${n(count)}`,
    'learn.skipped': (why) => `Skipped · ${SKIPPED[why] ?? why}`,
    'learn.noSecret': 'No secrets',
    // Nothing read: a sentence for each source that was asked for, so none is left unexplained
    'learn.noneRead': (projects, credentials, patterns) => [
      'No files were read.',
      ...(projects ? [' The projects have no secret files such as ', ['.env'], ', or the project list (', ['~/.claude.json'], ') was not found.'] : []),
      ...(credentials ? [' No credential files were found.'] : []),
      ...(patterns ? [' No files match the ', ['learn'], ' paths in the config file.'] : []),
    ],
    // added: the node showing learn.addedText; skipped: files skipped, or 0
    'learn.lineAdded': (at, files, added, skipped) => [`${cap(at)}: read ${nOf(files, 'file', 'files')} and remembered new values: `, added, `.${learnSkipped(skipped)}`],
    'learn.lineRead': (at, files, skipped) => `${cap(at)}: read ${nOf(files, 'file', 'files')}. No new values were remembered.${learnSkipped(skipped)}`,
    'learn.lineNone': (at, skipped) => `${cap(at)}: no files were read.${learnSkipped(skipped)}`,
    // added: the values newly remembered, by type ({ EMAIL: 2 })
    'learn.addedText': (added) => addedList(added),
    // The sources read (undefined: not asked for); '' for none
    'learn.sources': (projects, credentials) => {
      const sources = [projects !== undefined && nOf(projects, 'project', 'projects'), credentials !== undefined && nOf(credentials, 'credential file', 'credential files')].filter(Boolean);
      return sources.length ? `Read from: ${sources.join(' · ')}` : '';
    },
    'learn.seeFiles': `${SEE_VALUES} see the files read and the result for each file.`,
    // The notice after Import now (app.js learnNow). added: as learn.addedText
    'learn.done': (files, added) => {
      const text = addedList(added);
      return `Read ${nOf(files, 'file', 'files')}. ${text ? `Remembered new values: ${text}.` : 'No new values were remembered.'} The full result is under Import from files in the Settings tab.`;
    },
    'learn.noneReadNotice': 'No files were read. Details are under Import from files in the Settings tab.',
    'learn.failed': 'Could not import',
    // Nothing turned on to read: from the Settings tab (above the button), and from elsewhere
    'learn.nothingOn': 'There are no files to read. First turn on what to read above.',
    'learn.nothingOnSettings': 'There are no files to read. First turn on what to read under Import from files in the Settings tab.',

    // The Manage tab's remembered values (app.js renderKept). name: a type's name
    'kept.help': (total) => `${total === 1 ? '1 value is' : `${n(total)} values are`} remembered. You can forget values by type or forget all.`,
    'kept.noneShadow': 'There are no remembered values. Forget all forgets the candidates and verdicts of AI watch mode.',
    'kept.none': 'No remembered values.',
    'kept.forget': 'Forget',
    'kept.forgetLabel': (name) => `Forget all values of type ${name}`,

    // Settings masking less than a fresh install (app.js weakTextOf, the warning on Overview). items: [{ key, count }]
    'weak.list': (items) => items.map((w) => WEAK_TEXT[w.key]?.(w.count) ?? w.key).join(', '),
    'weak.line': (item) => WEAK_LINE[item.key]?.(item.count) ?? item.key,
    'weak.head': 'Some content may go to Anthropic without being masked.',
    'weak.fix': 'If you did not change this yourself, change it back in the Settings tab or the config file (config.json).',
    'weak.closeTip': 'Shows again if this setting changes because the config file is edited by hand.',

    // The config file edited by hand and not applied yet (app.js pendingAlert). shared: only a shared file changed
    'pending.head': (shared) => (shared ? 'A shared config file changed and is not applied yet.' : 'The config file was edited by hand and is not applied yet.'),
    // keys: src/dashboard.ts PendingKey
    'pending.changed': (keys) => `Changed: ${keys.map((k) => PENDING_TEXT[k] ?? k).join(', ')}`,
    'pending.weaker': 'Applying it may let some content go to Anthropic without being masked.',
    // weak: weak.list
    'pending.weakNow': (weak) => `Even now, some content may go out without being masked (${weak}).`,
    'pending.checkFile': 'If you did not change it yourself, check the config file (config.json).',
    'pending.apply': 'Apply file changes',

    // How to turn on the OCR check (app.js inspectHow). command: inspector-setup's
    'inspect.howButton': 'How to turn on the OCR check',
    'inspect.how': (command) => ['Remove ', ['"inspectBinary": "off"'], ' from the config file and restart TrustButMask. If the OCR inspector is not installed, first run ', [command], ' in a terminal.'],

    // Secrets gone to Anthropic (the Overview warning, and the Stats tab's rows)
    'exposed.why': EXPOSED_WHY,
    'exposed.head': (count) => `${nOf(count, 'secret', 'secrets')} exposed to Anthropic. Replace ${count === 1 ? 'the key' : 'the keys'}.`,
    'exposed.whyFold': 'Why exposed',
    // files: some went in images or PDFs too, so this one names the text
    'exposed.whyText': (files) => `${files ? 'Sent as text: ' : ''}These values were not found as secrets when they first went out, and were remembered later. Only some of the values sent this way show here.`,
    // text: some went as text too, so this one names the files
    'exposed.whyFiles': (text) => `${text ? 'Sent in images or PDFs: ' : ''}At the time, the value to mask was not known, so images or PDFs showing it were sent without being left out. Now those files are left out, or sent with the spots holding values redacted.`,
    'exposed.seeValues': `${SEE_VALUES} see the full values.`,
    'exposed.missing': 'Forgotten value (not remembered)',
    // part: the value's ends (app.js hiddenPart); length: its length
    'exposed.hidden': (part, length) => `${part} · ${chars(length)}`,
    'exposed.noticedAt': (at) => `Noticed it went out: ${at}`,
    'exposed.fileTip': 'An earlier request sent an image or PDF showing this value without leaving it out.',
    'exposed.fileTag': 'Image or PDF',
    'exposed.clear': 'Reset list',
    'exposed.toFiles': 'See in Excluded files →',
    'exposed.toCovered': 'See in Redacted images →',
    'exposed.toFilesLabel': 'See secrets sent in images or PDFs in the Stats tab',
    'exposed.toRowTip': "Click to open this value's row in the Stats tab.",
    'exposed.toRowLabel': (chip) => `${chip}: see this value's row in the Stats tab`,
    'exposed.noRowTip': "This value has no row in the Stats tab, so it can't be opened.",

    // The Overview tab's warnings (app.js paintAlerts)
    'alert.close': 'Close warning',
    'alert.connect': 'Connect',
    // mixed: some profiles disconnected, not all
    'alert.offHead': (mixed) => (mixed ? 'The proxy is disconnected for some profiles.' : 'The proxy is disconnected.'),
    // since: when it was disconnected (app.js when), or ''
    'alert.offDetail': (since, mixed) => {
      const who = `new Claude Code sessions${mixed ? ' in the disconnected profiles' : ''} skip the proxy and send straight to Anthropic without protection.`;
      return since ? `Since ${mid(since)}, ${who}` : cap(who);
    },
    // skipped: some settings files could not be connected
    'alert.offUnlogged': (skipped) => `What is sent meanwhile is not recorded here.${skipped ? ' Files that cannot be connected are listed in the Manage tab.' : ''}`,
    // none: no profile connected at all
    'alert.looseHead': (none) => (none ? 'No profile is connected to the proxy.' : 'Some profiles are not connected to the proxy.'),
    'alert.looseDetail': 'New Claude Code sessions in these profiles may skip the proxy and send without protection.',
    'alert.looseFix': ['Run the install script with the same options and environment variables as when you installed that profile (', ['CLAUDE_CONFIG_DIR'], ' if it is not the default folder), and add ', ['--no-service'], ' if the background service was installed with another profile. If you no longer use the profile, or use it with another address on purpose, run ', ['uninstall --no-service'], ' the same way to uninstall only that profile.'],
    'alert.upstreamHead': 'Requests go to an API address that is not the default.',
    'alert.upstreamWhere': (url) => [[url], ' · Claude login credentials also go to this address'],
    'alert.upstreamFix': ['If you did not change it yourself, remove ', ['upstream'], ' from the config file (config.json) and restart TrustButMask.'],
    'alert.pendUpstreamHead': 'The API address in the config file changed. It takes effect when TrustButMask restarts.',
    'alert.pendUpstreamWhere': (url) => [[url], ' · after a restart, requests and Claude login credentials go to this address'],
    'alert.pendUpstreamFix': 'If you did not change it yourself, change the config file (config.json) back before restarting.',
    // installed: the install script set the old port in Claude Code's settings
    'alert.portHead': (installed) => (installed ? 'The port in the config file changed. It takes effect after you run the install script again.' : 'The port in the config file changed. It takes effect when TrustButMask restarts.'),
    'alert.portWhere': (url, installed) => (installed
      ? [[url], ' · if only TrustButMask restarts before then (with the background service, also when the computer restarts), Claude Code sends to the old port and every request fails']
      : [[url], ' · after restarting, also change ', ['ANTHROPIC_BASE_URL'], ' in Claude Code to this port']),
    'alert.portFix': 'If you did not change it yourself, change the config file (config.json) back.',
    // A refusal or a restore error: the title's tip (at: when counting started), the latest one, and closing it
    'alert.since': (at) => `Since ${at}`,
    'alert.failLatest': (time, why) => `Latest: ${time} · ${why}`,
    'alert.failCloseTip': 'Shows again when a new one occurs. The records are kept.',
    'alert.restoreHead': (count) => `Could not restore ${nOf(count, 'response', 'responses')} to original values.`,
    'alert.restoreDetail': 'Those responses were cut off midway in Claude Code. If it keeps happening, please paste the diagnostic summary from the Manage tab into an issue.',
    'alert.blockedHead': (count) => `Blocked ${nOf(count, 'request', 'requests')} instead of sending ${count === 1 ? 'it' : 'them'}.`,
    'alert.blockedDetail': 'No values went out, and the request ended with an error in the program that sent it (Claude Code or another).',
    // pct: the share of the masking room in use
    'alert.roomHead': (pct) => `There are so many remembered values that ${pct}% of the masking limit is in use.`,
    'alert.roomDetail': 'Requests with more new values than the room left are blocked. To free up room, forget types you do not use, or forget all, under Remembered values in the Manage tab.',
    'alert.learnMissing': ['Some ', ['learn'], ' paths in the config file point to no file.'],
    // reveal: values on (the paths are loading)
    'alert.learnMissingCount': (count, reveal) => `${nOf(count, 'path', 'paths')} · ${reveal ? 'Loading…' : `${SEE_VALUES} see the paths`}`,
    'alert.learnWide': ['The ', ['learn'], ' patterns in the config file are too broad to scan to the end.'],
    'alert.learnWideFix': ['Instead of ', ['~/**'], ', list the files or folders where your secrets are.'],
    'alert.restartHead': 'The updated code is not running yet.',
    // running, disk: the versions
    'alert.restartDetail': (running, disk) => `Running ${running} · on disk ${disk} · restart as in "Restarting and stopping TrustButMask" in the guide`,
    // models: the inspector is there but its models are not; files: config "inspectFail" (a FILES key)
    'alert.inspectorHead': (models, files) => `${models ? 'The OCR models are missing' : 'The OCR inspector is not installed'}, so ${FILES[files] ?? FILES.strip}.`,
    // command: inspector-setup's
    'alert.inspectorFix': (command, models) => ['Run ', [command], ` ${models ? 'again ' : ''}in a terminal. You do not need to restart TrustButMask.`],
    'alert.inspectorOff': 'To send without a check',
    'alert.inspectorOffHow': ['Add ', ['"inspectBinary": "off"'], ' and ', ['"allowBinary": true'], ' to the config file.'],
    // secretTool: Linux without the secret-tool command (else no key store at all)
    'alert.keyStoreHead': (secretTool) => (secretTool ? 'The key store command (secret-tool) is missing, so remembered values are kept in memory only.' : 'There is no key store, so remembered values are kept in memory only.'),
    'alert.keyStoreDetail': 'When TrustButMask restarts, placeholder numbers start over and no stats are kept.',
    'alert.keyStoreFix': (secretTool) => (secretTool
      ? ['If you log in to a desktop, install the ', ['libsecret-tools'], ' package and a keyring (GNOME Keyring or KWallet), then restart as in "Restarting and stopping TrustButMask" in the guide. On a server or over SSH, keep the key in a file as in "Where the key is kept" in the guide.']
      : 'How to keep the key in a file or turn off this notice is in "Where the key is kept" in the guide.'),

    // Why a value was masked (app.js basisLine). basis: report TopRow.basis; null for one this version
    // does not know. kind: the value's type; variantOf: the type an encoded form holds
    'basis.text': (basis, kind, variantOf) => {
      if (typeof basis !== 'string' || !Object.hasOwn(BASIS_TEXT, basis)) return null;
      if (Object.hasOwn(CHECKSUM_TEXT, basis) && Object.hasOwn(CHECKSUM_TEXT[basis], kind)) return CHECKSUM_TEXT[basis][kind];
      return BASIS_TEXT[basis](kindName(kind), kind, variantOf);
    },
    'basis.none': 'Why it was masked is not recorded.',

    // A value's row on the Stats tab. label: its placeholder without brackets; length: its length
    'value.labelTip': (label) => `${label}\nThe placeholder sent instead of this value. Use it to find a placeholder you saw in a tool input the hook stopped or in a sent body.`,
    'value.length': (length) => ` · ${chars(length)}`,
    'value.hidden': 'Hidden',
    // hint: part of it shows (else only its length)
    'value.hiddenTip': (hint) => `${hint ? 'Only part of it shows' : 'Only its length shows'}. ${SEE_VALUES} see the full value.`,
    'value.pastTip': 'Values read from files are discarded on restart or when images and PDFs are turned off, so unless a value is remembered, only its length is kept.',
    'value.replaceKey': 'Replace the key.',
    'value.unmask': "Don't mask",
    // kind: a value from the settings' own lists (DICT, DOMAIN) is taken out of them (src/proxy.ts unmask)
    'value.unmaskTip': (kind) => ({ DICT: 'Removes the Words to mask entry that found this value, in the Settings tab.', DOMAIN: 'Removes this domain from Domains to mask.' })[kind] ?? 'Adds it to Masking exceptions. From now on this value is sent as is.',

    // The Stats tab's Masked values (app.js renderValues)
    'values.memoryOnly': 'Masked values are not counted because TrustButMask is running in memory-only mode.',
    'values.sourceLabel': 'Filter masked values by source',
    'values.unknownTip': 'A value masked before sources were counted.',
    // link: the button to the Manage tab
    'values.keptNote': (link) => ['You can forget remembered values by type in the Manage tab. ', link],
    'values.gone': 'Exposed',
    'values.goneBadge': (count) => `${n(count)} exposed`,
    'values.goneTip': (count, kind) => `${count === 1 ? '1 value was' : `${n(count)} values were`} exposed to Anthropic.${keyTip(kind, count)}`,
    'values.goneRowTip': (kind) => `${EXPOSED_WHY}${keyTip(kind)}`,
    'values.unknownNote': (count) => `${count === 1 ? '1 value' : `${n(count)} values`} from Unknown source ${count === 1 ? 'was' : 'were'} masked before sources were counted. This mark goes away when you reset the records, and the values stay masked.`,
    // all: the values counted; shown: the ones listed (report.ts TOP_ALL)
    'values.topNote': (all, shown) => `There are many placeholders, so only the ${n(shown)} most often masked of ${n(all)} show.`,
    'values.unmaskNote': "If a value was masked by mistake, turn on Show real values and click Don't mask.",

    // A part with no rows. part: a LISTS key; where: a LIST_WHERE key, or ''
    'list.searchEmpty': (part, reveal) => `${part === 'files' ? 'No excluded files contain the value you searched for.' : part === 'covered' ? 'No redacted images had the value you searched for redacted.' : `No ${LISTS[part]} match your search.`}${reveal ? '' : ` ${SEE_VALUES} search the full values.`}`,
    'list.empty': (part, where) => `No ${LISTS[part]}${LIST_WHERE[where] ?? ''}.`,

    // Where something came up (app.js sourceChips, sourceColumn). source: a SOURCES key
    // An id this version does not know is of unknown source
    'source.name': (source) => (Object.hasOwn(SOURCES, source) ? SOURCES[source] : SOURCES.unknown)[0],
    'source.tip': (source) => SOURCES[source][1],
    'source.all': 'All',
    'source.head': 'Source',
    'source.pickTip': (source) => `Show only ${(Object.hasOwn(SOURCES, source) ? SOURCES[source] : SOURCES.unknown)[0]}.`,
    // unsure: part of the session's share is of unknown source (else it came up only outside the session)
    'source.outTip': (unsure) => (unsure ? 'It is not known whether it came up from this source in this session.' : 'It came up only outside this session.'),
    'source.outHidden': (unsure) => (unsure ? ' (not known whether from this source in this session)' : ' (outside this session)'),

    // The scope list on the left of the Stats tab (app.js renderScopeList). id: the start of a session id
    'scope.all': 'All folders',
    'scope.session': (id) => `Session ${id}`,
    'scope.sessions': (count) => nOf(count, 'session', 'sessions'),
    'scope.noFolder': 'Unknown folder',
    'scope.noFolderSub': (count) => `Sessions whose conversation files were deleted · ${nOf(count, 'session', 'sessions')}`,
    'scope.loose': 'Unknown session',
    'scope.looseSub': 'Requests without a session ID · old sessions',
    'scope.looseTip': 'Requests that came without a session ID, such as from programs other than Claude Code, the share of sessions older than the latest 200, and the share from before counting by session.',
    // name: the folder; open: its sessions show
    'scope.caret': (name, open) => `${open ? 'Collapse' : 'Expand'} sessions of ${name}`,
    // worktree: its name, or undefined; last: when it last came (app.js when), or ''
    'scope.sessionSub': (worktree, last) => [worktree ? `Worktree ${worktree}` : '', last].filter(Boolean).join(' · '),
    'scope.sessionTip': (folder, title, id) => `${folder ? `${folder}\n` : ''}${title ? `${title}\n` : ''}Session ID ${id}`,

    // Where an opened row came up (app.js places, whereLine)
    'places.folders': 'Folders',
    'places.sessions': 'Sessions',
    'places.none': 'None',
    'places.folderTip': (folder) => `Show only the ${folder} folder.`,
    'places.noFolderTip': 'Show only sessions with an unknown folder.',
    'places.loose': 'Also came up in requests from an unknown session',
    // about: what is known of the session (title, folder, when), maybe nothing
    'places.sessionTip': (about) => (about.length ? [...about, 'Show only this session'].join(' · ') : 'Show only this session.'),
    'places.moreSessions': (count) => nOf(count, 'more session', 'more sessions'),
    // The line under a file or request (app.js whereLine): its folder (a node, or null), its latest
    // session (a node), how many other sessions; and the whole line as a tooltip, in words
    'places.where': (folder, session, more) => [folder, folder ? ' · ' : null, session, more ? ` and ${nOf(more, 'other session', 'other sessions')}` : null],
    'places.whereTip': (folder, session, more) => `${folder ? `${folder} · ` : ''}${session}${more ? ` and ${nOf(more, 'other session', 'other sessions')}` : ''}`,
    'places.gone': 'Where it came up is not recorded. The latest 200 sessions are kept.',

    // When counting started, in the header (app.js renderSince): the day, "Dec 1", the year when not this one's
    'since.day': (iso) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '–'; // a hand-edited stats file
      const year = d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' };
      return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...year }).format(d);
    },
    'since.head': (day) => `Since ${day}`,
    // at: the stats' start; fails: the refusals' start when it differs, or ''
    'since.tip': (at, fails) => `Counted from requests that went through the proxy since ${at}.${fails ? ` Blocked requests and errors are counted since ${fails}.` : ''} Requests made while the proxy was disconnected or TrustButMask was stopped are not counted. Resetting the records in the Manage tab starts the count over from then.`,

    // The Stats tab's Redacted images (app.js renderCovered)
    'covered.sourceLabel': 'Filter redacted images by source',
    'covered.count': (values, images) => [values ? `${n(values)} ${values === 1 ? 'value' : 'values'}` : '', images ? `${n(images)} ${images === 1 ? 'image' : 'images'}` : ''].filter(Boolean).join(' · '),
    'covered.seeValues': `${SEE_VALUES} see the full values, the originals and the sent images.`,
    // count: values shown in images whose values also went unredacted (the whole image, or the spot of a value learned later), before they were redacted or after
    'covered.goneTip': (count, kind) => `${count === 1 ? 'There is 1 value' : `There are ${n(count)} values`} seen in images whose values also went unredacted at some point.${keyTip(kind, count)}`,
    'covered.goneRowTip': (kind) => `In a request, values in an image showing this value also went unredacted (before they were known, or after one was forgotten or the OCR check was turned off, for example).${keyTip(kind)}`,

    // The Stats tab's Excluded files (app.js renderFiles)
    'files.sourceLabel': 'Filter excluded files by source',
    'files.unknownTip': 'A file kept before sources were recorded.',
    // values: the values the files showed; unread: the files not read; '' for none of either
    'files.count': (values, unread) => [values ? nOf(values, 'value', 'values') : '', unread ? nOf(unread, 'unread file', 'unread files') : ''].filter(Boolean).join(' · '),
    'files.uncheckedElsewhere': (count) => `${files(count)} sent without knowing whether ${count === 1 ? 'it' : 'they'} held values to mask ${count === 1 ? 'is' : 'are'} not counted by session or source, only under All folders and all sources.`,
    'files.offBefore': (count) => `${files(count)} ${count === 1 ? 'was' : 'were'} sent without a check before the OCR check was turned on. New files are checked now.`,
    'files.failedSentWhy': 'Files that could not be checked are set to be sent as they are (inspectFail in the config file), so it is not known whether these files held values to mask.',
    'files.olderSentWhy': 'These files were sent while the OCR check was off or files that could not be checked were set to be sent as they are, so it is not known whether they held values to mask.',
    'files.earlierNote': (count) => `${nOf(count, 'file', 'files')} sent by an earlier version ${count === 1 ? 'is' : 'are'} not included because the check result is not known. ${count === 1 ? 'It goes' : 'They go'} away when you reset the records.`,
    'files.unlistedNote': (count) => `${files(count)} ${count === 1 ? 'has' : 'have'} no record kept, so only the count exists and the values cannot be seen.`,
    'files.countedElsewhere': 'Images and PDFs with only a count and no record are counted only under All folders and all sources.',
    'files.pastNote': (count) => `Only the length is kept for ${nOf(count, 'value', 'values')}. Values read from files are discarded on restart or when images and PDFs are turned off, and only remembered values show again.`,
    'files.seeValues': `${SEE_VALUES} see the full values and the files.`,
    // A value seen in a file sent whole (kind: its type; a secret is Exposed, a key to replace)
    'files.gone': (kind) => goneWord(kind),
    'files.goneBadge': (kind, count) => `${n(count)} ${goneWord(kind).toLowerCase()}`,
    'files.goneTip': (count, kind) => `${count === 1 ? 'There is 1 value' : `There are ${n(count)} values`} seen in files that were once sent without being left out.${keyTip(kind, count)}`,
    'files.goneRowTip': (kind) => `An earlier request sent a file showing this value without leaving it out (the value to mask was not known then).${keyTip(kind)}`,
    // A value with no placeholder: unknown, found in the file's text and not remembered (else by a settings entry)
    'files.hitFrom': (unknown) => (unknown ? 'Seen only in the file' : 'Found by settings'),
    'files.hitFromTip': (unknown) => (unknown ? "A value found in the file's text and not remembered. It is the text as read from the file, so it may be misread." : 'A value found by Words to mask or Domains to mask. If it was found by mistake, fix that entry in the Settings tab.'),
    'files.unread': 'Text could not be read',
    'files.fileCount': (count) => nOf(count, 'file', 'files'),
    // reason: inspect.ts InspectFailure; command: inspector-setup's
    'files.failName': (reason) => failureOf(reason)[0],
    'files.failMeans': (reason) => failureOf(reason)[1],
    'files.failTodo': (reason, command) => {
      const todo = failureOf(reason)[2];
      return typeof todo === 'function' ? todo(command) : todo;
    },
    'files.noRecord': 'No file records were kept, so only the count exists.',
    // Files sent with inspection off (app.js uncheckedBox)
    'files.uncheckedHead': (count) => `${files(count)} sent without a check`,
    'files.uncheckedDetail': 'The OCR check is off, so it is not known whether these files held values to mask.',
    'files.stoppedNow': 'Requests with images or PDFs are not sent now.',
    'files.stop': "Don't send images or PDFs",
    'files.stopTip': 'Changes Images & PDFs in the Settings tab to "Don\'t send the request". Requests with images or PDFs are not sent.',
    'files.alreadyStopped': 'Requests with images or PDFs are already set not to be sent.',

    // A file kept from going (app.js fileLine, fileButtons, openFile). label: its type and size
    'file.generic': 'File',
    'file.notKept': 'No longer kept',
    'file.notKeptTip': 'The file is no longer kept because TrustButMask restarted, the storage limit (100 MB) was exceeded, or sending images and PDFs was turned off. The file record stays.',
    'file.sent': 'Already sent',
    'file.sentTip': 'An earlier request sent this file without leaving it out (the value to mask was not known then), or it was sent again after being left out.',
    'file.sentCoveredTip': 'Values in this image also went unredacted in a request (before they were known, or after one was forgotten or the OCR check was turned off, for example). It may have been the whole image, or only the spot of a value learned later.',
    'file.blocked': 'Request blocked',
    'file.blockedTip': 'The request with this file was not sent.',
    // restarted: a request from before the restart (its file was in memory only)
    'file.goneTip': (restarted) => (restarted ? 'Files are kept in memory only, so they cannot be viewed after TrustButMask restarts.' : 'No longer kept because the storage limit (100 MB) was exceeded, sending images and PDFs was turned off, or Forget all was used.'),
    'file.view': (label) => `View ${label}`,
    'file.boxes': (count) => `${n(count)} ${count === 1 ? 'box' : 'boxes'} redacted`,
    'file.times': (count) => `${n(count)} requests`,
    'file.countsTip': 'Boxes: the text boxes holding values that were blacked out. Requests: the requests this image went redacted in while the conversation went on.',
    'file.original': 'View original',
    'file.originalTip': 'The image as it came (with metadata removed). The redacted values show in it.',
    'file.covered': 'View sent image',
    'file.coveredTip': 'The image actually sent, with the boxes holding values blacked out. Check that no value was left uncovered.',
    'file.originalCaption': 'Original (as received)',
    'file.coveredCaption': 'Sent image (redacted)',
    'file.coveredTitle': (label) => `Sent image · ${label}`,
    // sent: an earlier request sent it
    'file.viewTip': (sent) => (sent ? 'File excluded from this request, with metadata removed (an earlier request sent it)' : 'Excluded file (with metadata removed)'),
    'file.notFound': 'No longer kept because the storage limit (100 MB) was exceeded, sending images and PDFs was turned off, the records were reset, or TrustButMask restarted.',
    'file.restarted': 'TrustButMask restarted, so that file is gone.',
    'file.coverChanged': 'The image sent has changed since, or TrustButMask restarted. Try again in a moment.',
    // why: what went wrong
    'file.openFailed': (why) => `Could not open it. ${why}`,
    'file.noPreview': 'This format is not shown on screen. Download it to check it.',

    // The Stats tab's Possible missed values (app.js renderShadow, candidateDetail). name: the type the model read it as
    'shadow.sourceLabel': 'Filter possible missed values by source',
    'shadow.unknownTip': 'A candidate found before sources were recorded.',
    // left: the ones not judged
    'shadow.count': (count, left) => `${n(count)}${left ? ` · ${n(left)} not judged` : ''} · kept after a reset`,
    'shadow.unjudged': 'Not judged',
    'shadow.verdict': (verdict) => VERDICTS[verdict],
    'shadow.verdictTip': (name, verdict) => ({
      name: `It is ${aName(name)}. Used only to count whether the model was right. To mask it, click Mask.`,
      not: `It is not ${aName(name)}. Removes it from the list and does not suggest it again (the value is not kept).`,
      unsure: 'Hard to tell. Keeps it in the list.',
    })[verdict],
    'shadow.judge': 'Verdict',
    'shadow.judgeFailed': 'Could not save the verdict',
    'shadow.judged': (name, verdict) => (verdict === 'not' ? `Judged it not to be ${aName(name)} and removed it from the list.` : `Judged the ${lower(name)} candidate as "${VERDICTS[verdict]}".`),
    'shadow.sentText': 'Sent text',
    'shadow.seeValues': `${SEE_VALUES} see the sent text and judge or mask it.`,
    'shadow.gone': 'The candidate is no longer in the list. The list was reloaded.',
    'shadow.mask': 'Mask',
    'shadow.maskTip': (name) => `Moves it to Remembered values (${name}) and masks it from now on.`,
    // kind: the candidate's (shadow-watch.ts: id is an internal number, secret a key); stats: the counts are kept (the exposed list)
    'shadow.maskQuestion': (name, kind, stats) => `Move this value to Remembered values (${name}) and mask it?\n\n- Values in requests already sent cannot be taken back. It is masked from the next request.\n- If this value is still in an ongoing conversation, it is masked again with a placeholder on the next request.\n- ${kind === 'id' ? 'It is not masked inside a longer number with digits right before or after it, but it is masked between letters.' : 'It is masked even inside a longer word.'}\n- ${CACHE_COST}${kind === 'secret' ? `\n- ${stats ? 'It is added to the Exposed secrets list. Replace the key or password.' : 'It is a secret exposed to Anthropic, so replace the key or password.'}` : ''}`,
    'shadow.maskFailed': 'Could not mask it',
    'shadow.masked': 'Moved to Remembered values. It is masked from the next request.',
    'shadow.maskConflict': 'It is in Masking exceptions, its type is unprotected, or there are too many remembered values. Check Masking exceptions and Types to protect in the Settings tab, or forget remembered values.',
    'shadow.tallyHead': 'Was the model right?',
    'shadow.tallyHelp': 'The figures in parentheses are shares of the judged candidates. They are kept after a reset.',
    'shadow.tallyKind': 'Type',
    'shadow.tallyMasked': 'Masked candidates',
    // pct: a share of the judged (app.js percentOf)
    'shadow.share': (pct) => ` (${pct})`,
    'shadow.tallyElsewhere': 'Whether the model was right is counted only under All folders and all sources.',
    'shadow.failedHead': 'Could not start the detection model.',
    // problem: the model's (shadow-slot.ts); command: shadow-setup's
    'shadow.fix': (problem, command) => shadowFix(problem, command),
    'shadow.unknownNote': (count) => `${nOf(count, 'candidate', 'candidates')} from Unknown source ${count === 1 ? 'was' : 'were'} found before sources were recorded.`,
    // The texts read since it was turned on: by the first model, and the second when it runs (secondRead)
    'shadow.read': (read, secondRead) => `Texts read since it was turned on: ${secondRead ? `${MODEL_NAMES[0]} ${n(read)} · ${MODEL_NAMES[1]} ${n(secondRead)}` : n(read)}`,

    // The Stats tab's Blocked & errors (app.js renderFails). group: a FAIL_GROUPS key; undefined for another
    'fails.group': (group) => (Object.hasOwn(FAIL_GROUPS, group) ? FAIL_GROUPS[group] : undefined),
    // Past the reasons kept, the proxy counts new ones under the outcome alone
    'fails.otherReason': 'Other reason',
    'fails.filesBlocked': (count) => `Blocked because of ${files(count)}`,
    // The same thing happening times times in a row
    'fails.times': (times) => `×${n(times)}`,
    'fails.timesTip': (times) => `The same thing happened ${nOf(times, 'time', 'times')} in a row (requests sent in between are not counted).`,
    'fails.more': (count) => `${n(count)} more`,
    'fails.recent': 'Recent',
    'fails.noRecent': 'No recent records are kept. Only the latest 100 are kept.',


    // The Settings tab (app.js renderSettings). readOnly: this way of running cannot change them (409); why: failure text
    'settings.readOnly': 'Settings cannot be changed from the dashboard when TrustButMask runs this way.',
    'settings.readFailed': (why) => `Could not read the settings. ${why}`,
    'settings.loading': LOADING,
    // A change from another tab not made, as the settings did not load (error: why, '' when the page moved on meanwhile)
    'settings.notChanged': (error) => `Not changed. ${error || MOVED}`,
    'settings.notApplied': (error) => `Not applied. ${error || MOVED}`,
    'settings.notAppliedShared': (error) => `Not applied. Could not read a shared config file. ${error}`,
    'settings.apply': 'Apply file changes',
    // A hand edit not applied yet: one's own file (own), else the shared one
    'settings.pending': (own) => (own
      ? 'Edits made by hand to the config file are not applied yet. Below is the file content, and saving anything here applies them too.'
      : 'A shared config file changed and is not applied yet. Saving anything here applies it too.'),
    'settings.teamErrorHead': 'Could not read a shared config file.',
    'settings.teamErrorNote': 'Settings cannot be saved until it is fixed. For now, masking uses the content last read.',
    // Hand edits that mask less ride along with any save (app.js handEditsOk). fileOnly: the save is only the
    // file's; less: weaker.* lines
    'settings.handEditsQuestion': (fileOnly, less) => `${fileOnly ? 'Apply the edits made by hand to the config file?' : 'Apply the edits made by hand to the config file along with this change?\n\n- If you cancel, this change is not saved either.'}\n\n${LESS}:\n- ${less.join('\n- ')}`,
    // Apply file changes (app.js applyFileEdits). sharedOnly: only the shared file changed; changed: change.* lines; less: weaker.* lines
    'settings.applyQuestion': (sharedOnly, changed, less) => `${sharedOnly ? 'Apply the changes in the shared config file?' : 'Apply the edits made by hand to the config file?'}\n\nChanged:\n- ${changed.join('\n- ')}${less.length ? `\n\n${LESS}:\n- ${less.join('\n- ')}` : ''}`,

    // What masks less in the file than what runs (app.js weaker). key: dictionary or domains
    'weaker.removed': (key, text) => `"${text}" removed from ${ENTRY_LISTS[key]} (values the new settings no longer find are forgotten)`,
    'weaker.allowed': (text) => `"${text}" added to Masking exceptions`,
    // inspecting: the proxy reads the text in files
    'weaker.binary': (inspecting) => (inspecting === 'redact' ? 'Images and PDFs sent (after the OCR check, values found in images redacted, values missed unchanged)' : inspecting ? 'Images and PDFs sent (after the OCR check, values inside the files unchanged)' : 'Images and PDFs sent without a content check'),
    'weaker.redact': 'Images that show values sent with those spots redacted instead of left out or blocked (values text recognition misses in the same image unchanged)',
    'weaker.cleanFail': 'Images and PDFs whose metadata could not be cleaned sent as they are (binaryCleanFail)',
    'weaker.skipped': (kind) => `${skipName(kind)} turned off in Types to protect (values of that type sent as real values)`,
    // The shared file's change lets something go (the proxy weighs it: dashboard.ts pendingChange)
    'weaker.shared': 'A change in a shared config file may let some content go out without being masked',
    // Every difference (app.js changes). key: a list (ENTRY_LISTS) or a switch (SWITCHES); entries: [text, regex] each
    'change.added': (key, entries) => `Added to ${ENTRY_LISTS[key]}: ${entryWords(entries)}`,
    'change.removed': (key, entries) => `Removed from ${ENTRY_LISTS[key]}: ${entryWords(entries)}`,
    'change.switch': (key, on) => `${SWITCHES[key]} ${on ? 'on' : 'off'}`,
    // block: a file whose metadata cannot be cleaned is not sent
    'change.cleanFail': (block) => `${block ? 'Not sending files whose metadata could not be removed' : 'Sending files whose metadata could not be removed as is'} (binaryCleanFail)`,
    // mode: strip, redact or block (app.js changes)
    'change.inspect': (mode) => (mode === 'redact' ? 'Images that show values sent with those spots redacted' : mode === 'block' ? 'Requests with images that show values blocked' : 'Images that show values left out'),
    'change.inspectPdf': (mode) => (mode === 'block' ? 'Requests with PDFs that show values blocked' : 'PDFs that show values left out'),
    'change.skipOff': (kinds) => `Turned off in Types to protect: ${kinds.map(skipName).join(', ')}`,
    'change.skipOn': (kinds) => `Turned on in Types to protect: ${kinds.map(skipName).join(', ')}`,
    'change.none': 'Only order, duplicates or spelling changed (the same things are masked)',
    'change.shared': 'Shared config file',

    // A save's notice (app.js postSave). done: what it did (SAVED codes); forgotten, unlisted: values
    // forgotten for an allow entry and for an entry taken out; warnings: the server's, in this language
    'save.done': (done, forgotten, unlisted, warnings) => `${done.map(([code, ...args]) => SAVED[code](...args)).join('. ')}. The change took effect right away.${forgotten ? ` Forgot ${nOf(forgotten, 'remembered value', 'remembered values')} matching a masking exception.` : ''}${unlisted ? ` Forgot ${nOf(unlisted, 'value', 'values')} remembered through the removed entry.` : ''}${warnings.length ? ` Note: ${warnings.join(' ')}` : ''}`,
    'save.conflict': 'Not saved because the config file changed in the meantime. The latest content is loading again. Check it, then make the change again.',
    'save.failed': (why) => `Not saved. ${why}`,
    // A 400 is the server's own refusal (ConfigError, already in this language) or a malformed request
    // ("body must be JSON …", dashboard.ts), shown under a sentence that says what it means
    'save.refused': (text) => (/^body must be JSON/.test(text) ? `A settings value is not valid.\n\n(${text.slice(0, 300)})` : text),
    // Don't mask refused: the value is forgotten already; the labels were numbered again meanwhile
    'unmask.gone': 'This value is no longer remembered.',
    'unmask.renumbered': 'Since this screen was opened, values were forgotten by type elsewhere or TrustButMask restarted, so the same placeholder may now stand for another value. Nothing was changed. Pick again from the refreshed list.',

    // Types to protect (app.js protectRows)
    'skip.group': (id) => SKIP_GROUPS[id],
    'skip.label': (kind) => (Object.hasOwn(SKIP_LABELS, kind) ? SKIP_LABELS[kind] : skipName(kind)),
    'skip.what': (kind) => (Object.hasOwn(SKIP_WHAT, kind) ? SKIP_WHAT[kind] : undefined),
    'skip.help': 'Values of a type that is on are masked, and images and PDFs showing them are left out or their requests blocked, to protect them. Values of a type that is off are not protected and are sent as real values. Turn a type off only for work where Claude must read those values directly, and turn it back on when done. Values in Words to mask or Domains to mask are masked even when their type is off. Values sent while a type is off are not remembered, so after turning it back on they are masked only where the detection rules find them again.',
    // identity: a kind that tells who someone is or leads to money lost (app.js IDENTITY)
    'skip.question': (kind, identity) => {
      const more = kind === 'SECRET'
        ? '\n- API keys, tokens, cookies, private keys and seed phrases go out too. With no placeholder, Claude can use those values in commands as they are.\n- If they were real keys, it is safer to replace them when the work is done.'
        : identity ? '\n- This information can identify a person or lead to financial loss. Turn protection back on when the work is done.' : '';
      return `Turn off protection for ${skipName(kind)}?\n\n- Values of this type are sent to Anthropic as real values. Images and PDFs showing them are not left out, and requests are not blocked because of them.\n- Values of this type masked earlier in an ongoing conversation go out again as real values from the next request.\n- Values in Words to mask or Domains to mask stay masked.${more}\n- ${CACHE_COST}`;
    },

    // The lists (app.js listEditor). key: dictionary, domains or allow
    'entries.title': (key) => ENTRY_LISTS[key],
    'entries.help': (key) => ({
      dictionary: "Add words that cannot be found automatically but must not go out, such as code names, client names and people's names. They are masked regardless of case. With Regex on, a pattern finds them (e.g. CUST-\\d{6}).",
      domains: 'Masks this domain and its subdomains. ssh and curl that connect only to this domain run with the original address, and gh, git push and the like are stopped.',
      allow: 'Add values masked by mistake (false positives) to send them as they are. It applies only when the whole value is the same. With Regex on, it applies when the pattern matches the whole value.',
    })[key],
    'entries.placeholder': (key) => ({ dictionary: 'e.g. Project Falcon, Jane Doe, Acme', domains: 'e.g. example.com', allow: 'e.g. test-build-01' })[key],
    'entries.none': (key) => ENTRY_NONE[key],
    'entries.remove': 'Remove',
    'entries.removeLabel': (text) => `Remove ${text}`,
    'entries.addLabel': (key) => `Add to ${ENTRY_LISTS[key]}`,
    'entries.add': 'Add',
    'entries.regex': 'Regex',
    'entries.duplicate': 'It is already in the list.',
    'entries.empty': 'Type something first.',
    'entries.tooShort': (min) => `It must be at least ${nOf(min, 'character', 'characters')} long.`,
    // message: the browser's, about the pattern
    'entries.badRegex': (message) => `The regex is not valid: ${message}`,
    'entries.noDomain': 'Type a domain.',
    'entries.notDomain': (domain) => `Not a domain: ${domain}`,
    // key: dictionary or domains; regex: a regex entry, which may not know the values it found
    'entries.removeQuestion': (key, text, regex) => `Remove "${text}" from ${ENTRY_LISTS[key]}?\n\n- Values remembered through ${key === 'domains' ? 'this domain' : 'this word'} are forgotten if the remaining settings no longer find them. Forgotten values are sent as they are from now on.${regex ? "\n- If it is a regex that looks at the surrounding context, it may not recognize the remembered values and so may not forget them. In that case, click Don't mask on the value under Masked values in the Stats tab." : ''}\n- ${CACHE_COST}`,
    'entries.allowQuestion': (text) => `Add "${text}" to Masking exceptions?\n\n- From now on this value is sent as is, without being masked.\n- If it is already remembered, it is forgotten too.`,
    // The shared files of the config's "include" (read only)
    'team.title': 'Shared config files (read-only)',
    'team.help': ['Team shared files listed in ', ['include'], ' in the config file. Their entries apply together with the lists above. To change them, edit that file, then click "Apply file changes" at the top of this tab.'],
    'team.list': (key, count) => `${ENTRY_LISTS[key]} (${n(count)}): `,
    'team.none': 'No words to mask, domains to mask or masking exceptions.',
    // An entry nothing was masked by (app.js markUnused). at: since when it is counted (app.js when), undefined when not known
    'unused.mark': 'Not seen yet',
    'unused.tip': (at) => `This entry has not masked anything ${at ? `since ${mid(at)}` : 'since stats began'}. It may be misspelled.`,

    // Import from files (app.js learnRows). credWhere: where learnCredentials reads (src/learn.ts CREDENTIAL_FILES), on one line
    'learn.credName': 'Credential files',
    'learn.credWhere': '~/.aws · ~/.config/gh · ~/.npmrc · ~/.docker · ~/.netrc · ~/.pgpass · Git credentials · Composer · ~/.ncloud · ~/.kube · Podman · ~/.s3cfg · ~/.my.cnf · ~/.pypirc · ~/.cargo · gcloud',
    'learn.projName': 'Project secret files',
    'learn.projWhere': 'Files such as .env · .env.production · .envrc · .dev.vars · terraform.tfvars and Rails keys in each project you worked on with Claude Code (examples such as .env.example excluded)',
    'learn.nowHelp': 'Imports values that need context to be recognized, like passwords, from the files turned on, remembers them and masks them from the start. They are read when TrustButMask starts and when the settings are saved, and file contents are not sent. Turning it off does not forget values already remembered.',
    'learn.projQuestion': 'Read the secret files of each project Claude Code worked on?\n\n- Reads .env files in project folders such as .env · .env.local · .env.production, .envrc · .dev.vars · terraform.tfvars · *.auto.tfvars, and Rails keys (config/master.key · config/credentials/*.key).\n- Does not read example files such as .env.example · .env.test, or subfolders except for Rails keys.\n- Reads now, and again every time TrustButMask starts or the settings are saved.\n- Imports and remembers only values of entries whose names end in a word like password or token, and Rails keys, that are neither short nor common.\n- File contents are not sent out.\n- If a value that is not a secret is remembered by mistake, add it to "Masking exceptions" in the Settings tab.',

    // Images & PDFs (app.js binaryRows). inspecting: whether the proxy reads the text in files
    'binary.send': (inspecting) => (inspecting ? 'Check the text inside and send the request' : 'Send the request as is'),
    'binary.block': "Don't send the request",
    'binary.title': 'Request handling',
    // The two rows of what a file showing values gets (inspectBinary for images, inspectPdf for PDFs). mode: strip, redact or block
    'binary.imageTitle': 'Images that show values',
    'binary.pdfTitle': 'PDFs that show values',
    'binary.mode': (mode) => (mode === 'redact' ? 'Redact only those spots and send' : mode === 'block' ? 'Block the request' : 'Leave out and send'),
    // image, pdf: the modes as chosen (strip, redact, block), when sending is turned on
    'binary.question': (image, pdf) => `Send images and PDFs?\n\n- The text inside is read, and if values to mask show, ${image === 'redact' ? 'images go with those spots redacted in black (left out when they cannot be)' : image === 'block' ? 'requests with such images are blocked' : 'images are left out'}, and ${pdf === 'block' ? 'requests with such PDFs are blocked' : 'PDFs are left out'}.\n- Text recognition is not perfect and misses some values, which stay in the file and go out.`,
    // from: the image mode now (strip or block): where the values recognition misses are kept now
    'binary.redactQuestion': (from) => `Send images that show values with only those spots redacted, instead of ${from === 'block' ? 'blocking the request' : 'leaving them out'}?\n\n- Only the spots of values text recognition found are covered in black; the rest of the screen goes.\n- Values text recognition misses in the same image go out as they are. Now they ${from === 'block' ? 'do not go because the request is blocked' : 'stay out with the whole image'}.\n- Images where the spots are not known (turned text, QR codes) are left out.\n- ${CACHE_COST}`,
    'binary.help': (inspecting) => (inspecting
      ? 'Values that text recognition misses go out. Metadata such as location and device is removed before sending.'
      : 'The text inside is not checked. Metadata such as location and device is removed before sending.'),
    'binary.redactHelp': 'Images where the spots are not known (turned text, QR codes) are left out.',
    'binary.blockHelp': (file, unread) => (file === 'pdf'
      ? `While a PDF that shows values stays in the conversation, the next requests are blocked too.${unread ? ' A PDF that could not be read blocks them too.' : ''} PDFs left out earlier are checked again.`
      : `While an image that shows values stays in the conversation, the next requests are blocked too.${unread ? ' An image that could not be read blocks them too.' : ''} Images left out or redacted earlier are checked again.`),
    'binary.pdfHelp': 'A PDF can hold text and form values apart from what it shows, so it cannot be redacted spot by spot.',
    // Why sending cannot be chosen, by the inspector's state (features.inspector); undefined when it can.
    // files: what happens to files meanwhile while the file's choice to send is not in effect (snapshot
    // inspector.files), undefined when it is; command: inspector-setup's
    'binary.note': (state, files, command) => {
      const now = Object.hasOwn(FILES_NOW, files) ? FILES_NOW[files] : '';
      if (state === 'checking') return 'Checking the OCR inspector. You can choose a sending option when the check finishes.';
      if (state === 'unavailable') return [`The OCR inspector is not installed, so you cannot choose a sending option.${now}`, ' Run ', [command], ' in a terminal. You do not need to restart TrustButMask.'];
      if (state === 'models-missing') return [`The OCR models that read text are missing, so you cannot choose a sending option.${now}`, ' Run ', [command], ' again in a terminal. You do not need to restart TrustButMask.'];
      if (state === 'failed') return `Could not start the OCR inspector, so you cannot choose a sending option.${now} Check the [inspector] lines in the TrustButMask log. It is checked again every 30 seconds.`;
      if (state === 'off') return ['The OCR check is turned off in the config file (', ['"inspectBinary": "off"'], '), so you cannot switch to sending here. To check files, run ', [command], ' in a terminal, remove this line from the config file and restart TrustButMask.'];
      return undefined;
    },

    // AI watch mode's switch (app.js shadowModeRow). secondUsed: the second model reads too; keeps: candidates outlive turning it off
    'shadowMode.name': 'Find missed values',
    'shadowMode.help': (secondUsed, keeps) => `After a request is sent, a detection model running on this computer reads its text without sending it anywhere, and lists ${secondUsed ? "people's names, addresses, organization names, passwords, keys and internal numbers" : "people's names, addresses and organization names"} that seem to have gone out without being masked under Possible missed values in the Stats tab. Values in requests already sent cannot be taken back, and clicking Mask masks them from the next request. ${keeps ? 'Candidates stay when you turn it off and show again when you turn it back on.' : 'Remembered values are in memory only, so turning it off discards the candidates and verdicts.'}`,
    // On by a developer's environment variable. restart: the second model needs a restart
    'shadowMode.pinned': (restart) => `It is turned on by a developer environment variable (TRUSTBUTMASK_SHADOW_MODEL), so it cannot be turned off here.${restart ? ' TrustButMask must restart to use the second detection model.' : ''}`,
    // command: shadow-setup's; first: it fetching the first model alone
    'shadowMode.notInstalled': (command, first) => ['The detection models are not installed, so it cannot be turned on. Run ', [command], " in a terminal. It downloads the first detection model (about 32 MB), which finds people's names, addresses and organization names, and the second detection model (about 300 MB), which finds passwords, keys and internal numbers. Using them takes about 200 MB and 950 MB more memory respectively. To download only the first model, run ", [first], '. You do not need to restart TrustButMask.'],
    // problem: the model's (shadow-slot.ts); command: shadow-setup's
    'shadowMode.failed': (problem, command) => ['Could not start the detection model. ', ...shadowFix(problem, command), ' To stop it, turn off the switch.'],
    'shadowMode.notRunning': 'It is on in the config file but not running now. If there is an "Apply file changes" button or a shared config file warning at the top of this tab, handle that first; otherwise check the [shadow] lines in the TrustButMask log.',
    // on: the switch is on, so it is turned off and on again after
    'shadowMode.secondMissing': (command, on) => ['To also find passwords, keys and internal numbers, install the second detection model (about 300 MB). Using it takes about 950 MB more memory.', ' Run ', [command], on ? ' in a terminal, then turn the switch off and on.' : ' in a terminal.'],
    'shadowMode.secondReady': 'The second detection model is installed. To also find passwords, keys and internal numbers, turn the switch off and on.',

    // Masking preview (app.js preview)
    'preview.placeholder': 'Type a sentence to send and see the masking result right away.\ne.g. Send the Project Falcon schedule to jane\u0040mail.example.com',
    'preview.clear': 'Clear',
    'preview.inLabel': 'Original text',
    'preview.outLabel': 'Masked text to send',
    // found: the values seen for the first time, by type ({ EMAIL: 2 })
    'preview.found': (found) => {
      const list = Object.entries(found).map(([kind, count]) => `${kindName(kind)} (${n(count)})`);
      return list.length ? `New values: ${list.join(', ')} · not remembered (preview only)` : 'No new values. Values already remembered are masked with the same placeholder.';
    },
    'preview.tooLong': (max, length) => `Up to ${nOf(max, 'character', 'characters')} can be previewed. This text has ${n(length)}.`,
    // why: failure text; detail: the server's refusal of the sentence, when it refused it (400)
    'preview.failed': (why, detail) => `Could not show the masking result. ${why}${detail === undefined ? '' : ` (${detail})`}`,

    // The header's status (app.js draw). state: off, none (no profile connected), mixed, on, running (no
    // install record), unread; someSkipped: kinds left unprotected
    'status.head': (state, someSkipped) => ({
      off: 'Not protected · disconnected', none: 'Not protected · no profiles', mixed: 'Some profiles not protected',
      on: someSkipped ? 'Protected · some types off' : 'Protected', running: 'Running', unread: 'Running',
    })[state],
    // Its hover, a sentence a line. skipped: the kinds left unprotected (config skipKinds)
    'status.why': (state, skipped) => ({
      off: ['New Claude Code sessions skip the proxy and send without protection.', 'See the warning in the Overview tab.'],
      none: ['The settings files of the installed profiles do not point to this address.', 'See the warning in the Overview tab.'],
      mixed: ['In some profiles, new Claude Code sessions skip the proxy.', 'See the warning in the Overview tab.'],
      on: ['The settings files of the installed profiles point to this address.', ...(skipped.length ? [`Values of unprotected types (${skipped.map(skipName).join(', ')}) are sent as real values. Change this under Types to protect in the Settings tab.`] : []), 'This cannot check the Code tab of the Claude desktop app, an address changed by a project folder\'s settings, sessions sent through a cloud provider and the like.'],
      running: ['With no install record, it cannot check whether Claude Code goes through this address.'],
      unread: ['Could not read the proxy connection state.'],
    })[state],
    // The screen kept from the last good poll: why the poll failed, and when that screen was (app.js when)
    'status.stale': (why, at) => `${why} · screen as of ${mid(at)}`,
    'status.noToken': 'No token',
    'status.badToken': 'Token does not match',
    // message: "HTTP <status>"
    'status.httpError': (message) => `TrustButMask response error (${message})`,
    'status.noAnswer': 'TrustButMask not responding (off or restarting)',
    // on: values are shown, so the button hides them
    'reveal.button': (on) => (on ? 'Hide real values' : SHOW_VALUES),

    // Why an action failed (status 0: no answer); detail: the server's own message (English)
    'failure': (status, detail) => {
      const why = ({
        403: 'The token does not match. Open the dashboard again from a terminal with trustbutmask dashboard --open (if that command is missing, run npm run dashboard -- --open in the TrustButMask folder).',
        409: 'This feature is not available when TrustButMask runs this way.',
        500: 'TrustButMask could not read or write a file, or an internal error occurred. Check the TrustButMask log.',
        503: 'Another program kept changing the file in the meantime. Try again in a moment.',
      })[status] ?? (status ? `HTTP ${status}` : 'TrustButMask is not responding.');
      return detail ? `${why}\n\n(${detail})` : why;
    },
    // An action not done (failed: its own words, as Could not forget), and why
    'act.failed': (failed, why) => `${failed}. ${why}`,

    // Forget of a kind (app.js forget). context: its values are seen only with context; back: how they come back (app.js comesBack)
    'forget.question': (kind, count, context, back) => `Forget all ${lower(kindName(kind))} values (${n(count)})?\n\n${context ? CONTEXT_NOTE : ''}${COMES_BACK[back] ?? ''}${CACHE_NOTE}`,
    'forget.failed': 'Could not forget',
    // count: how many it forgot (0: none left)
    'forget.done': (kind, count) => (count === 0 ? `${kindName(kind)} values were already forgotten.` : `Forgot ${nOf(count, `${lower(kindName(kind))} value`, `${lower(kindName(kind))} values`)}.`),
    // Forget all (app.js forgetAll). values, slots: values remembered, numbers kept free; total: how many values;
    // stats: counts kept; held: files kept; shadow: shadow mode's candidates; context: as forget.question;
    // returns: some kind comes back on its own (app.js comesBack). It shows the machine names' note even when only git names come back
    'forgetAll.question': ({ values, slots, total, stats, held, shadow, context, returns }) => {
      const statsLine = '- The stats of masked values, redacted images and excluded files start over too.';
      const heldLine = '- Kept images and PDFs are cleared too.';
      const shadowLine = '- The candidates and verdicts of AI watch mode are forgotten too.';
      if (values) return `Forget all ${nOf(total, 'remembered value', 'remembered values')}?\n\n${stats ? `${statsLine}\n` : ''}${held ? `${heldLine}\n` : ''}${shadow ? `${shadowLine}\n` : ''}${context ? CONTEXT_NOTE : ''}${returns ? COMES_BACK.machine : ''}${CACHE_NOTE}`;
      if (!slots) return `Forget the candidates and verdicts of AI watch mode?\n\n- There are no remembered values.${stats ? `\n${statsLine}` : ''}${held ? `\n${heldLine}` : ''}`;
      return `Clear the record of reserved numbers?\n\n- There are no remembered values, but there is a record kept so that the numbers of values forgotten one by one are not used again.${stats ? `\n${statsLine}` : ''}${held ? `\n${heldLine}` : ''}${shadow ? `\n${shadowLine}` : ''}`;
    },
    'forgetAll.done': (values, slots, stats) => `${values ? 'Forgot all remembered values.' : slots ? 'Cleared the record of reserved numbers.' : 'Forgot the candidates and verdicts of AI watch mode.'}${stats ? ' The stats of masked values, redacted images and excluded files start over.' : ''}`,
    // Don't mask (app.js unmaskQuestion). value: undefined when not all on screen, then said by its
    // label (without brackets); machine: one of this computer's names, held together with its other forms
    'unmask.question': (value, label, kind, machine) => {
      const what = value === undefined ? `the value of ${label}` : `"${value}"`;
      const how = {
        DICT: '- Removes the Words to mask entry that found this value, in the Settings tab. Other forms that entry found (with different case and so on) stop being masked too.\n- If a regex or a shared config entry found it, only this value is added to Masking exceptions.\n',
        DOMAIN: '- Removes this domain from Domains to mask. Its subdomains and forms with different case stop being masked too.\n- If it is a host with a subdomain, only this host is added to Masking exceptions. Only the subdomain name is sent as is, and the domain part stays masked.\n- If it is a domain from a shared config file, only this value is added to Masking exceptions.\n',
      };
      const name = kindName(kind);
      const machineLine = machine ? `- ${kind === 'HOSTNAME' ? "This computer's name" : `This computer's ${lower(name)}`} is masked as one group of forms (full name, short name, lowercase). Adding one stops masking the whole group.\n` : '';
      // A key or password found by its context: what a mistake costs
      const blind = kind === 'SECRET' ? '- This value was found as a password or key. If it is a real secret, cancel. From now on it would be sent as is, without being masked.\n' : '';
      return `Don't mask ${what}?\n\n${Object.hasOwn(how, kind) ? how[kind] : `- Adds it to Masking exceptions. From now on this value is sent as is, without being masked.\n${machineLine}`}${blind}- Its remembered value is forgotten too.\n- ${CACHE_COST}`;
    },
    'learn.reading': 'Reading…',

    // A profile the switch left alone (state: src/switch.ts ProfileState); undefined for another state
    'loose.why': (state) => looseOf(state)?.[0],
    'loose.fix': (state) => looseOf(state)?.[2],
    // The Manage tab's Proxy connection (app.js renderSwitch). on: connected
    'switch.button': (on) => (on ? 'Disconnect' : 'Connect'),
    'switch.label': (on) => (on ? 'Disconnect the proxy' : 'Connect the proxy'),
    // state: on, off or mixed; since: when it was cut (app.js when), undefined when not known
    'switch.value': (state, since) => (state === 'on' ? 'Connected' : `${state === 'off' ? 'Disconnected' : 'Disconnected for some profiles'}${since ? ` · since ${mid(since)}` : ''}`),
    // skipped: [settings file, state] of each file left alone
    'switch.help': (state, skipped) => {
      const left = skipped.length ? ` Some files were not changed: ${skipped.map(([file, why]) => `${file} (${looseOf(why)?.[1] ?? why})`).join(', ')}` : '';
      if (state === 'none') return `There are no profiles to connect or disconnect.${left}`;
      if (state === 'on') return `When disconnected, new Claude Code sessions skip the proxy and send straight to Anthropic without protection. The dashboard stays open.${left}`;
      return `New sessions skip the proxy and send without protection. When connected, open sessions are masked too, from their next message.${left}`;
    },
    'switch.question': 'Disconnect the proxy?\n\n- New Claude Code sessions skip the proxy and send straight to Anthropic without protection.\n- Open sessions keep going through it and are still masked. To use one disconnected, close it and open it again.\n- If you resume an earlier conversation while disconnected (--resume, --continue), its earlier content also goes out without protection.\n- What is sent meanwhile is not kept in the stats or request records.',
    // on: it was connecting
    'switch.failed': (on) => (on ? 'Could not connect' : 'Could not disconnect'),
    'switch.done': (on) => (on ? 'Connected the proxy. Open sessions are masked too, from their next message.' : 'Disconnected the proxy. New sessions send without protection.'),
    'switch.partly': 'Some settings files could not be changed. Check the Proxy connection description in the Manage tab.',
    'switch.conflict': 'Connecting or disconnecting is not possible when TrustButMask runs this way.',
    'language.failed': 'Could not change the language',
    // The port the next start takes; installed: the install script must run again for it
    'port.pending': (port, installed) => (installed ? `(changes to port ${port}; run the install script again to apply it)` : `(port ${port} from the next start)`),
    // fromEnv: set by TRUSTBUTMASK_PORT; installed: the install script wrote ANTHROPIC_BASE_URL
    'port.help': (fromEnv, installed) => {
      if (fromEnv) return ['The port is set by the environment variable ', ['TRUSTBUTMASK_PORT'], ', so ', ['port'], ' in the config file is not used. ',
        ...(installed ? ['To change it, change that value, run the install script again and restart open Claude Code sessions.'] : ['To change it, change that value, restart TrustButMask and also change ', ['ANTHROPIC_BASE_URL'], ' in Claude Code to the new port.'])];
      return installed
        ? ['This is where Claude Code sends requests. To change it, edit ', ['port'], ' in the config file, run the install script again, then restart open Claude Code sessions. If only TrustButMask restarts, Claude Code sends to the old port and every request fails.']
        : ['This is where Claude Code sends requests. To change it, edit ', ['port'], ' in the config file, restart TrustButMask, then also change ', ['ANTHROPIC_BASE_URL'], ' in Claude Code to the new port.'];
    },
    'upstream.pending': (upstream) => `(config file: ${upstream}, from the next start)`,
    'config.help': (fromEnv) => `${fromEnv ? 'The API address is' : 'The port and API address are'} changed in this file. Changes made in the Settings tab are saved to this file too.`,
    // what: a COPIED code; text: what was copied
    'copy.done': (what, text) => `Copied ${COPIED[what]} (${text}).`,
    'copy.failed': (what) => `Could not copy ${COPIED[what]}. Select the text and copy it yourself.`,
    // Reset records (app.js resetRecords). stats: counts kept; files: files kept; exposed: secrets listed as gone out;
    // fileSecrets: secrets that went out in files, which leave that list with the files' records
    'reset.question': ({ stats, files, exposed, fileSecrets }) => `Reset the records?\n\n- ${stats ? 'Starts counting masked values, redacted images, excluded files, blocked requests and errors from zero.' : 'Starts counting blocked requests and errors from zero.'}${files ? '\n- Kept images and PDFs are cleared.' : ''}\n- Remembered values and placeholders stay as they are.${exposed ? '\n- The Exposed secrets list stays as it is.' : ''}${fileSecrets ? '\n- Secrets that went out in images or PDFs leave the Exposed secrets list along with the records of excluded files and redacted images. If you have not replaced those keys yet, replace them first.' : ''}`,
    'reset.done': 'Reset the records. Counting starts over now.',
    // The Manage tab's line under Reset records. stats: counts kept; statsDay, failsDay: since when each is counted (app.js sinceDay), '' when not
    'reset.help': (stats, statsDay, failsDay) => {
      const counted = !failsDay ? '' : statsDay && statsDay !== failsDay
        ? ` Masked values, redacted images and excluded files have been counted since ${statsDay}, blocked requests and errors since ${failsDay}.`
        : ` The records have been counted since ${failsDay}.`;
      return `${stats ? 'Starts counting masked values, redacted images, excluded files, blocked requests and errors from zero.' : 'Starts counting blocked requests and errors from zero.'}${counted}`;
    },
    'clear.failed': 'Could not reset',
    'exposed.question': 'Reset the Exposed secrets list?\n\n- Only the list is cleared. Remembered values stay and are still masked.\n- Secrets now in the list are not added again even if an ongoing conversation sends them again.\n- If you have not replaced the keys yet, leave the list as it is.',
    'exposed.done': 'Reset the Exposed secrets list.',
    'exposed.memoryOnly': 'Not recorded because TrustButMask is running in memory-only mode.',
    // A warning not closed; why: failure text
    'ack.failed': (why) => `Could not close it. ${why}`,
    'diag.copied': 'Copied the diagnostic summary. Read it through once before pasting it into an issue.',
    'diag.failed': (why) => `Could not create the diagnostic summary. ${why}`,

    // index.html's own words (app.js fillText): tabs, headings, the rows' fixed help, buttons and their labels
    'page.tabs': 'Tabs',
    'page.tabOverview': 'Overview',
    'page.tabValues': 'Stats',
    'page.tabSettings': 'Settings',
    'page.tabManage': 'Manage',
    // The dot on Overview when it has a warning, read out
    'page.tabDot': 'Has warnings',
    'page.loading': LOADING,
    'page.reveal': SHOW_VALUES,
    'page.noticeClose': 'Close notice',
    'page.tokenNote': ['There is no token, so no data can be shown. Open the dashboard from a terminal with ', ['trustbutmask dashboard --open'], '. If that command is missing, run ', ['npm run dashboard -- --open'], ' in the TrustButMask folder.'],
    'page.welcomeHead': 'No requests received yet. Start a conversation in Claude Code.',
    'page.welcomeDetail': 'Claude Code sessions opened before the install go through the proxy only after a restart.',
    'page.welcomePreview': 'Masking preview in the Settings tab →',
    'page.metrics': 'Summary',
    'page.scope': 'Folders & sessions',
    'page.scopeFoot': `The latest ${n(200)} sessions are kept.`,
    'page.scopeAll': 'Show all folders',
    'page.values': 'Masked values',
    'page.covered': 'Redacted images',
    'page.coveredLead': 'Images that showed values were sent with just those spots blacked out instead of being left out. Values the text recognition missed are not listed: turn on Show real values and open the sent image to check.',
    'page.searchCovered': 'Search redacted images',
    'page.filePair': 'Beside the original',
    'page.files': 'Excluded files',
    'page.shadow': 'Possible missed values',
    'page.fails': 'Blocked & errors',
    'page.searchValue': 'Search by value or placeholder',
    'page.searchCandidate': 'Search candidates',
    'page.searchValues': 'Search masked values',
    'page.searchFiles': 'Search excluded files',
    'page.searchShadow': 'Search possible missed values',
    'page.lists': 'Values to mask & exceptions',
    'page.protect': 'Types to protect',
    'page.learn': 'Import from files',
    'page.binary': 'Images & PDFs',
    'page.shadowMode': 'AI watch mode',
    'page.preview': 'Masking preview',
    'page.connection': 'Connection',
    'page.switch': 'Proxy connection',
    'page.port': 'Proxy address (ANTHROPIC_BASE_URL)',
    'page.upstream': 'API address (upstream)',
    'page.upstreamHelp': ['This is where masked requests are sent. Claude login credentials go there too, so it is not changed on this screen. To change it, edit ', ['upstream'], ' in the config file and restart TrustButMask.'],
    'page.info': 'Info',
    'page.language': 'Language',
    'page.languageValue': 'English',
    'page.languageHelp': 'Used by the dashboard and by the commands, hooks and block messages. Changing it reloads this page.',
    // The button: the other language, in that language
    'page.languageOther': '한국어', // i18n-ignore: in its own language
    'page.languageSwitch': '언어를 한국어로 바꾸기', // i18n-ignore: in its own language
    'page.version': 'Version',
    'page.versionHelp': 'The version of TrustButMask running now. If it did not change after an update, restart TrustButMask.',
    'page.config': 'Config file path',
    'page.diag': 'Diagnostic summary',
    'page.diagHelp': 'Copies only the version, OS, request count, counts by type and the diagnostics of blocked requests (type and position). Values, settings entries and the API address are not included. Paste it into an issue.',
    'page.copy': 'Copy',
    'page.copyPort': 'Copy proxy address',
    'page.copyUpstream': 'Copy API address',
    'page.copyVersion': 'Copy version',
    'page.copyConfig': 'Copy config file path',
    'page.copyDiag': 'Copy diagnostic summary',
    'page.clear': 'Reset & forget',
    'page.records': 'Records',
    // Until the first snapshot says what is counted since when (reset.help)
    'page.resetHelp': 'Starts counting masked values, redacted images, excluded files, blocked requests and errors from zero.',
    'page.reset': 'Reset',
    'page.resetLabel': 'Reset records',
    'page.kept': 'Remembered values',
    // Until the first snapshot says how many (kept.help)
    'page.keptHelp': 'Forget remembered values by type or all at once.',
    'page.forgetAll': 'Forget all',
    'page.uninstall': 'Uninstall',
    'page.keepUninstall': 'Uninstall and keep remembered values',
    'page.keepUninstallHelp': ['Removes the background service, the hooks, the API address in Claude Code settings, the file guard rules and the settings added with ', ['--harden'], '. The vault file, key and config file stay, and a reinstall picks them up again. To use Claude Code without TrustButMask for a while, disconnect the proxy instead.'],
    'page.copyKeepUninstall': 'Copy the Uninstall and keep remembered values command',
    'page.purge': 'Uninstall and delete everything',
    'page.purgeHelp': ['After uninstalling, also deletes the vault file and key, the stats and records, the dashboard token, the OCR inspector and the config file. This cannot be undone, so it shows the list of what it deletes first and asks. Claude Code conversation history is not deleted; delete it separately with ', ['claude purge --all'], '.'],
    'page.copyPurge': 'Copy the Uninstall and delete everything command',
    'page.close': 'Close',
    'page.diagCopyHelp': 'Could not copy it automatically. Copy the text below and paste it into an issue. Values, settings entries and the API address are not included.',
    'page.download': 'Download',
  };
})();
