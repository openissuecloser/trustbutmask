// Request shapes this proxy was not written for: a top-level key or a content block type outside the
// lists below. Masking goes on regardless (an unknown block is walked like any object, and an unknown
// *_tool_use block's input is masked like a client tool's, mask.ts inputData); this only says that Claude Code or the API
// changed, so a reviewer can check the masking assumptions (which fields are protocol, which are
// opaque) still hold. Names (and a top-level value's form) only, and only names shaped like protocol enums: a key or type that could
// be user text (a tool name, a customer's word) is never reported.

// The Messages API's request fields whose value is a string or number (container: an id, or an object).
// mask.ts walkBody sends a string under these as it is (protocol) and masks one under any other key.
export const SCALAR_KEYS = new Set([
  'model', 'max_tokens', 'stream', 'temperature', 'top_k', 'top_p', 'service_tier', 'container', 'inference_geo', 'speed',
]);

// The other request fields (and those Claude Code is known to send), objects or arrays. A string or
// other scalar under one is reported (a string is masked; system as a string is the API's own form).
const OBJECT_KEYS = new Set([
  'messages', 'system', 'metadata', 'stop_sequences', 'tools', 'tool_choice', 'thinking', 'mcp_servers',
  'context_management', 'output_config', 'output_format', 'diagnostics', 'cache_control',
]);

// Keys known only in the form seen: in another form they are reported again (and, as unknown keys, a string is masked).
const TOP_FORMS: Record<string, string> = {
  // Sent by Claude Code, seen 2026-12-02 through this notice as an array (elements walked like any top-level array).
  safeguards: 'array',
};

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

/** "key:<name>(<form>)" and "type:<name>" for what this request has that the lists above do not, at most MAX. */
export function unknownShapes(body: unknown): string[] {
  const out = new Set<string>();
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const b = body as Record<string, unknown>;
  // With the value's form: under a new key a string is masked but a number, boolean or null is sent
  // as it is (mask.ts walkBody), so it needs a look; an object or array is walked like the rest.
  for (const [k, v] of Object.entries(b)) {
    if (SCALAR_KEYS.has(k) || !ENUM.test(k) || (Object.hasOwn(TOP_FORMS, k) && TOP_FORMS[k] === formOf(v))) continue;
    if (OBJECT_KEYS.has(k) && (typeof v === 'object' || (k === 'system' && typeof v === 'string'))) continue;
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
  return [...out].slice(0, MAX);
}
