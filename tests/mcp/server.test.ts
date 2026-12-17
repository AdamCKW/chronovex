import fc from "fast-check";
import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { readServerOptions } from "../../src/mcp/server.js";
import { callChain, callWorkThrough, connectInMemory } from "../support/work-through-client.js";

const STABLE = "stayed the same";
const DUPLICATE = "repeats an earlier Thought";
const OSCILLATION = "returned to an earlier alternative";
const CONTRADICTION = "Evidence conflicts for a hypothesis.";
const NO_PROGRESS = "No meaningful progress was marked.";
const SOFT_CAP = "suggested Thought count";
const MATERIAL_UNCERTAINTY = "uncertainty that materially affects the answer";
const PREVIOUS_VERSION_DIGEST = "AwAAAAAAAAACAgMJf_lNZ3NHXLQKJT7thhNzR1y0CgAAAAAAAAAAAABub25jZSE";
const toolPropertySchema = z.looseObject({
  type: z.string().optional(),
  minLength: z.number().optional(),
  enum: z.array(z.string()).optional(),
  description: z.string().optional(),
  properties: z.unknown().optional(),
});
const toolInputSchema = z.looseObject({
  type: z.literal("object"),
  required: z.array(z.string()),
  properties: z.unknown(),
});

describe("work_through tool contract", () => {
  it("enables diagnostics only for CHRONOVEX_DEBUG=1", () => {
    expect(readServerOptions({})).toEqual({});
    expect(readServerOptions({ CHRONOVEX_DEBUG: "1" })).toEqual({ diagnostics: true });
    expect(readServerOptions({ CHRONOVEX_DEBUG: "true" })).toEqual({});
  });

  it("writes metadata-only success and failure diagnostics when enabled", async () => {
    const stderr = vi.spyOn(console, "error");
    try {
      const connected = await connectInMemory(readServerOptions({ CHRONOVEX_DEBUG: "1" }));
      await callWorkThrough(connected, { kind: "step", content: "private successful input" });
      const invalid = await connected.callTool({
        name: "work_through",
        arguments: { kind: "step", content: "private invalid input", answer: 42 },
      });

      expect(invalid.isError).toBe(true);
      expect(stderr.mock.calls).toEqual([
        [JSON.stringify({ event: "tool_call", tool: "work_through", outcome: "success" })],
        [
          JSON.stringify({
            event: "tool_call",
            tool: "work_through",
            outcome: "failure",
            reason: "invalid_input",
          }),
        ],
      ]);
      expect(JSON.stringify(stderr.mock.calls)).not.toContain("private");

      const quiet = await connectInMemory(readServerOptions({}));
      await callWorkThrough(quiet, { kind: "step", content: "quiet input" });
      expect(stderr).toHaveBeenCalledTimes(2);
    } finally {
      stderr.mockRestore();
    }
  });

  it.each([false, true])("advertises work_through with diagnostics=%s", async (diagnostics) => {
    const connected = await connectInMemory({ diagnostics });
    const { tools } = await connected.listTools();

    expect(connected.getInstructions()).toContain("work_through");
    expect(connected.getInstructions()?.length).toBeLessThan(512);
    expect(tools[0]?.description).toContain("difficult planning");
    expect(tools.map((tool) => tool.name)).toEqual(["work_through"]);
    expect(tools[0]).toMatchObject({
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    });
    expect(tools[0]?.outputSchema).toBeUndefined();
    expect((tools[0]?.description ?? "").length).toBeLessThanOrEqual(1024);
    expect(tools[0]?.description).toContain("record a Thought");
    expect(tools[0]?.description).toContain("Answer the user as soon as you can.");
    expect(tools[0]?.description).toContain("A final call is optional.");
    expect(tools[0]?.description).toContain(
      "Make another call only to resolve a specific remaining uncertainty.",
    );
    expect(tools[0]?.description).toContain("Choose any kind in any order:");
    expect(tools[0]?.description).toContain("plan outlines an approach");
    expect(tools[0]?.description).toContain("step works on the next useful part");
    expect(tools[0]?.description).toContain("check re-solves independently");
    expect(tools[0]?.description).toContain("final gives the user your answer");
    expect(tools[0]?.description).toContain("signals.branch to separate alternatives");
    expect(tools[0]?.description).toContain("signals.evidence to record outcomes");
    expect(tools[0]?.description).toContain("signals.progress to mark a stall");
    expect(tools[0]?.description).not.toMatch(/\b(note|reasoning|thinking|trace)\b/i);
    expect(tools[0]?.description).toContain(
      "Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.",
    );

    const schema = toolInputSchema.parse(tools[0]?.inputSchema);
    const properties = z.record(z.string(), toolPropertySchema).parse(schema.properties);
    expect(schema.required).toEqual(["kind", "content"]);
    expect(Object.keys(properties).toSorted((left, right) => left.localeCompare(right))).toEqual([
      "answer",
      "content",
      "digest",
      "kind",
      "signals",
    ]);
    expect(properties["kind"]).toMatchObject({ enum: ["plan", "step", "check", "final"] });
    expect(properties["content"]).toMatchObject({ type: "string", minLength: 1 });
    expect(properties["content"]?.["description"]).toContain("shortest useful Thought");
    expect(properties["content"]?.["description"]).not.toMatch(
      /\b(note|reasoning|thinking|trace)\b/i,
    );
    expect(properties["answer"]?.["description"]).toContain("Include your candidate answer");
    expect(properties["digest"]?.["description"]).toContain("previous call");
    const signalSchema = z
      .looseObject({ type: z.literal("object"), properties: z.record(z.string(), z.unknown()) })
      .parse(properties["signals"]);
    expect(Object.keys(signalSchema.properties).toSorted()).toEqual([
      "branch",
      "evidence",
      "progress",
    ]);
  });

  it("returns distinct guidance per kind as one text block ending in a Digest", async () => {
    const connected = await connectInMemory();
    const guidance = new Set<string>();
    for (const kind of ["plan", "step", "check", "final"] as const) {
      const reply = await callWorkThrough(connected, { kind, content: "first thought" });
      expect(reply.result.structuredContent).toBeUndefined();
      expect(reply.result.content).toHaveLength(1);
      expect(reply.nudges).toBe(0);
      guidance.add(reply.text.split("\n", 1)[0] ?? "");
    }
    expect(guidance.size).toBe(4);
    expect(guidance).toContain(
      "Split the problem into dependent parts and compare plausible approaches.",
    );
    expect(guidance).toContain(
      "Work on the next useful part; test a hypothesis with relevant evidence.",
    );
    expect(guidance).toContain(
      "Re-solve independently and test the most consequential unchecked assumption against evidence. Change your answer only for a concrete, specific error.",
    );
  });

  it("does not cap Thought length and keeps the Digest within 120 characters", async () => {
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "x".repeat(20_000), answer: "42" },
      { kind: "step", content: "continue", answer: "42" },
      { kind: "step", content: "third", answer: "42" },
      { kind: "step", content: "fourth", answer: "42" },
    ]);

    for (const reply of replies) expect(reply.digest.length).toBeLessThanOrEqual(120);
  });

  it("continues a version 3 Digest through the expanded signal state", async () => {
    const reply = await callWorkThrough(await connectInMemory(), {
      kind: "check",
      content: "continue a previous chain",
      answer: "42",
      digest: PREVIOUS_VERSION_DIGEST,
    });

    expect(reply.nudges).toBe(1);
    expect(reply.text).toContain(STABLE);
    expect(reply.digest.length).toBeLessThanOrEqual(120);
  });

  it.each([
    { content: "missing kind" },
    { kind: "step" },
    { kind: "step", content: "" },
    { kind: "unknown", content: "invalid kind" },
    { kind: "step", content: "wrong answer type", answer: 42 },
    { kind: "step", content: "wrong Digest type", digest: false },
    { kind: "step", content: "invalid progress", signals: { progress: "maybe" } },
    {
      kind: "step",
      content: "too many evidence judgments",
      signals: {
        evidence: [
          { hypothesis: "A", outcome: "supports" },
          { hypothesis: "B", outcome: "supports" },
          { hypothesis: "C", outcome: "supports" },
          { hypothesis: "D", outcome: "supports" },
        ],
      },
    },
  ])("rejects invalid required or typed inputs: %o", async (arguments_) => {
    const connected = await connectInMemory();
    const result = await connected.callTool({ name: "work_through", arguments: arguments_ });

    expect(result.isError).toBe(true);
  });

  it("rejects a soft-cap threshold that is not a positive safe integer", async () => {
    await expect(connectInMemory({ softCapThreshold: 0 })).rejects.toThrow(RangeError);
  });
});

