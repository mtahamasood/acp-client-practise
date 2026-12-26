// The trace format, shared by the tap (writes it) and the viewer and checker (read it).
// One JSON object per line. The contract is in specs/01-wire.md.
import { readFileSync } from "node:fs";

/** c2a: client to agent. a2c: agent to client. err: the agent's stderr. */
export type LineDir = "c2a" | "a2c" | "err";

interface Stamp {
  seq: number;
  t_ms: number;
}

/** One line seen on a stream, without its "\n". Exactly one of raw and raw_b64 is set. */
export interface LineEntry extends Stamp {
  dir: LineDir;
  raw?: string;
  /** Used instead of raw when the bytes are not valid UTF-8. */
  raw_b64?: string;
  /** Present, and false, only when the stream ended before a "\n". */
  eol?: false;
}

export type TapEntry = Stamp & { dir: "tap" } & (
    | { event: "start"; trace_version: 1; cmd: string[] }
    | { event: "stdin_closed" }
    | { event: "exit"; code: number | null; signal: string | null }
  );

export type TraceEntry = LineEntry | TapEntry;

const DIRS = ["tap", "c2a", "a2c", "err"];

/** The fields the viewer and the checker rely on. */
function isEntry(entry: any): entry is TraceEntry {
  if (typeof entry?.seq !== "number" || typeof entry.t_ms !== "number" || !DIRS.includes(entry.dir)) return false;
  if (entry.dir !== "tap") return typeof (entry.raw ?? entry.raw_b64) === "string";
  if (entry.event === "start") return Array.isArray(entry.cmd) && entry.cmd.every((part: unknown) => typeof part === "string");
  if (entry.event === "exit") return ["number", "object"].includes(typeof entry.code) && ["string", "object"].includes(typeof entry.signal);
  return entry.event === "stdin_closed";
}

/** Reads a whole trace. Throws an Error naming the file, and the line, if it is not a trace. */
export function readTrace(path: string): TraceEntry[] {
  const lines = readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  const trace = lines.map((line, index) => {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      // reported below
    }
    if (!isEntry(entry)) throw new Error(`${path}:${index + 1}: not a trace entry`);
    return entry;
  });
  const first = trace[0];
  if (first?.dir !== "tap" || first.event !== "start") throw new Error(`${path}: not a trace: it does not begin with the tap's start`);
  return trace;
}
