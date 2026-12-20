'use client';

import { CardInfo } from './CardInfo';
import Link from 'next/link';
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Panel, Segmented, Skeleton } from '@/shared/components/ui';
import { useMoney, fmtDate } from '@/shared/hooks/useMoney';
import type { usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import { debtChecks, repaymentSeries } from '@/shared/utils/loanSchedule';

const colors = ['#00899c', '#7561c9', '#d97706', '#3974d4', '#be527e', '#478455'];

const ranges = { '3M': 3, '6M': 6, '1Y': 12, '2Y': 24, '3Y': 36, '5Y': 60, '10Y': 120 };
type Range = keyof typeof ranges;

export function LoanPanel({ portfolio: t }: { portfolio: ReturnType<typeof usePortfolioTotals> }) {
  const [range, setRange] = useState<Range>('1Y');
  const { M, C, hidden } = useMoney();
  if (t.isLoading) return <Skeleton className="h-48 w-full" />;
  if (t.isError) return <Panel>Loan balances unavailable. Refresh the page to retry.</Panel>;
  const loans = t.activeLoans;
  const slices = loans.filter(l => l.outstandingAmount > 0).map((loan, index) => ({
    loan, value: loan.outstandingAmount, fill: colors[index % colors.length],
  }));
  const months = ranges[range];
  const rows = repaymentSeries(loans, months);
  const end = rows[months];
  const checks = debtChecks(t);
  const emi = loans.reduce((sum, l) => sum + (l.outstandingAmount > 0 ? l.emiAmount : 0), 0);
  return <Panel className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <h2 className="text-[19px] font-semibold">Loans &amp; liabilities</h2>
        <CardInfo label="Debt and repayment details">
          <p>Assets {M(t.assets)} − debt {M(t.liabilities)} = net worth {M(t.netWorth)}</p>
          <p>Repayment assumes unchanged rates and EMIs. Personal payables count toward total debt only.</p>
          {loans.map(loan => {
            const change = loan.changes?.at(-1);
            return <div key={loan.id}>
              <strong>{loan.name}</strong>
              <p>{loan.interestRate}% interest · EMI {M(loan.emiAmount)}</p>
              <p>{loan.outstandingSource === 'statement' ? 'Statement' : 'Recorded'} · {fmtDate(loan.balanceDate ?? loan.updatedAt)}</p>
              {!hidden && change?.note && loan.outstandingSource === 'record' && <p>{change.note}</p>}
            </div>;
          })}
        </CardInfo>
      </div>
      <Link href="/portfolio/loans" className="text-sm font-medium text-accent-700 hover:underline">Manage →</Link>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
      {[
        ['Total debt', M(t.liabilities)],
        ['Monthly EMI', M(emi)],
        ['12M payments', M(repaymentSeries(loans, 12)[12].payments)],
        ['Debt / assets', t.assets > 0 ? (100 * t.liabilities / t.assets).toFixed(2) + '%' : '—'],
      ].map(([title, amount]) => <div key={title}><div className="text-xs text-muted">{title}</div>
        <div className="mt-1 text-lg font-semibold tabular-nums">{amount}</div></div>)}
    </div>
    {t.totalPayables > 0 && <Link className="mt-2 block text-sm text-accent-700" href="/portfolio/personal-ledger">
      Personal payables {M(t.totalPayables)} →
    </Link>}
    {slices.length > 0 ? <div className="mt-5 grid min-w-0 gap-6 border-t border-divider pt-4 lg:grid-cols-2">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">Outstanding loans</h3>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-4">
          <div className="relative h-44 w-44 shrink-0" aria-hidden="true">
            <PieChart width={176} height={176}>
              <Pie data={slices} dataKey="value" nameKey="name" innerRadius={57} outerRadius={84}
                startAngle={90} endAngle={-270} paddingAngle={slices.length > 1 ? 2 : 0}
                stroke="none" isAnimationActive={false} />
            </PieChart>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xs text-muted">Outstanding</span>
              <strong className="text-base tabular-nums">{C(t.totalLoans)}</strong>
            </div>
          </div>
          <ul className="min-w-0 flex-1 basis-44 space-y-3 text-sm">
            {slices.map(({ loan, value, fill }) => {
              return <li key={loan.id} className="flex items-baseline gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: fill }} />
                <div className="min-w-0 flex-1 break-words">
                  <div className="flex justify-between gap-2 font-semibold">
                    <span>{loan.name}</span>
                    <span className="tabular-nums">{(100 * value / t.totalLoans).toFixed(1)}%</span>
                  </div>
                  <div className="font-medium">{M(value)}</div>
                </div>
              </li>;
            })}
          </ul>
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Repayment projection</h3>
          <Segmented<Range> className="seg-sm flex-wrap" ariaLabel="Repayment horizon" value={range} onChange={setRange} options={Object.keys(ranges) as Range[]} />
        </div>
        <div className="mt-3 h-[150px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 20, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-divider)" strokeDasharray="3 5" />
              <XAxis type="number" dataKey="month" domain={[0, months]} ticks={[0, Math.round(months / 3), Math.round(2 * months / 3), months]}
                tickFormatter={m => !m ? 'Today' : m % 12 ? m + 'M' : m / 12 + 'Y'} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={C} width={68} tickCount={4} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip content={({ active, payload }) => {
                const row = payload?.[0]?.payload as typeof end | undefined;
                return active && row ? <div className="rounded-xl border border-divider bg-panel p-3 text-xs shadow-md">
                  <strong>{row.month ? 'After ' + row.month + ' months' : 'Today'}</strong>
                  <div>Balance {M(row.outstanding)}</div><div>Principal {M(row.principal)}</div><div>Interest {M(row.interest)}</div>
                </div> : null;
              }} />
              <Line dataKey="outstanding" type="linear" stroke="var(--color-accent)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs text-muted">
          {([['Balance in ' + range, end.outstanding], ['Principal repaid', end.principal], ['Interest paid', end.interest]] as const)
            .map(([title, value]) => <div key={title}>{title}<strong className="mt-1 block text-sm text-ink">{M(value)}</strong></div>)}
        </div>
      </div>
    </div> : <p className="mt-3 text-sm text-muted">No outstanding loans.</p>}
    {checks.map((message, index) => <p key={index} className="mt-2 text-xs text-warn">{message}</p>)}
  </Panel>;
}
