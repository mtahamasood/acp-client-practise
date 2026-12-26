"""Runs the commands in lessons/*.md and compares their output with what the lesson shows.

Copy this form (the `expected` block follows its `run` block, blank lines allowed between):

    ```sh run
    scripts/record.sh hello --permission allow
    ```

    ```text expected
    …
    stopReason: end_turn
    ```

- `sh run exit=1` expects that exit status; the default is 0.
- `sh norun` shows a command without running it. Every sh, bash, shell or console fence needs one.
- A `run` block without `expected` only has its exit status checked. Each lesson needs at least
  one block with `expected`.
- `expected` is the whole stdout (add `2>&1` to the command for stderr). `…` stands for any text
  within a line; a line holding only `…` stands for any number of lines. Use it for times, ids
  and temporary paths.

Commands run in bash from the repo root. In the check, `runs/` in a command means a temporary
folder (also given to scripts/record.sh), so the learner's own recordings are left alone.
"""

import os
import re
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIMIT_S = 90  # for all lessons together, inside the gate's own limit
FENCE = re.compile(r"(\s*)(`{3,}|~{3,})\s*(\S*)\s*(.*?)\s*$")
RUNS = re.compile(r"(?<![\w/.-])(?:\./)?runs/")


def parse(text: str) -> tuple[list[list], list[tuple[int, str]]]:
    """Blocks as [line, script, exit status, expected or None], and what is wrong."""
    lines = iter(enumerate(text.split("\n"), 1))
    blocks, problems, waiting = [], [], False
    for number, line in lines:
        opener = FENCE.match(line)
        if not opener:
            waiting = waiting and not line.strip()
            continue
        indent, fence, language, info = opener.groups()
        body = []
        for _, part in lines:
            if part.strip().startswith(fence) and not part.strip().strip(fence[0]):
                break
            body.append(part.removeprefix(indent))
        else:
            problems.append((number, "the code fence is not closed"))
        run = re.fullmatch(r"run(?: exit=(\d+))?", info)
        if info == "expected":
            if not waiting:
                problems.append((number, "`expected` must follow a `run` block"))
            elif not "".join(body).replace("…", "").strip():
                problems.append((number, "this `expected` checks nothing"))
            else:
                blocks[-1][3] = body
        elif run and language == "sh":
            blocks.append([number, "\n".join(body), int(run[1] or 0), None])
        elif info != "norun" and (language in ("sh", "bash", "shell", "console") or run):
            problems.append((number, "write `sh run`, `sh run exit=N` or `sh norun`"))
        waiting = bool(run) and language == "sh"
    if all(block[3] is None for block in blocks):
        problems.append((1, "no checked command: no `sh run` block with an `expected` block"))
    return blocks, problems


def matches(expected: list[str], actual: str) -> bool:
    pattern = "".join(
        r"(?:.*\n)*" if line.strip() == "…" else ".*".join(map(re.escape, line.rstrip().split("…"))) + "\n"
        for line in expected
    )
    text = "".join(f"{line.rstrip()}\n" for line in actual.rstrip("\n").split("\n")) if actual else ""
    return re.fullmatch(pattern, text) is not None


def stop(*_) -> None:
    sys.exit("lessons: stopped")  # leaves through `finally`, which stops the running block


def run(script: str, root: Path, runs: str) -> tuple[int, str, str]:
    """Exit status, stdout and stderr; no process of the block is left."""
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        process = subprocess.Popen(
            ["bash", "-eo", "pipefail", "-c", RUNS.sub(lambda _: f"{runs}/", script)],
            cwd=root, env={**os.environ, "LAB_RUNS_DIR": runs},
            stdin=subprocess.DEVNULL, stdout=out, stderr=err, start_new_session=True,
        )
        try:
            code = process.wait()
        finally:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
        out.seek(0)
        err.seek(0)
        texts = [f.read().decode(errors="replace").replace(runs, "runs") for f in (out, err)]
    return code, *texts


def check(root: Path, limit_s: int = LIMIT_S) -> list[str]:
    signal.signal(signal.SIGALRM, stop)
    signal.alarm(limit_s)
    problems = []
    for path in sorted(root.glob("lessons/*.md")):
        name = path.relative_to(root)
        blocks, wrong = parse(path.read_text(encoding="utf-8"))
        problems += [f"{name}:{line}: {what}" for line, what in wrong]
        if wrong:
            continue
        with tempfile.TemporaryDirectory() as runs:
            for line, script, status, expected in blocks:
                code, out, err = run(script, root, runs)
                if code != status:
                    what = f"exit status {code}, expected {status}"
                elif expected is not None and not matches(expected, out):
                    what = "the output differs\n--- expected\n" + "\n".join(expected)
                else:
                    continue
                problems.append(f"{name}:{line}: {what}\n--- stdout\n{out}--- stderr\n{err}")
                break  # later blocks depend on this one
    signal.alarm(0)
    return problems


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)  # sent by the gate's timeout
    wrong = check(ROOT)
    count = len(list(ROOT.glob("lessons/*.md")))
    print("\n".join(wrong) if wrong else f"{count} lessons pass" if count else "no lessons yet")
    sys.exit(bool(wrong))
