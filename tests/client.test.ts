import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { connect, lineSplitter } from "../client/connection.ts";

const main = join(import.meta.dirname, "../client/main.ts");
const fake = (name: string) => join(import.meta.dirname, "fake-agents", name);
const scratch = mkdtempSync(join(tmpdir(), "client-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** True while the process runs; a zombie waiting to be reaped counts as gone. */
function alive(pid: number): boolean {
  try {
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
}

/** Runs the client. Its temporary folder goes in a private TMPDIR, checked to be empty afterwards. */
async function client(args: string[], signal?: NodeJS.Signals) {
  const temp = mkdtempSync(join(scratch, "tmp-"));
  const child = spawn(process.execPath, [main, ...args], { env: { ...process.env, TMPDIR: temp } });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    if (signal && stderr.includes('"session/prompt"')) {
      child.kill(signal);
      signal = undefined;
    }
  });
  const code = await new Promise((done) => child.on("close", done));
  assert.deepEqual(readdirSync(temp), [], "temporary folder left behind");
  const pid = /^pid (\d+)/m.exec(stderr)?.[1];
  if (pid) assert.equal(alive(Number(pid)), false, "agent left running");
  const got = [...stderr.matchAll(/^got (\{.*)$/gm)].map((match) => JSON.parse(match[1]!));
  const errors = stderr.split("\n").filter((line) => line.startsWith("client: "));
  return { code, stdout, stderr, got, errors };
}
const agent = (scenario: string, ...options: string[]) =>
  [...options, "--", process.execPath, fake("agent.ts"), scenario];

describe("client", { concurrency: 4, timeout: 30_000 }, () => {
  test("lines are whole however the bytes are cut", () => {
    const lines: string[] = [];
    const split = lineSplitter((line) => lines.push(line.toString()));
    for (const byte of Buffer.from("é€😀\nsecond\n\nunfinished")) split(Buffer.from([byte]));
    split(Buffer.from("\na\nb\n"));
    assert.deepEqual(lines, ["é€😀", "second", "", "unfinished", "a", "b"]);
  });

  test("a turn: three requests in order, output without control characters", async () => {
    const run = await client(agent("ok", "--prompt", "hi"));
    assert.equal(run.code, 0, run.stderr);
    assert.deepEqual(run.got.map((m) => m.method), ["initialize", "session/new", "session/prompt"]);
    assert.deepEqual(run.got[2].params.prompt, [{ type: "text", text: "hi" }]);
    assert.equal(
      run.stdout,
      "héllo \ufffd[31mred\ufffd\ufffd\ufffd\nbye\ntool: Read file\ufffd]0;x (pending)\nstopReason: end_turn\n",
    );
    assert.match(run.stderr, /stdin closed/);
  });

  for (const mode of ["allow", "reject"]) {
    test(`permission ${mode}: once only, ids echoed, unknown request refused`, async () => {
      const run = await client(agent("permission", "--permission", mode));
      assert.equal(run.code, 0, run.stderr);
      const [chosen, always, unknown] = run.got.slice(3);
      assert.deepEqual(chosen, {
        jsonrpc: "2.0",
        id: 0,
        result: { outcome: { outcome: "selected", optionId: `id-${mode}_once` } },
      });
      assert.deepEqual([always.id, always.result], ["7", { outcome: { outcome: "cancelled" } }]);
      assert.deepEqual([unknown.id, unknown.error.code], [2, -32601]);
      assert.match(run.stdout, new RegExp(`permission: Edit\ufffd\\[2J file -> name of ${mode}_once\n`));
    });
  }

  for (const [scenario, message] of [
    ["version", /protocol version 2/],
    ["error", /session\/prompt with error -32000: no luck\ufffd\[31m$/],
    ["die", /agent exited \(code 3\)/],
    ["garbage", /not JSON: starting up/],
    ["stray", /matches no open request/],
  ] as const) {
    test(`${scenario}: exit 1 with one line`, async () => {
      const run = await client(agent(scenario));
      assert.equal(run.code, 1);
      assert.equal(run.errors.length, 1, run.stderr);
      assert.match(run.errors[0]!, message);
    });
  }

  test("timeout: exit 1, stdin closed and no signal", async () => {
    const run = await client(agent("hang", "--timeout", "1"));
    assert.equal(run.code, 1);
    assert.deepEqual(run.errors, ["client: timeout after 1 s"]);
    assert.match(run.stderr, /stdin closed/);
    assert.doesNotMatch(run.stderr, /SIGTERM/);
  });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    test(`${signal}: the same shutdown`, async () => {
      const run = await client(agent("hang"), signal);
      assert.equal(run.code, 1);
      assert.deepEqual(run.errors, [`client: stopped by ${signal}`]);
      assert.match(run.stderr, /stdin closed/);
      assert.doesNotMatch(run.stderr, /got SIGTERM/);
    });
  }

  test("a missing agent command", async () => {
    const run = await client(["--", join(scratch, "no-such-agent")]);
    assert.equal(run.code, 1);
    assert.equal(run.stderr.trim().split("\n").length, 1);
    assert.match(run.stderr, /cannot start the agent/);
  });

  test("--cwd is sent absolute and kept", async () => {
    const folder = mkdtempSync(join(scratch, "cwd-"));
    const run = await client(agent("ok", "--cwd", relative(process.cwd(), folder)));
    assert.equal(run.got[1].params.cwd, folder);
    assert.deepEqual(readdirSync(folder), []);
  });

  test("wrong usage exits 2 with one line", async () => {
    const bad = [[], agent("ok", "--cwd", join(scratch, "absent")), agent("ok", "--permission", "always")];
    for (const args of [...bad, agent("ok", "--timeout", "0"), agent("ok", "--nope")]) {
      const run = await client(args);
      assert.equal(run.code, 2, args.join(" "));
      assert.equal(run.stderr.trim().split("\n").length, 1, run.stderr);
    }
  });

  const tap = join(import.meta.dirname, "../tap/main.ts");
  for (const [name, mode, wrapper] of [
    ["an agent that exits-on-term", "exits-on-term", []],
    ["an agent that stays", "stays", []],
    // The tap passes SIGTERM on, so one sent to the whole group would reach the agent twice.
    ["an agent behind the tap", "stays", [process.execPath, tap, "--trace", join(scratch, "tap.jsonl"), "--"]],
  ] as const) {
    test(`${name}: stdin, then one SIGTERM, and its child goes too`, { timeout: 10_000 }, async (t) => {
      const log = join(scratch, `${mode}-${wrapper.length}.log`);
      let ready = () => {};
      const started = new Promise<void>((done) => (ready = done));
      const connection = connect(
        [...wrapper, process.execPath, fake("stubborn.ts"), log, mode],
        { request: () => ({ result: null }), notification: () => ready() },
        { termMs: 500, killMs: 1000 },
      );
      await started;
      t.after(() => {
        // Should the client fail to, do not leave these behind.
        for (const pid of readFileSync(log, "utf8").split("\n")[0]!.split(" ").slice(1).map(Number)) {
          if (alive(pid)) process.kill(pid, "SIGKILL");
        }
      });
      await connection.close();
      const [pids, ...events] = readFileSync(log, "utf8").trim().split("\n");
      assert.deepEqual(events, ["stdin closed", "SIGTERM"]);
      for (const pid of pids!.split(" ").slice(1)) {
        // Bounded by the test's timeout: the sweep's SIGKILL takes a moment to reap.
        while (alive(Number(pid))) await sleep(10, undefined, { signal: t.signal });
      }
    });
  }
});
