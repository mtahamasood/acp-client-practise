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
const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"]);
setInterval(() => {}, 1000);
note(`pids ${process.pid} ${child.pid}`);
process.stdout.write('{"jsonrpc":"2.0","method":"ready"}\n');
