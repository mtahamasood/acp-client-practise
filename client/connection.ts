// The stdio transport by hand: one JSON-RPC message per line, replies matched by id.
import { spawn } from "node:child_process";

export type Id = number | string | null;
export type Reply = { result: unknown } | { error: { code: number; message: string } };

export interface Handlers {
  /** A request from the agent. What it returns is sent back under the agent's id. */
  request(method: string, params: unknown): Reply;
  notification(method: string, params: unknown): void;
}

/** Cuts a byte stream at newlines. Bytes, not strings, so a character split over two chunks stays whole. */
export function lineSplitter(onLine: (line: Buffer) => void): (chunk: Buffer) => void {
  let rest = Buffer.alloc(0);
  return (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
      const line = rest.subarray(0, end);
      rest = rest.subarray(end + 1);
      onLine(line);
    }
  };
}

/** Starts the agent. `delays` is how long it gets to leave before SIGTERM, then before SIGKILL. */
export function connect(command: string[], handlers: Handlers, delays = { termMs: 5000, killMs: 2000 }) {
  const [file = "", ...args] = command;
  // Its own process group, so that SIGKILL reaches the agent's children too (it may be a wrapper).
  // SIGTERM goes to the agent alone: a wrapper such as the tap passes it on, and it must arrive once.
  const child = spawn(file, args, { stdio: ["pipe", "pipe", "inherit"], detached: true });
  const pending = new Map<Id, { method: string; resolve(value: unknown): void; reject(error: Error): void }>();
  let nextId = 0;
  let broken: Error | undefined;

  /** The first fatal error wins: it ends every open request, and every later one. */
  function fail(error: Error): void {
    broken ??= error;
    for (const call of pending.values()) call.reject(broken);
    pending.clear();
  }

  function send(message: object): void {
    if (child.stdin.writable) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }

  function receive(line: Buffer): void {
    let message;
    try {
      message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(line));
    } catch {
      throw new Error(`protocol error: agent sent a line that is not JSON: ${line.toString().slice(0, 80)}`);
    }
    if (message?.jsonrpc !== "2.0") throw new Error("protocol error: not a JSON-RPC 2.0 message");

    if (typeof message.method === "string") {
      // Ids are per direction: the agent's id 0 has nothing to do with our id 0. Echo it unchanged.
      if ("id" in message) send({ id: message.id, ...handlers.request(message.method, message.params) });
      else handlers.notification(message.method, message.params);
      return;
    }

    const call = pending.get(message.id);
    if (message.error) {
      const text = `error ${message.error.code}: ${message.error.message}`;
      // An id of null means the agent could not even read what we sent.
      if (!call) throw new Error(`agent reported ${text}`);
      pending.delete(message.id);
      call.reject(new Error(`agent answered ${call.method} with ${text}`));
    } else {
      if (!call || !("result" in message)) throw new Error("protocol error: a reply that matches no open request");
      pending.delete(message.id);
      call.resolve(message.result);
    }
  }

  const split = lineSplitter((line) => {
    if (broken) return;
    try {
      receive(line);
    } catch (error) {
      fail(error as Error);
    }
  });
  // Keep reading even after a failure: an agent blocked on a full pipe cannot exit.
  child.stdout.on("data", split);
  child.stdin.on("error", () => {}); // a dead agent is reported by "close"

  function killGroup(): void {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    } catch {
      // the whole group is gone already
    }
  }

  const exited = new Promise<void>((resolve) => child.on("exit", () => resolve()));
  child.on("exit", killGroup); // nothing the agent started may outlive it
  child.on("error", (error) => fail(new Error(`cannot start the agent: ${error.message}`)));
  // "close" comes after the last of stdout has been read, so a final reply is not lost.
  child.on("close", (code, killed) => fail(new Error(`agent exited (${killed ?? `code ${code}`}) before replying`)));

  return {
    fail,

    request(method: string, params: object): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if (broken) return reject(broken);
        const id = nextId++;
        pending.set(id, { method, resolve, reject });
        send({ id, method, params });
      });
    },

    /** Closing stdin is how a stdio agent is told to leave. Signals are only for one that stays. */
    async close(): Promise<void> {
      fail(new Error("connection closed"));
      if (child.pid === undefined) return; // it never started
      child.stdin.end();
      const term = setTimeout(() => child.kill("SIGTERM"), delays.termMs);
      const kill = setTimeout(killGroup, delays.termMs + delays.killMs);
      await exited;
      clearTimeout(term);
      clearTimeout(kill);
      child.stdout.destroy();
    },
  };
}
