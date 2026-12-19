import { expect, it } from "vitest";
import { recentCashFlows, liquidityLadder } from "@/shared/utils/insights";
import type { BankBalance } from "@/shared/types";

it("uses calendar months, excludes the current month and distinguishes missing data from zero net flow", () => {
  const rows = recentCashFlows([
    { key: "2026-02", income: 2000, expenses: 0 },
    { key: "2026-01", income: 100, expenses: 100 },
    { key: "2025-11", income: 100, expenses: 300 },
  ], new Date(2026, 1, 12));
  expect(rows.map(r => [r.key, r.net])).toEqual([["2026-01", 0], ["2025-12", null], ["2025-11", -200]]);
});

it("keeps restricted bank balances out of immediately available cash", () => {
  const cashAccounts = [{ balance: 120 }, { balance: 300, assetType: "fixed" }, { balance: 90, accountType: "fd" }] as BankBalance[];
  const rows = liquidityLadder({ cashAccounts, deposits: [], marketValue: 0, property: 0, retirement: 0, receivables: 0 });
  expect(rows.find(r => r.key === "today")?.value).toBe(120);
  expect(rows.find(r => r.key === "locked")?.value).toBe(390);
});
