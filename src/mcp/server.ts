import { readFileSync } from "node:fs";

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { DEFAULT_SOFT_CAP_THRESHOLD, processThought, thoughtInputSchema } from "./thought.js";

export const TOOL_NAME = "work_through";

const SOFT_CAP_THRESHOLD_ENV = "ULTRATHINKING_SOFT_CAP_THRESHOLD";
const DIAGNOSTICS_ENV = "CHRONOVEX_DEBUG";
const EASY_TASK_INSTRUCTION =
  "Answer simple questions, direct lookups, and one-step tasks directly.";

const packageJson = readFileSync(new URL("../../package.json", import.meta.url), "utf8");
const { name, version } = z
  .object({ name: z.string(), version: z.string() })
  .parse(JSON.parse(packageJson));

export interface ServerOptions {
  softCapThreshold?: number;
  diagnostics?: boolean;
}

const toolDescription = `Use for difficult planning tasks with dependent steps; record a Thought. ${EASY_TASK_INSTRUCTION}

Choose any kind in any order: plan outlines an approach by splitting the problem into dependent parts and comparing alternatives; step works on the next useful part and tests a hypothesis with evidence; check re-solves independently and tests the most consequential unchecked assumption; final gives the user your answer. Use signals.branch to separate alternatives, signals.evidence to record outcomes under a consistent hypothesis label, and use signals.progress to mark a stall. These signals are caller-reported; the tool does not verify evidence. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.`;

function isValidSoftCapThreshold(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

export function readServerOptions(environment: NodeJS.ProcessEnv = process.env): ServerOptions {
  const diagnostics = environment[DIAGNOSTICS_ENV] === "1";
  const value = environment[SOFT_CAP_THRESHOLD_ENV];
  if (value === undefined) {
    return diagnostics ? { diagnostics } : {};
  }
  const softCapThreshold = Number(value);
  if (!/^\d+$/.test(value) || !isValidSoftCapThreshold(softCapThreshold)) {
    throw new Error(`${SOFT_CAP_THRESHOLD_ENV} must be a positive safe integer`);
  }
  return { softCapThreshold, ...(diagnostics && { diagnostics }) };
}

function logToolEvent(
  diagnostics: boolean,
  outcome: "success" | "failure",
  reason?: "invalid_input" | "execution_error",
): void {
  if (!diagnostics) return;
  console.error(
    JSON.stringify({
      event: "tool_call",
      tool: TOOL_NAME,
      outcome,
      reason,
    }),
  );
}

function withInvalidInputDiagnostics(
  diagnostics: boolean,
): Pick<typeof thoughtInputSchema, "~standard"> {
  if (!diagnostics) return thoughtInputSchema;

  const standardSchema = thoughtInputSchema["~standard"];
  return {
    "~standard": {
      ...standardSchema,
      async validate(value, options) {
        const result = await standardSchema.validate(value, options);
        if (result.issues !== undefined) logToolEvent(true, "failure", "invalid_input");
        return result;
      },
    },
  };
}

export function createServer({
  softCapThreshold = DEFAULT_SOFT_CAP_THRESHOLD,
  diagnostics = false,
}: ServerOptions = {}): McpServer {
  if (!isValidSoftCapThreshold(softCapThreshold)) {
    throw new RangeError("softCapThreshold must be a positive safe integer");
  }

  const instructions = `Use work_through for difficult planning tasks with dependent steps. Label alternatives, evidence, and stalled progress when useful. ${EASY_TASK_INSTRUCTION}`;
  const server = new McpServer({ name, version }, { instructions });

  server.registerTool(
    TOOL_NAME,
    {
      description: toolDescription,
      inputSchema: withInvalidInputDiagnostics(diagnostics),
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    (input) => {
      try {
        const text = processThought(input, softCapThreshold);
        logToolEvent(diagnostics, "success");
        return { content: [{ type: "text", text }] };
      } catch (error) {
        logToolEvent(diagnostics, "failure", "execution_error");
        throw error;
      }
    },
  );

  return server;
}
