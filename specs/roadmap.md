# Roadmap

Each phase ships one lesson: *Goal, Predict, Run, Read the trace, Read the source, Break it, Check yourself,
Answers*.

| # | Lesson | You can explain at the end | Status |
| --- | --- | --- | --- |
| 1 | **The wire**: tap, viewer, a small raw client and the SDK's example agent. `initialize`, `session/new`, one prompt | The handshake, framing, and how one prompt becomes many updates and one `stopReason` | Done (`lesson-01`) |
| 2 | **The turn**: tool calls, permission, cancel; our scripted agent begins; manual mode | Two-way requests, matching ids, and the cancel rules (pending permissions answered `cancelled`, the prompt still answered) | Not started |
| 3 | **What the client provides**: files, terminals, elicitation; the same run with capabilities switched off | What each client capability unlocks, and why the agent must not ask without it | Not started |
| 4 | **What the agent provides**: list, load, resume and close sessions, config options, plans, slash commands; `acp-tck` joins the gate | Session life across restarts, and what conformance means | Not started |
| 5 | **What the SDK hides**: the same client and agent on the SDK, diffed against the raw traces | Which bytes the SDK chose for you | Not started |
| 6 | **A real agent**: our client drives Claude Code through `claude-agent-acp`, and hands it an MCP server | How a real agent uses the protocol, and where ACP and MCP meet | Not started |
| 7 | **v2**: the same conversation in v2, message by message | Why v2 separates accepting a prompt from finishing the work | Not started |

## Conditions

- **Phase 4:** `acp-tck` needs Python 3.14, which `uv` downloads. Ask first.
- **Phase 6** runs only when the owner starts it, never in the gate or CI. It needs their OK first to install the
  adapter and use their Claude plan. How it logs in, and how that usage is billed, is checked at the start of
  that phase.
- **Phase 7** needs the owner's go/no-go, because v2 may have changed or become stable by then.

## Backlog

- HTTP/WebSocket transport (still a draft upstream)
- Proxy chains
- MCP-over-ACP
- Subagents
- Gemini CLI or Codex as the agent
- Zed as the client
