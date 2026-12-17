import { createHash, randomBytes } from "node:crypto";

import { z } from "zod";

const evidenceSchema = z.object({
  hypothesis: z.string().trim().min(1).max(160),
  outcome: z.enum(["supports", "refutes", "inconclusive"]),
});

export const thoughtInputSchema = z.object({
  kind: z
    .enum(["plan", "step", "check", "final"])
    .describe("Choose the kind that fits the work at hand."),
  content: z
    .string()
    .min(1)
    .describe("Write the shortest useful Thought: an approach, next step, or specific check."),
  answer: z
    .string()
    .optional()
    .describe(
      "Include your candidate answer to track when it stays the same or returns to an earlier answer.",
    ),
  digest: z
    .string()
    .optional()
    .describe("Pass the digest from the previous call to continue Nudge tracking."),
  signals: z
    .object({
      branch: z
        .string()
        .trim()
        .min(1)
        .max(80)
        .optional()
        .describe("Name an alternative branch so checks stay within that branch."),
      evidence: z
        .array(evidenceSchema)
        .max(3)
        .optional()
        .describe("Record evidence outcomes for named hypotheses."),
      progress: z
        .enum(["advanced", "no_progress", "blocked"])
        .optional()
        .describe("Mark no_progress or blocked when this Thought adds no meaningful progress."),
    })
    .optional()
    .describe("Optional structured signals for branches, evidence, and progress."),
});
type ThoughtInput = z.infer<typeof thoughtInputSchema>;
type ThoughtKind = ThoughtInput["kind"];

interface ThoughtFingerprint {
  branch: Buffer;
  content: Buffer;
  answer: Buffer | null;
}

interface EvidenceFingerprint {
  hypothesis: Buffer;
  outcome: "supports" | "refutes";
}

interface DigestState {
  count: bigint;
  recent: ThoughtFingerprint[];
  evidence: EvidenceFingerprint[];
}

const DIGEST_VERSION = 4;
const PREVIOUS_DIGEST_VERSION = 3;
const FINGERPRINT_BYTES = 5;
const RECENT_THOUGHTS = 3;
const RECENT_EVIDENCE = 3;
const NONCE_BYTES = 6;
const VERSION_OFFSET = 0;
const COUNT_OFFSET = 1;
const RECENT_COUNT_OFFSET = 9;
const ANSWER_MASK_OFFSET = 10;
const EVIDENCE_COUNT_OFFSET = 11;
const RECENT_OFFSET = 12;
const THOUGHT_BYTES = FINGERPRINT_BYTES * 3;
const EVIDENCE_OFFSET = RECENT_OFFSET + RECENT_THOUGHTS * THOUGHT_BYTES;
const EVIDENCE_BYTES = FINGERPRINT_BYTES + 1;
const NONCE_OFFSET = EVIDENCE_OFFSET + RECENT_EVIDENCE * EVIDENCE_BYTES;
const DIGEST_BYTES = NONCE_OFFSET + NONCE_BYTES;
const PREVIOUS_RECENT_OFFSET = 11;
const PREVIOUS_THOUGHT_BYTES = FINGERPRINT_BYTES * 2;
const PREVIOUS_NONCE_OFFSET = PREVIOUS_RECENT_OFFSET + RECENT_THOUGHTS * PREVIOUS_THOUGHT_BYTES;
const PREVIOUS_DIGEST_BYTES = PREVIOUS_NONCE_OFFSET + NONCE_BYTES;
const MAX_DIGEST_CHARACTERS = 120;
const MAX_DIGEST_COUNT = (1n << 64n) - 1n;

export const DEFAULT_SOFT_CAP_THRESHOLD = 10;
export const NUDGE_MARKER = "[Nudge]";

const guidance: Record<ThoughtKind, string> = {
  plan: "Split the problem into dependent parts and compare plausible approaches.",
  step: "Work on the next useful part; test a hypothesis with relevant evidence.",
  check:
    "Re-solve independently and test the most consequential unchecked assumption against evidence. Change your answer only for a concrete, specific error.",
  final: "Give the user your answer now.",
};

const softCapNudge = `${NUDGE_MARKER} You have reached the suggested Thought count. Identify any remaining uncertainty that materially affects the answer; if none, answer now.`;
const stableAnswerNudge = `${NUDGE_MARKER} Your candidate answer has stayed the same. Verify its most consequential unchecked assumption.`;
const duplicateNudge = `${NUDGE_MARKER} This Thought repeats an earlier Thought. Try a different method or gather new information.`;
const oscillationNudge = `${NUDGE_MARKER} Your candidate answer has returned to an earlier alternative. Find evidence that distinguishes the competing answers.`;
const contradictionNudge = `${NUDGE_MARKER} Evidence conflicts for a hypothesis. Reconsider the affected assumption.`;
const noProgressNudge = `${NUDGE_MARKER} No meaningful progress was marked. Change approach instead of repeating analysis.`;

