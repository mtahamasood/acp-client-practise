import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { check } from "../tap/check.ts";
import { readTrace, type TraceEntry } from "../tap/trace.ts";

const turn = join(import.meta.dirname, "fixtures", "synthetic-turn.jsonl");

type Line = [dir: "c2a" | "a2c", message: object | string];
const rpc = (dir: "c2a" | "a2c", body: object): Line => [dir, { jsonrpc: "2.0", ...body }];
const trace = (...lines: Line[]): TraceEntry[] =>
  lines.map(([dir, m], seq) => ({ seq, t_ms: seq, dir, raw: typeof m === "string" ? m : JSON.stringify(m) }));
const init = rpc("c2a", { id: 0, method: "initialize", params: { protocolVersion: 1 } });

test("a whole turn passes, with id 0 open on both sides", () => {
  const result = check(readTrace(turn));
  assert.deepEqual(result, { violations: [], notes: [], messages: 9 });
  const { status, stdout } = spawnSync(process.execPath, [join(import.meta.dirname, "..", "tap", "check.ts"), turn], {
    encoding: "utf8",
  });
  assert.equal(status, 0);
  assert.match(stdout, /9 messages, 0 violations/);
});

const update = (body: unknown) => rpc("a2c", { method: "session/update", params: { sessionId: "s", update: body } });
const prompt = (blocks: unknown[]) => rpc("c2a", { id: 0, method: "session/prompt", params: { sessionId: "s", prompt: blocks } });
const permission = rpc("a2c", { id: 0, method: "session/request_permission", params: { sessionId: "s", toolCall: { toolCallId: "t" }, options: [] } });

const cases: [name: string, entries: TraceEntry[], reason: RegExp][] = [
  ["not JSON", trace(["a2c", "hello"]), /not JSON$/],
  ["not UTF-8", [{ seq: 0, t_ms: 0, dir: "a2c", raw_b64: "//8=" }], /not UTF-8/],
  ["cut off", [{ seq: 0, t_ms: 0, dir: "a2c", raw: '{"jsonr', eol: false }], /cut off/],
  ["not JSON-RPC 2.0", trace(["c2a", { id: 0, method: "initialize" }]), /not JSON-RPC 2\.0/],
  ["unknown method", trace(rpc("c2a", { id: 0, method: "no/such" })), /unknown method no\/such/],
  ["wrong direction", trace(rpc("a2c", { id: 0, method: "initialize", params: { protocolVersion: 1 } })), /wrong direction/],
  ["request sent as notification", trace(rpc("c2a", { method: "initialize" })), /not a notification/],
  ["bad params", trace(rpc("c2a", { id: 0, method: "initialize", params: {} })), /protocolVersion/],
  ["bad update", trace(rpc("a2c", { method: "session/update", params: { sessionId: "s", update: { sessionUpdate: "nope" } } })), /unknown sessionUpdate: "nope"/],
  ["bad result", trace(init, rpc("a2c", { id: 0, result: {} })), /result does not match InitializeResponse/],
  ["bad error", trace(init, rpc("a2c", { id: 0, error: { code: -32600 } })), /does not match Error/],
  ["reply to nothing", trace(init, rpc("c2a", { id: 0, result: {} })), /no open request/],
  // ajv skips a discriminated union for a value that is not an object: see loadSchema().
  ["a prompt block that is a string", trace(prompt(["Hello"]), rpc("a2c", { id: 0, result: { stopReason: "end_turn" } })), /prompt\/0 must be object/],
  ["an update that is a string", trace(update("agent_message_chunk")), /update must be object/],
  ["content that is a string", trace(update({ sessionUpdate: "agent_message_chunk", content: "Hi" })), /content must be object/],
  ["an outcome that is a string", trace(permission, rpc("c2a", { id: 0, result: { outcome: "cancelled" } })), /outcome must be object/],
  ["an id that is still open", trace(init, init, rpc("a2c", { id: 0, result: { protocolVersion: 1 } }), rpc("a2c", { id: 0, result: { protocolVersion: 1 } })), /reuses id 0, which is still open/],
  ["second reply", trace(rpc("c2a", { id: 1, method: "_x" }), rpc("a2c", { id: 1, result: 1 }), rpc("a2c", { id: 1, result: 1 })), /no open request/],
];

