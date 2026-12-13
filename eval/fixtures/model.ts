import { MockLanguageModelV4 } from "ai/test";

import { TOOL_NAME } from "../../src/mcp/server.js";
import { BASELINE_TOOL_NAME } from "../shared/schema.js";

import type { ModelSlot } from "../run/config.js";
import type { ModelContext } from "../run/runner.js";
import type { JsonValue } from "../shared/json.js";
import type { EvalTask } from "../shared/schema.js";

type FixtureResponse = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

function response(content: FixtureResponse["content"]): FixtureResponse {
  const hasToolCall = content.some((part) => part.type === "tool-call");
  return {
    content,
    finishReason: { unified: hasToolCall ? "tool-calls" : "stop", raw: undefined },
    usage: {
      inputTokens: { total: 12, noCache: 12, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 5, text: 5, reasoning: undefined },
    },
    warnings: [],
  };
}

export function textAnswer(answer: string): FixtureResponse {
  return response([{ type: "text", text: answer }]);
}

export function toolCall(toolName: string, input: Record<string, JsonValue>): FixtureResponse {
  return response([
    {
      type: "tool-call",
      toolCallId: `fixture-${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
  ]);
}

function initialUltraAnswer(task: EvalTask): string {
  const check = task.revisionCheck;
  if (check === undefined) return task.expectedAnswer;
  const { minimum, maximum, multipleOf } = check;
  if (minimum !== undefined) {
    if (multipleOf !== undefined && minimum % multipleOf !== 0) return String(minimum);
    return (BigInt(minimum) - 1n).toString();
  }
  if (maximum !== undefined) return (BigInt(maximum) + 1n).toString();
  return multipleOf !== undefined && multipleOf > 1 ? "1" : "1/2";
}

export function createFixtureModel(_slot: ModelSlot, context: ModelContext): MockLanguageModelV4 {
  const { condition, task } = context;
  const answer = task.expectedAnswer;
  const debugging = task.graderId === "debugging-diagnosis-v1";
  const hasRevision =
    condition === "ultrathinking-revision" || condition === "ultrathinking-second-pass";
  let script: FixtureResponse[];

  switch (condition) {
    case "no-mcp": {
      script = [textAnswer(answer)];
      break;
    }
    case "baseline": {
      script = [
        toolCall(BASELINE_TOOL_NAME, {
          thought: debugging ? "Compare the two observed behaviors." : "Check the arithmetic.",
          nextThoughtNeeded: false,
          thoughtNumber: 1,
          totalThoughts: 1,
        }),
        textAnswer(answer),
      ];
      break;
    }
    case "ultrathinking":
    case "ultrathinking-revision":
    case "ultrathinking-second-pass": {
      script = [
        toolCall(
          TOOL_NAME,
          debugging
            ? {
                kind: "check",
                content: "Check that the proposed cause explains both observations.",
              }
            : { kind: "check", content: "Independently recompute the sum.", answer: "5" },
        ),
        textAnswer(hasRevision ? initialUltraAnswer(task) : answer),
      ];
      if (hasRevision) script.push(textAnswer(answer));
      break;
    }
  }

  return new MockLanguageModelV4({
    provider: "fixture",
    modelId: "fixture-model-v1",
    doGenerate: async () => {
      const next = script.shift();
      if (next === undefined)
        throw new Error("Deterministic fixture response script was exhausted.");
      await Promise.resolve();
      return next;
    },
  });
}
