/**
 * Snapshot Calculator Service
 * Calculates financial snapshot values AS OF a specific date for accurate historical data.
 * Supports date-filtered investments (with ruleFormula), transactions, properties, and loans.
 */

import * as investmentRepo from "@/server/db/repositories/investmentRepository";
import * as loanRepo from "@/server/db/repositories/loanRepository";
import * as propertyRepo from "@/server/db/repositories/propertyRepository";
import * as bankBalanceRepo from "@/server/db/repositories/bankBalanceRepository";
import * as transactionRepo from "@/server/db/repositories/transactionRepository";
import * as stockRepo from "@/server/db/repositories/stockRepository";
import * as mutualFundRepo from "@/server/db/repositories/mutualFundRepository";
import * as ppfAccountRepo from "@/server/db/repositories/ppfAccountRepository";
import * as loanSnapshotRepo from "@/server/db/repositories/loanSnapshotRepository";
import { getInvestmentValueAtDate } from "@/shared/utils/investmentValue";
import { isSettledReceivable, personalLedgerOutstanding } from "@/shared/utils/receivables";
import { currentLoan, effectiveLoanStart, loanClosedAt, loanOutstandingAt } from "@/shared/utils/loanSchedule";
import { isLockedInvestment, SNAPSHOT_CALC_VERSION } from "@/shared/utils/liquidity";
import type { BankBalance, FinancialSnapshot } from "@/shared/types";

/** A snapshot calculated this long after its period ended reflects later values for undated records. */
const ESTIMATE_AFTER_DAYS = 7;

function personalLedgerExpected(bb: BankBalance, endDate: Date) {
  const principal = personalLedgerOutstanding(bb);
  if (!bb.interestRate || !bb.issueDate) return principal;
  const issueDate = new Date(bb.issueDate);
  const dueDate = bb.dueDate ? new Date(bb.dueDate) : endDate;
  const daysDiff = Math.max(
    0,
    Math.floor((dueDate.getTime() - issueDate.getTime()) / (1000 * 60 * 60 * 24))
  );
  const years = daysDiff / 365;
  return principal * (1 + (bb.interestRate / 100) * Math.min(years, 10));
}

