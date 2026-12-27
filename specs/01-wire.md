# Phase 1: the wire

**Status:** closed on 2026-12-27, tag `lesson-01`. Scope approved with the plan the same day.

## Goal

After lesson 01 you can explain the handshake, the framing, and how one prompt becomes many updates
and one `stopReason`, by reading a recording of a real run.

## Scope

- **In:** tap, viewer, schema checker, a small raw client, the SDK's example agent, one lesson, gate and CI.
- **Out:** our own agent, cancel, manual mode (phase 2); files and terminals (phase 3). The client answers
  permission requests only because the example agent asks for permission mid-turn.
- **Size cap:** about 1,500 lines of code, tests and tools. Over it, cut scope and say so here.

## Contract

Builders work in parallel against this section. Change it here first, then in code.

**General.** TypeScript that Node 24 or later runs directly; imports name the `.ts` file. No ACP library.
Every command exits 2 on wrong usage, with one line on stderr. Code finds the repo from its own location.

### Trace file (`tap/trace.ts`)

JSONL, one entry per line, types in `tap/trace.ts`. `seq` starts at 0 and rises by 1. `t_ms` counts from the start.

| `dir` | Entry |
| --- | --- |
| `tap` | `event`: `start` (always first), `stdin_closed`, `exit` (always last) |
| `c2a`, `a2c`, `err` | one line in `raw`, without its `\n`; a `\r` is kept |

- Bytes that are not UTF-8 go in `raw_b64` instead of `raw`.
- A last line without `\n` has `eol: false`.

### Tap: `node tap/main.ts --trace <file> -- <agent command...>`

- Forwards bytes unchanged and at once, both ways and for stderr; it never waits for a full line.
- Writes a line to the trace before forwarding the chunk that completes it, so a reply is never recorded
  before its request. Writes are synchronous, so a killed tap leaves a readable trace.
- Creates missing folders, replaces an existing trace, and makes the file readable by the owner only.
- When the client closes stdin, it closes the agent's stdin. It never ends the agent for being slow: that is the client's job.
- Passes SIGINT and SIGTERM on to the agent. Exits with the agent's code, or 128 + the signal number.
- If the client stops reading, it closes the agent's stdin and keeps recording until the agent exits.
- An agent that cannot start: message on stderr, exit 127. The trace still has `start` and `exit`.
- Prints nothing of its own on stdout.

### Viewer: `node tap/show.ts <trace> [--full | --mermaid | --explain <notes.json>]`

- Default: one line per entry with `seq`, time, direction, kind (request, response, error, notification), method,
  id and a short summary. A response shows the method of the request it answers.
- **Ids are per direction:** both sides may use `id: 0` at once. Match a reply only to a request from the other side.
- `--full` adds the indented JSON. `--mermaid` prints a sequence diagram.
- `--explain` prints each note under the first frame its key matches. Notes are a JSON object of key to text.
  Keys: `request:<method>`, `response:<method>`, `error:<method>`, `notification:<method>`,
  `notification:session/update:<sessionUpdate>`, `tap:<event>`. A key that matches nothing is named on stderr, exit 1.
- In every mode the session's `cwd` prints as `<cwd>` and the home folder as `~`.
- A line that is not JSON is shown as such; it never stops the viewer.

### Checker: `node tap/check.ts <trace>`

- Checks every `c2a` and `a2c` line against the pinned v1 schema, choosing definitions by the schema's own
  `x-method` and `x-side` (the side that handles the method).
- **Violations:** not JSON, not UTF-8, cut off, not JSON-RPC 2.0, unknown method, params or result that do not match,
  a reply to no open request, a request that reuses an id still open in its direction.
- Also a violation: a request method sent without an id, or a notification method sent with one.
- **Not violations, but reported:** methods starting with `_` (extensions, not checked), requests left unanswered.
- Prints one line per violation with its `seq` and the reason, then a summary. Exits 0 when clean, 1 otherwise. A file that is not a trace, or does not begin with `start`: exit 2.

