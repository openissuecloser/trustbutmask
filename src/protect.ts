// "보호할 유형" (config "skipKinds"): the kinds the user can stop protecting. A kind left out is not
// masked, and no image/PDF is left out and no request refused for a value of it: for work where the
// model must read such values itself (a list of passwords to check), which one by one is out of reach.
// The other way out, disconnecting, protects nothing at all.
//
// Only kinds the built-in rules find, each switch once (IP covers its three kinds). Not switchable:
// LITERAL (label-shaped text a client sent: unescaped, it would pass for a label), DICT and DOMAIN
// (the user's own lists: edit them), NAME, ORG and INTERNAL_ID (values the user picked from shadow-
// mode candidates or git's name, forgotten one by one), USERNAME and HOSTNAME (this computer's few
// names: the allow list takes them, and git's name may be a NAME too, which one switch would miss).

import type { Kind } from './detect.ts';

/**
 * The switches, in the order the dashboard lists them (src/dashboard/app.js SKIP_GROUPS, which
 * test/protect.test.ts holds to this): the kinds of no one country or of several, Korea's, the US's, India's, the UK's, Australia's, Canada's.
 */
export const SKIPPABLE = [
  'SECRET', 'CARD', 'EMAIL', 'PHONE', 'PASSPORT', 'DRIVER_LICENSE', 'BANK_ACCOUNT', 'VAT', 'IP', 'MAC', 'AWS_ACCOUNT', 'WALLET', 'HANDLE', 'LINK_ID',
  'RRN', 'HEALTH_INS', 'BRN', 'ECOM_REG', 'ADDRESS', 'PLATE',
  'SSN', 'ITIN', 'EIN', 'MBI',
  'AADHAAR', 'PAN', 'GSTIN', 'EPIC', 'UPI',
  'NINO', 'NHS', 'UTR',
  'TFN', 'ABN', 'MEDICARE', 'IHI',
  'SIN', 'BN', 'HCN',
] as const satisfies readonly Kind[];
export type Skippable = (typeof SKIPPABLE)[number];

const SKIPPABLE_SET: ReadonlySet<string> = new Set(SKIPPABLE);
export const isSkippable = (k: unknown): k is Skippable => typeof k === 'string' && SKIPPABLE_SET.has(k);

/** The kinds a list of switches leaves unprotected: IP is the three IP kinds (the legacy one too). */
export function skippedKinds(list: readonly string[] | undefined): ReadonlySet<Kind> {
  const out = new Set<Kind>();
  for (const k of list ?? []) {
    if (!isSkippable(k)) continue;
    if (k === 'IP') for (const ip of ['IP', 'PRIVATE_IP', 'PUBLIC_IP'] as const) out.add(ip);
    else out.add(k);
  }
  return out;
}

/** The switches in their listed order, each once: how a list is saved and compared. */
export const sortSkip = (list: readonly string[]): Skippable[] => SKIPPABLE.filter((k) => list.includes(k));
