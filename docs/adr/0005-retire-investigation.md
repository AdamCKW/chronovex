# Retire Investigation

Chronovex MCP exposes only [`work_through`](0001-stateless-server-with-echoed-digest.md) over stdio and Streamable HTTP. The server no longer stores debugging history or accepts scope handles. It ignores the former `ULTRATHINKING_TOOLS` setting.

In the [recorded experiments](../evaluation-results.md#historical-investigation-and-nudge-experiments), neither model chose Investigation without prompting. Prompting Luna to use it increased token usage without a clear accuracy gain. The debugging cases were synthetic, and the prompted Astra evidence run was incomplete. These results leave the value of a ledger for long, real debugging sessions unresolved.

We removed the second tool and its state management. Historical reports retain the original tool names and conditions. To reproduce the old behavior, use the server revision recorded in the run manifest.

This decision supersedes [in-memory Investigations](0002-in-memory-investigations.md), [host Check records](0003-record-host-check-results.md), and [HTTP scopes](0004-http-investigation-scopes.md).
