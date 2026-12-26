---
name: acp-pickup
description: acp-client-practise only (Agent Client Protocol lab). Resume the lab in a fresh session. Reads the resume pointer and the current phase spec, checks git, pins and CI, runs the gate, gives a 5-line status, then continues unless a stop point applies. Use it instead of the global /pickup in this repo when the user says pick up, continue, where are we, or what's next.
---

# acp-pickup: resume acp-client-practise

1. **Read, in this order:** project memory `project-state.md` (in the folder that
   `autoMemoryDirectory` in `.claude/settings.local.json` names), then the current phase spec
   `specs/NN-<name>.md`. Read `specs/roadmap.md` only if the next step starts a phase. Read nothing
   else yet: keep the context small.
   - If the pointer disagrees with git or the spec, git and the spec win. Say so under **Open**.
   - If there is no pointer, rebuild the state from the specs and `git log`, and say it was missing.
2. **Check reality**, the independent parts in parallel:
   - `timeout 20 git fetch --quiet; git status -sb; git submodule status; git worktree list; git log --oneline -5`
   - `timeout 20 gh run list -L 3`
   - `timeout 300 scripts/gate.sh`, once it exists. If it fails because setup is missing, run
     `scripts/bootstrap.sh` once and try again.
3. **Reply with five lines:**
   - **Where:** phase and stage
   - **Last done:** with SHAs
   - **Tree:** branch, clean or dirty, unpushed commits, worktrees, gate and CI results
   - **Open:** blockers and owner decisions, or "none"
   - **Next:** the step, who does it, model and effort
4. **Stop after the five lines if one of these holds, and say which:**
   - *Next* builds a phase whose spec the owner has not approved.
   - *Next* pushes, tags or publishes something the owner has not approved.
   - *Next* installs the Claude adapter or runs a real agent (phase 6), or starts phase 7: both
     need the owner's go.
   - *Next* downloads something outside the repo's own environment, such as Python 3.14 for `acp-tck`.
   - *Next* needs a different model or effort from this session's.
   - The gate or CI is red on the branch *Next* builds on, and fixing it is not *Next*.
   - Usage is past the owner's stop line and *Next* launches agents.

   Otherwise start *Next*. A freedom marked "that session only" in **Scope** has expired.
