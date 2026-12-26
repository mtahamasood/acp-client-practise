# acp-client-practise

A public, hands-on lab for the Agent Client Protocol (ACP). The learner predicts, records, reads and explains
every message between an ACP client and an agent. Claude writes all the code.

Read first: `specs/mission.md` (why, decisions, non-goals), `specs/roadmap.md` (phases), the current phase spec
`specs/NN-<name>.md`, and `specs/decisions.md`. Resume with `/acp-pickup`; take a break with `/acp-handoff`.

## Layout

| Path | What is there |
| --- | --- |
| `tap/` | Sits between client and agent, records the traffic, shows and checks it |
| `client/` | Raw ACP client, no ACP library |
| `agent/` | Raw scripted agent (from phase 2) |
| `tests/`, `tools/` | `node:test` tests; repo checks |
| `lessons/` | One lesson per phase |
| `specs/` | Mission, roadmap, decisions, one short spec per phase |
| `scripts/` | Bootstrap, gate, record |
| `vendor/` | Pinned spec and TypeScript SDK (submodules). Never edit |
| `.build/`, `runs/` | Built example agent and recordings. Never committed |

Some of these appear only as phase 1 is built.

## Commands

- `scripts/bootstrap.sh`: prepare a clone (Node 24 or newer, npm, python3, git). Safe to run again.
- `scripts/gate.sh`: every check; CI runs the same script. (Added later in phase 1.)
- `npm test`: unit tests. `npm run typecheck`: types.

## Code rules

- TypeScript run directly by Node: erasable syntax only, import with the `.ts` extension, `strict`.
- Tests never depend on timing.
- No absolute or home paths and no personal details in committed files. Code finds the repo from its own
  file location.
- Never commit recordings or other run output.
- Plain, short English.

## Process rules

- **One short spec per phase** (`specs/NN-<name>.md`, about 100 lines: goal, scope, checks, result). The owner
  approves each in chat; phase 1's scope was approved with the plan.
- **Size cap:** about 1,500 lines of code, tests and tools per phase. At the cap, cut scope and say so.
- **To close:** gate green locally and in CI, one review by a different model, one lesson walk by a fresh agent,
  tag `lesson-NN`. Blockers and majors get fixed; the rest is one line each under *Accepted limits*.
- **The owner's part:** they do the lesson when they like; it doesn't block the next phase. Notes on what
  confused them become fixes.
- **Pins move only in a phase of their own.** Check upstream at each close.

## Stop and ask

- Before the first push to the public repo.
- Before fetching Python 3.14 for `acp-tck` (phase 4).
- Phase 6: it runs only when the owner starts it, and needs an OK to install the adapter and use their Claude plan.
  Never run it in the gate or CI.
- Phase 7: needs the owner's go/no-go.