### Client: `node client/main.ts [options] -- <agent command...>`

| Option | Default |
| --- | --- |
| `--prompt <text>` | `Hello, agent!` |
| `--permission allow\|reject` | `reject` |
| `--cwd <dir>` | a new temporary folder, removed at the end |
| `--timeout <seconds>` | 60, for the whole run |

- Sends `initialize`, `session/new`, `session/prompt`, one at a time. Declares no file or terminal capability.
- Stops with exit 1 if the agent answers with a protocol version other than 1.
- Permission: picks the option of kind `allow_once` or `reject_once`. If there is none, answers `cancelled`. Never
  picks an `_always` option.
- Any other request from the agent gets error -32601. Unknown notifications are ignored.
- Prints the agent's text, one line per tool call and permission, and last `stopReason: <value>`. Agent stderr goes to stderr.
- Ends by closing the agent's stdin; after 5 s SIGTERM to the agent's own process, after 2 s more SIGKILL to its whole
  process group. No agent outlives the client.
- Exits 0 once it has a `stopReason`, 1 on a protocol error, agent death or timeout.

### Scripts

- `scripts/record.sh <name> [client options]`: client, tap and example agent
  (`.build/example-agent/examples/agent.js`) together, trace in `runs/<name>.jsonl`. `<name>` is `[a-z0-9-]+`.
- `scripts/gate.sh`: the one check, also what CI runs. Independent parts run in parallel, under 2 minutes.
  Prints one line per part, and the full output of a part that failed.
- `LAB_RUNS_DIR` moves the recordings elsewhere. The gate and the lesson check use it, so they never touch the
  learner's `runs/`.
- Lesson commands and citations: the syntax is at the top of `tools/lessons.py` and `tools/citations.py`.

## Checks

The gate runs types, unit tests, a real recording that passes the checker, every lesson command with its expected
output, citations against the pins, and the no-run-output check. Tests wait for events, never for a fixed time.

**Each seen to fail once before the close:** a tap that alters a frame, an invalid frame, a wrong citation, a committed trace.

**To close:** gate green from a clean clone in another folder and in CI, one Opus review, one lesson walk by a fresh
agent, tag `lesson-01`.

## Accepted limits

- An agent that closes its stdout but keeps running: the client sees that only when the tap exits.
- If a process the agent started keeps the agent's pipes open, the tap waits for it. A signal then ends the tap
  without an `exit` entry. The same happens when the client has to SIGKILL the agent.
- `--full` prints JSON that was parsed and written again: a duplicate key disappears and a very large number is rounded.
  The trace file has the exact bytes.
- The viewer can miss a home path in unusual spellings, such as `\/home\/…` or one after a colour code on stderr.
- The client is slow with lines of many megabytes, prints updates for a session it did not open, and passes agent
  stderr on unfiltered.
- A full disk stops the tap with a stack trace.
- Linux only: the scripts and tests use GNU `timeout`, bash's `wait -n` and `/proc`.

## Result

Closed. The gate is green locally, in a clean clone and in CI.

- **Size: 2,330 lines** (1,404 code and tools, 926 tests), over the cap of about 1,500; the owner accepted this once. The review put the lowest
  sensible total at 1,950 to 2,000; its fixes then added more tests than its cuts removed. Getting to 1,500 means
  dropping a feature: the Mermaid view, the notes, or the lesson runner.
- **Review** (Opus, of 0828e30): 1 blocker, 1 major, 16 minors. Both serious ones are fixed and were confirmed by running
  the broken case before and after. Minors are fixed or listed above.
- **Lesson walk** (a fresh agent): finished without a stall; 1 major and 10 minors, all fixed.
- **Seen to fail:** a tap that alters or rewrites a frame, an invalid frame, a wrong citation, a committed trace.
