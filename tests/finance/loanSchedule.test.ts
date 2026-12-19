import { describe, expect, it } from "vitest";
import { amortize, effectiveEmi, loanIssues, loanOutstandingAt } from "@/shared/utils/loanSchedule";

const loan = {
  status: "active" as const,
  startDate: "2026-01-02",
  endDate: undefined as string | undefined,
  updatedAt: "2026-07-15T00:00:00Z",
  principalAmount: 2_000_000,
  outstandingAmount: 1_900_000,
  interestRate: 9,
  emiAmount: 25_000,
  tenureMonths: 120,
};

describe("loan outstanding at a date", () => {
  it("amortises forward and back symmetrically", () => {
    const forward = amortize(1_000_000, 9, 20_000, 3);
    expect(amortize(forward, 9, 20_000, -3)).toBeCloseTo(1_000_000, 0);
    // Interest 7,500 a month, principal ~12,500
    expect(forward).toBeLessThan(1_000_000 - 3 * 12_000);
  });

  it("uses the record's outstanding for its own month and anchors earlier months on it", () => {
    expect(loanOutstandingAt(loan, new Date(2026, 6, 31))).toMatchObject({ amount: 1_900_000, estimated: false, source: "record" });
    const june = loanOutstandingAt(loan, new Date(2026, 5, 30));
    expect(june.source).toBe("record");
    expect(june.estimated).toBe(true);
    // Between the opening principal (Jan) and the record (Jul): blended so it meets both
    expect(june.amount).toBeGreaterThan(1_900_000);
    expect(june.amount).toBeLessThan(2_000_000);
  });

  it("ignores an implausible EMI and reports the record's problems", () => {
    const bad = { ...loan, name: "House Loan", emiAmount: 2_054_013, outstandingAmount: 2_151_207, interestRate: 6.75 };
    expect(effectiveEmi(bad).plausible).toBe(false);
    expect(effectiveEmi(bad).emi).toBeCloseTo(22_965, -2);
    expect(loanIssues(bad)).toHaveLength(2);
    // Every month stays between zero and the larger of principal and outstanding
    for (let m = 0; m < 9; m++) {
      const at = loanOutstandingAt(bad, new Date(2026, m + 1, 0)).amount;
      expect(at).toBeGreaterThan(1_500_000);
      expect(at).toBeLessThanOrEqual(2_151_207);
    }
  });

  it("prefers a statement over the record", () => {
    const at = loanOutstandingAt(loan, new Date(2026, 2, 31), [{ year: 2026, month: 3, outstandingAmount: 1_950_000 }]);
    expect(at).toMatchObject({ amount: 1_950_000, estimated: false, source: "statement" });
  });

  it("is zero before the start and after a closed loan's end, and counted before it closed", () => {
    expect(loanOutstandingAt(loan, new Date(2025, 11, 31)).amount).toBe(0);
    const closed = { ...loan, status: "closed" as const, endDate: "2026-05-10", outstandingAmount: 0 };
    expect(loanOutstandingAt(closed, new Date(2026, 5, 30)).amount).toBe(0);
    expect(loanOutstandingAt(closed, new Date(2026, 2, 31)).amount).toBeGreaterThan(1_900_000);
  });
});

describe("loans with statements", () => {
  const house = {
    ...loan, name: "House Loan", startDate: "2026-01-02", updatedAt: "2026-01-11T00:00:00Z",
    principalAmount: 2_000_000, outstandingAmount: 2_151_207, interestRate: 6.75, emiAmount: 2_054_013,
  };
  const statements = [
    { year: 2025, month: 9, outstandingAmount: 2_151_207, emiAmount: 28_597 },
    { year: 2026, month: 3, outstandingAmount: 2_048_714, emiAmount: 28_597 },
    { year: 2026, month: 10, outstandingAmount: 1_927_168, emiAmount: 28_597 },
  ];

  it("starts at the first statement and ignores a record older than the statements", () => {
    expect(loanOutstandingAt(house, new Date(2025, 11, 31), statements).amount).toBeGreaterThan(2_000_000);
    const sep = loanOutstandingAt(house, new Date(2026, 8, 30), statements).amount;
    expect(sep).toBeGreaterThan(1_927_168);
    expect(sep).toBeLessThan(1_960_000);
  });

  it("reports a start date after the statements and the EMI the statements use", () => {
    const issues = loanIssues({ ...house, latestStatement: statements[2], firstStatement: { year: 2025, month: 9 } });
    expect(issues.some((i) => i.includes("statements say ₹28,597"))).toBe(true);
    expect(issues.some((i) => i.includes("start date"))).toBe(true);
  });
});
