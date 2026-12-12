// The dashboard's "진단 요약 복사": a text a user can paste into an issue. Counts, kinds, fixed
// reason wording, egress-check diagnoses (mask.ts egressDiag: kinds, protocol path, length range,
// position; the same as the log's [diag: …]) and versions only. Never a value, a part of one (report.ts partOf), a settings
// entry, the upstream address, a learned path, or this computer's names: the input carries only
// what may be shown, and the text is built from it alone.

import { readFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { join } from 'node:path';
import type { SpanKind as ShadowKind } from './shadow.ts';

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
    inspectBinary?: 'off' | 'strip' | 'block';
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

const INSPECT: Record<string, string> = { off: 'OCR 검사 안 함', strip: '값이 보이면 그 파일만 빼고 보냄', block: '값이 보이면 요청을 차단' };
const INSPECT_FAIL: Record<string, string> = { send: '검사 못 하면 보냄', block: '검사 못 하면 차단' };
const FILES: Record<string, string> = { strip: '빼고 보냄', block: '차단', send: '검사 없이 보냄' };

const count = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || '없음';

export function diagnosticsText(d: DiagnosticsInput, env = { platform: platform(), release: release(), arch: arch(), node: process.version }): string {
  const reasons = new Map<string, number>();
  const diags = new Map<string, number>(); // in order of d.failures, newest first
  for (const e of d.failures) {
    if (e.diag) diags.set(e.diag, (diags.get(e.diag) ?? 0) + 1);
    // An API error has no reason of its own; its HTTP status says the most (401, 429, 529).
    const why = e.reason ?? (e.outcome === 'upstream_error' && e.status ? `HTTP ${e.status}` : undefined);
    if (why) reasons.set(`${e.outcome}: ${why}`, (reasons.get(`${e.outcome}: ${why}`) ?? 0) + 1);
  }
  const t = d.totals;
  const nonzero = (o: Record<string, number | undefined>) => new Map(Object.entries(o).filter((x): x is [string, number] => !!x[1]));
  const unresolved = nonzero(t.unresolved);
  const uncleanWhy = nonzero(t.cleanup.unclean);
  const unclean = [...uncleanWhy.values()].reduce((x, y) => x + y, 0);
  const s = d.settings;
  const lines = [
    'TrustButMask 진단 요약 (값·설정 항목·주소 없음)',
    `버전 ${d.restart ? `${d.restart.running} (디스크는 ${d.restart.disk}, 다시 시작하지 않음)` : packageVersion()} · ${env.platform} ${osVersion(env.release)} (${env.arch}) · Node ${env.node}`,
    `값 기억 ${d.persistent ? '파일(재시작해도 유지)' : d.keyStore ? `메모리 전용(키 저장소 없음: ${d.keyStore})` : '메모리 전용'} · 시작 ${d.started}${d.activitySince !== d.started ? ` · 기록 ${d.activitySince}부터` : ''}`,
    `요청 ${d.requests} · 차단 ${d.blocked} · API 오류 ${d.upstreamErrors} · 응답 복원 오류 ${d.restoreErrors}`,
    `차단·오류 ${d.failures.length}건의 사유: ${count(reasons)}`,
    `복원하지 못한 자리표시자(기록 합계): ${count(unresolved)}`,
    `앞서 마스킹되지 않은 채 나간 글(나중에 알게 된 값이 든 것, 기록 합계): ${t.late}`,
    `기억한 값(유형별): ${d.kinds.map((k) => `${k.kind} ${k.count}`).join(', ') || '없음'}`,
  ];
  if (diags.size) {
    const shown = [...diags].slice(0, DIAGS);
    lines.push(`최종 검사 진단(최근 것부터${diags.size > DIAGS ? `, ${diags.size}가지 중 ${DIAGS}` : ''}):`);
    for (const [diag, n] of shown) lines.push(`  ${diag}${n > 1 ? ` (×${n})` : ''}`);
  }
  if (t.cleanup.removed.length || unclean) lines.push(`이미지·PDF 메타데이터(기록 합계): 뺀 분류 ${[...t.cleanup.removed].sort().join(', ') || '없음'} · 정리하지 못함 ${unclean}${uncleanWhy.size ? `(${count(uncleanWhy)})` : ''}`);
  if (s) {
    lines.push(
      `설정(공용 파일 ${s.include}개 포함): 마스킹할 단어 ${s.dictionary} · 마스킹할 도메인 ${s.domains} · 마스킹 예외 ${s.allow} · 이미지·PDF ${s.allowBinary ? `보냄(${binaryWay(s)})` : '차단'} · 자격증명 파일 가져오기 ${s.learnCredentials ? '켬' : '끔'} · 프로젝트 비밀 파일 가져오기 ${s.learnProjects ? '켬' : '끔'} · 보호하지 않는 유형 ${s.skipKinds?.length ? s.skipKinds.join(',') : '없음'} · API 주소 ${s.customUpstream ? '바꿈' : '기본'}`,
    );
  }
  if (d.inspector) lines.push(`OCR 검사기: 준비 안 됨(${d.inspector.problem}) · 그동안 이미지·PDF ${FILES[d.inspector.files] ?? d.inspector.files}`);
  if (d.shapes?.length) lines.push(`처음 보는 요청 형식(이번 실행): ${d.shapes.join(', ')}`);
  if (d.requestAuth) {
    const { required, counts: a } = d.requestAuth;
    const n = (state: string) => (a[`${state} other`] ?? 0) + (a[`${state} cowork`] ?? 0);
    const cowork = (state: string) => (a[`${state} cowork`] ? `(Cowork ${a[`${state} cowork`]})` : '');
    // Refused ones were not read: no client to name.
    const refused = (state: string) => a[`${state} refused`] ?? 0;
    lines.push(
      required
        ? `요청 토큰(이번 실행, 없으면 거절): 맞음 ${n('ok')}${cowork('ok')} · 거절 없음 ${refused('missing')} · 거절 틀림 ${refused('wrong')}${refused('unavailable') ? ` · 토큰 파일이 없어 거절 ${refused('unavailable')}` : ''}`
        : `요청 토큰(이번 실행, 확인 꺼짐): 맞음 ${n('ok')}${cowork('ok')} · 없음 ${n('missing')}${cowork('missing')} · 틀림 ${n('wrong')}${cowork('wrong')}`,
    );
  }
  if (d.shadow) {
    const sh = d.shadow;
    const kind = (k: ShadowKind, word: string) => {
      const j = sh.judged[k] ?? {};
      return `${word} 후보 ${sh.candidates[k] ?? 0}(판정 맞음 ${j.name ?? 0}, 아님 ${j.not ?? 0}, 모르겠음 ${j.unsure ?? 0}, 마스킹 ${j.masked ?? 0})`;
    };
    // Named as the dashboard and the remembered kinds name them (KIND_NAMES). The first counts are this run's; the candidates and the judgments are kept across runs (shadow.bin).
    // Secrets and numbers only when there are any: the second model is set up apart.
    const second = (['secret', 'id'] as const).some((k) => (sh.candidates[k] ?? 0) > 0 || Object.keys(sh.judged[k] ?? {}).length > 0);
    lines.push(`AI 관찰 모드: 이번 실행 받은 글 ${sh.queued} · 읽은 글 ${sh.readSecond ? `첫 모델 ${sh.read}, 두 번째 모델 ${sh.readSecond}` : sh.read} · 버린 글 ${sh.dropped} · 실패 ${sh.failed} · ${kind('name', '사람 이름')} · ${kind('address', '주소')} · ${kind('org', '조직 이름')}${second ? ` · ${kind('secret', '비밀번호·키')} · ${kind('id', '내부 번호')}` : ''}${sh.problem ? ` · 탐지 모델 준비 안 됨(${sh.problem})` : ''}`);
  }
  if (d.learned) lines.push(`파일에서 가져오기: 경로 ${d.learned.patterns} · 읽은 파일 ${d.learned.files} · 가져온 값 ${d.learned.added} · 못 찾은 경로 ${d.learned.missing} · 건너뛴 파일 ${d.learned.skippedFiles}`);
  return lines.join('\n');
}

/** How images and PDFs go when allowed: the text check and its failure rule (only when it runs), then the metadata cleanup's. */
function binaryWay(s: NonNullable<DiagnosticsInput['settings']>): string {
  const mode = s.inspectBinary ?? 'off';
  const parts = [INSPECT[mode] ?? mode];
  if (mode !== 'off') parts.push(INSPECT_FAIL[s.inspectFail ?? 'block'] ?? String(s.inspectFail));
  parts.push(`정리 못 하면 ${s.binaryCleanFail ?? 'send'}`);
  return parts.join(', ');
}
