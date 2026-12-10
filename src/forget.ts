// Forget remembered values: a whole kind (its numbers start over from 1), or single values by
// label. A single value leaves its place behind (Gone), so the later labels of its kind keep their
// numbers: renumbering would make an old label in a conversation mean another value.

import { isGone, Vault, type Slot } from './vault.ts';

type Hits = Record<string, number>;

function result(before: Vault, kept: Slot[], labels: Set<string>, hits: Hits, drop: (label: string) => boolean, renumbers: boolean) {
  const after = new Vault(kept);
  for (const e of after.entries()) if (after.labelOf(e.value) !== before.labelOf(e.value)) throw new Error('label drift');
  const keptHits = Object.fromEntries(Object.entries(hits).filter(([l]) => !drop(l)));
  // For the stats' list of exposed secrets (stats.ts): only when the numbers start over, as then a
  // label may come to mean another value. A value forgotten one by one keeps its number unused, and
  // its key may still need replacing (the dashboard shows it as forgotten), unless the user said it is
  // not secret (proxy.ts forgetAllowed, exposedToo: off the list, and off the files sent too).
  const dropExposed = renumbers ? drop : () => false;
  return { kept, labels, hits: keptHits, droppedHits: Object.keys(hits).length - Object.keys(keptHits).length, drop, dropExposed };
}

export function forgetKind(slots: Slot[], kind: string, hits: Hits = {}) {
  if (!/^[A-Z_]+$/.test(kind)) throw new Error(`invalid kind: ${kind}`);
  const before = new Vault(slots);
  const labels = new Set(before.entries().filter((e) => e.kind === kind).map((e) => before.labelOf(e.value)!));
  const kept = slots.filter((s) => s.kind !== kind);
  // By label shape too: stats can hold labels whose vault save failed.
  const ofKind = new RegExp(`^\\u27e6${kind}_\\d+\\u27e7$`);
  return result(before, kept, labels, hits, (l) => labels.has(l) || ofKind.test(l), true);
}

/** Forget the values behind these labels; labels it does not know are ignored. */
export function forgetLabels(slots: Slot[], wanted: Iterable<string>, hits: Hits = {}) {
  const before = new Vault(slots);
  const want = new Set(wanted);
  const labels = new Set<string>();
  const kept = slots.map((s): Slot => {
    if (isGone(s)) return s;
    const label = before.labelOf(s.value);
    if (!label || !want.has(label)) return s;
    labels.add(label);
    return { kind: s.kind, gone: true };
  });
  return result(before, kept, labels, hits, (l) => labels.has(l), false);
}
