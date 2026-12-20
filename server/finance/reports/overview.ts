import "server-only";
import { dashboardReport } from "./dashboard";
import { toMoney } from "@/shared/utils/money";
import { summarizeTransactions } from "@/server/finance/transactions/service";
import { sumMoney } from "@/shared/utils/money";


function groupSum<T>(items: T[], key: (t: T) => string, value: (t: T) => number): Record<string, number> {
  const groups = new Map<string, number[]>();
  for (const item of items) {
    const k = key(item);
    groups.set(k, [...(groups.get(k) ?? []), value(item)]);
  }
  return Object.fromEntries([...groups].map(([k, vs]) => [k, sumMoney(vs)]));
}

/**
 * Verified portfolio figures for one user, computed server-side from
 * published records. The AI explains these numbers; it never calculates them.
 */
export async function getPortfolioOverview(userId: string) {
  return verifiedOverview(await dashboardReport(userId));
}

export function verifiedOverview({ totals: t, transactions }: Awaited<ReturnType<typeof dashboardReport>>) {
  const { investments, loans, properties, cashAccounts: bankBalances, receivables, stocks, funds: mutualFunds } = t;
  return {
    currency: "INR",
    totals: {
      investments: toMoney(t.totalInvestments),
      loansOutstanding: toMoney(t.totalLoans),
      properties: toMoney(t.totalProperties),
      bankBalances: toMoney(t.totalBankBalances),
      receivables: toMoney(t.totalReceivables),
      payables: toMoney(t.totalPayables),
      stocks: toMoney(t.totalStocks),
      mutualFunds: toMoney(t.totalMutualFunds),
      providentFund: toMoney(t.totalPPF),
      assets: toMoney(t.assets),
      netWorth: toMoney(t.netWorth),
      liabilities: toMoney(t.liabilities),
      liquid: toMoney(t.totalLiquidAssets),
      fixed: toMoney(t.totalFixedAssets),
    },
    counts: {
      investments: investments.length,
      loans: loans.length,
      properties: properties.length,
      bankAccounts: bankBalances.length,
      receivables: receivables.length,
      stocks: stocks.length,
      mutualFunds: mutualFunds.length,
    },
    breakdown: {
      investmentsByType: groupSum(investments, (i) => i.type, t.currentValue),
      loansByType: groupSum(loans, (l) => l.type, (l) => l.outstandingAmount),
    },
    transactions: summarizeTransactions(transactions),
  };
}
