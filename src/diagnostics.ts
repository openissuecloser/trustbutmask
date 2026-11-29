// The dashboard's "진단 요약 복사": a text a user can paste into an issue. Counts, kinds, fixed
// reason wording and versions only. Never a value, a hint of one (report.ts hintOf), a settings
// entry, the upstream address, a learned path, or this computer's names: the input carries only
// what may be shown, and the text is built from it alone.

import { readFileSync } from 'node:fs';
import { arch, platform, release } from 'node:os';
import { join } from 'node:path';

export interface DiagnosticsInput {
  persistent: boolean;
  started: string;
  activitySince: string;
  requests: number;
  blocked: number;
  upstreamErrors: number;
  restoreErrors: number;
  /** The recent requests' fixed reasons, outcomes, unresolved counts and cleanup results. */
  recent: { outcome: string; status?: number; reason?: string; unresolved?: Record<string, number | undefined>; cleaned?: { removed: string[]; unclean: number; reasons?: string[] } }[];
  kinds: { kind: string; count: number }[];
  /** Counts of the user's own settings plus the shared (include) files, and how many of those files. */
  settings?: { dictionary: number; domains: number; allow: number; include: number; allowBinary: boolean; binaryCleanFail?: string; learnCredentials: boolean; learnProjects: boolean; customUpstream: boolean };
  learned?: { patterns: number; files: number; added: number; missing: number; skippedFiles: number } | null;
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

const count = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ') || '없음';

export function diagnosticsText(d: DiagnosticsInput, env = { platform: platform(), release: release(), arch: arch(), node: process.version }): string {
  const reasons = new Map<string, number>();
  const unresolved = new Map<string, number>();
  const removed = new Set<string>();
  const uncleanWhy = new Map<string, number>();
  let unclean = 0;
  for (const e of d.recent) {
    // An API error has no reason of its own; its HTTP status says the most (401, 429, 529).
    const why = e.reason ?? (e.outcome === 'upstream_error' && e.status ? `HTTP ${e.status}` : undefined);
    if (e.outcome !== 'ok' && why) reasons.set(`${e.outcome}: ${why}`, (reasons.get(`${e.outcome}: ${why}`) ?? 0) + 1);
    for (const [k, n] of Object.entries(e.unresolved ?? {})) if (n) unresolved.set(k, (unresolved.get(k) ?? 0) + n);
    if (e.cleaned) {
      for (const c of e.cleaned.removed) removed.add(c);
      unclean += e.cleaned.unclean;
      for (const r of e.cleaned.reasons ?? []) uncleanWhy.set(r, (uncleanWhy.get(r) ?? 0) + 1);
    }
  }
  const s = d.settings;
  const lines = [
    'TrustButMask 진단 요약 (값·설정 항목·주소 없음)',
    `버전 ${packageVersion()} · ${env.platform} ${osVersion(env.release)} (${env.arch}) · Node ${env.node}`,
    `값 기억 ${d.persistent ? '파일(재시작해도 유지)' : '메모리 전용'} · 시작 ${d.started}${d.activitySince !== d.started ? ` · 기록 초기화 ${d.activitySince}` : ''}`,
    `요청 ${d.requests} · 차단 ${d.blocked} · API 오류 ${d.upstreamErrors} · 응답 복원 오류 ${d.restoreErrors}`,
    `최근 요청 ${d.recent.length}개의 사유: ${count(reasons)}`,
    `복원하지 못한 이름표(최근 요청 합계): ${count(unresolved)}`,
    `기억한 값(종류별): ${d.kinds.map((k) => `${k.kind} ${k.count}`).join(', ') || '없음'}`,
  ];
  if (removed.size || unclean) lines.push(`이미지·PDF 메타데이터(최근 요청): 뺀 분류 ${[...removed].sort().join(', ') || '없음'} · 정리하지 못함 ${unclean}${uncleanWhy.size ? `(${count(uncleanWhy)})` : ''}`);
  if (s) {
    lines.push(
      `설정(공용 파일 ${s.include}개 포함): 가릴 단어 ${s.dictionary} · 가릴 도메인 ${s.domains} · 가리지 않을 값 ${s.allow} · 이미지·PDF ${s.allowBinary ? `보냄(정리 못 하면 ${s.binaryCleanFail ?? 'send'})` : '막음'} · 자격증명 파일 미리 기억 ${s.learnCredentials ? '켬' : '끔'} · 프로젝트 .env 미리 기억 ${s.learnProjects ? '켬' : '끔'} · API 주소 ${s.customUpstream ? '바꿈' : '기본'}`,
    );
  }
  if (d.learned) lines.push(`미리 기억하기: 경로 ${d.learned.patterns} · 읽은 파일 ${d.learned.files} · 배운 값 ${d.learned.added} · 못 찾은 경로 ${d.learned.missing} · 건너뛴 파일 ${d.learned.skippedFiles}`);
  return lines.join('\n');
}
