# Mission

A hands-on lab for the Agent Client Protocol (ACP). At the end you can predict, record, read and explain every
message between an ACP client and an agent, on both sides, and drive Claude Code from the lab's own client.

## The request, verbatim

The owner's words as typed, spelling included (2026-12-27):

```text
 Plan: I want you to see the way the sister repo mcps-practise is organized , how it started , what is its purpose , how
    it progressed , with respect to the mcp protocol  , and plan doing the same for acp   protocol (https://agentclientprotocol.com/) in this repo. Use any learnings in the mentioned sister repos history
    for doing better here if possible. you do not have to use the same programming language as is used in the sister repo. use whateveer best serves the objectives of learning ac[   handson , mentioning this explicitly just in case if it is not clear to you as a meta lesson.
```

## The owner's decisions (2026-12-27)

- The lab is in TypeScript.
- Claude writes all the code; the owner predicts, runs, experiments and reads.
- Claude Code is connected late, in its own phase, once the client is complete.
- The seven-phase plan in `specs/roadmap.md` is approved, and with it the scope of phase 1.

## Non-goals

- Proving what the learner knows. They read rather than write, so the lab claims nothing about it.
  *Predict*, *Break it* and manual mode keep it hands-on.
- A final pass of deferred checks, mutation testing or a heavy decision register. A phase closes complete
  or gets smaller.
- HTTP/WebSocket, proxy chains, MCP-over-ACP, subagents, Gemini CLI or Codex, and Zed as the client. These are
  in the backlog.
- A model in the lab's own agent. It picks its behaviour from the prompt text.
