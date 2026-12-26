// What the viewer and the checker share: classify each line, and match replies to requests.
import type { LineEntry, TraceEntry, TapEntry } from "./trace.ts";

export type Kind = "request" | "response" | "error" | "notification" | "other";

export interface Frame {
  entry: LineEntry;
  kind: Kind;
  /** The parsed JSON. Undefined when the line is not JSON. */
  msg?: unknown;
  /** Why the line is not a good JSON-RPC 2.0 message. */
  problem?: string;
  /** For a reply, the method of the request it answers. */
  method?: string;
  id?: unknown;
  /** For a request: a reply was seen. For a reply: it matched an open request. */
  matched?: boolean;
}

export type Item = Frame | { entry: TapEntry };

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Text from a trace must not control the terminal, reorder it (bidi) or break a line. */
export const escapeControls = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" })[c] ?? `\\u{${c.codePointAt(0)!.toString(16)}}`);

function classify(entry: LineEntry): Frame {
  if (entry.raw === undefined) return { entry, kind: "other", problem: "not UTF-8" };
  let msg: unknown;
  try {
    msg = JSON.parse(entry.raw);
  } catch {
    return { entry, kind: "other", problem: "not JSON" };
  }
  const bad = (why: string) => `not JSON-RPC 2.0: ${why}`;
  if (!isObject(msg)) return { entry, msg, kind: "other", problem: bad("not an object") };
  const frame: Frame = { entry, msg, kind: "other", id: msg.id };
  const hasId = "id" in msg;
  const replies = Number("result" in msg) + Number("error" in msg);
  if (typeof msg.method === "string") {
    frame.kind = hasId ? "request" : "notification";
    frame.method = msg.method;
    if (replies > 0) frame.problem = bad("a method together with a result or error");
  } else if ("method" in msg) {
    frame.problem = bad("method is not a string");
  } else if (hasId && replies > 0) {
    frame.kind = "error" in msg ? "error" : "response";
    if (replies > 1) frame.problem = bad("both result and error");
  } else {
    frame.problem = bad("no method, and no id with a result or error");
  }
  if (hasId && !(msg.id === null || typeof msg.id === "string" || Number.isInteger(msg.id))) {
    frame.problem = bad("id is not a string, integer or null");
  }
  if (msg.jsonrpc !== "2.0") frame.problem = bad('jsonrpc is not "2.0"');
  return frame;
}

/** Ids are per direction: a reply only answers a request that went the other way. */
export function frames(trace: TraceEntry[]): Item[] {
  const open = new Map<string, Frame[]>();
  return trace.map((entry): Item => {
    if (entry.dir === "tap") return { entry };
    if (entry.dir === "err") return { entry, kind: "other" };
    const frame = classify(entry);
    const id = JSON.stringify(frame.id);
    if (frame.kind === "request") {
      const key = `${entry.dir} ${id}`;
      const waiting = open.get(key) ?? [];
      if (waiting.length) frame.problem ??= `reuses id ${id}, which is still open`;
      open.set(key, [...waiting, frame]);
    } else if (frame.kind === "response" || frame.kind === "error") {
      const request = open.get(`${entry.dir === "c2a" ? "a2c" : "c2a"} ${id}`)?.shift();
      frame.matched = request !== undefined;
      if (request) {
        request.matched = true;
        frame.method = request.method;
      }
    }
    return frame;
  });
}
