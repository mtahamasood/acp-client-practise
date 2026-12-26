// An agent that will not leave: `node stubborn.ts <log> [exits-on-term]`. It also starts a child that stays.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const [log = "", mode] = process.argv.slice(2);
const note = (text: string) => appendFileSync(log, `${text}\n`);

process.stdin.resume().on("end", () => note("stdin closed"));
process.on("SIGTERM", () => {
  note("SIGTERM");
  if (mode === "exits-on-term") process.exit(0);
});
// The child notes a SIGTERM too: it gets one only if the signal is sent to the whole group.
const stay = `process.on('SIGTERM', () => require('node:fs').appendFileSync(process.argv[1], 'child got SIGTERM\\n'));
  setInterval(() => {}, 1000);
  process.stdout.write('ready');`;
const child = spawn(process.execPath, ["-e", stay, log]);
setInterval(() => {}, 1000);
// Ready only once the child handles SIGTERM, so that no signal can end it by being early.
child.stdout.once("data", () => {
  note(`pids ${process.pid} ${child.pid}`);
  process.stdout.write('{"jsonrpc":"2.0","method":"ready"}\n');
});
