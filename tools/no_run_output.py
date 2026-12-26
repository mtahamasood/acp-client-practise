"""Fails if a recording or a home-directory path is in git, or is new and not ignored.

A recording is anything in runs/ or .build/, a .jsonl outside tests/fixtures/, or any file outside
tests/ with a line of a trace in it. Both the staged
content and the work tree are read; vendor/ is skipped. Commits are not walked one by one.
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# Also after an option (-I/…), under WSL's /mnt/<drive>, and as a Windows path.
HOME_PATH = (r"(^|[^A-Za-z0-9_.-])(-[A-Za-z]+)?"
             r"(/(home|Users|mnt/[a-z]/Users)/[A-Za-z0-9_]|/root/[A-Za-z0-9_.]|[A-Za-z]:\\+Users\\+[A-Za-z0-9_])")
TRACE_LINE = r'^[[:space:]]*\[?\{("(seq|t_ms)":[0-9.]+,)*"dir":"(c2a|a2c)"'


def problems(root: Path) -> list[str]:
    def git(*args: str, ok: tuple[int, ...] = (0,)) -> list[str]:
        done = subprocess.run(["git", "-C", str(root), *args], capture_output=True)
        if done.returncode not in ok:
            raise SystemExit(f"no-run-output: {done.stderr.decode(errors='replace').strip()}")
        return done.stdout.decode(errors="replace").split("\0")

    found = set()
    for path in git("ls-files", "-z", "--cached", "--others", "--exclude-standard")[:-1]:
        recording = path.endswith(".jsonl") and not path.startswith("tests/fixtures/")
        if path.startswith(("runs/", ".build/")) or recording:
            found.add(f"{path}: a recording or build output")
    checks = ((HOME_PATH, "a home-directory path", "vendor"), (TRACE_LINE, "a line of a recording", "tests"))
    for pattern, what, skipped in checks:
        for where in ("--cached", "--untracked"):  # the index, then the work tree with new files
            # With -z a match reads "path NUL line NUL text"; git grep exits 1 for no match.
            out = "\0".join(git("grep", where, "-I", "-n", "-z", "-E", pattern, "--",
                                ".", ":(exclude)vendor", f":(exclude){skipped}", ok=(0, 1)))
            for match in out.split("\n")[:-1]:
                path, line, _ = match.split("\0", 2)
                found.add(f"{path}:{line}: {what}")  # never repeat the match itself
    return sorted(found)


if __name__ == "__main__":
    wrong = problems(ROOT)
    print("\n".join(wrong) if wrong else "no run output")
    sys.exit(bool(wrong))
