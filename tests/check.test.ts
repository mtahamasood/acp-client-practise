import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  ["second reply", trace(rpc("c2a", { id: 1, method: "_x" }), rpc("a2c", { id: 1, result: 1 }), rpc("a2c", { id: 1, result: 1 })), /no open request/],
];

for (const [name, entries, reason] of cases) {
  test(`violation: ${name}`, () => {
    const { violations } = check(entries);
    assert.equal(violations.length, 1, violations.join("\n"));
    assert.match(violations[0]!, reason);
  });
}

test("extensions and unanswered requests are reported, not violations", () => {
  const { violations, notes } = check(trace(rpc("c2a", { method: "_demo/ping" }), init));
  assert.deepEqual(violations, []);
  assert.match(notes.join("\n"), /extension method _demo\/ping[^]*initialize \(id 0\) left unanswered/);
});
