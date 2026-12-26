"""Checks that quoted text is at the cited lines of the pinned checkouts under vendor/.

A citation is a backticked path with a line or a line range, then the quote (\" for a quote mark):

    `vendor/spec/README.md:1` "Agent Client Protocol"
    `vendor/typescript-sdk/src/examples/agent.ts:10-14` "a quote that may wrap"

Read: README.md and lessons/**/*.md, not their code blocks. Any other vendor/ path there that names
a file or a line is a fault; a folder such as `vendor/spec` is not. Each cited submodule must be at
the commit this repo records. Spacing is ignored.
"""

import re
import subprocess
import sys
from pathlib import Path

from lessons import FENCE

ROOT = Path(__file__).resolve().parents[1]
CITATION = re.compile(r'`(vendor/[^`\s:]+):(\d+)(?:-(\d+))?`(?:\s*"((?:\\.|[^"\\])*)")?')
VENDOR = re.compile(r"""vendor/[^\s`"'()\[\]<>|*]+""")


def git(repo: Path, *args: str) -> str | None:
    done = subprocess.run(["git", "-C", str(repo), *args], capture_output=True)
    return done.stdout.decode(errors="replace") if done.returncode == 0 else None


def prose(path: Path) -> tuple[str, bool]:
    """The text outside code blocks, each line at its number; and whether a block is left open."""
    lines, fence = [], None
    for line in path.read_text(errors="replace").split("\n"):
        bare = line.strip()
        if fence:
            if bare.startswith(fence) and not bare.strip(fence[0]):
                fence = None
            lines.append("")
        elif opener := FENCE.match(line):
            fence = opener[2]
            lines.append("")
        else:
            lines.append(line.lstrip("> "))
    return "\n".join(lines), fence is not None


def wrong_with(root: Path, pinned: set[str], file: str, first: int, last: int, quote: str | None) -> str | None:
    words = " ".join((quote or "").replace('\\"', '"').split())
    if not words:
        return "no quoted text after it"
    _, name, *rest = file.split("/")
    sub = f"vendor/{name}"
    if sub not in pinned:
        return f"{sub} is not a submodule at its pinned commit; run scripts/bootstrap.sh"
    source = git(root / sub, "show", f"HEAD:{'/'.join(rest)}")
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
    # A leading space marks a submodule that is checked out at its recorded commit.
    status = git(root, "submodule", "status") or ""
    pinned = {line.split()[1] for line in status.splitlines() if line.startswith(" ")}
    count, problems = 0, []
    for path in [root / "README.md", *sorted(root.glob("lessons/**/*.md"))]:
        if not path.is_file():
            continue
        name = path.relative_to(root)
        text, unclosed = prose(path)
        if unclosed:
            problems.append(f"{name}: a code fence is not closed")
        spans = []
        for found in CITATION.finditer(text):
            count += 1
            spans.append(found.span())
            file, first, last, quote = found.groups()
            wrong = wrong_with(root, pinned, file, int(first), int(last or first), quote)
            if wrong:
                line = text.count("\n", 0, found.start()) + 1
                problems.append(f"{name}:{line}: {file}:{first}: {wrong}")
        for found in VENDOR.finditer(text):
            if any(start <= found.start() < end for start, end in spans):
                continue
            target = found[0].rstrip(".,;:!?…")
            if "." in target.rsplit("/", 1)[-1] or re.search(r":\d|#L", target):
                line = text.count("\n", 0, found.start()) + 1
                problems.append(f'{name}:{line}: {target}: not a citation; write `path:line` "quote"')
    return count, problems


if __name__ == "__main__":
    total, wrong = check(ROOT)
    print("\n".join(wrong) if wrong else f"{total} citations resolve")
    sys.exit(bool(wrong))
