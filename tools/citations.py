"""Checks that quoted text is at the cited lines of the pinned checkouts under vendor/.

A citation is a backticked path with a line or a line range, then the quote (\" for a quote mark):

    `vendor/spec/README.md:1` "Agent Client Protocol"
    `vendor/typescript-sdk/src/examples/agent.ts:10-14` "a quote that may wrap"

Read: README.md, lessons/**/*.md (not their code blocks) and the comments of .ts, .py, .sh and
.yml files. Each cited submodule must be at the commit this repo records. Spacing is ignored.
"""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CITATION = re.compile(r'`(vendor/[^`\s:]+):(\d+)(?:-(\d+))?`(?:\s*"((?:\\.|[^"\\])*)")?')
COMMENT = re.compile(r"(?:^\s*(?://+|/\*+|\*|#+)|\s(?://|#)(?=\s))(.*)")
FENCE = re.compile(r"\s*(```|~~~)")


def git(repo: Path, *args: str) -> str | None:
    done = subprocess.run(["git", "-C", str(repo), *args], capture_output=True)
    return done.stdout.decode(errors="replace") if done.returncode == 0 else None


def prose(path: Path) -> str:
    """The text that may cite, with every line kept at its number."""
    lines, fenced = [], False
    for line in path.read_text(errors="replace").split("\n"):
        if path.suffix == ".md":
            fence = bool(FENCE.match(line))
            fenced ^= fence
            lines.append("" if fence or fenced else line.lstrip("> "))
        else:
            comment = COMMENT.search(line)
            lines.append(comment[1].strip() if comment else "")
    return "\n".join(lines)


def wrong_with(root: Path, file: str, first: int, last: int, quote: str | None) -> str | None:
    words = " ".join((quote or "").replace('\\"', '"').split())
    if not words:
        return "no quoted text after it"
    _, name, *rest = file.split("/")
    sub = f"vendor/{name}"
    pin = (git(root, "ls-tree", "HEAD", sub) or "").split()
    if len(pin) < 3 or pin[0] != "160000":
        return f"{sub} is not a submodule recorded in git"
    # Without its own .git, git would answer for this repository instead.
    if not (root / sub / ".git").exists():
        return f"{sub} is not checked out; run scripts/bootstrap.sh"
    if (git(root / sub, "rev-parse", "HEAD") or "").strip() != pin[2]:
        return f"{sub} is not at the pinned commit {pin[2][:12]}; run scripts/bootstrap.sh"
    source = git(root / sub, "show", f"{pin[2]}:{'/'.join(rest)}")
    if source is None:
        return "no such file at the pinned commit"
    lines = source.split("\n")
    if not 1 <= first <= last <= len(lines):
        return "no such lines"
    if words not in " ".join(" ".join(lines[first - 1 : last]).split()):
        return "the quote is not at those lines"
    return None


def check(root: Path) -> tuple[int, list[str]]:
    """How many citations there are, and what is wrong."""
    listed = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard") or ""
    count, problems = 0, []
    for name in listed.split("\0"):
        cites = name == "README.md" or (name.startswith("lessons/") and name.endswith(".md"))
        code = name.endswith((".ts", ".py", ".sh", ".yml")) and not name.startswith("vendor/")
        if not (cites or code) or not (root / name).is_file():
            continue
        text = prose(root / name)
        for found in CITATION.finditer(text):
            count += 1
            file, first, last, quote = found.groups()
            wrong = wrong_with(root, file, int(first), int(last or first), quote)
            if wrong:
                line = text.count("\n", 0, found.start()) + 1
                problems.append(f"{name}:{line}: {file}:{first}: {wrong}")
    return count, problems


if __name__ == "__main__":
    total, wrong = check(ROOT)
    print("\n".join(wrong) if wrong else f"{total} citations resolve")
    sys.exit(bool(wrong))
