import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readTrace, type LineDir, type LineEntry, type TraceEntry } from "../tap/trace.ts";

const TAP = fileURLToPath(new URL("../tap/main.ts", import.meta.url));
const AGENT = fileURLToPath(new URL("fake/agent.mjs", import.meta.url));
const LIMIT = { timeout: 30_000 }; // a safety net only: every wait below is for an event

/** Gathers a stream's bytes, and lets a test wait until enough of them have arrived. */
function collect(stream: Readable) {
  const chunks: Buffer[] = [];
  const bytes = () => Buffer.concat(chunks);
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  async function until(text: string | Buffer): Promise<void> {
    while (!bytes().includes(text)) await once(stream, "data");
  }
  return { bytes, until };
}

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "tap-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const fake = (...args: string[]) => [process.execPath, AGENT, ...args];
const sh = (script: string) => ["sh", "-c", script];

/** Starts the tap around `command`. */
function start(t: TestContext, command: string[]) {
  const trace = join(tempDir(t), "new", "trace.jsonl"); // "new" does not exist yet
  const tap = spawn(process.execPath, [TAP, "--trace", trace, "--", ...command]);
  t.after(() => tap.kill("SIGKILL"));
  tap.stdin.on("error", () => {});
  const out = collect(tap.stdout);
  const err = collect(tap.stderr);
  const exit = once(tap, "close").then(([code]) => code as number | null);
  return { tap, trace, out, err, exit };
}

/** Reads a finished trace and checks what every one must have. */
function read(path: string): TraceEntry[] {
  const entries = readTrace(path);
  assert.deepEqual(entries.map((e) => e.seq), entries.map((_, i) => i));
  const events = entries.flatMap((e) => (e.dir === "tap" ? [e.event] : []));
  assert.equal(events[0], "start");
  assert.equal(events.at(-1), "exit");
  assert.equal(entries[0]?.dir, "tap");
  assert.equal(entries.at(-1)?.dir, "tap");
  return entries;
}

const lines = (entries: TraceEntry[], dir: LineDir) => entries.filter((e): e is LineEntry => e.dir === dir);

/** Puts one direction's bytes back together from the trace. */
function rebuild(entries: TraceEntry[], dir: LineDir): Buffer {
  return Buffer.concat(
    lines(entries, dir).flatMap((e) => [
      e.raw !== undefined ? Buffer.from(e.raw) : Buffer.from(e.raw_b64!, "base64"),
      Buffer.from(e.eol === false ? "" : "\n"),
    ]),
  );
}

test("bytes are identical both ways, and a partial line is forwarded at once", LIMIT, async (t) => {
  const { tap, trace, out, exit } = start(t, ["cat"]);
  const e = Buffer.from("é");
  // Each piece is sent only after the one before has come back, so the tap sees separate chunks.
  const pieces = [
    Buffer.from('{"split":'), // no newline yet
    // Several lines in one chunk. Parsing and writing them again would turn 1.0 into 1.
    Buffer.from('1}\n{"a": 1.0}\n{"b":2}\n'),
    e.subarray(0, 1), // half a character
    Buffer.concat([e.subarray(1), Buffer.from("\ncrlf\r\n")]),
    Buffer.from([0xff, 0xfe, 0x0a]), // not UTF-8
    Buffer.from("no newline"),
  ];
  let sent = Buffer.alloc(0);
  for (const piece of pieces) {
    sent = Buffer.concat([sent, piece]);
    tap.stdin.write(piece);
    await out.until(sent);
  }
  tap.stdin.end();
  assert.equal(await exit, 0);
  assert.deepEqual(out.bytes(), sent);

  const entries = read(trace);
  for (const dir of ["c2a", "a2c"] as const) {
    assert.deepEqual(rebuild(entries, dir), sent);
    const got = lines(entries, dir);
    assert.deepEqual(got.map((l) => l.raw), ['{"split":1}', '{"a": 1.0}', '{"b":2}', "é", "crlf\r", undefined, "no newline"]);
    assert.equal(got[5]?.raw_b64, "//4=");
    assert.deepEqual(got.map((l) => l.eol), [...Array(6).fill(undefined), false]);
  }
});

test("a request is in the trace before its reply arrives", LIMIT, async (t) => {
  const { tap, trace, out, exit } = start(t, ["cat"]);
  tap.stdin.write('{"id":0}\n');
  await out.until("\n");
  // Read while the tap still runs: writes are synchronous.
  assert.deepEqual(readTrace(trace).map((e) => e.dir), ["tap", "c2a", "a2c"]);
  tap.stdin.end();
  await exit;
});

test("stderr is forwarded and recorded", LIMIT, async (t) => {
  const { trace, err, exit } = start(t, sh("printf 'warn: one\\nwarn: no newline' >&2"));
  assert.equal(await exit, 0);
  assert.equal(err.bytes().toString(), "warn: one\nwarn: no newline");
  assert.deepEqual(rebuild(read(trace), "err"), err.bytes());
});

