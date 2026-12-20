import type { AssetClassKey, usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import type { Investment } from '@/shared/types';
import type { RateKey } from '@/shared/schemas/projections';
import { classifyFund, type FundDirectory } from './projectionFunds';
import { getInvestmentValueAtDate } from './investmentValue';
import { isLockedInvestment } from './liquidity';
import { personalLedgerOutstanding } from './receivables';

export interface Exposure {
  key: AssetClassKey;
  type: RateKey;
  amount: number;
  fixed: boolean;
  name?: string;
  fundId?: string;
  investment?: Investment;
}

export function projectionHoldings(t: ReturnType<typeof usePortfolioTotals>, directory: FundDirectory, today: Date) {
  const rows: Exposure[] = [
    // EPFO passbooks use their monthly ledgers. Only manual retirement investments use generic rates.
    { key: 'stocks', type: 'stocks', amount: t.totalStocks, fixed: false },
  ];
  for (const b of t.cashAccounts) {
    rows.push({ key: 'bank', type: ['savings', 'salary'].includes(b.accountType) ? 'bank' : 'cash',
      amount: b.balance, fixed: b.assetType === 'fixed' });
  }
  for (const f of t.funds) {
    const resolved = directory[f.tradingsymbol] ?? directory[f.fund_name];
    const name = resolved?.name || f.fund_name || f.tradingsymbol;
    rows.push({ key: 'stocks', type: resolved?.type ?? classifyFund(name), fixed: false,
      fundId: 'fund-' + (f.tradingsymbol || name), name, amount: f.last_price * f.quantity });
  }
  for (const i of t.investments) {
    if (i.status === 'closed' || i.type === 'fd') continue;
    const row: Exposure = { key: 'investments', type: 'other', fixed: isLockedInvestment(i),
      amount: getInvestmentValueAtDate(i, today), name: i.name, investment: i };
    if (i.type === 'ppf') {
      row.type = 'ppf';
    } else if (i.type === 'epf' || i.type === 'nps' || i.type === 'retirement-other') {
      row.key = 'pf';
      row.type = i.type === 'retirement-other' ? 'other' : i.type;
    } else if (i.type === 'stocks' || i.type === 'mutual-fund') {
      row.key = 'stocks';
      row.type = i.type === 'stocks' ? 'stocks' : classifyFund(i.name);
      if (i.type === 'mutual-fund') row.fundId = 'manual-' + i.id;
    } else if (/\besops?\b/i.test(i.name)) row.type = 'esop';
    else if (/\bgold\b/i.test(i.name)) row.type = 'gold';
    rows.push(row);
  }
  // Dated receivables already include interest to the due date in the opening balance.
  const annualInterest = t.receivables.reduce((sum, b) => sum + (!b.dueDate && b.issueDate && b.interestRate
    ? personalLedgerOutstanding(b) * b.interestRate / 100 : 0), 0);
  return { rows, annualInterest };
}
