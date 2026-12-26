# Decisions

One line per choice, with its reason. **Owner** rows were decided by the owner; **Claude** rows are
low-risk choices made for the owner, who can overrule any of them.

| Date | By | Decision | Why |
| --- | --- | --- | --- |
| 2026-12-27 | Owner | TypeScript for the lab | The reference SDK and the Claude adapter are TypeScript, so one language covers running and reading |
| 2026-12-27 | Owner | Claude writes all the code; the owner predicts, runs, experiments and reads | Owner's choice. The lab therefore makes no claim about what the owner has learned |
| 2026-12-27 | Owner | Claude Code is connected late, in phase 6 only | Owner's choice |
| 2026-12-27 | Owner | The seven-phase plan is approved, and with it the scope of phase 1 | Approved in chat |
| 2026-12-27 | Claude | Spec pin `5ae7a2a`; SDK pin `v2.16.1` (`4a422ff`) | Latest releases on this date; the one spec commit carries schema v1.39.1 and v2.0.0-beta.9 |
| 2026-12-27 | Claude | Phase 1 talks to the SDK's example agent, not to an agent of ours | An agent we did not write cannot share our misreadings. Tried: it builds and completes a full turn |
| 2026-12-27 | Claude | The example agent is compiled by a tsconfig of the lab's, into a git-ignored folder | The npm package does not ship it, and the SDK's own build config leaves the examples out. `vendor/` stays unmodified |
| 2026-12-27 | Claude | Frames are checked with `ajv` 8.21.0 (2020-12), choosing definitions by the schema's `x-method` and `x-side` | Tried: valid frames pass, malformed and unknown updates fail. The mapping comes from the spec, not from us |
| 2026-12-27 | Claude | Repo skills `acp-handoff` and `acp-pickup`; the resume pointer stays in private memory | The owner asked for the skills; the repo is public |
