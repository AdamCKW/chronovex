# Chronovex MCP

An MCP server for working through multi-step problems.

## Models

**Reasoning model**:
A model that produces its own hidden or visible thinking before it answers (e.g. extended-thinking or "thinking" modes).
_Avoid_: Thinking model, smart model

**Non-reasoning model**:
A model that answers with no built-in thinking phase: either it has none, or it is run with its thinking turned off. Includes **Instant models** (fast modes of a reasoning-capable family, such as GPT Instant). A model that cannot turn its thinking off is always a Reasoning model.
_Avoid_: Dumb model, base model

## Thinking

**Thought**:
One step of reasoning the model writes into the chat through `work_through`.
_Avoid_: Step, note, memory

**Transcript**:
The chat history between host and model.
_Avoid_: Session store, history, log

**Stateless**:
A tool is Stateless when the server retains no data between calls to that tool. Each call supplies the information it needs.
_Avoid_: In-memory, session-based

**Digest**:
A short token the server returns with each Thought and the model sends back with its next Thought, so a Stateless server can see a little of what came before.
_Avoid_: Session id, state, cursor

**Nudge**:
Advice the server adds to its reply when it notices something about the Thoughts (repeated Thoughts, an answer that has stopped changing, too many Thoughts). A Nudge never blocks a call.
_Avoid_: Warning, error, critique

**Check**:
A Thought that independently checks a candidate answer.

## Evaluation

**Condition**:
One way of running a model in the eval: with no MCP, with the original sequential-thinking server (the **Baseline**), or with Chronovex MCP.
_Avoid_: Variant, mode, arm

**Regression**:
A drop in a model's score over all eval tasks, larger than the agreed margin, when using Chronovex MCP compared with no MCP.
_Avoid_: Degradation, worse performance
