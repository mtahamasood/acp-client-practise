// A raw ACP client: initialize, session/new, session/prompt, and whatever the agent asks in between.
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { connect, type Reply } from "./connection.ts";

/**
 * The agent's protocol messages are untrusted: what is printed from them holds no escape or control character.
 * Its stderr is not filtered: it is passed through as it is.
 */
function clean(text: unknown): string {
  return String(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g, "\ufffd");
}
const oneLine = (text: unknown) => clean(text).replace(/[\t\n]+/g, " ");

function readOptions(argv: string[]) {
  const split = argv.indexOf("--");
  const command = split < 0 ? [] : argv.slice(split + 1);
  const { values } = parseArgs({
    args: split < 0 ? argv : argv.slice(0, split),
    options: {
      prompt: { type: "string", default: "Hello, agent!" },
      permission: { type: "string", default: "reject" },
      cwd: { type: "string" },
      timeout: { type: "string", default: "60" },
    },
  });
  if (!command[0]) throw new Error("usage: node client/main.ts [options] -- <agent command...>");
  const { prompt, permission } = values;
  if (permission !== "allow" && permission !== "reject") throw new Error("--permission is allow or reject");
  const seconds = Number(values.timeout);
  if (!(seconds > 0 && seconds <= 2_000_000)) throw new Error("--timeout is a number of seconds above 0");
  const cwd = values.cwd === undefined ? undefined : resolve(values.cwd);
  if (cwd !== undefined && !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`--cwd is not a folder: ${cwd}`);
  }
  return { command, prompt, permission: permission as "allow" | "reject", cwd, seconds };
}

let atLineStart = true;
function print(text: string): void {
  if (!text) return;
  process.stdout.write(text);
  atLineStart = text.endsWith("\n");
}
const printLine = (text: string) => print(`${atLineStart ? "" : "\n"}${oneLine(text)}\n`);

/** session/update: the agent's running account of the turn. It gets no reply. */
function showUpdate(method: string, params: any): void {
  if (method !== "session/update") return;
  const update = params?.update;
  if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") {
    print(clean(update.content.text));
  } else if (update?.sessionUpdate === "tool_call") {
    printLine(`tool: ${update.title} (${update.status ?? "pending"})`);
  }
}

/** The one request this client serves. It never picks an "_always" option: that would outlast this run. */
function answer(method: string, params: any, permission: "allow" | "reject"): Reply {
  if (method !== "session/request_permission") {
    return { error: { code: -32601, message: `Method not found: ${method}` } };
  }
  const options: any[] = Array.isArray(params?.options) ? params.options : [];
  const choice = options.find((option) => option?.kind === `${permission}_once`);
  const title = params?.toolCall?.title ?? params?.toolCall?.toolCallId;
  printLine(`permission: ${title} -> ${choice ? choice.name : "cancelled"}`);
  const outcome = choice ? { outcome: "selected", optionId: choice.optionId } : { outcome: "cancelled" };
  return { result: { outcome } };
}

async function run({ command, prompt, permission, cwd, seconds }: ReturnType<typeof readOptions>) {
  let connection: ReturnType<typeof connect> | undefined;
  const stop = (reason: string) => connection?.fail(new Error(reason));
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(name, () => stop(`stopped by ${name}`));
  process.stdout.on("error", (error) => stop(`cannot write output: ${error.message}`));

  const temporary = cwd === undefined ? mkdtempSync(join(resolve(tmpdir()), "acp-client-")) : undefined;
  const timer = setTimeout(stop, seconds * 1000, `timeout after ${seconds} s`);
  try {
    connection = connect(command, {
      request: (method, params) => answer(method, params, permission),
      notification: showUpdate,
    });
    const hello: any = await connection.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "raw-client", version: "0.0.0" },
    });
    if (hello?.protocolVersion !== 1) {
      throw new Error(`agent wants protocol version ${hello?.protocolVersion}, this client speaks only 1`);
    }
    const session: any = await connection.request("session/new", { cwd: cwd ?? temporary, mcpServers: [] });
    if (typeof session?.sessionId !== "string") throw new Error("protocol error: session/new gave no sessionId");
    // Answered only when the whole turn is over; updates and permission requests arrive before that.
    const turn: any = await connection.request("session/prompt", {
      sessionId: session.sessionId,
      prompt: [{ type: "text", text: prompt }],
    });
    if (typeof turn?.stopReason !== "string") throw new Error("protocol error: session/prompt gave no stopReason");
    printLine(`stopReason: ${turn.stopReason}`);
  } finally {
    await connection?.close();
    clearTimeout(timer);
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}

let options;
try {
  options = readOptions(process.argv.slice(2));
} catch (error) {
  console.error(`client: ${oneLine((error as Error).message)}`);
  process.exitCode = 2;
}
if (options) {
  try {
    await run(options);
  } catch (error) {
    console.error(`client: ${oneLine((error as Error).message)}`);
    process.exitCode = 1;
  }
}
