// The dashboard's "진단 요약 복사": a text a user can paste into an issue. Counts, kinds, fixed
// reason wording, egress-check diagnoses (mask.ts egressDiag: kinds, protocol path, length range,
// position; the same as the log's [diag: …]) and versions only. Never a value, a part of one (report.ts partOf), a settings
// entry, the upstream address, a learned path, or this computer's names: the input carries only
// what may be shown, and the text is built from it alone.

import { readFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { join } from 'node:path';
import type { SpanKind as ShadowKind } from './shadow.ts';
import { t } from '../hooks/i18n.mjs';
import { SHADOW_MASK_KIND } from './shadow-watch.ts';

export interface DiagnosticsInput {
  persistent: boolean;
  started: string;
  activitySince: string;
  requests: number;
  blocked: number;
  upstreamErrors: number;
  restoreErrors: number;
  /** The listed failures' outcomes and fixed reasons, newest first (dashboard.ts Activity). */
  failures: { outcome: string; status?: number; reason?: string; diag?: string }[];
  /** Totals since the counts started (dashboard.ts ActivityTotals). */
  totals: { late: number; unresolved: Record<string, number | undefined>; cleanup: { removed: string[]; unclean: Record<string, number | undefined> } };
  kinds: { kind: string; count: number }[];
  /** Counts of the user's own settings plus the shared (include) files, and how many of those files. */
  settings?: {
    dictionary: number;
    domains: number;
    allow: number;
    include: number;
    allowBinary: boolean;
    binaryCleanFail?: string;
    inspectBinary?: 'off' | 'strip' | 'block' | 'redact';
    inspectPdf?: 'strip' | 'block';
    inspectFail?: 'send' | 'block';
    learnCredentials: boolean;
    learnProjects: boolean;
    skipKinds?: readonly string[]; // kinds left unprotected (config "skipKinds"): their names, no values
    customUpstream: boolean;
  };
  /** Files would be inspected but the inspector is not set up (proxy.ts inspectorNotice). */
  inspector?: { problem: string; files: string };
  /** Memory-only for want of a key store (src/keystore.ts NoKeyStore): what is missing. */
  keyStore?: string;
  /** The code on disk differs from the code running (proxy.ts restartNeeded): versions only. */
  restart?: { running: string; disk: string };
  /** Request shapes the proxy was not written for (src/shape.ts): key:…(form) and type:… names, never values. */
  shapes?: string[];
  /** Inspected requests by request token state and client, this run (proxy.ts authSeen): "ok other", "missing cowork", "missing refused"…; and whether it is required. */
  requestAuth?: { required: boolean; counts: Record<string, number> };
  learned?: { patterns: number; files: number; added: number; missing: number; skippedFiles: number } | null;
  /** Shadow mode, when on: counts of what it read and of the judgments, no values (src/shadow-watch.ts). */
  shadow?: { read: number; readSecond?: number; queued: number; dropped: number; failed: number; candidates: Partial<Record<ShadowKind, number>>; problem?: string; judged: Partial<Record<ShadowKind, Record<string, number>>> } | null;
}

let version: string | undefined;
function packageVersion(): string {
  if (version === undefined) {
    try {
      version = String(JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')).version ?? '?');
    } catch {
      version = '?';
    }
  }
  return version;
}

/** The OS release as numbers only: a Linux kernel release can end in a company's build name. WSL is kept as a word. */
export function osVersion(release: string): string {
  const v = /^\d+(?:\.\d+){0,2}/.exec(release)?.[0] ?? '?';
  return /microsoft/i.test(release) ? `${v} WSL` : v;
}

/** The egress-check diagnoses shown, newest first: enough to see a pattern, short enough to read before pasting. */
const DIAGS = 3;

/** A tally's entries, the largest first (the table words them, and an empty one). */
const count = (m: Map<string, number>): [string, number][] => [...m].sort((a, b) => b[1] - a[1]);

export function diagnosticsText(d: DiagnosticsInput, env = { platform: platform(), release: release(), arch: arch(), node: process.version }): string {
  const reasons = new Map<string, number>();
  const diags = new Map<string, number>(); // in order of d.failures, newest first
  for (const e of d.failures) {
    if (e.diag) diags.set(e.diag, (diags.get(e.diag) ?? 0) + 1);
    // An API error has no reason of its own; its HTTP status says the most (401, 429, 529).
    const why = e.reason ?? (e.outcome === 'upstream_error' && e.status ? `HTTP ${e.status}` : undefined);
    if (why) reasons.set(`${e.outcome}: ${why}`, (reasons.get(`${e.outcome}: ${why}`) ?? 0) + 1);
  }
  const tot = d.totals;
  const nonzero = (o: Record<string, number | undefined>) => new Map(Object.entries(o).filter((x): x is [string, number] => !!x[1]));
  const unresolved = nonzero(tot.unresolved);
  const uncleanWhy = nonzero(tot.cleanup.unclean);
  const unclean = [...uncleanWhy.values()].reduce((x, y) => x + y, 0);
  const s = d.settings;
  const lines = [
    t('diag.title'),
    t('diag.version', d.restart ?? packageVersion(), `${env.platform} ${osVersion(env.release)} (${env.arch})`, env.node),
    t('diag.memory', d.persistent, d.keyStore, d.started, d.activitySince, d.activitySince !== d.started),
    t('diag.counts', d.requests, d.blocked, d.upstreamErrors, d.restoreErrors),
    t('diag.reasons', d.failures.length, count(reasons)),
    t('diag.unresolved', count(unresolved)),
    t('diag.late', tot.late),
    t('diag.kinds', d.kinds.map((k): [string, number] => [k.kind, k.count])),
  ];
  if (diags.size) {
    const shown = [...diags].slice(0, DIAGS);
    lines.push(t('diag.egress', diags.size > DIAGS ? [diags.size, DIAGS] : undefined));
    for (const [diag, n] of shown) lines.push(`  ${diag}${n > 1 ? ` (×${n})` : ''}`);
  }
  if (tot.cleanup.removed.length || unclean) lines.push(t('diag.metadata', [...tot.cleanup.removed].sort(), unclean, count(uncleanWhy)));
  if (s) lines.push(t('diag.settings', s));
  if (d.inspector) lines.push(t('diag.inspector', d.inspector.problem, d.inspector.files));
  if (d.shapes?.length) lines.push(t('diag.shapes', d.shapes));
  if (d.requestAuth) {
    const { required, counts: a } = d.requestAuth;
    const n = (state: string) => (a[`${state} other`] ?? 0) + (a[`${state} cowork`] ?? 0);
    const cowork = (state: string) => a[`${state} cowork`] ?? 0;
    // Refused ones were not read: no client to name.
    const refused = (state: string) => a[`${state} refused`] ?? 0;
    // Each state: how many, how many of them from Cowork, and how many refused.
    const of = (state: string) => ({ n: n(state), cowork: cowork(state), refused: refused(state) });
    lines.push(t('diag.token', required, { ok: of('ok'), missing: of('missing'), wrong: of('wrong'), unavailable: of('unavailable') }));
  }
  if (d.shadow) {
    const sh = d.shadow;
    // Named by the kinds they are remembered as (SHADOW_MASK_KIND), as the dashboard names them. The first counts are this run's; the candidates and the judgments are kept across runs (shadow.bin).
    // Secrets and numbers only when there are any: the second model is set up apart.
    const second = (['secret', 'id'] as const).some((k) => (sh.candidates[k] ?? 0) > 0 || Object.keys(sh.judged[k] ?? {}).length > 0);
    // The kinds shown, each with its candidates and judgments.
    const kinds: ShadowKind[] = second ? ['name', 'address', 'org', 'secret', 'id'] : ['name', 'address', 'org'];
    lines.push(t('diag.shadow', sh, kinds.map((k) => ({ ...sh.judged[k], kind: SHADOW_MASK_KIND[k], candidates: sh.candidates[k] ?? 0 }))));
  }
  if (d.learned) lines.push(t('diag.learned', d.learned));
  return lines.join('\n');
}
