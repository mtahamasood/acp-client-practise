// A fake agent for the tap tests. The first argument picks what it does.
const [mode, argument] = process.argv.slice(2);
const { stdin, stdout, stderr } = process;

const modes = {
  // Sends every byte straight back.
  echo: () => stdin.pipe(stdout),
  // Writes to stderr, ending in a partial line.
  stderr: () => stderr.write("warn: one\nwarn: no newline"),
  // Writes `argument` numbered lines and ends, after saying on stderr that it has begun.
  flood: () => {
    stderr.write("flooding\n");
    for (let n = 0; n < Number(argument); n++) stdout.write(`${n} ${"x".repeat(1000)}\n`);
  },
  exit: () => (process.exitCode = Number(argument)),
  die: () => process.kill(process.pid, argument),
  // Says when its stdin closes.
  eof: () => stdin.resume().on("end", () => stdout.write("saw eof\n")),
  // Waits for a signal, names it, and exits 7.
  signal: () => {
    for (const name of ["SIGINT", "SIGTERM"]) {
      process.on(name, () => {
        stdout.write(`got ${name}\n`);
        process.exitCode = 7;
        stdin.destroy();
      });
    }
    stdin.resume();
    stdout.write("ready\n");
  },
  // Writes a line for each input chunk, and more once its stdin has closed.
  chatter: () => {
    stdout.on("error", () => {});
    stdin.on("data", () => stdout.write("reply\n"));
    stdin.on("end", () => {
      stderr.write("eof seen\n");
      stdout.write("after 1\nafter 2\n");
    });
  },
};

modes[mode]();
