# Digest and effort guidance

## Digest v4

The server keeps no Thought history. Each reply carries an unsigned base64url token. Version 4 uses 81 bytes, or 108 characters. The header stores the version, an eight-byte big-endian count, the recent Thought count, an answer mask, and the evidence count. Three 15-byte slots hold branch, content, and answer fingerprints. Three six-byte slots hold a branch-specific hypothesis fingerprint and an outcome byte. A six-byte random nonce ends the token.

The server accepts v3 tokens and treats their Thoughts as unlabelled, with no evidence history. It emits v4 on the next call. Missing, malformed, unsupported, or exhausted tokens start a new chain at count one.

## Signals

All signals are optional and caller-reported. Chronovex cannot verify the evidence or infer a stall from free text.

- Use `signals.branch` to label an alternative. Only matching branches within the last three Thoughts count toward duplicate, stable-answer, and oscillation checks. All branches share the soft cap.
- Send up to three `signals.evidence` entries per call. Each has a `hypothesis` label and an `outcome` of `supports`, `refutes`, or `inconclusive`. Opposite outcomes for the same branch and hypothesis trigger a Nudge within a call or against the last three conclusive entries across branches.
- Set `signals.progress` to `blocked` or `no_progress` to request a change of approach. Use `advanced` or omit the field otherwise.

Copy the newest Digest exactly to continue a chain. If it is dropped or malformed, the next call starts a fresh chain. Digests are unsigned and replayable: an old Digest can roll back the count and repeat a soft-cap Nudge. The server cannot detect a dropped or replayed Digest or determine that it belongs to a different branch. The one-time Nudge behavior therefore applies to a continuously advancing chain.

## Stable, duplicate, and oscillation Nudges

Historical comparisons run only when the supplied Digest decodes as a valid continuing chain. An absent, malformed, unsupported, or exhausted Digest starts a fresh chain and produces no historical stable-answer, duplicate, or oscillation Nudge on that call. Its new Digest can support comparisons on the next call. No history is recovered from server memory.

- **Stable answer:** The current call supplies an answer, and its normalized answer fingerprint matches the two most recent supplied answer fingerprints among the last three prior Thoughts in the Digest. Prior Thoughts with no answer are skipped. At least two prior supplied answers must be available. A missing current answer disables this and the oscillation predicate.
- **Duplicate Thought:** The current normalized content fingerprint matches any content fingerprint among up to the last three prior Thoughts in the Digest. A missing answer does not affect this predicate.
- **Oscillation:** The current call supplies an answer, and the two most recent supplied answer fingerprints among the last three prior Thoughts form `A, B`; the current fingerprint matches `A`, and `A` differs from `B`. Prior Thoughts with no answer are skipped. At least two prior supplied answers must be available.

These are bounded heuristics over normalized fingerprints, not semantic checks. NFC and whitespace normalization can equate text whose spacing is meaningful, while case, punctuation, wording, and other semantically equivalent forms remain different. Each fingerprint stores only a 40-bit SHA-256 prefix, so a collision can cause a false Nudge or hide a match. The Digest contains no exact answer or Thought text with which to resolve a collision. Nudges are advisory, may appear together when multiple predicates match, and never reject or force completion of a Thought.

## Soft-cap threshold

The default suggested Thought count is 10. Set `ULTRATHINKING_SOFT_CAP_THRESHOLD` to a positive safe integer to choose another threshold for either CLI transport. For example, `ULTRATHINKING_SOFT_CAP_THRESHOLD=6 pnpm start` uses six in stdio mode; `ULTRATHINKING_SOFT_CAP_THRESHOLD=6 node dist/index.js --transport http` uses six in HTTP mode. Invalid values stop startup with an error. Code that creates a server directly can pass `{ softCapThreshold: 6 }` to `createServer`.

The server emits the accepted soft-cap Nudge when a continuous chain reaches the configured count, except when that Thought is `final`. Later Thoughts remain accepted and do not repeat the Nudge. If `final` arrives exactly at the threshold, the Nudge is suppressed and the threshold is not retried on later Thoughts.
