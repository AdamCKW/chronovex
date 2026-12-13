# Chronovex MCP

**Give your agent a way to notice when it's going in circles.**

Chronovex is a Model Context Protocol server with one tool, `work_through`. It flags repeated steps, answers that stop changing, and answers that flip back and forth. Your agent decides when to stop.

[Quick start](#quick-start) · [Try it](#try-it) · [HTTP setup](docs/streamable-http.md) · [Evaluation results](#evaluation-results)

## What a nudge looks like

Imagine an agent planning a release. It picks Friday, switches to Monday, then picks Friday again. On the third call, Chronovex replies with this prompt.

> [Nudge] Your candidate answer has returned to an earlier alternative. Identify what evidence would distinguish the alternatives.

Now the agent has a concrete next step. Check who can roll back the release over the weekend.

The server keeps no conversation history. Each reply ends with a **Digest**, a short token that carries a count and fingerprints of recent steps and answers. The agent passes it back on the next call. Chronovex can spot a pattern, but it can't tell which answer is right.

## Quick start

Use Node.js 24.11 or later in the 24.x series, or Node.js 26 or later. You'll need pnpm 12.26.0 and a host that supports MCP `2026-07-28`.

### 1. Build from the repository root

```sh
pnpm install
pnpm build
node -p "require('node:path').resolve('dist/index.js')"
```

Copy the absolute path printed by the last command.

### 2. Connect your host

**Stdio** · If your host uses `mcpServers`, replace the example path below with the one you copied.

```json
{
  "mcpServers": {
    "chronovex-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js"]
    }
  }
}
```

**Streamable HTTP** · If your host connects by URL, run this command instead. Leave the process running and connect to `http://127.0.0.1:3000/mcp`.

```sh
node dist/index.js --transport http
```

For remote access, [configure a gateway with authentication and TLS](docs/streamable-http.md#self-hosted-gateway-boundary) before exposing the listener.

### 3. Check the tool list

Reconnect your host. Chronovex should list exactly one tool, `work_through`. If you used the earlier preview, remove `ULTRATHINKING_TOOLS` from your configuration. The server ignores it.

## Try it

Open your host's tool inspector and call `work_through` with these arguments.

```json
{
  "kind": "plan",
  "content": "Check weekend rollback coverage before choosing a release day.",
  "answer": "Friday"
}
```

Copy the token after `digest:` from the last line of the reply. Repeat the call with the same `content` and the token in the `digest` field. Look for `[Nudge] This Thought repeats an earlier Thought.`

### For agents

Use `work_through` when one decision depends on another. Answer direct questions in chat.

| Field     | What to send                                                       |
| --------- | ------------------------------------------------------------------ |
| `kind`    | Choose `plan`, `step`, `check`, or `final` in any order.           |
| `content` | Describe the step or check in one short statement.                 |
| `answer`  | Include a candidate answer when you want to track changes.         |
| `digest`  | Copy the latest token exactly to continue. Omit it to start fresh. |

When you can answer, reply to the user. A `final` call is optional. [See the nudge rules and soft cap](docs/digest-and-effort.md) to tune how often the tool prompts you.

## Evaluation results

GPT-6 Luna scored higher with Chronovex on fully graded hard-task pairs. Failed and ungraded trials left the comparison inconclusive. On the easy set, Luna answered all 40 questions correctly with and without Chronovex. It used `work_through` in one of those 40 trials.

[Read the scores, token costs, and limitations](docs/evaluation-results.md), including the results that led us to retire Investigation.

## Development

| Goal                                             | Command                   |
| ------------------------------------------------ | ------------------------- |
| Restart the stdio server on edits                | `pnpm dev`                |
| Check formatting, lint, types, and tests         | `pnpm check`              |
| Run the evaluation workflow without a live model | `pnpm eval:fixtures`      |
| Create a local preview tarball                   | `pnpm build && pnpm pack` |
