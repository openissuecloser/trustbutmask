// Request shapes this proxy was not written for: a top-level key or a content block type outside the
// lists below, or a known key in a form it does not take. Names (and a top-level value's form) only, and
// only names shaped like protocol enums: a key or type that could be user text (a tool name, a
// customer's word) is never reported. An unknown block is walked like any object, and an unknown
// *_tool_use block's input is masked like a client tool's (mask.ts inputData); the notice says that
// Claude Code or the API changed, so a reviewer can check the masking assumptions still hold.

import { toolPlaced } from './restore.ts';

// The Messages API's request fields (and those Claude Code is known to send) with the forms they take.
// This also decides masking: mask.ts walkBody sends a top-level string as it is only under a key that
// takes a string here (system aside: user text), and masks one anywhere else. So only a protocol enum
// or id field gets 'string'; a field that may carry user text must not.
export const TOP_FORMS: Record<string, readonly string[]> = {
  model: ['string'], service_tier: ['string'], inference_geo: ['string'], speed: ['string'],
  container: ['string', 'object'], // an id, or an object
  max_tokens: ['number'], temperature: ['number'], top_k: ['number'], top_p: ['number'], stream: ['boolean'],
  system: ['string', 'array'], messages: ['array'], tools: ['array'], stop_sequences: ['array'], mcp_servers: ['array'],
  metadata: ['object'], tool_choice: ['object'], thinking: ['object'], context_management: ['object'],
  output_config: ['object'], output_format: ['object'], cache_control: ['object'],
  diagnostics: ['object', 'array'], // form not checked against a real request
  // Sent by Claude Code, seen 2026-12-02 through this notice as an array (elements walked like any top-level array).
  safeguards: ['array'],
};

/** Whether a top-level string under this key is protocol (sent as it is). */
export const protocolString = (k: string): boolean => k !== 'system' && Object.hasOwn(TOP_FORMS, k) && TOP_FORMS[k].includes('string');

const formOf = (v: unknown): string => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

// Content block types of messages and system (and nested tool results), as the API defines them.
const BLOCK_TYPES = new Set([
  'text', 'image', 'document', 'search_result', 'tool_use', 'tool_result', 'thinking', 'redacted_thinking',
  'server_tool_use', 'mcp_tool_use', 'mcp_tool_result', 'web_search_tool_result', 'web_fetch_tool_result',
  'code_execution_tool_result', 'bash_code_execution_tool_result', 'text_editor_code_execution_tool_result',
  'tool_search_tool_result', 'tool_reference', 'container_upload', 'compaction',
  // Claude Code's deferred tools (ToolSearch), in a system-role message (mask.ts safeToolNames).
  'tool_addition', 'tool_removal',
]);

const ENUM = /^[a-z][a-z0-9_]{0,63}$/;
const MAX = 20;
// A built-in tool's name: one CamelCase word. An MCP tool (mcp__…) or a name with other characters
// may be user text (a server or customer's word) and is never reported.
const BUILTIN_TOOL = /^[A-Z][A-Za-z]{1,40}$/;

/** "tool:<Name>" for each built-in tool the request offers or uses that restore.ts sinkFor has no decision for, at most MAX. */
function unplacedTools(b: Record<string, unknown>): string[] {
  const out = new Set<string>();
  // Claude Code's requests only (its core tools offered): another client going through the proxy (an
  // SDK script run from a session) names its tools as it likes, and such a name may be a customer's
  // word. proxy.ts also drops a name the detector or the vault knows.
  const offered = new Set(Array.isArray(b.tools) ? b.tools.map((t) => (t && typeof t === 'object' ? (t as Record<string, unknown>).name : undefined)) : []);
  if (!['Bash', 'Read', 'Edit'].every((n) => offered.has(n))) return [];
  const note = (n: unknown) => {
    if (out.size < MAX && typeof n === 'string' && BUILTIN_TOOL.test(n) && !toolPlaced(n)) out.add(`tool:${n}`);
  };
  if (Array.isArray(b.tools)) for (const t of b.tools) if (t && typeof t === 'object') note((t as Record<string, unknown>).name);
  // Deferred tools (ToolSearch) come as tool_reference blocks; a used tool as a tool_use block.
  const blocks = (v: unknown, depth: number) => {
    if (!Array.isArray(v) || depth > 2) return;
    for (const c of v) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
      const o = c as Record<string, unknown>;
      if (o.type === 'tool_reference') note(o.tool_name);
      else if (o.type === 'tool_use') note(o.name);
      else if (o.type === 'tool_result') blocks(o.content, depth + 1);
    }
  };
  if (Array.isArray(b.messages)) for (const m of b.messages) if (m && typeof m === 'object') blocks((m as Record<string, unknown>).content, 0);
  return [...out];
}

/** "key:<name>(<form>)" and "type:<name>" for what this request has that the lists above do not (at most MAX), then "tool:<Name>" for built-in tools with no restore decision (unplacedTools). */
export function unknownShapes(body: unknown): string[] {
  const out = new Set<string>();
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const b = body as Record<string, unknown>;
  // With the value's form: a top-level number, boolean or null is sent as it is wherever it is (mask.ts
  // walkBody), and a string is masked unless the key takes one, so a form not listed needs a look.
  for (const [k, v] of Object.entries(b)) {
    if (!ENUM.test(k) || (Object.hasOwn(TOP_FORMS, k) && TOP_FORMS[k].includes(formOf(v)))) continue;
    out.add(`key:${k}(${formOf(v)})`);
  }
  const blocks = (v: unknown, depth: number) => {
    if (!Array.isArray(v) || depth > 2) return;
    for (const c of v) {
      if (out.size >= MAX) return;
      if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
      const o = c as Record<string, unknown>;
      if (typeof o.type === 'string' && !BLOCK_TYPES.has(o.type) && ENUM.test(o.type)) out.add(`type:${o.type}`);
      // A tool result's content is blocks too (not a tool input: that is model-written JSON).
      if (o.type === 'tool_result' || o.type === 'mcp_tool_result') blocks(o.content, depth + 1);
    }
  };
  blocks(b.system, 0);
  if (Array.isArray(b.messages)) for (const m of b.messages) if (m && typeof m === 'object') blocks((m as Record<string, unknown>).content, 0);
  // Tools after the shapes, with a cap of their own: a new tool list does not crowd out a new key.
  return [...[...out].slice(0, MAX), ...unplacedTools(b)];
}
