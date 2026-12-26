---
name: acp-handoff
description: acp-client-practise only (Agent Client Protocol lab). Prepare a safe break before /clear, exiting, a long pause, or launching 3+ agents or a long review. Checks agents, lab processes, git, submodule pins and phase records, then writes the resume pointer for /acp-pickup. Use it instead of the global /handoff in this repo when the user says handoff, wrap up, break, "safe to clear?" or "can I resume later?".
---

# acp-handoff: a safe break in acp-client-practise

State lives in two places only:

- **The current phase spec, `specs/NN-<name>.md`** (tracked, public): phase facts, in its *Result*.
- **Project memory `project-state.md`** (private): where work stopped and the next step. It is in
  the folder that `autoMemoryDirectory` in `.claude/settings.local.json` names. Overwrite it at
  every handoff and keep its line in `MEMORY.md`. Never put it in a tracked file: the repo is public.

Do the steps in order.

1. **Running work.** If a background agent, gate or recording is still running, the break is **not
   safe**. Name it, and wait for it or ask. *Exception:* when this handoff is only a checkpoint
   before launching agents, list what runs and go on. Stop only processes this session started, by
   PID or task id, then confirm with `ps -o pid,etime,args -p <pids>` that they are gone. A tap,
   client or agent left behind after a recording is a defect: record it.
2. **Git.** Run `git status -sb`, `git submodule status`, `git worktree list`, `git branch -vv` and
   `git log --oneline -5`.
   - Uncommitted or unpushed work: report it. Commit or push only what the owner has approved.
   - A submodule line starting with `+` or `-`: a pin moved or is missing. Pins move only in a
     phase of their own.
   - Worktrees with unmerged work: name them, never remove them.
3. **Nothing private in git.** Recordings hold prompts, file contents and home paths. Run
   `python3 tools/no_run_output.py` if it exists. Otherwise check `git diff --cached --name-only`
   and `git status --short` for anything from `runs/`. If something that looks like a key turns up,
   stop and tell the owner.
4. **Records.** The phase spec's *Status*, *Result* and *Accepted limits* match what happened, every
   choice made for the owner is in `specs/decisions.md` with its reason, and each `lesson-NN` tag
   the records claim exists. Fix only what is provably wrong, and say what you fixed.
5. **Pointer.** Overwrite `project-state.md` (frontmatter `type: project`) with these lines:
   - **Phase:** number, name and stage: `spec`, `build` (which step), `review`, `lesson walk`,
     `close` or `closed`; spec approved yes or no
   - **Done:** this session's work with SHAs; the last SHA where `scripts/gate.sh` passed
   - **Next:** the exact step, who does it, model and effort, fresh session or not
   - **Open:** owner decisions and pending approvals, or "none"
   - **Branches:** current, pushed yes or no, other live branches and worktrees
   - **Scope:** limits and freedoms the owner gave, each marked "standing" or "that session only"
   - **Published:** what was pushed or tagged, or "nothing"
   - **Usage:** 5h and 7d percentages and the snapshot's age (command in the global CLAUDE.md)
   - **Cost log:** keep the old lines and add one: date, phase, commits, agents, usage from and to
6. **Report in four lines:** safe to break (yes or no, and why); what to commit or push first;
   whether a full restart is needed (`.claude/agents/`, skills or settings changed: "exit and run
   `claude` again"); resume with `/acp-pickup` in a fresh session.
