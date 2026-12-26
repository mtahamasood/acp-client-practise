"""Fails if a recording or a home-directory path is in git, or is new and not ignored.

A recording is anything in runs/ or .build/, or a .jsonl outside tests/fixtures/. Both the staged
content and the work tree are read; vendor/ is skipped. Commits are not walked one by one.
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME_PATH = r"(^|[^A-Za-z0-9_.-])/(home|Users)/[A-Za-z0-9_][A-Za-z0-9_.-]*"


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
    for where in ("--cached", "--untracked"):  # the index, then the work tree with new files
        # With -z a match reads "path NUL line NUL text"; git grep exits 1 for no match.
        out = "\0".join(git("grep", where, "-I", "-n", "-z", "-E", HOME_PATH, "--",
                            ".", ":(exclude)vendor", ok=(0, 1)))
        for match in out.split("\n")[:-1]:
            path, line, _ = match.split("\0", 2)
            found.add(f"{path}:{line}: a home-directory path")  # never repeat the path itself
    return sorted(found)


if __name__ == "__main__":
    wrong = problems(ROOT)
    print("\n".join(wrong) if wrong else "no run output")
    sys.exit(bool(wrong))
