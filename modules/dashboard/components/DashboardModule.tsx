'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { NW_RANGES } from '@/shared/utils/netWorthHistory';
import { NetWorthProjection } from './NetWorthProjection';
import { LoanPanel } from './LoanPanel';
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Wallet, CreditCard } from 'lucide-react';
import { useFinancialData } from '@/shared/hooks/useFinancialData';
import { usePortfolioTotals, daysUntil } from '@/shared/hooks/usePortfolioTotals';
import { useMoney, fmtDate } from '@/shared/hooks/useMoney';
import { buildCashEvents } from '@/shared/utils/upcoming';
import { healthChecks, liquidityLadder, monthlyFlows, recentCashFlows } from '@/shared/utils/insights';
import { getCurrentInvestmentValue } from '@/shared/utils/investmentValue';
import { personalLedgerOutstanding } from '@/shared/utils/receivables';
import { CashForecastPanel } from './CashForecastPanel';
import { NetWorthPanel, useDashboardTrend } from './NetWorthPanel';
import { SubscriptionsCard } from '@/modules/subscriptions/components/SubscriptionsModule';
import { useSubscriptions } from '@/modules/subscriptions/useSubscriptions';
import {
  AllocationPanel,
  AttentionPanel,
  BalanceSheetPanel,
  CashFlowPanel,
  FreshnessPanel,
  HealthPanel,
  LadderPanel,
  StatCard,
  freshness,
  type AttentionItem,
  type FreshnessRow,
} from './OverviewPanels';

const latest = (dates: (string | undefined | null)[]) => dates.filter(Boolean).sort().pop() ?? null;
const oldest = (dates: (string | undefined | null)[]) => dates.filter(Boolean).sort()[0] ?? null;

function useDashboardSources() {
  const t = usePortfolioTotals();
  const market = t.byKey.stocks.value;
  const property = t.byKey.property.value;
  // Same query key + fetch as the Portfolio page, so the cache is shared (used for freshness only).
  const { data: stocksMeta } = useQuery<{ stocks: any[]; isAuthenticated?: boolean; fromCache?: boolean }>({
    queryKey: ['stocks'],
    queryFn: async () => {
      const response = await fetch('/api/zerodha/stocks');
      if (!response.ok) return { stocks: [] };
      return response.json();
    },
  });

  const freshRows: FreshnessRow[] = useMemo(() => {
    const ppfDate = latest(t.ppfAccounts.map((p) => p.lastUpdated || p.extractedAt));
    const bankOld = oldest(t.cashAccounts.map((b) => b.lastUpdated));
    const loanDate = latest(t.loans.map((l) => l.updatedAt));
    const propDate = latest(t.properties.map((p) => p.updatedAt));
    const zerodha = stocksMeta?.isAuthenticated ? { status: 'Live', tone: 'gain' as const } : { status: 'Cached', tone: 'warn' as const };
    return [
      { label: 'Stocks & mutual funds', source: 'Zerodha', ...zerodha, when: stocksMeta?.isAuthenticated ? 'Connected' : 'Not authenticated' },
      { label: 'Bank balances', source: 'Manual entry', ...freshness(bankOld, 60), when: bankOld ? `Oldest ${fmtDate(bankOld)}` : '—' },
      { label: 'Loans', source: 'Quarterly email', ...freshness(loanDate, 95) },
      { label: 'Provident fund', source: 'EPFO passbook upload', ...freshness(ppfDate, 60) },
      { label: 'Property values', source: 'Owner estimate', status: 'Estimate', tone: 'neutral' as const, when: propDate ? fmtDate(propDate) : '—' },
    ];
  }, [t.ppfAccounts, t.cashAccounts, t.loans, t.properties, stocksMeta]);

  // Stale or estimated inputs behind today's value, from the same rows as the freshness panel
  const valuationNotes = useMemo(() => {
    const notes: string[] = [];
    if (market > 0 && !stocksMeta?.isAuthenticated) notes.push('Stock and fund prices are cached, not live');
    for (const r of freshRows) {
      if (r.label === 'Stocks & mutual funds') continue;
      if (r.status === 'Estimate' && property > 0) notes.push(`Property is an owner estimate (updated ${r.when})`);
      else if (r.status === 'Stale' || r.status === 'Partly stale') notes.push(`${r.label} ${r.status.toLowerCase()} · ${r.when.replace(/^Oldest/, 'oldest')}`);
    }
    return notes;
  }, [freshRows, stocksMeta, market, property]);

  return { t, freshRows, valuationNotes };
}

