// A scripted agent: `node agent.ts <scenario>`. It logs what it receives to stderr as "got <line>".
import { createInterface } from "node:readline";

const scenario = process.argv[2];
const send = (message: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const update = (body: object) => send({ method: "session/update", params: { sessionId: "s", update: body } });
const say = (text: string) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

let promptId: unknown;
let waiting = 0;

function ask(id: number | string, method: string, kinds: string[] = []): void {
  waiting++;
  const options = kinds.map((kind) => ({ kind, name: `name of ${kind}`, optionId: `id-${kind}` }));
  send({ id, method, params: { sessionId: "s", toolCall: { toolCallId: "c", title: "Edit\u001b[2J file" }, options } });
}

function turn(): void {
  if (scenario === "die") process.exit(3);
  if (scenario === "hang") return;
  if (scenario === "garbage") return void process.stdout.write("starting up...\n");
  if (scenario === "stray") return void send({ id: 99, result: {} });
  if (scenario === "error") return void send({ id: promptId, error: { code: -32000, message: "no\nluck\u001b[31m" } });
  say("h\u00e9llo \u001b[31mred\u0007\r\u009b\nbye");
  update({ sessionUpdate: "tool_call", toolCallId: "c", title: "Read\nfile\u001b]0;x", status: "pending" });
  send({ method: "_unknown/notification", params: {} });
  if (scenario === "permission") {
    // The same id the client used for initialize, then a string id: both directions count separately.
    ask(0, "session/request_permission", ["allow_always", "allow_once", "reject_always", "reject_once"]);
    ask("7", "session/request_permission", ["allow_always", "reject_always"]);
    ask(promptId as number, "fs/read_text_file");
  }
  if (!waiting) send({ id: promptId, result: { stopReason: "end_turn" } });
}

process.stderr.write(`pid ${process.pid}\n`);
createInterface({ input: process.stdin })
  .on("line", (line) => {
    process.stderr.write(`got ${line}\n`);
    const { id, method } = JSON.parse(line);
    if (method === "initialize") send({ id, result: { protocolVersion: scenario === "version" ? 2 : 1 } });
    else if (method === "session/new") send({ id, result: { sessionId: "s" } });
    else if (method === "session/prompt") {
      promptId = id;
      turn();
    } else if (--waiting === 0) send({ id: promptId, result: { stopReason: "end_turn" } });
  })
  .on("close", () => process.stderr.write("stdin closed\n"));
process.on("SIGTERM", () => {
  process.stderr.write("got SIGTERM\n");
  process.exit(0);
});
