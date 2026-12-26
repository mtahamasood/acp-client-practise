import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const show = join(import.meta.dirname, "..", "tap", "show.ts");
const turn = join(import.meta.dirname, "fixtures", "synthetic-turn.jsonl");
const scratch = mkdtempSync(join(tmpdir(), "show-test-"));
after(() => rmSync(scratch, { recursive: true }));

const env = { ...process.env, HOME: "/sandbox/home" };
const run = (...args: string[]) => spawnSync(process.execPath, [show, ...args], { encoding: "utf8", env });
const START = `${JSON.stringify({ seq: 0, t_ms: 0, dir: "tap", event: "start", trace_version: 1, cmd: ["x"] })}\n`;
const file = (name: string, text: string) => {
  writeFileSync(join(scratch, name), text);
  return join(scratch, name);
};

test("default view: one short line per entry, without colour in a pipe", () => {
  const { status, stdout } = run(turn);
  const lines = stdout.trimEnd().split("\n");
  assert.equal(status, 0);
  assert.equal(lines.length, 13);
  assert.ok(lines.every((line) => [...line].length <= 100 && !line.includes("\x1b")));
  assert.match(lines[3]!, /C→A request +session\/new id=1 cwd=<cwd>$/);
  assert.match(lines[6]!, /notification +session\/update agent_message_chunk "Looking in <cwd>\./);
});

test("tool call rows carry the toolCallId, before a title that may be cut off", () => {
  const update = (seq: number, body: object) => {
    const msg = { jsonrpc: "2.0", method: "session/update", params: { sessionId: "s", update: body } };
    return `${JSON.stringify({ seq, t_ms: seq, dir: "a2c", raw: JSON.stringify(msg) })}\n`;
  };
  const title = "A title far too long to fit ".repeat(5);
  const trace = file("tools.jsonl", START + [
    update(1, { sessionUpdate: "tool_call", toolCallId: "call_2", title, status: "pending" }),
    update(2, { sessionUpdate: "tool_call_update", toolCallId: "call_2", status: "completed" }),
  ].join(""));
  const lines = run(trace).stdout.trimEnd().split("\n");
  assert.match(lines[1]!, /session\/update tool_call "call_2" pending "A title.*…$/);
  assert.match(lines[2]!, /session\/update tool_call_update "call_2" completed$/);
  assert.ok(lines.every((line) => [...line].length <= 100));
});

test("both sides use id 0 at once: each reply gets the other side's request", () => {
  const lines = run(turn).stdout.split("\n");
  assert.match(lines[9]!, /C→A response +session\/request_permission id=0 selected no/);
  assert.match(lines[10]!, /A→C response +session\/prompt id=0 stopReason=end_turn/);
});

test("cwd and home are replaced in every mode, only at a path boundary", () => {
  const notes = file("paths.json", JSON.stringify({ "tap:start": "in /sandbox/demo" }));
  for (const mode of [[], ["--full"], ["--mermaid"], ["--explain", notes]]) {
    const { stdout } = run(turn, ...mode);
    assert.doesNotMatch(stdout, /\/sandbox\/demo(?!2)|\/sandbox\/home/, mode.join(" "));
  }
  const all = run(turn, "--full").stdout;
  assert.match(all, /"cwd": "<cwd>"/);
  assert.match(all, /not \/sandbox\/demo2 #1/);
  assert.match(all, /Home is ~\/notes/);
});

test("mermaid escapes the characters that would break a diagram", () => {
  const { stdout } = run(turn, "--mermaid");
  assert.match(stdout, /^sequenceDiagram\n/);
  assert.match(stdout, /#lt;cwd#gt;\/a\.txt#59; not \/sandbox\/demo2 #35;1\\nplease/);
  assert.equal(stdout.trimEnd().split("\n").length, 16);
});

test("explain puts each note under the first match and names unused keys", () => {
  const notes = {
    "response:session/prompt": "NOTE-END",
    "notification:session/update:agent_message_chunk": "NOTE-CHUNK",
    "request:session/cancel": "never",
  };
  const { status, stdout, stderr } = run(turn, "--explain", file("notes.json", JSON.stringify(notes)));
  const lines = stdout.split("\n");
  assert.equal(status, 1);
  assert.match(stderr, /request:session\/cancel/);
  assert.equal(lines[lines.findIndex((l) => l.includes("NOTE-END")) - 1]!.includes("stopReason"), true);
  assert.equal(stdout.split("NOTE-CHUNK").length, 2);
});

test("a line that is not JSON is shown, and control characters are escaped", () => {
  const trace = file("odd.jsonl", START + [
    { seq: 1, t_ms: 0, dir: "a2c", raw: "oops \u001b[2J" },
    { seq: 2, t_ms: 1, dir: "a2c", raw_b64: "//8=" },
    { seq: 3, t_ms: 2, dir: "err", raw_b64: "//8=" },
  ].map((e) => `${JSON.stringify(e)}\n`).join(""));
  const { status, stdout } = run(trace);
  assert.equal(status, 0);
  assert.match(stdout, /not JSON +oops \\u\{1b\}\[2J\n/);
  assert.match(stdout, /not UTF-8 +2 bytes/);
  assert.match(stdout, /stderr +2 bytes/);
});

test("a path after an escaped newline is hidden in text that is not JSON-RPC", () => {
  const raw = JSON.stringify({ note: "see:\n/sandbox/home/x" });
  const trace = file("escaped.jsonl", START + `${JSON.stringify({ seq: 1, t_ms: 1, dir: "a2c", raw })}\n`);
  for (const mode of [[], ["--full"], ["--mermaid"]]) {
    const { stdout } = run(trace, ...mode);
    assert.match(stdout, /see:\\n~\/x/, mode.join(" "));
    assert.doesNotMatch(stdout, /sandbox\/home/, mode.join(" "));
  }
});

test("bidi and other format controls never reach the terminal", () => {
  const odd = "a\u202eb\u2066c\u200fd";
  const msg = { jsonrpc: "2.0", method: odd, params: { text: odd } };
  const trace = file("bidi.jsonl", START + [
    { seq: 1, t_ms: 1, dir: "a2c", raw: JSON.stringify(msg) },
    { seq: 2, t_ms: 2, dir: "err", raw: odd },
  ].map((e) => `${JSON.stringify(e)}\n`).join(""));
  const notes = file("bidi.json", JSON.stringify({ "tap:start": odd, [odd]: "" }));
  for (const mode of [[], ["--full"], ["--mermaid"], ["--explain", notes]]) {
    const { stdout, stderr } = run(trace, ...mode);
    assert.doesNotMatch(stdout + stderr, /\p{Cf}/u, mode.join(" "));
    assert.match(stdout, /a\\u\{202e\}b/, mode.join(" "));
  }
});

test("a file that is not a trace exits 2 with one line", () => {
  for (const text of ["", '{"seq":0,"t_ms":0,"dir":"tap"}\n', START.replace('"cmd":["x"]', '"cmd":"x"')]) {
    const { status, stderr } = run(file("bad.jsonl", text));
    assert.equal(status, 2, text);
    assert.match(stderr, /^show: .*not a trace.*\n$/);
  }
});

test("wrong usage exits 2 with one line", () => {
  for (const args of [[], [turn, "--bogus"], [turn, "--explain"], [join(scratch, "none")]]) {
    const { status, stderr } = run(...args);
    assert.equal(status, 2);
    assert.equal(stderr.trimEnd().split("\n").length, 1);
  }
});

test("output closed early prints no stack trace", async () => {
  const entry = { seq: 0, t_ms: 0, dir: "err", raw: "x".repeat(90) };
  const long = file("long.jsonl", START + `${JSON.stringify(entry)}\n`.repeat(5000));
  const child = spawn(process.execPath, [show, long], { env });
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  child.stdout.once("data", () => child.stdout.destroy());
  const [code] = await once(child, "close");
  assert.equal(code, 0);
  assert.equal(stderr, "");
});