test("a reader that is slow holds the agent back, and loses nothing", LIMIT, async (t) => {
  const count = 8000; // about 8 MB, far more than the pipes hold
  const { tap, trace, out, err, exit } = start(t, fake("flood", String(count)));
  tap.stdout.pause();
  await err.until("flooding");
  // Wait for the trace to stop growing. The pauses only space the looks: the size decides the test.
  for (let size = -1, same = 0; same < 20; await sleep(25)) {
    const now = statSync(trace).size;
    same = now === size ? same + 1 : 0;
    size = now;
  }
  const held = statSync(trace).size;
  assert.ok(held < 2_000_000, `the trace grew to ${held} bytes with nobody reading`);
  tap.stdout.resume();
  assert.equal(await exit, 0);
  const expected = Array.from({ length: count }, (_, n) => `${n} ${"x".repeat(1000)}\n`).join("");
  assert.ok(out.bytes().equals(Buffer.from(expected)), `got ${out.bytes().length} bytes`);
  assert.ok(rebuild(read(trace), "a2c").equals(out.bytes()));
});

// stdin stays open in each case.
for (const [name, script, status, end] of [
  ["its own exit code", "exit 3", 3, { code: 3, signal: null }],
  ["128 + the number of the signal that killed it", "kill -KILL $$", 137, { code: null, signal: "SIGKILL" }],
] as const) {
  test(`an agent's end gives ${name}`, LIMIT, async (t) => {
    const { trace, exit } = start(t, sh(script));
    assert.equal(await exit, status);
    assert.partialDeepStrictEqual(read(trace).at(-1), { event: "exit", ...end });
  });
}

test("an agent that leaves its input unread does not crash the tap", LIMIT, async (t) => {
  const { tap, trace, err, exit } = start(t, ["true"]);
  tap.stdin.write(`${"x".repeat(1000)}\n`.repeat(2000));
  assert.equal(await exit, 0);
  assert.equal(err.bytes().toString(), "");
  read(trace);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`${signal} to the tap reaches the agent`, LIMIT, async (t) => {
    const { tap, trace, out, exit } = start(t, fake("signal"));
    await out.until("ready\n");
    tap.kill(signal);
    assert.equal(await exit, 7);
    assert.equal(out.bytes().toString(), `ready\ngot ${signal}\n`);
    read(trace);
  });
}

test("closing stdin is recorded and closes the agent's stdin", LIMIT, async (t) => {
  const { tap, trace, out, exit } = start(t, sh("cat >/dev/null; echo saw eof"));
  tap.stdin.end("last");
  assert.equal(await exit, 0);
  assert.equal(out.bytes().toString(), "saw eof\n");
  assert.deepEqual(
    read(trace).map((e) => (e.dir === "tap" ? e.event : e.dir)),
    ["start", "c2a", "stdin_closed", "a2c", "exit"],
  );
});

test("a client that stops reading does not crash the tap, which keeps recording", LIMIT, async (t) => {
  const { tap, trace, err, exit } = start(t, fake("chatter"));
  tap.stdout.destroy();
  tap.stdin.write("go\n"); // the reply to this has nowhere to go; stdin stays open
  assert.equal(await exit, 0);
  assert.equal(err.bytes().toString(), "eof seen\n");
  const got = lines(read(trace), "a2c").map((l) => l.raw);
  assert.deepEqual(got, ["reply", "after 1", "after 2"]);
});

test("a command that cannot start gives 127", LIMIT, async (t) => {
  for (const command of ["no-such-agent-command", tmpdir()]) {
    const { trace, out, err, exit } = start(t, [command]);
    assert.equal(await exit, 127);
    assert.equal(out.bytes().length, 0);
    assert.match(err.bytes().toString(), /^tap: cannot start the agent: .*\n$/);
    assert.partialDeepStrictEqual(read(trace).at(-1), { event: "exit", code: 127 });
  }
});

test("wrong usage gives 2 and one line on stderr", LIMIT, async (t) => {
  const file = join(tempDir(t), "t.jsonl");
  for (const args of [[], ["--trace", file], ["--trace", file, "--"], ["--trace", file, "true"], ["--", "true"]]) {
    const tap = spawn(process.execPath, [TAP, ...args]);
    const err = collect(tap.stderr);
    const [code] = await once(tap, "close");
    assert.equal(code, 2, args.join(" "));
    assert.match(err.bytes().toString(), /^usage: [^\n]*\n$/);
  }
});

test("the trace replaces an old one and only its owner can read it", LIMIT, async (t) => {
  const trace = join(tempDir(t), "trace.jsonl");
  writeFileSync(trace, "old\n".repeat(100));
  chmodSync(trace, 0o644);
  const tap = spawn(process.execPath, [TAP, "--trace", trace, "--", "true"]);
  await once(tap, "close");
  assert.equal(statSync(trace).mode & 0o777, 0o600);
  assert.equal(read(trace).length, 2);
});
