import { ProviderError } from "../errors.js";
import type { Tool } from "../types.js";
import { resolveToolSchema } from "../utils/zod-to-json-schema.js";

// Restrict Codex exec to one declarative call. Never run model-generated JavaScript.
const grammar = String.raw`start: "text(await tools[" STRING "](" object "))"
object: "{" [pair ("," pair)*] "}"
pair: STRING ":" value
value: object | array | STRING | NUMBER | "true" | "false" | "null"
array: "[" [value ("," value)*] "]"
STRING: /"([^"\\\x00-\x1f]|\\(["\\\/bfnrt]|u[0-9a-fA-F]{4}))*"/
NUMBER: /-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/`;

export function codexExecTool(tools: Tool[]) {
  const catalog = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: resolveToolSchema(tool),
  }));
  return {
    type: "custom",
    name: "exec",
    description: `Call one tool using text(await tools["name"]({"arg":"value"})). Use compact JSON. No other code. Available tools: ${JSON.stringify(catalog)}`,
    format: { type: "grammar", syntax: "lark", definition: grammar },
  };
}

export function codexExecInput(entry: unknown): unknown {
  const item = entry as Record<string, unknown>;
  if (item.type === "function_call_output") return { ...item, type: "custom_tool_call_output" };
  if (item.type !== "function_call") return entry;
  return {
    type: "custom_tool_call",
    ...(typeof item.id === "string" && item.id.startsWith("ctc_") ? { id: item.id } : {}),
    call_id: item.call_id,
    name: "exec",
    input: `text(await tools[${JSON.stringify(item.name)}](${item.arguments}))`,
  };
}

export async function* codexExecEvents(
  events: AsyncIterable<Record<string, unknown>>,
  tools: Tool[],
) {
  type Item = Record<string, unknown>;
  const calls = new Map<string, { item: Item; input: string; offset: number; sent: number }>();
  const prefix = /^text\(await tools\["([A-Za-z0-9_-]+)"\]\(/;
  const invalid = () =>
    new ProviderError("openai", "Codex returned an invalid or unavailable exec tool call.");
  for await (const event of events) {
    const item = event.item as Item | undefined;
    const added = event.type === "response.output_item.added";
    const done = event.type === "response.output_item.done";
    const delta = event.type === "response.custom_tool_call_input.delta";
    const inputDone = event.type === "response.custom_tool_call_input.done";
    if (!delta && !inputDone && !((added || done) && item?.type === "custom_tool_call")) {
      yield event;
      continue;
    }
    const id = item?.id ?? event.item_id;
    if (typeof id !== "string" || (item && item.name !== "exec")) throw invalid();
    if (item && !calls.has(id)) calls.set(id, { item, input: "", offset: 0, sent: 0 });
    const call = calls.get(id);
    if (!call) throw invalid();
    if (delta) {
      if (typeof event.delta !== "string") throw invalid();
      call.input += event.delta;
    } else {
      const input = item?.input ?? event.input;
      if (typeof input === "string") {
        if (!input.startsWith(call.input)) throw invalid();
        call.input = input;
      }
    }
    const final = inputDone || done;
    if (!call.offset) {
      const match = prefix.exec(call.input);
      if (!match) {
        if (final) throw invalid();
        continue;
      }
      const name = match[1];
      if (!tools.some((tool) => tool.name === name)) throw invalid();
      call.offset = call.sent = match[0].length;
      yield {
        type: "response.output_item.added",
        item: { ...call.item, type: "function_call", name, arguments: "" },
      };
    }
    // Hold back the closing `))`, which may be split across chunks.
    const end = call.input.length - 2;
    if (end > call.sent) {
      yield {
        type: "response.function_call_arguments.delta",
        item_id: id,
        delta: call.input.slice(call.sent, end),
      };
      call.sent = end;
    }
    if (!final) continue;
    const args = call.input.slice(call.offset, end);
    if (!call.input.endsWith("))") || !args.startsWith("{") || !args.endsWith("}")) throw invalid();
    try {
      JSON.parse(args);
    } catch {
      throw invalid();
    }
    yield { type: "response.function_call_arguments.done", item_id: id, arguments: args };
    if (done) {
      if (item?.call_id !== call.item.call_id) throw invalid();
      calls.delete(id);
      yield { ...event, item: { ...item, type: "function_call", arguments: args } };
    }
  }
}
