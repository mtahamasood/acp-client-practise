// The tap: runs an agent, passes bytes through unchanged, and records each line in a trace file.
// Usage: node tap/main.ts --trace <file> -- <agent command...>
import { isUtf8 } from "node:buffer";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { closeSync, fchmodSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname } from "node:path";
import type { Readable, Writable } from "node:stream";
import type { LineDir, TraceEntry } from "./trace.ts";

/** A trace entry before the trace stamps it with seq and t_ms. */
type Unstamped<T> = T extends unknown ? Omit<T, "seq" | "t_ms"> : never;
type Trace = ReturnType<typeof openTrace>;

const USAGE = "usage: node tap/main.ts --trace <file> -- <agent command...>";

function openTrace(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "w", 0o600);
  fchmodSync(fd, 0o600); // the mode above applies only to a new file
  const started = performance.now();
  let seq = 0;
  return {
    // Synchronous, so the line is in the file before the bytes move on, even if the tap is killed.
    write(entry: Unstamped<TraceEntry>): void {
      const t_ms = Math.round(performance.now() - started);
      writeFileSync(fd, JSON.stringify({ seq: seq++, t_ms, ...entry }) + "\n");
    },
    close: (): void => closeSync(fd),
  };
}

/** Copies one stream to another, chunk by chunk, and records the lines that pass. */
function relay(dir: LineDir, from: Readable, to: Writable, trace: Trace) {
  let partial: Buffer[] = []; // the pieces of a line still waiting for its "\n"
  let forwarding = true;

  function record(line: Buffer, eol?: false): void {
    const text = isUtf8(line) ? { raw: line.toString() } : { raw_b64: line.toString("base64") };
    trace.write({ dir, ...text, ...(eol === false && { eol }) });
  }
  function flush(): void {
    if (partial.length > 0) record(Buffer.concat(partial), false);
    partial = [];
  }
  /** Stops forwarding but keeps reading, so the lines are still recorded. */
  function stop(): void {
    forwarding = false;
    from.resume();
  }

  from.on("data", (chunk: Buffer) => {
    let start = 0;
    let end: number;
    while ((end = chunk.indexOf("\n", start)) >= 0) {
      record(Buffer.concat([...partial, chunk.subarray(start, end)]));
      partial = [];
      start = end + 1;
    }
    if (start < chunk.length) partial.push(chunk.subarray(start));
    // Record first, then forward: a reply can then never be recorded before its request.
    if (forwarding && !to.write(chunk)) from.pause(); // a slow reader: wait for "drain"
  });
  from.on("end", flush);
  to.on("drain", () => from.resume());
  to.on("error", stop); // the reader has gone (EPIPE)
  return { flush, stop };
}

function run(tracePath: string, command: string, args: string[]): void {
  const trace = openTrace(tracePath);
  trace.write({ dir: "tap", event: "start", trace_version: 1, cmd: [command, ...args] });

  // Setting exitCode, not calling process.exit(), lets buffered stdout and stderr drain first.
  function finish(code: number | null, signal: NodeJS.Signals | null, status: number): void {
    trace.write({ dir: "tap", event: "exit", code, signal });
    trace.close();
    process.exitCode = status;
  }
  function cannotStart(error: Error): void {
    process.stderr.write(`tap: cannot start the agent: ${error.message}\n`);
    finish(127, null, 127);
  }

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(command, args);
  } catch (error) {
    return cannotStart(error as Error);
  }
  if (child.pid === undefined) {
    child.on("error", cannotStart);
    return;
  }

  const c2a = relay("c2a", process.stdin, child.stdin, trace);
  relay("a2c", child.stdout, process.stdout, trace);
  relay("err", child.stderr, process.stderr, trace);

  process.stdin.on("end", () => {
    trace.write({ dir: "tap", event: "stdin_closed" });
    child.stdin.end();
  });
  // The client stopped reading: tell the agent there is no more input, and record until it exits.
  process.stdout.on("error", () => {
    c2a.stop();
    child.stdin.end();
  });

  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", forward).on("SIGTERM", forward);
  // With the agent gone, a signal should end the tap in the usual way.
  child.on("exit", () => process.off("SIGINT", forward).off("SIGTERM", forward));

  // "close" comes after "exit", once the agent's stdout and stderr have been read to the end.
  child.on("close", (code, signal) => {
    c2a.flush();
    process.stdin.destroy(); // the client may still hold it open
    finish(code, signal, code ?? 128 + constants.signals[signal!]);
  });
}

const [flag, tracePath, separator, command, ...args] = process.argv.slice(2);
if (flag !== "--trace" || !tracePath || separator !== "--" || !command) {
  process.stderr.write(USAGE + "\n");
  process.exitCode = 2;
} else {
  try {
    run(tracePath, command, args);
  } catch (error) {
    process.stderr.write(`tap: ${(error as Error).message}\n`);
    process.exitCode = 2;
  }
}
