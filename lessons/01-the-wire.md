# Lesson 01: the wire

## Goal

Explain how ACP starts a connection, how it marks where messages end, and what happens between a user's prompt and the
end of the work, from a recording of a real run. About 45 minutes. You run, read and break; no code to write.

A **client** (`client/`, standing in for an editor) starts an **agent** (the example agent of the TypeScript SDK, with
no model behind it) as a subprocess. A **tap** (`tap/`) sits between them and records every line in a **trace**.
Messages are JSON-RPC 2.0: a *request* has an `id` and gets a reply, a *notification* has neither. ACP's words:

- **Capability:** an optional feature that one side says it supports.
- **Turn:** the work that one user prompt starts, until the agent stops. A `stopReason` says why it stopped.
- **`session/update`:** the notification by which the agent reports progress during a turn.
- **Tool call:** an action the agent takes, such as reading a file, reported under its own `toolCallId`.

The `stopReason` values in v1 are `end_turn`, `max_tokens`, `max_turn_requests`, `refusal` and `cancelled`.
`vendor/spec/docs/protocol/v1/prompt-turn.mdx:622` "When an Agent stops a turn, it **MUST** specify the corresponding
`StopReason`:"

Setup, once: `scripts/bootstrap.sh`. Run every command from the repo root.

## Predict

Write your answers down before you run anything. Each command's output is printed below it: cover it first.

1. The client sends one `session/prompt`. How many replies to it come back, and when?
2. While the agent works on that prompt, which side sends requests?
3. Each side numbers its own requests. Can two requests have the same number, and does it matter?
4. There are no `Content-Length` headers. How does the reader know where a message ends?
5. The user rejects a change the agent wants to make. What `stopReason` does the turn end with?

## Run

Record one turn, answering "allow" when the agent asks. It takes about 5 seconds.

```sh run
scripts/record.sh hello --permission allow
```

```text expected
…
stopReason: end_turn
```

That is what a user sees. The wire is in `runs/hello.jsonl` (git-ignored). View it, one line per message (`C→A` is
client to agent):

```sh run
node tap/show.ts runs/hello.jsonl
```

```text expected
…
  1 … C→A request      initialize id=0 protocolVersion=1
…
  5 … C→A request      session/prompt id=2 "Hello, agent!"
…
 11 … A→C request      session/request_permission id=0 …
 12 … C→A response     session/request_permission id=0 selected allow
…
 15 … A→C response     session/prompt id=2 stopReason=end_turn
…
```

Mark your predictions, then check every message against the pinned v1 schema:

```sh run
node tap/check.ts runs/hello.jsonl
```

```text expected
15 messages, 0 violations, 0 notes
```

Read it again with a note on why each kind of message exists. `--full` in place of `--explain …` shows the JSON, still
with your working folder as `<cwd>` and your home path as `~`; the trace file has the exact bytes.

```sh run
node tap/show.ts runs/hello.jsonl --explain lessons/01-the-wire.notes.json
```

```text expected
…
      │ Now the agent is the one asking: …
…
```

Now record with "reject" and compare the two, leaving out times and session ids. Guess the differing lines.

```sh run
scripts/record.sh no --permission reject > /dev/null
diff <(node tap/show.ts runs/hello.jsonl | cut -c14- | sed 's/sessionId=.*//') \
     <(node tap/show.ts runs/no.jsonl | cut -c14- | sed 's/sessionId=.*//') || true
```

```text expected
…
< C→A response     session/request_permission id=0 selected allow
< A→C notification session/update tool_call_update "call_2" completed
…
> C→A response     session/request_permission id=0 selected reject
> A→C notification session/update tool_call_update "call_2" failed
…
```

## Read the trace

Numbers are `seq`. Rows 0, 16 and 17 (`tap`) are the tap's own, not messages: hence 15 messages in 18 rows. Each point
says what the **spec** requires, then what **this agent** does.

**Framing (every line).** Spec: `vendor/spec/docs/protocol/v1/transports.mdx:21` "Messages are delimited by newlines
(`\n`), and **MUST NOT** contain embedded newlines." There are no headers. The agent's stdout carries only messages:
`vendor/spec/docs/protocol/v1/transports.mdx:23` "**MUST NOT** write anything to its `stdout` that is not a valid ACP
message." Logs belong on stderr.

**Handshake (1, 2).** Spec: the client goes first, `vendor/spec/docs/protocol/v1/initialization.mdx:97` "**MUST**
include the latest protocol version the Client supports", and the agent answers with that version if it can,
`vendor/spec/docs/protocol/v1/initialization.mdx:99` "Otherwise, the Agent **MUST** respond with the latest version it
supports." A capability left out counts as unsupported. This client offers no file or terminal access; this agent says
it cannot load old sessions. Nothing like MCP's `initialized` notification follows: the client moves straight on.
**Version:** the SDK is release 2.x, yet the trace says `protocolVersion=1`. The two are numbered separately:
`vendor/typescript-sdk/README.md:47` "The default SDK import remains ACP v1."