export function DashboardModule() {
  const { t, valuationNotes } = useDashboardSources();
  const trend = useDashboardTrend(valuationNotes);
  const overdue = t.bankBalances.some(b => (b.tags?.includes('receivable') || b.tags?.includes('payable')) &&
    !b.paidDate && (daysUntil(b.dueDate) ?? 0) < 0) ||
    t.investments.some(i => (daysUntil(i.maturityDate) ?? 0) < 0);
  return (
    <div className="space-y-4">
      <h1 className="sr-only">Dashboard</h1>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <NetWorthPanel trend={trend} />
        <AllocationPanel portfolio={t} view={trend.view} onChange={trend.setView} />
      </div>
      <LoanPanel portfolio={t} />
      <NetWorthProjection view={trend.view} onChange={trend.setView} portfolio={t} review={valuationNotes.length > 0 || trend.totalsMismatch} />
      <div className="flex flex-wrap items-center gap-4 pb-5 text-sm">
        {overdue && <Link href="/dashboard/details#attention" className="text-warn hover:underline">Review overdue items</Link>}
        <Link href="/dashboard/details" className="font-medium text-accent-700 hover:underline">View details →</Link>
      </div>
    </div>
  );
}

export function DashboardDetails() {
  const { t, freshRows, valuationNotes } = useDashboardSources();
  const params = useSearchParams();
  const range = NW_RANGES.find(r => r === params.get('range'));
  const view = params.get('view');
  const trend = useDashboardTrend(valuationNotes, range, view === 'liquid' || view === 'locked' ? view : 'all');
  const { transactions, transactionsError, isLoading: txLoading } = useFinancialData();
  const { M } = useMoney();
  const flows = useMemo(() => monthlyFlows(transactions), [transactions]);
  const recent = useMemo(() => recentCashFlows(flows), [flows]);
  const ref = recent[0].flow ?? null;
  const { active: subscriptions, isLoading: subsLoading, isError: subsError } = useSubscriptions();
  const events = useMemo(
    () => buildCashEvents({ loans: t.loans, investments: t.investments, bankBalances: t.bankBalances, transactions, subscriptions }, 4),
    [t.loans, t.investments, t.bankBalances, transactions, subscriptions],
  );

  const market = t.byKey.stocks.value;
  const retirement = t.byKey.pf.value;
  const property = t.byKey.property.value;
  const receivables = t.byKey.recv.value;
  const emi = t.activeLoans.reduce((s, l) => s + (l.emiAmount || 0), 0);

  const largest = useMemo(() => {
    const candidates = [
      ...t.deposits.map((i) => ({ label: i.name, value: getCurrentInvestmentValue(i) })),
      ...t.stocks.map((s: any) => ({ label: s.tradingsymbol, value: (s.last_price || 0) * (s.quantity || 0) })),
      ...t.funds.map((f: any) => ({ label: f.fund_name || f.tradingsymbol, value: (f.last_price || 0) * (f.quantity || 0) })),
      ...t.ppfAccounts.map((p) => ({ label: `EPF · ${p.establishmentName || p.memberName || 'account'}`, value: p.grandTotal || 0 })),
      ...t.cashAccounts.map((b) => ({ label: b.bankName, value: b.balance || 0 })),
    ];
    return candidates.sort((a, b) => b.value - a.value)[0] ?? null;
  }, [t.deposits, t.stocks, t.funds, t.ppfAccounts, t.cashAccounts]);

  const rungs = useMemo(
    () => liquidityLadder({ cashAccounts: t.cashAccounts, deposits: t.deposits, marketValue: market, retirement, property, receivables }),
    [t.cashAccounts, t.deposits, market, retirement, property, receivables],
  );

  const cash = rungs.find(r => r.key === 'today')?.value ?? 0;
  const checks = useMemo(
    () => healthChecks({ cash, assets: t.assets, netWorth: t.netWorth, liabilities: t.liabilities, market, property, receivables, loans: t.loans, ref, largest }),
    [cash, t.assets, t.netWorth, t.liabilities, market, property, receivables, t.loans, ref, largest],
  );

  const emergencyMonths = ref && ref.expenses > 0 ? cash / ref.expenses : null;

  const attention = useMemo(() => {
    const items: AttentionItem[] = [];
    for (const r of [...t.receivables, ...t.payables]) {
      const d = daysUntil(r.dueDate);
      if (d != null && d < 0 && !r.paidDate) {
        const payable = !!r.tags?.includes('payable');
        const amount = personalLedgerOutstanding(r);
        items.push({ key: `r-${r.id}`, title: payable ? `I owe ${r.bankName} ${M(amount)}` : `${r.bankName} owes ${M(amount)}`, body: `Overdue · ${-d} days · due ${fmtDate(r.dueDate)}`, tone: 'loss', href: '/portfolio/personal-ledger' });
      }
    }
    for (const l of t.activeLoans) {
      const age = (Date.now() - new Date(l.updatedAt).getTime()) / 864e5;
      if (age > 60) items.push({ key: `l-${l.id}`, title: `${l.name} data is ${Math.round(age)} days old`, body: 'Fetch the latest quarterly summary so liabilities reflect recent repayments.', tone: 'warn', href: '/portfolio/loans' });
    }
    if (emergencyMonths != null && emergencyMonths < 6) {
      items.push({ key: 'emergency', title: `Emergency cover is ${emergencyMonths.toFixed(1)} months`, body: `Below the 6-month target · topping cash up needs about ${M((6 - emergencyMonths) * (ref?.expenses ?? 0))}.`, tone: 'warn', href: '/portfolio/bank-balances' });
    }
    for (const e of events.overdue.filter((e) => e.id.startsWith('mat-'))) {
      items.push({ key: e.id, title: `${e.title} not recorded`, body: `${e.sub} — mark it received or reinvested.`, tone: 'neutral', href: e.href });
    }
    return items;
  }, [t.receivables, t.payables, t.activeLoans, emergencyMonths, events.overdue, ref, M]);

  return (
    <div>
      <Link href="/dashboard" className="text-sm text-accent-700 hover:underline">← Dashboard</Link>
      <h1 className="mt-2 text-2xl font-semibold">Dashboard details</h1>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={Wallet}
          label="Available cash"
          value={M(cash)}
          sub={emergencyMonths != null ? `${emergencyMonths.toFixed(1)} months at last month’s outflow` : txLoading ? undefined : 'Cover needs last month’s debits'}
          subTone={emergencyMonths != null && emergencyMonths < 6 ? 'warn' : 'muted'}
          href="/portfolio/bank-balances"
        />
        <StatCard
          icon={CreditCard}
          label="Debt"
          value={M(t.liabilities)}
          sub={t.activeLoans.length ? `EMIs ${M(emi)}/mo` : t.totalPayables ? 'Personal Ledger payables' : 'No active loans'}
          href={t.totalPayables && !t.activeLoans.length ? '/portfolio/personal-ledger' : '/portfolio/loans'}
        />
        <CashFlowPanel rows={recent} loading={txLoading} />
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <CashForecastPanel cash={cash} events={events}
          loading={t.isLoading || txLoading || subsLoading}
          error={t.isError || transactionsError || subsError}
          stale={!t.cashAccounts.length || t.cashAccounts.some(b => freshness(b.lastUpdated, 60).status !== 'Current')}
          historyGap={recent.some(row => !row.flow)}
        />
        <div className="grid min-w-0 gap-4">
          <div id="attention" className="scroll-mt-16"><AttentionPanel items={attention} /></div>
          <LadderPanel rungs={rungs} assets={t.assets} />
        </div>
      </div>

      <div className="mt-4">
        <SubscriptionsCard />
      </div>

      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <HealthPanel checks={txLoading ? [] : checks} />
        <div className="grid min-w-0 gap-4">
          <BalanceSheetPanel assets={t.assets} loans={t.totalLoans} payables={t.totalPayables} netWorth={t.netWorth} />
          <div id="data-health" tabIndex={-1} className="scroll-mt-20">
            <FreshnessPanel rows={freshRows} notes={trend.loading ? [] : trend.historyNotes} period={trend.range} series={trend.v.series} />
          </div>
        </div>
      </div>
    </div>
  );
}
