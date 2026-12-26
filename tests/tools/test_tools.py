import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import citations
import lessons
import no_run_output

# Built at run time, so that this file holds no home path and no citation.
HOME = "/".join(["", "home", "someone", "x"])
ENV = {
    **{k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
    **{f"GIT_{who}_{what}": "t@t" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")},
}


class Temp(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def git(self, *args, at="."):
        subprocess.run(["git", "-C", str(self.root / at), *args], env=ENV, check=True, capture_output=True)


class NoRunOutput(Temp):
    def test_recordings_and_home_paths(self):
        self.git("init", "-q")
        self.write(".gitignore", "runs/\n")
        self.write("runs/mine.jsonl", "ignored")
        self.write("tests/fixtures/ok.jsonl", "/sandbox/project\n")
        self.write("vendor/x/y.txt", HOME)
        self.assertEqual(no_run_output.problems(self.root), [])
        self.write("trace.jsonl", "{}")
        self.write("staged.txt", f"a\ncwd={HOME}\n")
        self.git("add", "staged.txt")
        self.write("staged.txt", "clean in the work tree\n")
        self.git("add", "-f", "runs/mine.jsonl")
        found = no_run_output.problems(self.root)
        self.assertEqual([p.split(": ")[0] for p in found], ["runs/mine.jsonl", "staged.txt:2", "trace.jsonl"])


class Citations(Temp):
    def test_quote_lines_and_pin(self):
        self.git("init", "-q")
        self.git("init", "-q", "vendor/up")
        self.write("vendor/up/a.md", 'one\nsay "hi"\nnow\n')
        self.git("add", ".", at="vendor/up")
        self.git("commit", "-qm", "a", at="vendor/up")
        self.git("add", "vendor/up")
        self.git("commit", "-qm", "pin")
        cite = "`vendor/up/a.md:{}` \"{}\""
        self.write("README.md", cite.format("2-3", 'say \\"hi\\"\nnow'))
        self.write("a.ts", "// " + cite.format(1, "one"))
        self.assertEqual(citations.check(self.root), (2, []))
        self.write("a.ts", "// " + cite.format(3, "one"))
        self.assertIn("not at those lines", citations.check(self.root)[1][0])
        self.git("commit", "-qm", "moved", "--allow-empty", at="vendor/up")
        self.assertIn("not at the pinned commit", citations.check(self.root)[1][0])


class Lessons(Temp):
    def lesson(self, script, expected="a…\n…\nz", info="run"):
        self.write("lessons/01.md", f"```sh {info}\n{script}\n```\n\n```text expected\n{expected}\n```\n")
        return lessons.check(self.root, limit_s=5)

    def test_outcomes(self):
        self.assertEqual(lessons.check(self.root), [])
        self.assertEqual(self.lesson("echo a1; echo mid; echo z"), [])
        self.assertIn("output differs", self.lesson("echo a1; echo y")[0])
        self.assertIn("exit status 3", self.lesson("exit 3")[0])
        self.assertEqual(self.lesson("echo z; exit 3", "z", "run exit=3"), [])
        self.assertIn("checks nothing", self.lesson("echo", "…")[0])
        self.write("lessons/01.md", "```sh\necho\n```\n")
        self.assertEqual(len(lessons.check(self.root)), 2)

    def test_runs_folder_is_temporary(self):
        script = 'echo x > runs/t; echo runs/t; cat "$LAB_RUNS_DIR/t"'
        self.assertEqual(self.lesson(script, "runs/t\nx"), [])
        self.assertFalse((self.root / "runs").exists())

    def test_timeout(self):
        self.write("lessons/01.md", "```sh run\nsleep 60\n```\n\n```text expected\nz\n```\n")
        self.assertIn("ran longer", lessons.check(self.root, limit_s=0.2)[0])


if __name__ == "__main__":
    unittest.main()
