// Where in a request a string sits, for the dashboard's source filter (통계 tab): by the request's
// structure only, a tool result by the name of the tool call it answers. Never by content: the
// source says where a value was found, not what it is.

/**
 * user: the user's messages (typed text, pasted images/PDFs, and what Claude Code puts in them:
 * CLAUDE.md, memory, reminders). system: the system prompt. Read, Bash, Grep: those tools' results.
 * tool: any other tool's result, a server tool's too (web search, web fetch). out: what the model wrote before and the request sends again (its
 * text, its tool inputs). other: anything else (answers to its questions, tool definitions, keys).
 */
export const HIT_SOURCES = ['user', 'system', 'Read', 'Bash', 'Grep', 'tool', 'out', 'other'] as const;
export type HitSource = (typeof HIT_SOURCES)[number];
const KNOWN: ReadonlySet<string> = new Set(HIT_SOURCES);
export const isHitSource = (x: unknown): x is HitSource => typeof x === 'string' && KNOWN.has(x);

/** label → source → count. */
export type SourceHits = Record<string, Partial<Record<HitSource, number>>>;

// The answers to AskUserQuestion are the user's words, not a tool's output (ask.ts).
const RESULT_OF: Record<string, HitSource> = { Read: 'Read', Bash: 'Bash', Grep: 'Grep', AskUserQuestion: 'other' };
export const resultSource = (tool: string | undefined): HitSource => (tool !== undefined && Object.hasOwn(RESULT_OF, tool) ? RESULT_OF[tool] : 'tool');

type Node = unknown;

/**
 * Every string of a request body (values, not keys) by where it sits, and every base64 image/PDF by
 * its data. A string found in two places keeps the first, in the order system, messages, the rest:
 * one counted hit has one source. Anything not reached here is "other" (sourceOf).
 */
export function stringSources(body: Node): Map<string, HitSource> {
  const out = new Map<string, HitSource>();
  if (!body || typeof body !== 'object' || Array.isArray(body)) return out;
  const put = (node: Node, src: HitSource) => {
    // Iterative: a tool input can nest deep, and a stack overflow here must not stop the request.
    const stack: Node[] = [node];
    while (stack.length) {
      const n = stack.pop();
      if (typeof n === 'string') {
        if (!out.has(n)) out.set(n, src);
      } else if (Array.isArray(n)) {
        for (let i = n.length - 1; i >= 0; i--) stack.push(n[i]);
      } else if (n && typeof n === 'object') {
        const vals = Object.values(n);
        for (let i = vals.length - 1; i >= 0; i--) stack.push(vals[i]);
      }
    }
  };
  const b = body as { system?: Node; messages?: Node };
  put(b.system, 'system');
  if (Array.isArray(b.messages)) {
    // Every tool call by id first: a result names its call, sent in an earlier message.
    const tools = new Map<string, string>();
    for (const m of b.messages) {
      const content = (m as { content?: Node } | null)?.content;
      if (!Array.isArray(content)) continue;
      for (const blk of content) {
        const c = blk as { type?: Node; id?: Node; name?: Node } | null;
        if ((c?.type === 'tool_use' || c?.type === 'server_tool_use') && typeof c.id === 'string' && typeof c.name === 'string') tools.set(c.id, c.name);
      }
    }
    for (const m of b.messages) {
      const msg = m as { role?: Node; content?: Node } | null;
      const own: HitSource = msg?.role === 'assistant' ? 'out' : 'user';
      const content = msg?.content;
      if (!Array.isArray(content)) {
        put(content, own);
        continue;
      }
      for (const blk of content) {
        const c = blk as { type?: Node; tool_use_id?: Node; content?: Node } | null;
        if (c?.type === 'tool_result') put(c.content, resultSource(typeof c.tool_use_id === 'string' ? tools.get(c.tool_use_id) : undefined));
        // A server tool's result (web_search_tool_result, web_fetch_tool_result, ...) comes inside the
        // assistant's message, but what it holds was fetched, not written by the model.
        else if (typeof c?.type === 'string' && c.type.endsWith('_tool_result')) put(blk, 'tool');
        else put(blk, own);
      }
    }
  }
  for (const [k, v] of Object.entries(body)) if (k !== 'system' && k !== 'messages') put(v, 'other');
  return out;
}

/** list with src added at the end when not in it yet (the order sources were seen in); list itself when src is absent. */
export function withSource(list: HitSource[] | undefined, src: HitSource | undefined): HitSource[] | undefined {
  if (!src || list?.includes(src)) return list;
  return [...(list ?? []), src];
}

/**
 * A loaded source list: known sources only, once each; undefined when none is left. A source a later
 * version added is dropped alone, not the entry it is on (it only narrows what the page shows).
 */
export function validSourceList(x: unknown): HitSource[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out = [...new Set(x.filter(isHitSource))];
  return out.length ? out : undefined;
}

/**
 * A held file's or a candidate's sources by session (session id -> its sources, in the order first
 * seen): a page scoped to a folder or session counts it under the sources it came up in there only.
 * Kept for the sessions listed (sessions, stats.ts withSession) and no others, so it goes with them.
 */
export type SessionSources = Record<string, HitSource[]>;

/** map with src added under sid, cut to the sessions listed; undefined when none is left. */
export function withSessionSource(map: SessionSources | undefined, sessions: string[] | undefined, sid: string | undefined, src: HitSource | undefined): SessionSources | undefined {
  const out: SessionSources = {};
  for (const id of sessions ?? []) {
    const list = id === sid ? withSource(map?.[id], src) : map?.[id];
    if (list?.length) out[id] = list;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A loaded map: the sessions listed only (UUIDs, validated with them), each with validSourceList. */
export function validSessionSources(x: unknown, sessions: string[] | undefined): SessionSources | undefined {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
  const out: SessionSources = {};
  for (const id of sessions ?? []) {
    const list = Object.hasOwn(x, id) ? validSourceList((x as Record<string, unknown>)[id]) : undefined;
    if (list) out[id] = list;
  }
  return Object.keys(out).length ? out : undefined;
}

/** from added into into, label by label and source by source. */
export function mergeSources(into: SourceHits, from: SourceHits): void {
  for (const [l, by] of Object.entries(from)) {
    const o = (into[l] ??= Object.create(null) as Partial<Record<HitSource, number>>);
    for (const [s, n] of Object.entries(by) as [HitSource, number][]) o[s] = (o[s] ?? 0) + n;
  }
}

/** label → count, added under one source. */
export function addSourceHits(into: SourceHits, hits: Iterable<[string, number]>, src: HitSource): void {
  for (const [l, n] of hits) {
    const o = (into[l] ??= Object.create(null) as Partial<Record<HitSource, number>>);
    o[src] = (o[src] ?? 0) + n;
  }
}
