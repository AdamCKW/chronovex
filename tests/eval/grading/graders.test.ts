import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
  checkRevisionAnswer,
  isBbehOfficialAnswerCorrect,
  gradeTaskAnswer,
} from "../../../eval/grading/graders.js";

import type {
  CodeSandboxConfig,
  SandboxExecutionResult,
} from "../../../eval/grading/code-sandbox.js";

async function fixtureCodeExecutor(request: {
  code: string;
  input: string;
}): Promise<SandboxExecutionResult> {
  await Promise.resolve();
  return {
    status: "completed",
    exitCode: 0,
    stdout: request.code === "print(2)" ? "2\n" : "1\n",
    stderr: "",
    reason: null,
  };
}

describe("deterministic corpus graders", () => {
  it("requires both the evidence answer and complete gold support", async () => {
    const task: Parameters<typeof gradeTaskAnswer>[0] = {
      graderId: "evidence-support-v1",
      expectedAnswer: "New York",
      graderData: {
        answerField: "answer",
        acceptedAnswers: ["New York", "NY"],
        candidateParagraphIds: ["p1", "p2", "p3"],
        goldParagraphIds: ["p1", "p2"],
      },
    };

    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "NY", support: ["p1"] })),
    ).resolves.toMatchObject({ status: "graded", correct: false });
    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "Boston", support: ["p1", "p2"] })),
    ).resolves.toMatchObject({ status: "graded", correct: false });
    await expect(
      gradeTaskAnswer(task, JSON.stringify({ answer: "New York", support: ["p1", "p2"] })),
    ).resolves.toMatchObject({ status: "graded", correct: true });
  });

  it("accepts equivalent fractions and rejects a one-unit change in the numerator", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: -10_000, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 2, max: 100 }),
        async (numerator, denominator, scale) => {
          const task = {
            graderId: "numeric-exact-v1" as const,
            expectedAnswer: `${numerator}/${denominator}`,
          };
          for (const offset of [0, 1]) {
            const answer = `#### ${numerator * scale + offset}/${denominator * scale}`;
            await expect(gradeTaskAnswer(task, answer)).resolves.toMatchObject({
              status: "graded",
              correct: offset === 0,
            });
          }
        },
      ),
    );
  });

  it("accepts multiples at both bounds and rejects out-of-range or indivisible answers", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 100 }),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 2, max: 50 }),
        (start, width, multipleOf) => {
          const minimum = start * multipleOf;
          const maximum = (start + width) * multipleOf;
          const rule = { kind: "integer-constraints" as const, minimum, maximum, multipleOf };
          for (const answer of [minimum, maximum]) {
            expect(checkRevisionAnswer(rule, String(answer)).status).toBe("pass");
          }
          for (const answer of [minimum - multipleOf, minimum + 1, maximum + multipleOf]) {
            expect(checkRevisionAnswer(rule, String(answer)).status).toBe("fail");
          }
        },
      ),
    );
  });

  it("ports the pinned official BBEH evaluator behavior", () => {
    expect(isBbehOfficialAnswerCorrect("Ok The final answer is: \\boxed{4}.", "4")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("[Reasoning] The final answer is: \\boxed{4}.", "3")).toBe(
      false,
    );
    expect(isBbehOfficialAnswerCorrect("Alright! The answer is: 2, 3, 4", "2,3,4")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("Ok The answer is: (A)", "a")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("The answer is: [x]", "x")).toBe(true);
    expect(isBbehOfficialAnswerCorrect("The answer is: answer?", "answer")).toBe(true);
  });

  it("matches formatted BBEH integers to their decimal equivalents", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (value) => {
        const sample = `Ok The answer is: **${value}**\nHere's why.`;
        expect(isBbehOfficialAnswerCorrect(sample, `${value}.0`)).toBe(true);
        expect(isBbehOfficialAnswerCorrect(sample, `${value + 1}.0`)).toBe(false);
      }),
    );
  });

  it("leaves unsupported HMMT symbolic forms ungraded", async () => {
    const result = await gradeTaskAnswer(
      { graderId: "numeric-exact-v1", expectedAnswer: "\\sqrt{2}" },
      "\\sqrt{2}",
    );
    expect(result).toMatchObject({
      status: "ungraded",
      correct: null,
    });
    expect(result.reason).toMatch(/unsupported/i);
  });

  it("requires every meeting in a schedule to be valid and allows alternative times", async () => {
    const task = {
      graderId: "natural-plan-meeting-v2" as const,
      expectedAnswer: "",
      graderData: {
        dayStart: 540,
        dayEnd: 780,
        startLocation: "Park",
        travelMinutes: { Park: { Park: 0, Marina: 15 }, Marina: { Park: 20 } },
        meetings: [
          { id: "Ada", location: "Park", earliestStart: 540, latestEnd: 600, durationMinutes: 20 },
          {
            id: "Bea",
            location: "Marina",
            earliestStart: 580,
            latestEnd: 790,
            durationMinutes: 30,
          },
        ],
        targetMeetingCount: 2,
      },
    };
    const first = { meetingId: "Ada", startMinute: 550, endMinute: 570 };
    const second = { meetingId: "Bea", startMinute: 585, endMinute: 615 };
    for (const schedule of [
      [first, second],
      [
        { ...first, startMinute: 540, endMinute: 563 },
        { ...second, startMinute: 580 },
      ],
    ]) {
      await expect(gradeTaskAnswer(task, JSON.stringify(schedule))).resolves.toMatchObject({
        correct: true,
      });
    }
    for (const schedule of [
      [first, { ...second, meetingId: "Unknown" }],
      [first],
      [first, { ...first, startMinute: 570, endMinute: 590 }],
      [first, { ...second, endMinute: 791 }],
      [second, first],
      [first, { ...second, startMinute: 584, endMinute: 614 }],
      [first, { ...second, endMinute: 614 }],
      [
        { ...first, endMinute: 601 },
        { ...second, startMinute: 616, endMinute: 646 },
      ],
      [first, { ...second, startMinute: 755, endMinute: 785 }],
    ]) {
      await expect(gradeTaskAnswer(task, JSON.stringify(schedule))).resolves.toMatchObject({
        status: "graded",
        correct: false,
      });
    }
    await expect(gradeTaskAnswer(task, '{"meetings": []}')).resolves.toMatchObject({
      status: "graded",
      correct: false,
    });
  });

  it("checks generated meeting schedules against travel and duration arithmetic", async () => {
    const meeting = fc.record({
      dayStart: fc.integer({ min: 0, max: 1_000 }),
      travel: fc.integer({ min: 1, max: 60 }),
      wait: fc.integer({ min: 0, max: 20 }),
      duration: fc.integer({ min: 2, max: 60 }),
      slack: fc.integer({ min: 0, max: 20 }),
    });
    await fc.assert(
      fc.asyncProperty(meeting, async ({ dayStart, travel, wait, duration, slack }) => {
        const startMinute = dayStart + travel + wait;
        const endMinute = startMinute + duration;
        const dayEnd = endMinute + slack;
        const task = {
          graderId: "natural-plan-meeting-v2" as const,
          expectedAnswer: "",
          graderData: {
            dayStart,
            dayEnd,
            startLocation: "Origin",
            travelMinutes: { Origin: { Destination: travel } },
            meetings: [
              {
                id: "meeting",
                location: "Destination",
                earliestStart: dayStart,
                latestEnd: dayEnd,
                durationMinutes: duration,
              },
            ],
            targetMeetingCount: 1,
          },
        };
        for (const [start, length, correct] of [
          [startMinute, duration, true],
          [dayStart + travel - 1, duration, false],
          [startMinute, duration - 1, false],
        ] as const) {
          const schedule = [
            { meetingId: "meeting", startMinute: start, endMinute: start + length },
          ];
          await expect(gradeTaskAnswer(task, JSON.stringify(schedule))).resolves.toMatchObject({
            status: "graded",
            correct,
          });
        }
      }),
      { seed: 20261216, numRuns: 64 },
    );
  });

  it("does not execute unsupported code languages", async () => {
    const result = await gradeTaskAnswer(
      {
        graderId: "code-sandbox-v1",
        expectedAnswer: "",
        graderData: { tests: [{ input: "", expectedOutput: "" }] },
      },
      "```java\nclass Main {}\n```",
      {
        codeSandbox: { image: `python:3.12@sha256:${"a".repeat(64)}` },
        codeExecutor: () => {
          throw new Error("Unsupported languages must not reach the sandbox.");
        },
      },
    );
    expect(result).toMatchObject({
      status: "ungraded",
      correct: null,
    });
    expect(result.reason).toMatch(/unsupported code language: java/i);
  });

  it("strips one Python code fence before grading and preserves exact test outcomes", async () => {
    const codeSandbox: CodeSandboxConfig = { image: `python:3.12@sha256:${"b".repeat(64)}` };
    const graderData = { tests: [{ input: "", expectedOutput: "2" }] };

    await expect(
      gradeTaskAnswer(
        { graderId: "code-sandbox-v1", expectedAnswer: "", graderData },
        "```python\nprint(2)\n```",
        { codeSandbox, codeExecutor: fixtureCodeExecutor },
      ),
    ).resolves.toMatchObject({ status: "graded", correct: true });

    await expect(
      gradeTaskAnswer(
        { graderId: "code-sandbox-v1", expectedAnswer: "", graderData },
        "```python\nprint(1)\n```",
        { codeSandbox, codeExecutor: fixtureCodeExecutor },
      ),
    ).resolves.toMatchObject({ status: "graded", correct: false });
  });
});
it("grades debugging JSON by diagnosis and case-sensitive evidence", async () => {
  const task = {
    graderId: "debugging-diagnosis-v1" as const,
    expectedAnswer: '{"cause":"wrong-key","observation":{"keys":["Alpha"]}}',
  };
  await expect(
    gradeTaskAnswer(task, '{\n  "observation": {"keys": ["Alpha"]},\n  "cause": "wrong-key"\n}'),
  ).resolves.toMatchObject({ correct: true });
  for (const answer of [
    '{"cause":"wrong-key","observation":{"keys":["alpha"]}}',
    '{"cause":"wrong-cause","observation":{"keys":["Alpha"]}}',
    '{"cause":"wrong-key"}',
  ]) {
    await expect(gradeTaskAnswer(task, answer)).resolves.toMatchObject({ correct: false });
  }
});