**Session (3, 4).** Spec: the agent `vendor/spec/docs/protocol/v1/session-setup.mdx:73` "**MUST** respond with a unique
[Session ID](#session-id)", and `cwd` `vendor/spec/docs/protocol/v1/session-setup.mdx:444` "**MUST** be an absolute
path".

**The turn (5 to 15).** Spec: the reply to `session/prompt` comes last,
`vendor/spec/docs/protocol/v1/prompt-turn.mdx:545` "the Agent **MUST** respond to the original `session/prompt` request
with a `StopReason`". Everything before it is `session/update` notifications and requests from the agent. This agent
happens to send text and two tool calls about a second apart, because it sleeps to imitate a model. None of that pacing
or order of text is required. It never reads or changes a file.

**Permission (11, 12).** Spec: asking is optional, `vendor/spec/docs/protocol/v1/tool-calls.mdx:137` "The Agent **MAY**
request permission". This agent asks only for the edit, not for the read. Its request has `id` 0, the number the client
used for `initialize`. That is no clash: in JSON-RPC a reply answers a request that went **the other way**, so each side
keeps its own count. Line 12 is a *response* from the client.

**The end (15 to 17).** A rejected change still ends with `end_turn`: the turn finished normally, and the rejection
shows up only as a `failed` tool call. Then the client closes stdin and the agent exits. ACP has no goodbye message: its
stdio diagram ends `vendor/spec/docs/protocol/v1/transports.mdx:37` "Close stdin, terminate subprocess".

## Read the source

- `client/main.ts` (`run` sends the requests, `answer` handles the agent's) and `client/connection.ts`: `lineSplitter`
  is the whole framing, `receive` tells requests from replies by `method`. Find the comment about ids.
- `tap/main.ts`: `relay` records a line *before* passing it on. Why does that matter for line order?
- The agent: `vendor/typescript-sdk/src/examples/agent.ts:221` "await cx.request(" is inside the prompt handler,
  which has not returned yet. Its pause is at `vendor/typescript-sdk/src/examples/agent.ts:326` "}, 1000),". Its
  framing is one call, `vendor/typescript-sdk/src/examples/agent.ts:338` "acp.ndJsonStream(input, output);".

## Break it

No tap and no client here: you are the client, and you type the lines. Predict each output first.

**1. Framing.** Send version 99 and a line that is not JSON; then one message split over two lines.

```sh run
agent=.build/example-agent/examples/agent.js
printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":99}}' \
  'hello agent' | node $agent
printf '{"jsonrpc":"2.0","id":0,\n"method":"initialize","params":{"protocolVersion":1}}\n' | node $agent
```

```text expected
…"id":null,"error":{"code":-32700,"message":"Parse error"}}
…"protocolVersion":1,…
…"code":-32700,"message":"Parse error"}}
…"code":-32700,"message":"Parse error"}}
```

The bad line gets `id: null`, since no id could be read, and here its error comes out *first*. Asked for 99, the agent
offers its own latest version; the client must decide whether to go on. Then one good message split over two lines
becomes two broken ones: the newline is the only boundary.

**2. Wrong order.** Send a prompt first with no `initialize`, then with one but with no `session/new`.

```sh run
agent=.build/example-agent/examples/agent.js
prompt='{"jsonrpc":"2.0","id":1,"method":"session/prompt","params":{"sessionId":"made-up","prompt":[{"type":"text","text":"hi"}]}}'
echo "$prompt" | node $agent
printf '%s\n' '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":1}}' "$prompt" |
  node $agent
```

```text expected
…"id":1,"error":{"code":-32600,"message":"Invalid request: ACP connection must be initialized before 'session/prompt'"}}
…"protocolVersion":1,…
…"id":1,"error":{"code":-32002,"message":"Resource not found","data":{"sessionId":"made-up"}}}
```

The spec says `vendor/spec/docs/protocol/v1/prompt-turn.mdx:8` "Before sending prompts, Clients **MUST** first complete
the [initialization](/protocol/v1/initialization) phase and [session setup](/protocol/v1/session-setup)." The exact
errors are this SDK's choice: the first comes from the library, `vendor/typescript-sdk/src/v1/stable/bindings.ts:54`
"ACP connection must be initialized before '${message.method}'", the second from the agent's own session lookup.

**3. Fool the checker.** Copy your trace and change the `id` of the client's permission reply from 0 to 7. What will the
checker say about each?

```sh run exit=1
sed '/outcome/s/\\"id\\":0/\\"id\\":7/' runs/hello.jsonl > runs/bad-id.jsonl
node tap/check.ts runs/bad-id.jsonl
```

```text expected
seq 12: a reply to no open request (id 7)
note: seq 11: session/request_permission (id 0) left unanswered
15 messages, 1 violation, 1 note
```

On a live connection the agent would still be waiting, and the prompt would never be answered. Try your own edit on
another copy (`end_turn` is a good target) and predict the message.

## Check yourself

1. Why can `session/prompt` not simply return all the text in its reply?
2. A message has a `method` and an `id`. What is it, and who may send one?
3. Your agent prints a debug line with `console.log`. What breaks?
4. A client gets `stopReason: end_turn` after rejecting an edit. How does it know the edit did not happen?
5. How does the agent learn that it should stop?

## Answers

**Predict.** 1: exactly one, last (seq 15), about 5 seconds after the prompt (seq 5); the 7 notifications before it are
not replies. 2: only the agent (seq 11); the client just replies. 3: nothing, ids are per direction (seq 1 and 11). 4:
by the newline. 5: `end_turn`, the same as with "allow".

**Check yourself.** 1: a turn is long, and the user needs to see progress, decide on permissions and be able to cancel
it (lesson 02). 2: a request; either side. 3: stdout then holds a line that is not a message, which the spec forbids;
this repo's client treats it as fatal. Use stderr. 4: from the `tool_call_update` with status `failed`, not from
`stopReason`. 5: its input ends. ACP has no goodbye message.

**Line order.** `relay` records before it passes on, so the other side cannot answer a line that is not yet in the
trace: a reply never appears above its request.
