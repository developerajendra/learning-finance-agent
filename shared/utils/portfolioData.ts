import type { FundDirectory } from '@/shared/utils/projectionFunds';
import type { Investment, Loan, Property, BankBalance, PPFAccount, ZerodhaStock, ZerodhaMutualFund } from '@/shared/types';
import { getInvestmentValueAtDate } from '@/shared/utils/investmentValue';
import { isPersonalLedgerPayable, isSettledReceivable, receivableExpected } from '@/shared/utils/receivables';
import { isLockedInvestment } from '@/shared/utils/liquidity';

export interface PortfolioSnapshot {
  investments: Investment[];
  loans: Loan[];
  properties: Property[];
  bankBalances: BankBalance[];
  stocks: ZerodhaStock[];
  mutualFunds: ZerodhaMutualFund[];
  fundDirectory?: FundDirectory;
  ppfAccounts: PPFAccount[];
}

const EMPTY: never[] = [];

export function portfolioData(data?: PortfolioSnapshot, isLoading = false, isError = false, asOf = new Date()) {
  // Closed records are history: the money now lives in another record, so nothing downstream counts them
  const allInvestments = data?.investments ?? (EMPTY as PortfolioSnapshot['investments']);
  const investments = allInvestments.filter((inv) => inv.status !== 'closed');
  const allLoans = data?.loans ?? (EMPTY as PortfolioSnapshot['loans']);
  const loans = allLoans.filter((l) => l.status === 'active');
  const properties = data?.properties ?? (EMPTY as PortfolioSnapshot['properties']);
  const allBankBalances = data?.bankBalances ?? (EMPTY as PortfolioSnapshot['bankBalances']);
  // Paid receivables are history, not assets — the received money lives in another record now
  const bankBalances = allBankBalances.filter((bb) =>
      !isSettledReceivable(bb) &&
      (bb.tags?.includes('receivable') || bb.tags?.includes('payable') || bb.status !== 'closed')
    );
  const stocks = data?.stocks ?? (EMPTY as PortfolioSnapshot['stocks']);
  const mutualFunds = data?.mutualFunds ?? (EMPTY as PortfolioSnapshot['mutualFunds']);
  const ppfAccounts = data?.ppfAccounts ?? (EMPTY as PortfolioSnapshot['ppfAccounts']);

  const stocksData = { stocks };
  const mutualFundsData = { mutualFunds };

  const values = new Map(investments.map(i => [i, getInvestmentValueAtDate(i, asOf)]));
  const currentValue = (investment: Investment) => values.get(investment) ?? getInvestmentValueAtDate(investment, asOf);
  const totalInvestments = investments.reduce((sum, inv) => sum + currentValue(inv), 0);
  const totalLoans = loans.reduce((sum, loan) => sum + loan.outstandingAmount, 0);
  const totalProperties = properties.reduce((sum, prop) => sum + (prop.currentValue || prop.purchasePrice), 0);
  const totalStocks = stocks.reduce((sum, stock) => sum + ((stock.last_price || 0) * (stock.quantity || 0)), 0);
  const totalMutualFunds = mutualFunds.reduce((sum, mf) => sum + ((mf.last_price || 0) * (mf.quantity || 0)), 0);
  const totalPPF = ppfAccounts.reduce((sum, account) => sum + (account.grandTotal || 0), 0);
  const cash = bankBalances.filter(bb => !bb.tags?.includes('receivable') && !isPersonalLedgerPayable(bb));
  const totalBankBalances = cash.reduce((sum, bb) => sum + bb.balance, 0);
  const totalReceivables = bankBalances.filter(bb => bb.tags?.includes('receivable'))
    .reduce((sum, bb) => sum + receivableExpected(bb).total, 0);
  const totalPayables = bankBalances.filter(isPersonalLedgerPayable)
    .reduce((sum, bb) => sum + receivableExpected(bb).total, 0);

  const fixedAssetsFromInvestments = investments.reduce(
    (sum, inv) => sum + (isLockedInvestment(inv) ? currentValue(inv) : 0), 0);
  const fixedAssetsFromProperties = properties.reduce(
    (sum, prop) => sum + (prop.assetType === 'liquid' ? 0 : prop.currentValue || prop.purchasePrice || 0), 0);
  const fixedAssetsFromBankBalances = cash.filter(bb => bb.assetType === 'fixed')
    .reduce((sum, bb) => sum + bb.balance, 0);
  const totalFixedAssets = fixedAssetsFromInvestments + fixedAssetsFromProperties + fixedAssetsFromBankBalances + totalPPF;

  const liquidAssetsFromInvestments = totalInvestments - fixedAssetsFromInvestments;
  const liquidAssetsFromProperties = totalProperties - fixedAssetsFromProperties;
  const liquidAssetsFromBankBalances = totalBankBalances - fixedAssetsFromBankBalances + totalReceivables;

  const totalLiquidAssets =
    liquidAssetsFromInvestments +
    liquidAssetsFromProperties +
    totalStocks +
    totalMutualFunds +
    liquidAssetsFromBankBalances;

  const totalAssetsFromCategories = totalFixedAssets + totalLiquidAssets;
  const netWorth = totalAssetsFromCategories - totalLoans - totalPayables;

  if (process.env.NODE_ENV === 'development') {
    const totalAllAssets =
      totalInvestments + totalProperties + totalStocks + totalMutualFunds + totalPPF + totalBankBalances + totalReceivables;
    const difference = Math.abs(totalAllAssets - totalAssetsFromCategories);
    if (difference > 0.01) {
      console.warn('⚠️ Asset calculation mismatch detected:', {
        'Total All Assets (sum of all categories)': totalAllAssets,
        'Total from Fixed + Liquid': totalAssetsFromCategories,
        'Difference': difference,
      });
    }
  }

  return {
    currentValue,
    totalInvestments,
    totalLoans,
    totalProperties,
    totalStocks,
    totalMutualFunds,
    totalPPF,
    totalBankBalances,
    totalReceivables,
    totalPayables,
    totalFixedAssets,
    fixedAssetsFromProperties,
    fixedAssetsFromBankBalances,
    totalLiquidAssets,
    netWorth,
    isLoading,
    isError,
    investments,
    loans,
    /** every record incl. closed ones — history and period attribution need them */
    allInvestments,
    allLoans,
    properties,
    stocksData,
    mutualFundsData,
    fundDirectory: data?.fundDirectory,
    ppfAccounts,
    bankBalances,
  };
}