for (const [name, entries, reason] of cases) {
  test(`violation: ${name}`, () => {
    const { violations } = check(entries);
    assert.equal(violations.length, 1, violations.join("\n"));
    assert.match(violations[0]!, reason);
  });
}

const stop = (stopReason: unknown) =>
  check(trace(
    rpc("c2a", { id: 0, method: "session/prompt", params: { sessionId: "s", prompt: [] } }),
    rpc("a2c", { id: 0, result: { stopReason } }),
  )).violations.join("\n");

test("a wrong enum or const value: the message says what it got and what was allowed", () => {
  assert.match(
    stop("done"),
    /result\/stopReason is "done", allowed: "end_turn", "max_tokens", "max_turn_requests", "refusal", "cancelled"/,
  );
  const status = check(trace(rpc("a2c", {
    method: "session/update",
    params: { sessionId: "s", update: { sessionUpdate: "tool_call", toolCallId: "t", title: "T", status: "done" } },
  }))).violations.join("\n");
  assert.match(status, /params\/update\/status is "done", allowed: "pending", /);
});

test("a long value from the agent is shortened and its control characters are escaped", () => {
  const long = stop("x".repeat(500));
  assert.match(long, /stopReason is "x{20,}…, allowed: /);
  assert.ok(long.length < 300, long);
  const nasty = stop("a\u001b\u009b\u2028\u202e\nb");
  assert.doesNotMatch(nasty, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
  assert.match(nasty, /is "a\\u001b\\u\{9b\}\\u\{2028\}\\u\{202e\}\\nb", allowed/);
});

const START = { seq: 0, t_ms: 0, dir: "tap", event: "start", trace_version: 1, cmd: ["x"] };

/** Runs the checker on a file of these entries. */
function checkFile(...entries: object[]) {
  const dir = mkdtempSync(join(tmpdir(), "check-test-"));
  const path = join(dir, "t.jsonl");
  writeFileSync(path, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
  const result = spawnSync(process.execPath, [join(import.meta.dirname, "..", "tap", "check.ts"), path], { encoding: "utf8" });
  rmSync(dir, { recursive: true });
  return result;
}

test("the summary uses the singular for one", () => {
  const lines = trace(init, rpc("c2a", { id: 7, result: {} })).map((e) => ({ ...e, seq: e.seq + 1 }));
  assert.match(checkFile(START, ...lines).stdout, /^2 messages, 1 violation, 1 note$/m);
});

test("a file that is not a trace exits 2 with one line", () => {
  const odd: object[][] = [
    [],
    trace(init),
    [{ seq: 0, t_ms: 0, dir: "tap", event: "exit", code: 0, signal: null }],
    [{ ...START, cmd: undefined }],
    [START, { seq: 1, t_ms: 1, dir: "tap" }],
    [START, { seq: 1, t_ms: 1, dir: "tap", event: "exit" }],
    [START, { seq: 1, t_ms: 1, dir: "err", raw: 7 }],
  ];
  for (const entries of odd) {
    const { status, stderr } = checkFile(...entries);
    assert.equal(status, 2, JSON.stringify(entries));
    assert.match(stderr, /^check: .*not a trace.*\n$/);
  }
});

test("format controls from the agent never reach the terminal", () => {
  const lines = trace(rpc("c2a", { method: "_a\u202eb\u2066" }));
  const { stdout } = checkFile(START, { ...lines[0]!, seq: 1 });
  assert.match(stdout, /extension method _a\\u\{202e\}b\\u\{2066\}, not checked/);
});

test("extensions and unanswered requests are reported, not violations", () => {
  const { violations, notes } = check(trace(rpc("c2a", { method: "_demo/ping" }), init));
  assert.deepEqual(violations, []);
  assert.match(notes.join("\n"), /extension method _demo\/ping[^]*initialize \(id 0\) left unanswered/);
});
