import { describe, expect, it } from "vitest";
import { createUser } from "../helpers";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { financialSnapshots } from "@/server/db/schema";
import { captureSnapshot, getSnapshot, loadSnapshots, refreshEstimatedSnapshots } from "@/server/finance/reports/archiveService";
import { createInvestment } from "@/server/finance/investments/service";
import { loanService } from "@/server/finance/loans/service";
import * as repo from "@/server/db/repositories/financialSnapshotRepository";

const now = new Date();
const thisYear = now.getFullYear();
const thisMonth = now.getMonth() + 1;
// A month that ended more than a week ago, in a monthly year (2025 onwards)
const past = new Date(now.getFullYear(), now.getMonth() - 2, 1);

describe("financial snapshots", () => {
  it("captures the running month as genuine and a long-past month as an estimate", async () => {
    const user = await createUser();
    const cur = await captureSnapshot(user, thisYear, thisMonth);
    expect(cur.isEstimated).toBe(false);
    expect(cur.calcVersion).toBe(2);
    const old = await captureSnapshot(user, past.getFullYear(), past.getMonth() + 1);
    expect(old.isEstimated).toBe(true);
    expect(old.marketCost).toBeNull();
  });

  it("refuses future months", async () => {
    const user = await createUser();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    await expect(captureSnapshot(user, next.getFullYear(), next.getMonth() + 1)).rejects.toMatchObject({ status: 400 });
  });

  it("never replaces a month-end capture with a late estimate unless forced", async () => {
    const user = await createUser();
    const y = past.getFullYear();
    const m = past.getMonth() + 1;
    const genuine = await captureSnapshot(user, y, m);
    // Pretend it was captured at month end
    await repo.upsert(user, { ...genuine, isEstimated: false, netWorth: 123 });
    await expect(captureSnapshot(user, y, m)).rejects.toMatchObject({ status: 409 });
    expect((await getSnapshot(user, y, m))?.netWorth).toBe(123);
    const forced = await captureSnapshot(user, y, m, { force: true });
    expect(forced.isEstimated).toBe(true);
  });

  it("keeps the first capture time and the row id on recalculation", async () => {
    const user = await createUser();
    const first = await captureSnapshot(user, thisYear, thisMonth);
    await new Promise((r) => setTimeout(r, 5));
    const again = await captureSnapshot(user, thisYear, thisMonth);
    expect(again.id).toBe(first.id);
    expect(again.createdAt).toBe(first.createdAt);
    expect(again.updatedAt >= first.updatedAt).toBe(true);
  });

  it("stores one row per period even under concurrent captures", async () => {
    const user = await createUser();
    await Promise.all([1, 2, 3, 4].map(() => captureSnapshot(user, thisYear, thisMonth)));
    expect((await loadSnapshots(user)).filter((s) => s.year === thisYear && s.month === thisMonth)).toHaveLength(1);
    const dup = { ...(await getSnapshot(user, thisYear, thisMonth))!, id: "dup" };
    await expect(db.insert(financialSnapshots).values({ ...dup, userId: user, month: dup.month ?? null })).rejects.toThrow();
  });

  it("counts PPF as locked even when tagged liquid, and closed loans before they closed", async () => {
    const user = await createUser();
    await createInvestment(user, { name: "PPF", amount: 50_000, type: "ppf", assetType: "liquid", startDate: "2020-01-01" });
    const start = new Date(past.getFullYear(), past.getMonth() - 6, 1).toISOString().slice(0, 10);
    const closedOn = new Date(now.getFullYear(), now.getMonth() - 1, 5).toISOString().slice(0, 10);
    await loanService.create(user, {
      name: "Car", type: "car-loan", principalAmount: 500_000, outstandingAmount: 0, interestRate: 9,
      startDate: start, endDate: closedOn, emiAmount: 20_000, emiDate: 5, tenureMonths: 30, status: "closed",
    });
    const s = await captureSnapshot(user, past.getFullYear(), past.getMonth() + 1);
    expect(s.totalFixedAssets).toBeCloseTo(50_000);
    expect(s.totalLiquidAssets).toBeCloseTo(0);
    expect(s.totalLoans).toBeGreaterThan(0);
    const cur = await captureSnapshot(user, thisYear, thisMonth);
    expect(cur.totalLoans).toBe(0);
  });

  it("recalculates estimates and leaves month-end captures alone", async () => {
    const user = await createUser();
    await captureSnapshot(user, past.getFullYear(), past.getMonth() + 1);
    await captureSnapshot(user, thisYear, thisMonth);
    expect(await refreshEstimatedSnapshots(user)).toEqual({ refreshed: 1 });
  });
});

describe("provisional snapshots", () => {
  it("recalculates a past month captured before it ended instead of protecting it", async () => {
    const user = await createUser();
    const y = past.getFullYear();
    const m = past.getMonth() + 1;
    const s = await captureSnapshot(user, y, m);
    const early = new Date(y, m - 1, 2).toISOString();
    await db.update(financialSnapshots).set({ isEstimated: false, createdAt: early, updatedAt: early }).where(eq(financialSnapshots.id, s.id));
    await expect(captureSnapshot(user, y, m)).resolves.toMatchObject({ isEstimated: true });
  });
});

describe("empty snapshots", () => {
  it("lets an empty month-end snapshot be recalculated", async () => {
    const user = await createUser();
    const y = past.getFullYear();
    const m = past.getMonth() + 1;
    await createInvestment(user, { name: "FD", amount: 10_000, type: "fd", startDate: "2020-01-01" });
    const s = await captureSnapshot(user, y, m);
    const atEnd = new Date(y, m, 0, 12).toISOString();
    await db.update(financialSnapshots)
      .set({ isEstimated: false, createdAt: atEnd, updatedAt: atEnd, netWorth: 0, totalFixedAssets: 0, totalLiquidAssets: 0, totalInvestments: 0, totalLoans: 0 })
      .where(eq(financialSnapshots.id, s.id));
    expect(await refreshEstimatedSnapshots(user)).toEqual({ refreshed: 1 });
    expect((await getSnapshot(user, y, m))?.netWorth).toBeGreaterThan(0);
  });
});