function fingerprint(value: string): Buffer {
  return createHash("sha256")
    .update(value.normalize("NFC").trim().replaceAll(/\s+/gu, " "))
    .digest()
    .subarray(0, FINGERPRINT_BYTES);
}

function readDigestCount(bytes: Buffer, recentCountOffset: number): bigint | undefined {
  const count = bytes.readBigUInt64BE(COUNT_OFFSET);
  const recentCount = bytes.readUInt8(recentCountOffset);
  if (
    count < 1n ||
    recentCount !== Number(count < BigInt(RECENT_THOUGHTS) ? count : BigInt(RECENT_THOUGHTS))
  ) {
    return undefined;
  }
  return count;
}

function decodePreviousDigest(bytes: Buffer): DigestState | undefined {
  if (bytes.length !== PREVIOUS_DIGEST_BYTES) return undefined;
  const count = readDigestCount(bytes, RECENT_COUNT_OFFSET);
  const recentCount = bytes.readUInt8(RECENT_COUNT_OFFSET);
  const answerMask = bytes.readUInt8(ANSWER_MASK_OFFSET);
  if (count === undefined || (answerMask & ~((1 << recentCount) - 1)) !== 0) {
    return undefined;
  }

  const defaultBranch = fingerprint("");
  const recent: ThoughtFingerprint[] = [];
  for (let index = 0; index < RECENT_THOUGHTS; index += 1) {
    const offset = PREVIOUS_RECENT_OFFSET + index * PREVIOUS_THOUGHT_BYTES;
    const contentBytes = bytes.subarray(offset, offset + FINGERPRINT_BYTES);
    const answerBytes = bytes.subarray(offset + FINGERPRINT_BYTES, offset + PREVIOUS_THOUGHT_BYTES);
    const hasAnswer = (answerMask & (1 << index)) !== 0;
    const isUsed = index < recentCount;

    if (
      (!isUsed &&
        (contentBytes.some((byte) => byte !== 0) || answerBytes.some((byte) => byte !== 0))) ||
      (!hasAnswer && answerBytes.some((byte) => byte !== 0))
    ) {
      return undefined;
    }
    if (isUsed) {
      recent.push({
        branch: Buffer.from(defaultBranch),
        content: Buffer.from(contentBytes),
        answer: hasAnswer ? Buffer.from(answerBytes) : null,
      });
    }
  }

  return { count, recent, evidence: [] };
}

function decodeCurrentDigest(bytes: Buffer): DigestState | undefined {
  if (bytes.length !== DIGEST_BYTES) return undefined;
  const count = readDigestCount(bytes, RECENT_COUNT_OFFSET);
  const recentCount = bytes.readUInt8(RECENT_COUNT_OFFSET);
  const answerMask = bytes.readUInt8(ANSWER_MASK_OFFSET);
  const evidenceCount = bytes.readUInt8(EVIDENCE_COUNT_OFFSET);
  if (
    count === undefined ||
    (answerMask & ~((1 << recentCount) - 1)) !== 0 ||
    evidenceCount > RECENT_EVIDENCE
  ) {
    return undefined;
  }

  const recent: ThoughtFingerprint[] = [];
  for (let index = 0; index < RECENT_THOUGHTS; index += 1) {
    const offset = RECENT_OFFSET + index * THOUGHT_BYTES;
    const branchBytes = bytes.subarray(offset, offset + FINGERPRINT_BYTES);
    const contentBytes = bytes.subarray(offset + FINGERPRINT_BYTES, offset + FINGERPRINT_BYTES * 2);
    const answerBytes = bytes.subarray(offset + FINGERPRINT_BYTES * 2, offset + THOUGHT_BYTES);
    const hasAnswer = (answerMask & (1 << index)) !== 0;
    const isUsed = index < recentCount;
    if (
      (!isUsed &&
        (branchBytes.some((byte) => byte !== 0) ||
          contentBytes.some((byte) => byte !== 0) ||
          answerBytes.some((byte) => byte !== 0))) ||
      (!hasAnswer && answerBytes.some((byte) => byte !== 0))
    ) {
      return undefined;
    }
    if (isUsed) {
      recent.push({
        branch: Buffer.from(branchBytes),
        content: Buffer.from(contentBytes),
        answer: hasAnswer ? Buffer.from(answerBytes) : null,
      });
    }
  }

  const evidence: EvidenceFingerprint[] = [];
  for (let index = 0; index < RECENT_EVIDENCE; index += 1) {
    const offset = EVIDENCE_OFFSET + index * EVIDENCE_BYTES;
    const hypothesisBytes = bytes.subarray(offset, offset + FINGERPRINT_BYTES);
    const outcomeCode = bytes.readUInt8(offset + FINGERPRINT_BYTES);
    const isUsed = index < evidenceCount;
    if (
      (!isUsed && (hypothesisBytes.some((byte) => byte !== 0) || outcomeCode !== 0)) ||
      (isUsed && outcomeCode !== 1 && outcomeCode !== 2)
    ) {
      return undefined;
    }
    if (isUsed) {
      evidence.push({
        hypothesis: Buffer.from(hypothesisBytes),
        outcome: outcomeCode === 1 ? "supports" : "refutes",
      });
    }
  }

  return { count, recent, evidence };
}