describe("soft-cap Nudge", () => {
  it("fires once when a chain reaches the default threshold of ten", async () => {
    const replies = await callChain(
      await connectInMemory(),
      Array.from({ length: 11 }, (_, index) => ({
        kind: "step" as const,
        content: `thought ${String(index + 1)}`,
      })),
    );

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(replies[9]?.text).toContain(SOFT_CAP);
    expect(replies[9]?.text).toContain(MATERIAL_UNCERTAINTY);
    expect(replies[9]?.text).toContain("if none, answer now");
  });

  it("keeps interleaved Digest chains independent", async () => {
    const connected = await connectInMemory({ softCapThreshold: 3 });
    const [a1, b1] = [
      await callWorkThrough(connected, { kind: "step", content: "A1" }),
      await callWorkThrough(connected, { kind: "step", content: "B1" }),
    ];
    const [a2, b2] = [
      await callWorkThrough(connected, { kind: "step", content: "A2", digest: a1.digest }),
      await callWorkThrough(connected, { kind: "step", content: "B2", digest: b1.digest }),
    ];
    const [a3, b3] = [
      await callWorkThrough(connected, { kind: "step", content: "A3", digest: a2.digest }),
      await callWorkThrough(connected, { kind: "step", content: "B3", digest: b2.digest }),
    ];
    const a4 = await callWorkThrough(connected, { kind: "step", content: "A4", digest: a3.digest });

    expect([a1, b1, a2, b2, a3, b3, a4].map((reply) => reply.nudges)).toEqual([
      0, 0, 0, 0, 1, 1, 0,
    ]);
  });

  it("is suppressed on final at the threshold", async () => {
    const replies = await callChain(await connectInMemory({ softCapThreshold: 3 }), [
      { kind: "step", content: "first" },
      { kind: "step", content: "second" },
      { kind: "final", content: "complete at the suggested count" },
      { kind: "step", content: "continue if needed" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0]);
  });

  it("restarts the count after a missing or malformed Digest", async () => {
    const connected = await connectInMemory({ softCapThreshold: 3 });
    const firstChain = await callChain(connected, [
      { kind: "step", content: "start" },
      { kind: "step", content: "continue" },
      { kind: "step", content: "reach threshold" },
    ]);
    expect(firstChain.at(-1)?.nudges).toBe(1);

    for (const digest of [undefined, "not a Digest"]) {
      const replies = await callChain(
        connected,
        [
          { kind: "step", content: "reset" },
          { kind: "step", content: "continue after reset" },
          { kind: "step", content: "reach threshold after reset" },
        ],
        digest,
      );
      expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    }
  });
});

describe("stable-answer Nudge", () => {
  it("fires when the current and two prior answers normalize to the same value", async () => {
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "first calculation", answer: "  Cafe\u{301}\n42  " },
      { kind: "step", content: "second calculation", answer: "Café 42" },
      { kind: "step", content: "third calculation", answer: "  Café   42 " },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(STABLE);
    expect(replies[2]?.text).toContain("most consequential unchecked assumption");
    expect(replies[2]?.text).not.toContain(OSCILLATION);
  });

  it("does not fire when recent answers differ or the current answer is missing", async () => {
    const connected = await connectInMemory();
    const [, second] = await callChain(connected, [
      { kind: "step", content: "first answer", answer: "42" },
      { kind: "step", content: "second answer", answer: "42" },
    ]);
    const digest = second?.digest ?? "";
    const differing = await callWorkThrough(connected, {
      kind: "step",
      content: "different answer",
      answer: "41",
      digest,
    });
    const missing = await callWorkThrough(connected, {
      kind: "step",
      content: "answer omitted",
      digest,
    });

    expect(differing.nudges).toBe(0);
    expect(missing.nudges).toBe(0);
  });

  it("is not carried into a chain without a valid Digest", async () => {
    const connected = await connectInMemory();
    const chain = await callChain(connected, [
      { kind: "step", content: "first stable answer", answer: "same" },
      { kind: "step", content: "second stable answer", answer: "same" },
      { kind: "step", content: "third stable answer", answer: "same" },
    ]);
    expect(chain[2]?.text).toContain(STABLE);
    expect(chain[2]?.nudges).toBe(1);

    for (const digest of [undefined, "invalid", "A"]) {
      const reply = await callWorkThrough(connected, {
        kind: "step",
        content: "same answer in a fresh chain",
        answer: "same",
        ...(digest !== undefined && { digest }),
      });
      expect(reply.nudges).toBe(0);
    }
  });
});

