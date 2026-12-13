# Evaluation results

The recorded hard and easy comparisons used GPT-6 Luna with reasoning effort `none`, the default stdio tool set, and automatic tool selection. The historical Investigation experiments used an earlier build that offered both tools. [Luna evaluation method](../eval/luna/README.md)

## Default tool set

| Run                                      |   No MCP | Sequential Thinking | Chronovex |
| ---------------------------------------- | -------: | ------------------: | --------: |
| Hard, correct out of graded trials       | 76 / 315 |           128 / 314 | 149 / 304 |
| Easy GSM8K, correct out of graded trials |  40 / 40 |                   — |   40 / 40 |

- Of 160 hard-task pairs, 149 had complete grades. On those pairs, Chronovex scored 8.39 percentage points higher than Sequential Thinking `2.0.0` (approximate 95% interval +2.24 to +14.54). The comparison was inconclusive under its decision rule because the two conditions had 17 failed and five ungraded trials. The paired difference versus no MCP was +24.50 points (95% interval +17.66 to +31.33), also inconclusive under the same rule.
- In the easy run, Luna called `work_through` in one of 40 trials. On the 39 pairs without a call, the median overhead was 279 input tokens, below the 400-token limit. With no drop in accuracy, the run passed the [easy-task criteria](../eval/luna/protocol-change-2026-12-10.md).

A separate host test at revision `8dbd001` used GPT-6 Luna at maximum reasoning effort. OpenCode found `work_through` through search on a hard planning prompt and made two calls. It made no calls or searches for one-step arithmetic. Codex called the tool on the hard prompt, and its trace contained no search event.

## Historical Investigation and Nudge experiments

| Run                             |  No MCP | Investigation available | Investigation prompted |
| ------------------------------- | ------: | ----------------------: | ---------------------: |
| Synthetic debugging, GPT-6 Luna | 61 / 80 |                 55 / 80 |                60 / 80 |
| Evidence, GPT-6 Luna            | 41 / 80 |                 40 / 80 |                40 / 80 |
| Evidence, GPT-6.2 Astra         | 65 / 80 |                 65 / 80 |      24 / 34 (partial) |

Evidence scores require a correct answer and citations covering all gold passages. Neither model chose Investigation without prompting in these runs. Prompted Investigation showed no clear gain for Luna. The Astra prompted run stopped at the plan limit, with 46 of 80 trials missing a result. The debugging run used synthetic cases and is exploratory. [Evidence evaluation method](../eval/evidence/README.md) · [Debugging claim requirements](adr/0002-in-memory-investigations.md)

The two-agreement Nudge and blind-spot Check wording were tested on 16 tasks. Neither variant cleared its preset threshold for adoption. We [retired Investigation](adr/0005-retire-investigation.md) after these experiments.