export async function calculateSnapshotAsOfDate(
  userId: string,
  year: number,
  month?: number
): Promise<Partial<FinancialSnapshot>> {
  const periodEnd =
    month !== undefined
      ? new Date(year, month, 0)
      : new Date(year, 11, 31);
  periodEnd.setHours(23, 59, 59, 999);
  const now = new Date();
  // A period still in progress is valued as of now, not at its future end
  const asOfDate = periodEnd > now ? now : periodEnd;
  // Holdings, balances, EPF and property values have no history, so a late calculation uses later values
  const isEstimated = now.getTime() - periodEnd.getTime() > ESTIMATE_AFTER_DAYS * 864e5;

  const monthEnd = new Date(asOfDate.getTime());

  const [
    allInvestments,
    allLoans,
    allProperties,
    allBankBalances,
    transactions,
    allStocks,
    allMutualFunds,
    ppfAccounts,
  ] = await Promise.all([
    investmentRepo.findByUserId(userId),
    loanRepo.findByUserId(userId),
    propertyRepo.findByUserId(userId),
    bankBalanceRepo.findByUserId(userId),
    transactionRepo.findByUserId(userId),
    stockRepo.findByUserId(userId),
    mutualFundRepo.findByUserId(userId),
    ppfAccountRepo.findByUserId(userId),
  ]);
  const loanStatements = await loanSnapshotRepo.findByUserId(userId);

  const bankBalances = allBankBalances.filter((bb) => !isSettledReceivable(bb, asOfDate));

  const filteredInvestments = allInvestments.filter((inv) => {
    if (!inv.isPublished) return false;
    if (inv.status === "closed") {
      // A deposit can be closed before it matures, so the maturity date is no guide to when it stopped counting
      const closedDate = inv.endDate || inv.updatedAt;
      if (closedDate && new Date(closedDate) <= asOfDate) return false;
    }
    return new Date(inv.startDate) <= asOfDate;
  });

  const totalInvestments = filteredInvestments.reduce(
    (sum, inv) => sum + getInvestmentValueAtDate(inv, asOfDate),
    0
  );

  // Closed loans still count for the months before they closed
  const filteredLoans = allLoans.filter((l) => {
    if (periodEnd >= now) return l.isPublished && l.status === "active";
    if (!l.isPublished || effectiveLoanStart(l, loanStatements.filter((st) => st.loanId === l.id)) > asOfDate) return false;
    const closedAt = loanClosedAt(l);
    return !closedAt || closedAt > asOfDate;
  });

  const loanOutstandingAmounts = filteredLoans.map(
    (loan) => periodEnd >= now
      ? currentLoan(loan, loanStatements, now).outstandingAmount
      : loanOutstandingAt(loan, asOfDate, loanStatements.filter((st) => st.loanId === loan.id)).amount
  );
  const totalLoans = loanOutstandingAmounts.reduce((sum, amount) => sum + amount, 0);

  const filteredProperties = allProperties.filter(
    (p) => p.isPublished && new Date(p.purchaseDate) <= asOfDate
  );
  const totalProperties = filteredProperties.reduce(
    (sum, p) => sum + (p.currentValue || p.purchasePrice || 0),
    0
  );

  const nonReceivableBalances = bankBalances.filter(
    (bb: BankBalance) =>
      bb.isPublished &&
      !bb.tags?.includes("receivable") &&
      !bb.tags?.includes("payable") &&
      bb.status !== "closed"
  );
  const totalBankBalances = nonReceivableBalances.reduce(
    (sum, bb) => sum + (bb.balance || 0),
    0
  );

  const receivableBalances = bankBalances.filter(
    (bb: BankBalance) => bb.isPublished && bb.tags?.includes("receivable")
  );
  const totalReceivables = receivableBalances.reduce(
    (sum, bb: BankBalance) => sum + personalLedgerExpected(bb, monthEnd),
    0
  );

  const totalPayables = bankBalances
    .filter((bb: BankBalance) => bb.isPublished && bb.tags?.includes("payable"))
    .reduce((sum, bb) => sum + personalLedgerExpected(bb, monthEnd), 0);

  const totalStocks =
    allStocks?.reduce(
      (sum, s) => sum + ((s.last_price || 0) * (s.quantity || 0)),
      0
    ) ?? 0;
  const totalMutualFunds =
    allMutualFunds?.reduce(
      (sum, m) => sum + ((m.last_price || 0) * (m.quantity || 0)),
      0
    ) ?? 0;
  const totalPPF = ppfAccounts.reduce((sum, a) => sum + (a.grandTotal || 0), 0);
  // Cost basis only means something when the holdings are the period-end holdings
  const marketCost = isEstimated
    ? null
    : [...(allStocks ?? []), ...(allMutualFunds ?? [])].reduce(
        (sum, h) => sum + ((h.average_price || 0) * (h.quantity || 0)),
        0
      );

  const fixedAssetsFromInvestments = filteredInvestments
    .filter(isLockedInvestment)
    .reduce((sum, inv) => sum + getInvestmentValueAtDate(inv, asOfDate), 0);
  const liquidAssetsFromInvestments = filteredInvestments
    .filter((inv) => !isLockedInvestment(inv))
    .reduce((sum, inv) => sum + getInvestmentValueAtDate(inv, asOfDate), 0);

  const fixedAssetsFromProperties = filteredProperties
    .filter((p) => p.assetType !== "liquid")
    .reduce((sum, p) => sum + (p.currentValue || p.purchasePrice || 0), 0);
  const liquidAssetsFromProperties = filteredProperties
    .filter((p) => p.assetType === "liquid")
    .reduce((sum, p) => sum + (p.currentValue || p.purchasePrice || 0), 0);

  const fixedBank = nonReceivableBalances.filter(
    (bb: BankBalance) => bb.assetType === "fixed"
  );
  const fixedAssetsFromBankBalances = fixedBank.reduce(
    (sum, bb: BankBalance) => sum + (bb.balance || 0),
    0
  );

  const liquidBankFilter = bankBalances.filter(
    (bb: BankBalance) => {
      if (!bb.isPublished) return false;
      if (bb.tags?.includes("receivable")) return true;
      return bb.status !== "closed" && bb.assetType !== "fixed";
    }
  );
  const liquidAssetsFromBankBalances = liquidBankFilter.reduce(
    (sum, bb: BankBalance) => {
      if (bb.tags?.includes("receivable")) {
        if (bb.interestRate && bb.issueDate) {
          const principal = bb.balance || 0;
          const issueDate = new Date(bb.issueDate);
          const dueDate = bb.dueDate ? new Date(bb.dueDate) : monthEnd;
          const daysDiff = Math.max(
            0,
            Math.floor((dueDate.getTime() - issueDate.getTime()) / (1000 * 60 * 60 * 24))
          );
          const years = daysDiff / 365;
          return sum + principal * (1 + (bb.interestRate / 100) * Math.min(years, 10));
        }
        return sum + (bb.balance || 0);
      }
      return sum + (bb.balance || 0);
    },
    0
  );

  // EPF passbook balances are locked until retirement
  const totalFixedAssets =
    fixedAssetsFromInvestments + fixedAssetsFromProperties + fixedAssetsFromBankBalances + totalPPF;
  const totalLiquidAssets =
    liquidAssetsFromInvestments +
    liquidAssetsFromProperties +
    totalStocks +
    totalMutualFunds +
    liquidAssetsFromBankBalances;

  const netWorth = totalFixedAssets + totalLiquidAssets - totalLoans - totalPayables;

  const refMonth = month ?? 12;
  const lastDay = new Date(year, refMonth, 0).getDate();
  const monthEndStr = `${year}-${String(refMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59:59.999Z`;
  const filteredTransactions = transactions.filter(
    (t) => new Date(t.date) <= new Date(monthEndStr)
  );

  const totalIncome = filteredTransactions
    .filter((t) => t.type === "credit")
    .reduce((sum, t) => sum + t.amount, 0);
  const totalExpenses = filteredTransactions
    .filter((t) => t.type === "debit")
    .reduce((sum, t) => sum + t.amount, 0);
  const netBalance = totalIncome - totalExpenses;

  const investmentBreakdown = filteredInvestments.reduce(
    (acc, inv) => {
      const val = getInvestmentValueAtDate(inv, asOfDate);
      acc[inv.type] = (acc[inv.type] || 0) + val;
      return acc;
    },
    {} as Record<string, number>
  );
  if (totalStocks > 0) {
    investmentBreakdown["stocks"] = (investmentBreakdown["stocks"] || 0) + totalStocks;
  }
  if (totalMutualFunds > 0) {
    investmentBreakdown["mutual-fund"] =
      (investmentBreakdown["mutual-fund"] || 0) + totalMutualFunds;
  }
  if (totalPPF > 0) {
    investmentBreakdown["provident-fund"] =
      (investmentBreakdown["provident-fund"] || 0) + totalPPF;
  }

  const loanBreakdown: Record<string, number> = {};
  for (let i = 0; i < filteredLoans.length; i++) {
    const loan = filteredLoans[i];
    const val = loanOutstandingAmounts[i];
    loanBreakdown[loan.type] = (loanBreakdown[loan.type] || 0) + val;
  }

  const propertyBreakdown = filteredProperties.reduce(
    (acc, p) => {
      const val = p.currentValue || p.purchasePrice || 0;
      acc[p.type] = (acc[p.type] || 0) + val;
      return acc;
    },
    {} as Record<string, number>
  );

  const categoryBreakdown = filteredTransactions.reduce(
    (acc, t) => {
      acc[t.category] = (acc[t.category] || 0) + t.amount;
      return acc;
    },
    {} as Record<string, number>
  );

  return {
    totalInvestments,
    totalLoans,
    totalProperties,
    totalBankBalances,
    totalReceivables,
    totalPayables,
    totalStocks,
    totalMutualFunds,
    totalPPF,
    totalFixedAssets,
    totalLiquidAssets,
    netWorth,
    totalIncome,
    totalExpenses,
    netBalance,
    investmentBreakdown,
    loanBreakdown,
    propertyBreakdown,
    categoryBreakdown,
    isEstimated,
    calcVersion: SNAPSHOT_CALC_VERSION,
    marketCost,
  };
}

export function validateSnapshot(snapshot: FinancialSnapshot): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const tolerance = 0.01;

  const assetsSum = snapshot.totalFixedAssets + snapshot.totalLiquidAssets;
  const expectedNetWorth = assetsSum - snapshot.totalLoans - (snapshot.totalPayables || 0);
  if (Math.abs(snapshot.netWorth - expectedNetWorth) > tolerance) {
    errors.push(
      `Net worth mismatch: ${snapshot.netWorth} vs expected ${expectedNetWorth} (assets ${assetsSum} - loans ${snapshot.totalLoans} - payables ${snapshot.totalPayables || 0})`
    );
  }

  const investmentBreakdownSum = Object.values(
    snapshot.investmentBreakdown || {}
  ).reduce((a, b) => a + b, 0);
  const investmentsTotal =
    snapshot.totalInvestments +
    snapshot.totalStocks +
    snapshot.totalMutualFunds +
    snapshot.totalPPF;
  if (Math.abs(investmentBreakdownSum - investmentsTotal) > tolerance) {
    errors.push(
      `Investment breakdown sum ${investmentBreakdownSum} vs combined total ${investmentsTotal}`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
