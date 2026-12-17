import { runInNewContext } from "node:vm";

import { MockLanguageModelV4 } from "ai/test";
import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { RUN_PROBE_TOOL_NAME, debuggingProbeSetSchema } from "../../../eval/debugging/probes.js";
import { textAnswer, toolCall } from "../../../eval/fixtures/model.js";
import { nudgeFixtureServer, workThroughFixtureServer } from "../../../eval/fixtures/servers.js";
import { buildDebuggingTasks } from "../../../eval/luna/debugging.js";
import { runEvaluation } from "../../../eval/run/runner.js";
import { MemoryBudgetLedger } from "../../../eval/run/spend.js";
import { jsonObjectSchema, jsonValueSchema } from "../../../eval/shared/json.js";
import { TOOL_NAME } from "../../../src/mcp/server.js";
import { evaluationConfig, fixtureSlot } from "../support/records.js";

import type {
  CodeExecutor,
  CodeSandboxConfig,
  SandboxExecutionResult,
} from "../../../eval/grading/code-sandbox.js";
import type { JsonValue } from "../../../eval/shared/json.js";
import type { Condition } from "../../../eval/shared/schema.js";
import type { MockLanguageModelV4 as FixtureModel } from "ai/test";

const tasks = buildDebuggingTasks();
const sandbox: CodeSandboxConfig = {
  image: `node:24-bookworm-slim@sha256:${"a".repeat(64)}`,
};
type FixturePrompt = Parameters<FixtureModel["doGenerate"]>[0]["prompt"];
type FixtureTool = NonNullable<Parameters<FixtureModel["doGenerate"]>[0]["tools"]>[number];
type Observation = z.infer<typeof jsonObjectSchema>;

function toolNames(tools: readonly FixtureTool[] | undefined): string[] {
  return tools?.map(({ name }) => name) ?? [];
}

function promptProbeId(prompt: string): string {
  const id = /Probe with ID ([a-z0-9-]+)/.exec(prompt)?.[1];
  if (id === undefined) throw new Error("The task prompt does not name a Probe.");
  return id;
}

function toolOutput(prompt: FixturePrompt, toolName: string): JsonValue {
  const result = prompt
    .filter((message) => message.role === "tool")
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool-result" && part.toolName === toolName)
    .at(-1);
  if (result?.type !== "tool-result") throw new Error(`Missing ${toolName} fixture output.`);
  if (result.output.type === "json") return jsonValueSchema.parse(result.output.value);
  if (result.output.type === "content") {
    const text = result.output.value.find((part) => part.type === "text");
    if (text?.type !== "text") throw new Error(`${toolName} returned no text output.`);
    return jsonValueSchema.parse(JSON.parse(text.text));
  }
  throw new Error(`${toolName} returned unsupported output: ${result.output.type}.`);
}

function toolTextOutput(prompt: FixturePrompt, toolName: string): string {
  const result = prompt
    .filter((message) => message.role === "tool")
    .flatMap((message) => message.content)
    .filter((part) => part.type === "tool-result" && part.toolName === toolName)
    .at(-1);
  if (result?.type !== "tool-result" || result.output.type !== "content") {
    throw new Error(`Missing text output from ${toolName}.`);
  }
  const text = result.output.value.find((part) => part.type === "text");
  if (text?.type !== "text") throw new Error(`${toolName} returned no text output.`);
  return text.text;
}

const fixtureCodeExecutor: CodeExecutor = async (request): Promise<SandboxExecutionResult> => {
  if (request.language !== "javascript") {
    return {
      status: "unavailable",
      exitCode: null,
      stdout: "",
      stderr: "",
      reason: "Debugging fixture expected a JavaScript Probe.",
    };
  }

  let stdout = "";
  try {
    await runInNewContext(
      request.code,
      {
        console: {
          log: (...values: string[]) => {
            stdout += `${values.join(" ")}\n`;
          },
          error: () => {},
        },
      },
      { timeout: 1000 },
    );
    return { status: "completed", exitCode: 0, stdout, stderr: "", reason: null };
  } catch (error) {
    return {
      status: "completed",
      exitCode: 1,
      stdout,
      stderr: error instanceof Error ? error.message : String(error),
      reason: null,
    };
  }
};

function expectedObservation(task: (typeof tasks)[number]): Observation {
  return z.object({ observation: jsonObjectSchema }).parse(JSON.parse(task.expectedAnswer))
    .observation;
}

