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

/** The switches, in the order the dashboard lists them. */
export const SKIPPABLE = [
  'SECRET', 'RRN', 'DRIVER_LICENSE', 'PASSPORT', 'HEALTH_INS', 'BANK_ACCOUNT', 'CARD', 'BRN', 'ECOM_REG', 'SSN', 'ITIN', 'EIN', 'MBI',
  'PHONE', 'EMAIL', 'ADDRESS', 'PLATE', 'IP', 'MAC', 'AWS_ACCOUNT', 'WALLET', 'HANDLE', 'LINK_ID',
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
