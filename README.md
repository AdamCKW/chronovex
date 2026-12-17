# Chronovex MCP

**Give your agent a way to notice when it's going in circles.**

Chronovex is a Model Context Protocol server with one tool, `work_through`. It flags repeated steps, answers that stop changing, and answers that flip back and forth. Your agent decides when to stop.

[Quick start](#quick-start) · [Try it](#try-it) · [HTTP setup](docs/streamable-http.md) · [Evaluation results](#evaluation-results)

## What a nudge looks like

Imagine an agent planning a release. It picks Friday, switches to Monday, then picks Friday again. On the third call, Chronovex replies with this prompt.

> [Nudge] Your candidate answer has returned to an earlier alternative. Find evidence that distinguishes the competing answers.

Now the agent has a concrete next step. Check who can roll back the release over the weekend.

The server keeps no conversation history. Each reply ends with a **Digest**, a short token that carries a count and fingerprints of recent steps and answers. The agent passes it back on the next call. Chronovex can spot a pattern, but it can't tell which answer is right.

## Quick start

Use Node.js 24.11 or later in the 24.x series, or Node.js 26 or later. Both stdio and Streamable HTTP accept MCP `2026-07-28` and the legacy 2025 initialization handshake.

### 1. Install Chronovex

From a source checkout, run one command with pnpm 12.26.0.

```sh
pnpm install:cli
```

Once [v0.2.0](https://github.com/AdamCKW/ultra-planning/releases/tag/v0.2.0) is published, install the pinned build without a checkout or pnpm.

```sh
npm install --global https://github.com/AdamCKW/ultra-planning/releases/download/v0.2.0/chronovex-mcp-0.2.0.tgz
```

### 2. Connect your host

**Stdio** · For hosts that use `mcpServers`, add this entry. If the host cannot find the executable, use the absolute path from `command -v chronovex-mcp`.

```json
{
  "mcpServers": {
    "chronovex-mcp": {
      "command": "chronovex-mcp"
    }
  }
}
```

**Streamable HTTP** · If your host connects by URL, run this command instead. Leave the process running and connect to `http://127.0.0.1:3000/mcp`.

```sh
chronovex-mcp --transport http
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

| Field     | What to send                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `kind`    | Choose `plan`, `step`, `check`, or `final` in any order.                                                           |
| `content` | Describe the step or check in one short statement.                                                                 |
| `answer`  | Include a candidate answer when you want to track changes.                                                         |
| `digest`  | Copy the latest token exactly to continue. Omit it to start fresh.                                                 |
| `signals` | Optionally report a branch, evidence outcomes, or progress. See [signal rules](docs/digest-and-effort.md#signals). |

When you can answer, reply to the user. A `final` call is optional. [See the nudge rules and soft cap](docs/digest-and-effort.md) to tune how often the tool prompts you.

## Evaluation results

GPT-6 Luna scored higher with Chronovex on fully graded hard-task pairs. Failed and ungraded trials left the comparison inconclusive. On the easy set, Luna answered all 40 questions correctly with and without Chronovex. It used `work_through` in one of those 40 trials.

[Read the scores, token costs, and limitations](docs/evaluation-results.md), including the results that led us to retire Investigation.

## Diagnostics

Set `CHRONOVEX_DEBUG=1` in the server environment to log tool outcomes to stderr. Diagnostics omit thought text, answers, and digests. Leave the variable unset to disable them.

## Development

| Goal                                             | Command              |
| ------------------------------------------------ | -------------------- |
| Restart the stdio server on edits                | `pnpm dev`           |
| Check formatting, lint, types, and tests         | `pnpm check`         |
| Run the evaluation workflow without a live model | `pnpm eval:fixtures` |
| Create a local preview tarball                   | `pnpm pack`          |

## Releases

Set the version in `package.json` and update the install commands above. Push a matching Git tag such as `v0.2.0`. The release workflow checks the tag, runs the project checks, and publishes the npm tarball and `SHA256SUMS` on GitHub. Tags with a prerelease suffix produce GitHub prereleases.

## License

[MIT](LICENSE)
