# acp-client-practise

A hands-on lab for the **Agent Client Protocol (ACP)**, the protocol an editor or other client uses to talk to
a coding agent. You predict what goes over the wire, record a real run, read the trace and then break things.

Only phase 1 exists so far: one lesson, about the wire itself.

## Who it is for

Developers who can use a shell and read TypeScript, and are new to ACP. Some JSON-RPC background helps (MCP uses
it too), but the lesson gives what it needs. You write no code, and no model, account or API key is used: the
agent is the example agent from the official TypeScript SDK, which plays back a fixed turn.

## Quick start

You need Node 24 or newer, npm, python3 and git. The scripts are bash and are developed on Linux.

```sh norun
git clone --recurse-submodules <this repository's URL> acp-client-practise
cd acp-client-practise
scripts/bootstrap.sh
scripts/record.sh hello --permission allow
node tap/show.ts runs/hello.jsonl
```

`bootstrap.sh` fetches the pinned submodules if needed, installs the npm packages, builds the example agent and
turns on the repo's git pre-push hook. It is safe to run again. A recording takes about 5 seconds.

Part of what the viewer prints (`C→A` is client to agent; your times and session id will differ):

```text
  1   0.011s C→A request      initialize id=0 protocolVersion=1
  2   0.417s A→C response     initialize id=0 protocolVersion=1
  3   0.419s C→A request      session/new id=1 cwd=<cwd>
  4   0.426s A→C response     session/new id=1 sessionId=f18e479fba375ede379c391a8e658e99
  5   0.426s C→A request      session/prompt id=2 "Hello, agent!"
  ...
 11   4.439s A→C request      session/request_permission id=0 "Modifying critical configuration fil…
 12   4.440s C→A response     session/request_permission id=0 selected allow
  ...
 15   5.445s A→C response     session/prompt id=2 stopReason=end_turn
```

Recordings stay in `runs/`, which git ignores. A trace holds everything both sides said, so look before you
share one.

## Lessons

| Lesson | What you do | Status |
| --- | --- | --- |
| [01: the wire](lessons/01-the-wire.md) | Handshake, framing, one prompt from request to `stopReason` | Ready |

Later phases are planned in [specs/roadmap.md](specs/roadmap.md) and are not built.

## Tools

| Command | What it does |
| --- | --- |
| `scripts/record.sh <name> [client options]` | Runs client, tap and agent; writes `runs/<name>.jsonl` |
| `node tap/show.ts <trace>` | One line per message; `--full`, `--mermaid`, `--explain <notes.json>` |
| `node tap/check.ts <trace>` | Checks each message against the pinned ACP v1 schema |

## Layout

| Path | What is there |
| --- | --- |
| `client/` | A small ACP client with no ACP library |
| `tap/` | Sits between client and agent; records, shows and checks the traffic |
| `lessons/` | The lessons |
| `scripts/` | Bootstrap, record, gate |
| `tests/`, `tools/` | Unit tests and repo checks |
| `specs/` | Mission, roadmap, decisions and one short spec per phase |
| `vendor/` | The ACP spec and TypeScript SDK as pinned submodules; do not edit |

## The gate

`scripts/gate.sh` is the one check, run by hand, by the pre-push hook and by CI. After bootstrap it runs, in
parallel:

- type checking and unit tests;
- a real recording with "allow" and one with "reject", which must pass the schema checker;
- every command in the lessons, compared with the output the lesson shows;
- every citation in the lessons, README and code comments, against the pinned submodules;
- a check that no recording or home-directory path is committed.

So when a lesson says what a command prints or what the spec says, the gate has checked it for the pinned
versions.

## License

[MIT](LICENSE)
