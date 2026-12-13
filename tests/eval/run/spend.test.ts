import path from "node:path";

import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { BudgetLimitError, FileBudgetLedger, MemoryBudgetLedger } from "../../../eval/run/spend.js";
import { createTempDirectory } from "../support/temp-directory.js";

describe("durable evaluation budget ledger", () => {
  it("reserves before dispatch and carries observed spend into later runs", async () => {
    await using directory = await createTempDirectory();
    const ledgerPath = path.join(directory.path, "budget.json");
    const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await firstRun.reserve("pilot:request-1", 0.00001);
    expect(await firstRun.snapshot()).toMatchObject({ spentUsd: 0, reservedUsd: 0.00001 });
    await firstRun.settle("pilot:request-1", 0.000006);
    await firstRun.reserve("tuning:unreported-request", 0.25);
    await firstRun.close();

    const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    expect(await nextRun.snapshot()).toMatchObject({ spentUsd: 0.000006, reservedUsd: 0.25 });
    await expect(nextRun.reserve("hint:too-large", 9.25)).rejects.toThrow(/exceed/i);
    await nextRun.close();
  });

  it("serializes access to the shared budget file", async () => {
    await using directory = await createTempDirectory();
    const ledgerPath = path.join(directory.path, "budget.json");
    const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await expect(FileBudgetLedger.open(ledgerPath, 9.5)).rejects.toThrow(/locked/i);
    await firstRun.close();
    const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await nextRun.close();
  });

  it("rejects excess reservations but records actual overspend", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 950 }), async (cents) => {
        const limit = cents / 100;
        const over = (cents + 1) / 100;
        const ledger = MemoryBudgetLedger.create(limit);
        await expect(ledger.reserve("excess", over)).rejects.toBeInstanceOf(BudgetLimitError);
        expect(await ledger.snapshot()).toMatchObject({ spentUsd: 0, reservedUsd: 0 });

        await ledger.reserve("request", limit);
        expect(await ledger.snapshot()).toMatchObject({ spentUsd: 0, reservedUsd: limit });
        await expect(ledger.settle("request", over)).rejects.toBeInstanceOf(BudgetLimitError);
        expect(await ledger.snapshot()).toMatchObject({ spentUsd: over, reservedUsd: 0 });
      }),
    );
  });
});
