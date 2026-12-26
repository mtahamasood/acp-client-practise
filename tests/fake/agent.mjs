// A fake agent for the tap tests, for what a shell command cannot do. The first argument picks the mode.
const [mode, argument] = process.argv.slice(2);
const { stdin, stdout, stderr } = process;

const modes = {
  // Writes `argument` numbered lines and ends, after saying on stderr that it has begun.
  flood: () => {
    stderr.write("flooding\n");
    for (let n = 0; n < Number(argument); n++) stdout.write(`${n} ${"x".repeat(1000)}\n`);
  },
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
