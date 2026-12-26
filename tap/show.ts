// The trace viewer. Usage: node tap/show.ts <trace> [--full | --mermaid | --explain <notes.json>]
// The contract is in specs/01-wire.md.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { readTrace, type TraceEntry } from "./trace.ts";
import { frames, isObject, type Frame, type Item } from "./frames.ts";

const USAGE = "usage: node tap/show.ts <trace> [--full | --mermaid | --explain <notes.json>]";
const WIDTH = 100;

const colour = process.stdout.isTTY && process.env.NO_COLOR === undefined;
const paint = (code: number, text: string) => (colour ? `\x1b[${code}m${text}\x1b[0m` : text);

/** Text from the trace must not be able to control the terminal or break a line. */
const esc = (text: string) =>
  text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, (c) => ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" })[c] ?? `\\u{${c.codePointAt(0)!.toString(16)}}`);

const clip = (text: string, width: number) => {
  const chars = [...text];
  return chars.length <= width ? text : `${chars.slice(0, Math.max(width - 1, 0)).join("")}…`;
};

/** Replaces the sessions' cwd with <cwd> and the home folder with ~, longest path first. */
function pathHider(items: Item[]): (text: string) => string {
  const names = new Map<string, string>();
  const add = (path: unknown, name: string) => {
    if (typeof path !== "string") return;
    const trimmed = path.replace(/\/+$/, "");
    if (trimmed.startsWith("/") && !names.has(trimmed)) names.set(trimmed, name);
  };
  for (const item of items) {
    if ("kind" in item && item.method?.startsWith("session/") && isObject(item.msg)) {
      if (isObject(item.msg.params)) add(item.msg.params.cwd, "<cwd>");
    }
  }
  add(homedir(), "~");
  if (names.size === 0) return (text) => text;
  const paths = [...names.keys()].sort((a, b) => b.length - a.length);
  const escaped = paths.map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // A path boundary: no name character just before or after. A final full stop is punctuation.
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_.~-])(?:${escaped.join("|")})(?![\\p{L}\\p{N}_~-]|\\.[\\p{L}\\p{N}_])`, "gu");
  return (text) => text.replace(pattern, (path) => names.get(path)!);
}

/** Applies the change to every string in a JSON value, keys too. */
function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [change(k), mapStrings(v, change)]));
}

function load(trace: TraceEntry[]) {
  const items = frames(trace);
  const hide = pathHider(items);
  for (const item of items) {
    const entry = item.entry;
    if (entry.dir === "tap") {
      if (entry.event === "start") entry.cmd = entry.cmd.map(hide);
      continue;
    }
    if (entry.raw !== undefined) entry.raw = hide(entry.raw);
    const frame = item as Frame;
    if (frame.msg !== undefined) frame.msg = mapStrings(frame.msg, hide);
    if (frame.method !== undefined) frame.method = hide(frame.method);
  }
  return { items, hide };
}

const field = (value: unknown, key: string): unknown => (isObject(value) ? value[key] : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const word = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value) ?? "");
const quote = (value: unknown) => (typeof value === "string" ? JSON.stringify(value) : "");
const join = (...parts: unknown[]) => parts.filter(Boolean).join(" ");

const sessionUpdate = (frame: Frame) =>
  field(field(field(frame.msg, "params"), "update"), "sessionUpdate");

function describeUpdate(update: unknown): string {
  const type = word(field(update, "sessionUpdate"));
  const text = field(field(update, "content"), "text");
  if (text !== undefined) return join(type, quote(text));
  if (type === "plan") return `${type} ${list(field(update, "entries")).length} entries`;
  // The id and status come first: the line is cut at WIDTH, and a title can be long.
  return join(type, quote(field(update, "toolCallId")), field(update, "status"), quote(field(update, "title")));
}

/** The few values that matter for a known message; otherwise its JSON. */
function summary(frame: Frame): string {
  const { kind, method, msg } = frame;
  if (kind === "other") return frame.entry.raw ?? "";
  if (kind === "error") {
    const error = field(msg, "error");
    return join(word(field(error, "code")), word(field(error, "message")));
  }
  const body = field(msg, kind === "response" ? "result" : "params");
  if (method === "session/update" && kind === "notification") return describeUpdate(field(body, "update"));
  const parts: string[] = [];
  for (const key of ["protocolVersion", "cwd", "sessionId", "stopReason"]) {
    const value = field(body, key);
    // A session id repeats on every frame: show it only where it is the news.
    if (value === undefined || (key === "sessionId" && kind !== "response")) continue;
    parts.push(`${key}=${word(value)}`);
  }
  for (const block of list(field(body, "prompt"))) parts.push(quote(field(block, "text")));
  const tool = field(body, "toolCall");
  if (tool) parts.push(quote(field(tool, "title") ?? field(tool, "toolCallId")));
  const options = list(field(body, "options")).map((option) => word(field(option, "kind")));
  if (options.length) parts.push(`[${options.join(", ")}]`);
  const outcome = field(body, "outcome");
  if (outcome) parts.push(join(field(outcome, "outcome"), field(outcome, "optionId")));
  if (parts.length) return parts.join(" ");
  const json = JSON.stringify(body) ?? "";
  return json === "{}" ? "" : json;
}

function line(item: Item): string {
  const { entry } = item;
  const head = `${String(entry.seq).padStart(3)} ${(entry.t_ms / 1000).toFixed(3).padStart(7)}s`;
  let dir: string;
  let kind: string;
  let rest: string;
  let tint = 2;
  if (entry.dir === "tap") {
    [dir, kind] = ["tap", entry.event];
    rest = entry.event === "start" ? entry.cmd.join(" ")
      : entry.event === "exit" ? (entry.signal ? `signal ${entry.signal}` : `code ${entry.code}`) : "";
  } else {
    const frame = item as Frame;
    const reply = frame.kind === "response" || frame.kind === "error";
    dir = entry.dir === "c2a" ? "C→A" : entry.dir === "a2c" ? "A→C" : "err";
    kind = frame.kind;
    if (entry.dir === "err") {
      [kind, rest] = ["stderr", entry.raw ?? ""];
    } else if (frame.kind === "other") {
      kind = frame.msg !== undefined ? "not JSON-RPC" : entry.raw !== undefined ? "not JSON" : "not UTF-8";
      rest = entry.raw ?? `${Buffer.from(entry.raw_b64 ?? "", "base64").length} bytes`;
      tint = 31;
    } else {
      tint = frame.kind === "error" ? 31 : entry.dir === "c2a" ? 36 : 35;
      const id = frame.id === undefined ? "" : `id=${JSON.stringify(frame.id)}`;
      const method = reply && !frame.matched ? "(no open request)" : frame.method;
      rest = join(method, id, summary(frame));
    }
    if (entry.eol === false) rest = `(cut off) ${rest}`;
  }
  const left = `${dir.padEnd(3)} ${kind.padEnd(12)}`;
  if (!rest) return `${head} ${paint(tint, left.trimEnd())}`;
  return `${head} ${paint(tint, left)} ${clip(esc(rest), WIDTH - head.length - left.length - 2)}`;
}

function full(item: Item): string[] {
  if (item.entry.dir === "tap") return [];
  const frame = item as Frame;
  const text = frame.msg !== undefined ? JSON.stringify(frame.msg, null, 2) : item.entry.raw;
  return text === undefined ? [] : text.split("\n").map((part) => `      ${esc(part)}`);
}

/** The note keys an entry answers to, the general one first. */
function keys(item: Item): string[] {
  if (item.entry.dir === "tap") return [`tap:${item.entry.event}`];
  const frame = item as Frame;
  if (frame.kind === "other" || frame.method === undefined) return [];
  const general = `${frame.kind}:${frame.method}`;
  return general === "notification:session/update" ? [general, `${general}:${word(sessionUpdate(frame))}`] : [general];
}

function wrap(text: string, indent: string): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines = [""];
    for (const part of esc(paragraph).split(" ")) {
      const last = lines[lines.length - 1]!;
      if (last && indent.length + last.length + 1 + part.length > WIDTH) lines.push(part);
      else lines[lines.length - 1] = last ? `${last} ${part}` : part;
    }
    return lines.map((l) => paint(33, indent + l));
  });
}

/** A Mermaid message or note: one line, with the characters it reads as syntax or HTML as entities. */
function mermaidText(text: string): string {
  const entity: Record<string, string> = { "#": "#35;", ";": "#59;", "<": "#lt;", ">": "#gt;", "%": "#37;" };
  return clip(esc(text.replace(/\s+/g, " ").trim()), 70).replace(/[#;<>%]/g, (c) => entity[c]!) || " ";
}

function mermaid(items: Item[]): string[] {
  const out = ["sequenceDiagram", "    participant C as Client", "    participant A as Agent"];
  for (const item of items) {
    const { entry } = item;
    if (entry.dir === "tap") {
      const end = entry.event === "exit" ? ` ${entry.signal ?? entry.code}` : "";
      out.push(`    Note over C,A: ${mermaidText(`tap ${entry.event}${end}`)}`);
      continue;
    }
    const frame = item as Frame;
    if (entry.dir === "err") {
      out.push(`    Note over A: ${mermaidText(`stderr: ${entry.raw ?? "(not UTF-8)"}`)}`);
      continue;
    }
    const [from, to] = entry.dir === "c2a" ? ["C", "A"] : ["A", "C"];
    if (frame.kind === "other") {
      out.push(`    Note over C,A: ${mermaidText(`${from} to ${to}, ${frame.problem}: ${entry.raw ?? ""}`)}`);
      continue;
    }
    const arrow = frame.kind === "request" ? "->>" : frame.kind === "notification" ? "-)" : "-->>";
    const id = frame.id === undefined ? "" : `id=${JSON.stringify(frame.id)}`;
    const reply = frame.kind === "response" || frame.kind === "error" ? frame.kind : "";
    out.push(`    ${from}${arrow}${to}: ${mermaidText(join(frame.method, reply, id, summary(frame)))}`);
  }
  return out;
}

function readNotes(path: string): Map<string, string> {
  const notes: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isObject(notes) || !Object.values(notes).every((v) => typeof v === "string")) {
    throw new Error(`${path}: notes must be a JSON object of key to text`);
  }
  return new Map(Object.entries(notes as Record<string, string>));
}

function main(args: string[]): number {
  const [path, mode, notesPath, ...extra] = args;
  const wanted = mode === "--explain" ? 3 : mode === "--full" || mode === "--mermaid" ? 2 : 1;
  if (!path || path.startsWith("-") || args.length !== wanted || extra.length || (mode && wanted === 1)) {
    console.error(USAGE);
    return 2;
  }
  let items: Item[];
  let hide: (text: string) => string;
  let notes = new Map<string, string>();
  try {
    ({ items, hide } = load(readTrace(path)));
    if (notesPath !== undefined) notes = readNotes(notesPath);
  } catch (error) {
    console.error(`show: ${esc((error as Error).message)}`);
    return 2;
  }
  const unused = new Set(notes.keys());
  const out = mode === "--mermaid" ? mermaid(items) : items.flatMap((item) => {
    const rows = [line(item)];
    if (mode === "--full") rows.push(...full(item));
    for (const key of keys(item)) {
      if (unused.delete(key)) rows.push(...wrap(hide(notes.get(key)!), "      │ "));
    }
    return rows;
  });
  process.stdout.write(out.map((row) => `${row}\n`).join(""));
  for (const key of unused) console.error(`show: note key matches nothing: ${esc(key)}`);
  return unused.size ? 1 : 0;
}

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
  process.exit();
});
process.exitCode = main(process.argv.slice(2));
