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

/** Reads a whole trace. Throws an Error naming the file and line if one is not a trace entry. */
export function readTrace(path: string): TraceEntry[] {
  const lines = readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  return lines.map((line, index) => {
    let entry: TraceEntry | null = null;
    try {
      entry = JSON.parse(line) as TraceEntry | null;
    } catch {
      // reported below
    }
    if (typeof entry?.seq !== "number" || !DIRS.includes(entry.dir)) {
      throw new Error(`${path}:${index + 1}: not a trace entry`);
    }
    return entry;
  });
}