it("provides 40 unique Luna debugging tasks without executable Probe code in prompts", () => {
  expect(tasks).toHaveLength(40);
  expect(new Set(tasks.map((task) => task.id)).size).toBe(40);
  for (const task of tasks) {
    expect(task).toMatchObject({ category: "debugging", graderId: "debugging-diagnosis-v1" });
    expect(task.prompt).not.toMatch(/```|function\s+[\w$]+\s*\(|=>/);
    const probeSet = debuggingProbeSetSchema.parse(task.graderData);
    expect(probeSet.probes).toHaveLength(1);
    expect(task.prompt).toContain(`Probe with ID ${probeSet.probes[0]?.id}`);
  }
});

it("returns and grades the answer-key Observation for every fixed task Probe", async () => {
  const observations = new Map<string, Observation>();
  const availableTools = new Map<string, string[]>();
  const result = await runEvaluation({
    config: evaluationConfig({
      conditions: ["no-mcp"],
      models: [{ ...fixtureSlot, repeats: 1 }],
      maxSteps: 2,
      codeSandbox: sandbox,
    }),
    tasks,
    ledger: MemoryBudgetLedger.create(9.5),
    codeExecutor: fixtureCodeExecutor,
    createModel: (_slot, context) => {
      let probeResultReceived = false;
      const probeId = promptProbeId(context.task.prompt);
      return new MockLanguageModelV4({
        doGenerate: async ({ prompt, tools }) => {
          if (!probeResultReceived) {
            availableTools.set(context.task.id, toolNames(tools));
            probeResultReceived = true;
            return toolCall(RUN_PROBE_TOOL_NAME, { probeId });
          }
          const output = z
            .object({ probeId: z.string(), observation: jsonObjectSchema })
            .parse(toolOutput(prompt, RUN_PROBE_TOOL_NAME));
          observations.set(context.task.id, output.observation);
          return textAnswer(context.task.expectedAnswer);
        },
      });
    },
  });

  expect(result.rows).toHaveLength(tasks.length);
  for (const task of tasks) {
    const row = result.rows.find((candidate) => candidate.taskId === task.id);
    expect(row).toMatchObject({ status: "completed", correct: true, gradingStatus: "graded" });
    expect(availableTools.get(task.id)).toContain(RUN_PROBE_TOOL_NAME);
    expect(row?.steps.flatMap((step) => step.toolCalls).map((call) => call.name)).toContain(
      RUN_PROBE_TOOL_NAME,
    );
    expect(observations.get(task.id)).toEqual(expectedObservation(task));
  }
});

it("offers the same host Probe tool in no-MCP, Baseline, and Ultra Planning Conditions", async () => {
  const task = tasks[0];
  if (task === undefined) throw new Error("Expected at least one debugging task.");
  const definitions = new Map<Condition, string[]>();
  const result = await runEvaluation({
    config: evaluationConfig({
      conditions: ["no-mcp", "baseline", "ultrathinking"],
      models: [{ ...fixtureSlot, repeats: 1 }],
      ultrathinkingServer: nudgeFixtureServer,
      codeSandbox: sandbox,
    }),
    tasks: [task],
    ledger: MemoryBudgetLedger.create(9.5),
    createModel: (_slot, context) =>
      new MockLanguageModelV4({
        doGenerate: async ({ tools }) => {
          definitions.set(context.condition, toolNames(tools));
          return textAnswer(context.task.expectedAnswer);
        },
      }),
  });

  expect(result.rows).toHaveLength(3);
  expect([...definitions.keys()]).toEqual(["no-mcp", "baseline", "ultrathinking"]);
  expect([...definitions.values()].every((names) => names.includes(RUN_PROBE_TOOL_NAME))).toBe(
    true,
  );
});

it("passes the host Probe result through work_through before grading the fixture answer", async () => {
  const task = tasks[0];
  if (task === undefined) throw new Error("Expected at least one debugging task.");
  const probeId = promptProbeId(task.prompt);
  let turn = 0;
  let availableTools: string[] = [];
  let returnedObservation: Observation | undefined;
  let workThroughInput: Record<string, JsonValue> | undefined;
  let workThroughResponse: string | undefined;

  const result = await runEvaluation({
    config: evaluationConfig({
      conditions: ["ultrathinking"],
      models: [{ ...fixtureSlot, repeats: 1 }],
      ultrathinkingServer: workThroughFixtureServer,
      maxSteps: 8,
      codeSandbox: sandbox,
    }),
    tasks: [task],
    ledger: MemoryBudgetLedger.create(9.5),
    codeExecutor: fixtureCodeExecutor,
    createModel: () =>
      new MockLanguageModelV4({
        doGenerate: async ({ prompt, tools }) => {
          turn += 1;
          if (turn === 1) {
            availableTools = toolNames(tools);
            return toolCall(RUN_PROBE_TOOL_NAME, { probeId });
          }
          if (turn === 2) {
            const probe = z
              .object({ probeId: z.string(), observation: jsonObjectSchema })
              .parse(toolOutput(prompt, RUN_PROBE_TOOL_NAME));
            returnedObservation = probe.observation;
            workThroughInput = {
              kind: "step",
              content: `Probe ${probe.probeId} returned ${JSON.stringify(probe.observation)}. Use this evidence to diagnose the bug.`,
            };
            return toolCall(TOOL_NAME, workThroughInput);
          }
          if (turn === 3) {
            workThroughResponse = toolTextOutput(prompt, TOOL_NAME);
            return textAnswer(task.expectedAnswer);
          }
          throw new Error("The debugging fixture requested more than three model turns.");
        },
      }),
  });

  expect(turn).toBe(3);
  expect(availableTools).toContain(RUN_PROBE_TOOL_NAME);
  expect(availableTools).toContain(TOOL_NAME);
  expect(returnedObservation).toEqual(expectedObservation(task));
  expect(workThroughInput?.["content"]).toContain(JSON.stringify(expectedObservation(task)));
  expect(workThroughResponse).toContain("test a hypothesis with relevant evidence");
  expect(result.rows[0]?.error).toBeNull();
  expect(result.rows[0]).toMatchObject({
    status: "completed",
    correct: true,
    gradingStatus: "graded",
  });
  expect(result.rows[0]?.steps.flatMap((step) => step.toolCalls).map((call) => call.name)).toEqual([
    RUN_PROBE_TOOL_NAME,
    TOOL_NAME,
  ]);
});