describe("structured signal Nudges", () => {
  it("flags evidence that changes direction for the same hypothesis in one branch", async () => {
    const connected = await connectInMemory();
    const supported = await callWorkThrough(connected, {
      kind: "step",
      content: "test one hypothesis",
      signals: {
        branch: "approach A",
        evidence: [{ hypothesis: "the cache is stale", outcome: "supports" }],
      },
    });
    const contradicted = await callWorkThrough(connected, {
      kind: "check",
      content: "test the hypothesis independently",
      digest: supported.digest,
      signals: {
        branch: "approach A",
        evidence: [{ hypothesis: "the cache is stale", outcome: "refutes" }],
      },
    });
    const otherBranch = await callWorkThrough(connected, {
      kind: "step",
      content: "test another approach",
      digest: supported.digest,
      signals: {
        branch: "approach B",
        evidence: [{ hypothesis: "the cache is stale", outcome: "refutes" }],
      },
    });
    const sameThoughtConflict = await callWorkThrough(connected, {
      kind: "check",
      content: "compare evidence gathered together",
      signals: {
        branch: "approach C",
        evidence: [
          { hypothesis: "the cache is stale", outcome: "supports" },
          { hypothesis: "the cache is stale", outcome: "refutes" },
        ],
      },
    });

    expect(contradicted.nudges).toBe(1);
    expect(contradicted.text).toContain(CONTRADICTION);
    expect(otherBranch.nudges).toBe(0);
    expect(sameThoughtConflict.nudges).toBe(1);
    expect(sameThoughtConflict.text).toContain(CONTRADICTION);
  });

  it.each(["no_progress", "blocked"] as const)("nudges when progress is %s", async (progress) => {
    const reply = await callWorkThrough(await connectInMemory(), {
      kind: "step",
      content: "The last approach did not help",
      signals: { progress },
    });

    expect(reply.nudges).toBe(1);
    expect(reply.text).toContain(NO_PROGRESS);
    expect(reply.text).toContain("Change approach instead of repeating analysis.");
  });

  it("keeps repeat and stable-answer checks separate across branches", async () => {
    const connected = await connectInMemory();
    const firstBranch = await callWorkThrough(connected, {
      kind: "step",
      content: "compare the same candidate",
      answer: "42",
      signals: { branch: "approach A" },
    });
    const secondBranchFirst = await callWorkThrough(connected, {
      kind: "step",
      content: "compare the same candidate",
      answer: "42",
      digest: firstBranch.digest,
      signals: { branch: "approach B" },
    });
    const secondBranchSecond = await callWorkThrough(connected, {
      kind: "step",
      content: "check a new candidate",
      answer: "42",
      digest: secondBranchFirst.digest,
      signals: { branch: "approach B" },
    });
    const secondBranchThird = await callWorkThrough(connected, {
      kind: "step",
      content: "verify the candidate once more",
      answer: "42",
      digest: secondBranchSecond.digest,
      signals: { branch: "approach B" },
    });

    expect(secondBranchFirst.nudges).toBe(0);
    expect(secondBranchSecond.nudges).toBe(0);
    expect(secondBranchThird.nudges).toBe(1);
    expect(secondBranchThird.text).toContain(STABLE);
  });
});

