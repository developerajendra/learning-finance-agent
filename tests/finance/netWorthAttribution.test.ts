import { describe, expect, it } from "vitest";
import { attributeChange, type AttributionRecords } from "@/shared/utils/netWorthAttribution";
import type { Observation, Valuation } from "@/shared/utils/netWorthHistory";
import type { Investment } from "@/shared/types";

const NOW = new Date(2026, 9, 5, 12);
const OPEN = new Date(2026, 5, 30);

const balances = (over: Partial<Valuation["balances"]> = {}): Valuation["balances"] => ({ market: 0, deposits: 0, epf: 0, cash: 0, property: 0, receivables: 0, loans: 0, ...over });
const valuation = (b: Valuation["balances"]): Valuation => {
  const assets = b.market + b.deposits + b.epf + b.cash + b.property + b.receivables;
  return { balances: b, assets, liabilities: b.loans, netWorth: assets - b.loans, liquid: null, locked: null };
};
const opening = (b: Valuation["balances"], over: Partial<Observation> = {}): Observation => ({
  ...valuation(b),
  key: "2026-06",
  year: 2026,
  month: 6,
  t: OPEN.getTime(),
  calculatedAt: "2026-07-01T00:00:00Z",
  estimated: false,
  marketCost: null,
  ...over,
});
const fd = (over: Partial<Investment> = {}): Investment => ({
  id: "fd",
  name: "FD",
  amount: 100_000,
  currency: "INR",
  type: "fd",
  startDate: "2026-01-01",
  interestRate: 12,
  compoundingMonths: 12,
  status: "active",
  isPublished: true,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
} as Investment);
const records = (over: Partial<AttributionRecords> = {}): AttributionRecords => ({ investments: [], properties: [], loans: [], bankBalances: [], holdings: [], ...over });

describe("net worth attribution", () => {
  it("measures unrealised market gains separately from purchases", () => {
    const open = opening(balances({ market: 120_000, cash: 50_000 }), { marketCost: 100_000 });
    // Bought 30,000 more at cost from cash; prices rose so value is 160,000 on 130,000 cost
    const live = valuation(balances({ market: 160_000, cash: 20_000 }));
    const a = attributeChange(open, live, records({ holdings: [{ quantity: 1, average_price: 130_000 }] }), NOW);
    expect(a.items.find((i) => i.key === "market")?.amount).toBeCloseTo(10_000);
    expect(a.remainder.amount).toBeCloseTo(0);
    expect(a.total).toBeCloseTo(10_000);
  });

  it("says market gains can't be measured without an opening cost basis", () => {
    const a = attributeChange(opening(balances({ market: 100 })), valuation(balances({ market: 150 })), records(), NOW);
    expect(a.items.find((i) => i.key === "market")).toMatchObject({ amount: null, basis: "unavailable" });
    expect(a.remainder.label).toBe("Not attributed");
  });

  it("counts deposit interest but not the money moved into a new deposit", () => {
    const existing = fd();
    const bought = fd({ id: "fd2", name: "FD2", startDate: "2026-08-01", createdAt: "2026-08-01T00:00:00Z" });
    const a = attributeChange(opening(balances({ deposits: 105_000, cash: 200_000 })), valuation(balances({ deposits: 220_000, cash: 100_000 })), records({ investments: [existing, bought] }), NOW);
    const growth = a.items.find((i) => i.key === "deposits")!.amount!;
    expect(growth).toBeGreaterThan(0);
    expect(growth).toBeLessThan(10_000);
    expect(a.items.find((i) => i.key === "corrections")).toBeUndefined();
  });

  it("treats records added late but dated before the opening as corrections", () => {
    const late = fd({ createdAt: "2026-09-01T00:00:00Z" });
    const a = attributeChange(opening(balances()), valuation(balances({ deposits: 110_000 })), records({ investments: [late] }), NOW);
    const corr = a.items.find((i) => i.key === "corrections")!;
    expect(corr.amount!).toBeGreaterThan(100_000);
    // Correction + growth = the whole deposit, with nothing left over
    expect(corr.amount! + a.items.find((i) => i.key === "deposits")!.amount!).toBeCloseTo(a.total - a.remainder.amount);
  });

  it("can't measure property revaluation when the opening is an estimate", () => {
    const a = attributeChange(opening(balances({ property: 5e6 }), { estimated: true }), valuation(balances({ property: 6e6 })), records(), NOW);
    expect(a.items.find((i) => i.key === "property")?.basis).toBe("unavailable");
  });

  it("always reconciles: items plus remainder equal the total", () => {
    const open = opening(balances({ market: 120_000, property: 5e6, epf: 300_000, loans: 2e6 }), { marketCost: 100_000 });
    const live = valuation(balances({ market: 90_000, property: 5.5e6, epf: 320_000, loans: 1.9e6, cash: 10_000 }));
    const a = attributeChange(open, live, records({ holdings: [{ quantity: 1, average_price: 100_000 }] }), NOW);
    const sum = a.items.reduce((s, i) => s + (i.amount ?? 0), 0) + a.remainder.amount;
    expect(sum).toBeCloseTo(a.total);
  });
});