function decodeDigest(digest: string | undefined): DigestState | undefined {
  if (
    digest === undefined ||
    digest.length > MAX_DIGEST_CHARACTERS ||
    !/^[A-Za-z0-9_-]+$/.test(digest)
  ) {
    return undefined;
  }

  const bytes = Buffer.from(digest, "base64url");
  if (bytes.length === 0 || bytes.toString("base64url") !== digest) return undefined;
  const version = bytes.readUInt8(VERSION_OFFSET);
  if (version === PREVIOUS_DIGEST_VERSION) return decodePreviousDigest(bytes);
  return version === DIGEST_VERSION ? decodeCurrentDigest(bytes) : undefined;
}

function encodeDigest(state: DigestState): string {
  const bytes = Buffer.alloc(DIGEST_BYTES);
  bytes.writeUInt8(DIGEST_VERSION, VERSION_OFFSET);
  bytes.writeBigUInt64BE(state.count, COUNT_OFFSET);
  bytes.writeUInt8(state.recent.length, RECENT_COUNT_OFFSET);
  bytes.writeUInt8(state.evidence.length, EVIDENCE_COUNT_OFFSET);

  let answerMask = 0;
  for (const [index, thought] of state.recent.entries()) {
    const offset = RECENT_OFFSET + index * THOUGHT_BYTES;
    thought.branch.copy(bytes, offset);
    thought.content.copy(bytes, offset + FINGERPRINT_BYTES);
    if (thought.answer === null) continue;
    answerMask |= 1 << index;
    thought.answer.copy(bytes, offset + FINGERPRINT_BYTES * 2);
  }
  for (const [index, item] of state.evidence.entries()) {
    const offset = EVIDENCE_OFFSET + index * EVIDENCE_BYTES;
    item.hypothesis.copy(bytes, offset);
    bytes.writeUInt8(item.outcome === "supports" ? 1 : 2, offset + FINGERPRINT_BYTES);
  }
  bytes.writeUInt8(answerMask, ANSWER_MASK_OFFSET);
  randomBytes(NONCE_BYTES).copy(bytes, NONCE_OFFSET);

  return bytes.toString("base64url");
}

export function processThought(input: ThoughtInput, softCapThreshold: number): string {
  const decoded = decodeDigest(input.digest);
  const previous = decoded?.count === MAX_DIGEST_COUNT ? undefined : decoded;
  const count = (previous?.count ?? 0n) + 1n;
  const branch = fingerprint(input.signals?.branch ?? "");
  const content = fingerprint(input.content);
  const answer = input.answer === undefined ? null : fingerprint(input.answer);
  const current: ThoughtFingerprint = { branch, content, answer };
  const recent = previous?.recent ?? [];
  const nudges: string[] = [];
  const branchRecent = recent.filter((thought) => thought.branch.equals(branch));

  const [earlierAnswer, lastAnswer] = branchRecent
    .map((thought) => thought.answer)
    .filter((previousAnswer) => previousAnswer !== null)
    .slice(-2);
  if (answer !== null && earlierAnswer !== undefined && lastAnswer !== undefined) {
    if (earlierAnswer.equals(answer) && lastAnswer.equals(answer)) {
      nudges.push(stableAnswerNudge);
    } else if (earlierAnswer.equals(answer)) {
      nudges.push(oscillationNudge);
    }
  }

  if (branchRecent.some((thought) => thought.content.equals(content))) {
    nudges.push(duplicateNudge);
  }

  const currentEvidence: EvidenceFingerprint[] = (input.signals?.evidence ?? []).flatMap((item) =>
    item.outcome === "inconclusive"
      ? []
      : [
          {
            hypothesis: fingerprint(JSON.stringify([input.signals?.branch ?? "", item.hypothesis])),
            outcome: item.outcome,
          },
        ],
  );
  const evidenceHistory = previous?.evidence ?? [];
  const hasContradiction = currentEvidence.some((item, index) =>
    [...evidenceHistory, ...currentEvidence.slice(0, index)].some(
      (earlier) => earlier.hypothesis.equals(item.hypothesis) && earlier.outcome !== item.outcome,
    ),
  );
  if (hasContradiction) nudges.push(contradictionNudge);

  if (input.signals?.progress === "no_progress" || input.signals?.progress === "blocked") {
    nudges.push(noProgressNudge);
  }

  if (count === BigInt(softCapThreshold) && input.kind !== "final") {
    nudges.push(softCapNudge);
  }

  const digest = encodeDigest({
    count,
    recent: [...recent, current].slice(-RECENT_THOUGHTS),
    evidence: [...evidenceHistory, ...currentEvidence].slice(-RECENT_EVIDENCE),
  });
  return [guidance[input.kind], ...nudges, `digest: ${digest}`].join("\n");
}