describe("duplicate-Thought Nudge", () => {
  it("flags normalized repeats only within the previous three Thoughts", async () => {
    const client = await connectInMemory();
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 40 }), async (suffix) => {
        const original = await callWorkThrough(client, {
          kind: "step",
          content: `Repeat   this ${suffix}`,
        });
        let digest = original.digest;
        for (let distance = 1; distance <= 4; distance++) {
          const repeat = await callWorkThrough(client, {
            kind: "step",
            content: `Repeat this ${suffix}`,
            digest,
          });
          expect(repeat.nudges).toBe(distance <= 3 ? 1 : 0);
          expect(repeat.text.includes(DUPLICATE)).toBe(distance <= 3);
          const next = await callWorkThrough(client, {
            kind: "step",
            content: `Other step ${distance}`,
            digest,
          });
          expect(next.nudges).toBe(0);
          digest = next.digest;
        }
      }),
      { numRuns: 20 },
    );
  });
});

describe("answer-oscillation Nudge", () => {
  it("fires when the answer alternates back to the one before last", async () => {
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "first option", answer: "  option A  " },
      { kind: "step", content: "second option", answer: "option B" },
      { kind: "step", content: "third option", answer: "option A" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(OSCILLATION);
    expect(replies[2]?.text).toContain("Find evidence that distinguishes the competing answers.");
  });

  it("does not fire for a new answer or a missing answer", async () => {
    const connected = await connectInMemory();
    const [, second] = await callChain(connected, [
      { kind: "step", content: "first option", answer: "A" },
      { kind: "step", content: "second option", answer: "B" },
    ]);
    const digest = second?.digest ?? "";
    const different = await callWorkThrough(connected, {
      kind: "step",
      content: "third option",
      answer: "C",
      digest,
    });
    const missing = await callWorkThrough(connected, { kind: "step", content: "omitted", digest });

    expect(different.nudges).toBe(0);
    expect(missing.nudges).toBe(0);
  });
});
