import { expect, it } from "vitest";
import { createUser } from "../helpers";
import { loanService } from "@/server/finance/loans/service";
import { getPortfolioOverview } from "@/server/finance/reports/overview";
import { calculateSnapshotAsOfDate } from "@/server/finance/reports/snapshotCalculator";
import { debtChecks, repaymentSeries } from "@/shared/utils/loanSchedule";

it("counts the current balances once and protects against repeated prepayments", async () => {
  const user = await createUser();
  const common = { principalAmount: 1900000, isPublished: true, status: "active", startDate: "2024-01-01", emiDate: 5, tenureMonths: 120 };
  const home = await loanService.create(user, { ...common, name: "Home", type: "home-loan", outstandingAmount: 1100000, emiAmount: 28597, interestRate: 7.45 });
  const car = await loanService.create(user, { ...common, name: "Car", type: "car-loan", outstandingAmount: 1000000, emiAmount: 55000, interestRate: 5 });
  const now = new Date();
  const check = async (debt: number) => {
    const snapshot = await calculateSnapshotAsOfDate(user, now.getFullYear(), now.getMonth()+1);
    expect(snapshot.totalLoans).toBe(debt);
    expect((await getPortfolioOverview(user)).totals).toMatchObject({ loansOutstanding: debt, netWorth: -debt });
  };
  await check(2100000);
  const projected = repaymentSeries([home, car], 12)[12];
  expect(projected.outstanding).toBeCloseTo(1205504.29);
  expect(projected.payments).toBeCloseTo(83597 * 12);
  expect(repaymentSeries([{ ...car, interestRate: 0, outstandingAmount: 123 }], 3)[3].payments).toBe(123);
  expect(debtChecks({loans:[car,car], totalLoans:2000000,totalPayables:0,assets:0,totalLiquidAssets:0,totalFixedAssets:0,netWorth:-2000000})).toContainEqual(expect.stringContaining("twice"));
  const change = { expectedBalance: 1100000, expectedUpdatedAt: home.updatedAt, prepayment: 100000, emiAmount: 30000, interestRate: 7 };
  await expect(loanService.adjust(await createUser(), home.id, change)).rejects.toThrow();
  const revised = await loanService.adjust(user, home.id, change);
  expect(revised.changes?.[0]).toMatchObject({ previousBalance: 1100000, outstandingAmount: 1000000, emiAmount: 30000, interestRate: 7 });
  await expect(loanService.adjust(user, home.id, change)).rejects.toThrow();
  await check(2000000);
  await loanService.adjust(user, home.id, {expectedBalance:1000000,expectedUpdatedAt:revised.updatedAt,prepayment:1000000});
  await check(1000000);
});
