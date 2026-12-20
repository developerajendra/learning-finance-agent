import 'server-only';
import { loadPortfolio, loadStocks, loadMutualFunds } from '@/server/finance/portfolio/service';
import { loadPPFAccounts } from '@/server/finance/provident-fund/ppfStorage';
import { resolveFundTypes } from './fundDirectory';
import { portfolioData } from '@/shared/utils/portfolioData';
import { portfolioTotals } from '@/shared/utils/portfolioTotals';

export async function loadDashboard(userId: string) {
  const [records, stocks, mutualFunds, ppfAccounts] = await Promise.all([
    loadPortfolio(userId), loadStocks(userId), loadMutualFunds(userId), loadPPFAccounts(userId),
  ]);
  const snapshot = {
    investments: records.investments.filter(i => i.isPublished),
    loans: records.loans.filter(l => l.isPublished),
    bankBalances: records.bankBalances.filter(b => b.isPublished),
    properties: records.properties.filter(p => p.isPublished),
    stocks, mutualFunds, ppfAccounts, fundDirectory: resolveFundTypes(mutualFunds),
  };
  return { snapshot, transactions: records.transactions };
}

export async function dashboardReport(userId: string, asOf = new Date()) {
  const { snapshot, transactions } = await loadDashboard(userId);
  return { totals: portfolioTotals(portfolioData(snapshot, false, false, asOf)), transactions };
}
