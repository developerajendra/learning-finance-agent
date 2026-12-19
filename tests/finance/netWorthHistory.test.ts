import { describe, expect, it } from "vitest";
import { buildObservations, buildPeriod, openingDate, type Valuation } from "@/shared/utils/netWorthHistory";
import type { FinancialSnapshot } from "@/shared/types";

const NOW = new Date(2026, 9, 5, 12); // 5 Oct 2026, local time

/** A month-end snapshot holding only stocks, calculated two days after month-end unless overridden. */
const snap = (year: number, month: number, stocks: number, over: Partial<FinancialSnapshot> = {}): FinancialSnapshot => {
  const end = new Date(year, month, 0, 23, 59, 59, 999);
  const calc = new Date(end.getTime() + 2 * 864e5).toISOString();
  return {
    id: `${year}-${month}`,
    year,
    month,
    period: "monthly",
    snapshotDate: end.toISOString(),
    totalInvestments: 0,
    totalLoans: 0,
    totalProperties: 0,
    totalBankBalances: 0,
    totalReceivables: 0,
    totalStocks: stocks,
    totalMutualFunds: 0,
    totalPPF: 0,
    totalFixedAssets: 0,
    totalLiquidAssets: stocks,
    netWorth: stocks,
    totalIncome: 0,
    totalExpenses: 0,
    netBalance: 0,
    investmentBreakdown: {},
    loanBreakdown: {},
    propertyBreakdown: {},
    categoryBreakdown: {},
    createdAt: calc,
    updatedAt: calc,
    ...over,
  };
};

const live = (stocks: number, loans = 0, cash = 0): Valuation => ({
  balances: { market: stocks, deposits: 0, epf: 0, cash, property: 0, receivables: 0, loans },
  assets: stocks + cash,
  liabilities: loans,
  netWorth: stocks + cash - loans,
  liquid: stocks + cash,
  locked: 0,
});

describe("net worth observations", () => {
  it("sorts chronologically and keeps one point per month", () => {
    const { observations, issues } = buildObservations([snap(2026, 3, 300), snap(2025, 12, 100), snap(2026, 1, 200), snap(2026, 1, 250, { updatedAt: "2026-02-20T00:00:00Z" })], [], NOW);
    expect(observations.map((o) => o.key)).toEqual(["2025-12", "2026-01", "2026-03"]);
    expect(observations[1].netWorth).toBe(250);
    expect(issues.some((i) => i.key === "2026-01")).toBe(true);
  });

  it("drops the in-progress month and wrongly dated or empty snapshots instead of zero-filling", () => {
    const { observations, issues } = buildObservations(
      [snap(2026, 10, 999), snap(2026, 5, 500, { snapshotDate: "2026-07-31T00:00:00Z" }), snap(2026, 6, 0)],
      [],
      NOW,
    );
    expect(observations).toHaveLength(0);
    expect(issues.map((i) => i.key).sort()).toEqual(["2026-05", "2026-06"]);
  });

  it("marks snapshots calculated long after month-end as estimates", () => {
    const { observations } = buildObservations([snap(2026, 6, 100, { createdAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z" }), snap(2026, 7, 100)], [], NOW);
    expect(observations.map((o) => o.estimated)).toEqual([true, false]);
  });

  it("counts a year-end snapshot as December, preferring a monthly December", () => {
    const yearly = snap(2025, 12, 50, { month: undefined, period: "yearly" });
    expect(buildObservations([], [yearly], NOW).observations[0].key).toBe("2025-12");
    expect(buildObservations([snap(2025, 12, 80)], [yearly], NOW).observations[0].netWorth).toBe(80);
  });
});

describe("net worth period", () => {
  it("measures from the named month-end", () => {
    expect(openingDate("3M", NOW)).toEqual(new Date(2026, 5, 30));
    expect(openingDate("6M", NOW)).toEqual(new Date(2026, 2, 31));
    expect(openingDate("YTD", NOW)).toEqual(new Date(2025, 11, 31));
  });

  it("computes absolute and percentage change and keeps declines", () => {
    const { observations } = buildObservations([snap(2026, 6, 1000), snap(2026, 7, 1200), snap(2026, 9, 900)], [], NOW);
    const p = buildPeriod(observations, live(800), "3M", "all", NOW);
    expect(p.opening?.key).toBe("2026-06");
    expect(p.change?.abs).toBe(-200);
    expect(p.change?.pct).toBeCloseTo(-20);
    // Jun, Jul, (Aug gap), Sep, today
    expect(p.points.map((x) => x.value)).toEqual([1000, 1200, null, 900, 800]);
    expect(new Set(p.months).size).toBe(p.months.length);
  });

  it("reports no change when the opening snapshot is missing", () => {
    const { observations } = buildObservations([snap(2026, 8, 1000)], [], NOW);
    const p = buildPeriod(observations, live(1100), "YTD", "all", NOW);
    expect(p.opening).toBeNull();
    expect(p.change).toBeNull();
  });

  it("splits the change by line, flags newly tracked lines and reconciles", () => {
    const { observations } = buildObservations([snap(2026, 6, 1000)], [], NOW);
    const p = buildPeriod(observations, live(1100, 500, 50), "3M", "all", NOW);
    const byKey = Object.fromEntries(p.lines.map((l) => [l.key, l]));
    expect(byKey.market.effect).toBe(100);
    expect(byKey.loans.effect).toBe(-500);
    expect(byKey.loans.coverage).toBe("added");
    expect(byKey.cash.coverage).toBe("added");
    expect(p.change?.abs).toBe(-350);
    expect(p.unreconciled).toBeCloseTo(0);
  });
});

describe("liquid / locked comparability", () => {
  it("leaves older-classification snapshots out of asset views but keeps them for net worth", () => {
    const { observations } = buildObservations([snap(2026, 6, 1000), snap(2026, 7, 1000, { calcVersion: 2 })], [], NOW);
    expect(observations[0].liquid).toBeNull();
    expect(observations[1].liquid).toBe(1000);
    const liquid = buildPeriod(observations, live(1200), "3M", "liquid", NOW);
    expect(liquid.change).toBeNull();
    expect(liquid.openingNotComparable).toBe(true);
    expect(liquid.notComparable).toBe(1);
    expect(buildPeriod(observations, live(1200), "3M", "all", NOW).change?.abs).toBe(200);
  });

  it("uses the stored estimate flag over the calculation date", () => {
    const { observations } = buildObservations([snap(2026, 6, 1, { isEstimated: true }), snap(2026, 7, 1, { isEstimated: false, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" })], [], NOW);
    expect(observations.map((o) => o.estimated)).toEqual([true, false]);
  });
});

describe("captures made before month-end", () => {
  it("counts a snapshot made weeks before its month ended as an estimate, even if flagged genuine", () => {
    const early = snap(2026, 9, 500, { isEstimated: false, createdAt: "2026-01-11T00:00:00Z", updatedAt: "2026-01-11T00:00:00Z" });
    const lastDay = snap(2026, 8, 500, { isEstimated: false, createdAt: "2026-08-31T12:00:00Z", updatedAt: "2026-08-31T12:00:00Z" });
    const { observations } = buildObservations([early, lastDay], [], NOW);
    expect(observations.map((o) => [o.key, o.estimated])).toEqual([["2026-08", false], ["2026-09", true]]);
  });
});
