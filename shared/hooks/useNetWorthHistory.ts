'use client';

import { useMemo } from 'react';
import { usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import { useSnapshots } from '@/shared/hooks/useSnapshots';
import { buildObservations, type SnapshotIssue, type Valuation } from '@/shared/utils/netWorthHistory';
import { loanIssues } from '@/shared/utils/loanSchedule';
import type { AttributionRecords } from '@/shared/utils/netWorthAttribution';

/**
 * Everything the net worth card and Performance's period reconciliation share: today's valuation
 * on the balance sheet's totals, verified month-end observations, and the records attribution needs.
 */
export function useNetWorthHistory() {
  const t = usePortfolioTotals();
  const { monthly, yearly, isLoading: snapsLoading } = useSnapshots();
  const day = new Date().toDateString();

  const live: Valuation = useMemo(
    () => ({
      balances: {
        market: t.totalStocks + t.totalMutualFunds,
        deposits: t.totalInvestments,
        epf: t.totalPPF,
        cash: t.totalBankBalances,
        property: t.totalProperties,
        receivables: t.totalReceivables,
        loans: t.liabilities,
      },
      assets: t.assets,
      liabilities: t.liabilities,
      netWorth: t.netWorth,
      liquid: t.totalLiquidAssets,
      locked: t.totalFixedAssets,
    }),
    [t.totalStocks, t.totalMutualFunds, t.totalInvestments, t.totalPPF, t.totalBankBalances, t.totalProperties, t.totalReceivables, t.totalLoans, t.assets, t.liabilities, t.netWorth, t.totalLiquidAssets, t.totalFixedAssets],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `day` moves "now" forward for tabs left open overnight
  const { observations, issues: snapshotIssues } = useMemo(() => buildObservations(monthly, yearly, new Date()), [monthly, yearly, day]);
  // Loan records that make liabilities (today's and past) unreliable
  const issues: SnapshotIssue[] = useMemo(
    () => [...t.loans.flatMap((l) => loanIssues(l).map((message) => ({ key: `loan-${l.id}`, message }))), ...snapshotIssues],
    [t.loans, snapshotIssues],
  );

  const records: AttributionRecords = useMemo(
    () => ({ investments: t.allInvestments, properties: t.properties, loans: t.allLoans, bankBalances: t.bankBalances, holdings: [...t.stocks, ...t.funds] }),
    [t.allInvestments, t.properties, t.allLoans, t.bankBalances, t.stocks, t.funds],
  );

  return { live, observations, issues, records, isLoading: t.isLoading, snapsLoading };
}
