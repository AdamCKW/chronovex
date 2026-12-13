import { countTokens } from "gpt-tokenizer";

import { sha256 } from "../shared/utilities.js";

import type { JsonValue } from "../shared/json.js";
import type { EvalRunResult, TokenUsage, ToolDefinitionBasis } from "../shared/schema.js";
import type { ApiModelSlot, ModelSlot } from "./config.js";
import type { LanguageModelUsage } from "ai";

export interface ToolDefinitionTelemetry {
  tokens: number | null;
  sha256: string | null;
  basis: ToolDefinitionBasis;
}

export const EMPTY_TOOL_DEFINITION_TELEMETRY: ToolDefinitionTelemetry = {
  tokens: 0,
  sha256: sha256("[]"),
  basis: "runner-input",
};

export const UNAVAILABLE_TOOL_DEFINITION_TELEMETRY: ToolDefinitionTelemetry = {
  tokens: null,
  sha256: null,
  basis: "unavailable",
};

export function usageForRow(usage: LanguageModelUsage): TokenUsage {
  return {
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    totalTokens: usage.totalTokens ?? null,
    cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
    reasoningTokens: usage.outputTokenDetails.reasoningTokens ?? null,
  };
}

export function observedCostUsd(usage: TokenUsage, slot: ModelSlot): number | null {
  if (
    slot.provider === "openai-chatgpt-plan" ||
    usage.inputTokens === null ||
    usage.outputTokens === null
  ) {
    return null;
  }
  return priceTokenUsageUsd(usage.inputTokens, usage.outputTokens, slot);
}

function priceTokenUsageUsd(
  inputTokens: number,
  outputTokens: number,
  slot: Pick<ApiModelSlot, "inputUsdPerMillion" | "outputUsdPerMillion">,
): number {
  return (
    (inputTokens * slot.inputUsdPerMillion + outputTokens * slot.outputUsdPerMillion) / 1_000_000
  );
}

const REQUEST_FRAMING_TOKEN_ALLOWANCE = 2048;

export function estimateInputTokens(
  systemPrompt: string,
  taskPrompt: string,
  messages: object,
  toolDescriptions: JsonValue,
): number {
  const serializedRequest = JSON.stringify({
    systemPrompt,
    taskPrompt,
    messages,
    toolDescriptions,
  });
  const serializedBytes = Buffer.byteLength(serializedRequest, "utf8");
  return serializedBytes + REQUEST_FRAMING_TOKEN_ALLOWANCE;
}

export function toolDefinitionTelemetry(
  definitions: readonly JsonValue[],
  basis: ToolDefinitionTelemetry["basis"],
): ToolDefinitionTelemetry {
  const serialized = JSON.stringify(definitions);
  return {
    tokens: definitions.length === 0 ? 0 : countTokens(serialized),
    sha256: sha256(serialized),
    basis,
  };
}

export function totalWhenKnown(values: readonly (number | null)[]): number | null {
  return values.some((value) => value === null)
    ? null
    : values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

export function estimateRequestCostUsd(inputTokens: number, slot: ApiModelSlot): number {
  return priceTokenUsageUsd(inputTokens, slot.maxOutputTokens, slot);
}

export function usageTokenTotals(rows: readonly Pick<EvalRunResult, "steps">[]): {
  inputTokens: number;
  outputTokens: number;
} {
  const totals = { inputTokens: 0, outputTokens: 0 };
  for (const row of rows) {
    for (const step of row.steps) {
      totals.inputTokens += step.usage.inputTokens ?? 0;
      totals.outputTokens += step.usage.outputTokens ?? 0;
    }
  }
  return totals;
}
