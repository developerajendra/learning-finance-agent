'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useQueries } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { budgetQuery } from '@/modules/budget/useBudget';
import { Panel, PanelLink, Segmented, Skeleton } from '@/shared/components/ui';
import { fmtDate, useMoney } from '@/shared/hooks/useMoney';
import { convertToINR } from '@/shared/utils/currency';
import { buildForecast, forecastEvents, forecastMonths, type ForecastPoint } from '@/shared/utils/cashForecast';
import { ymd, type CashEvent } from '@/shared/utils/upcoming';

const ranges = { '30D': 30, '60D': 60, '90D': 90 } as const;
const short = (date: Date) => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const isDaily = (e: CashEvent) => e.id.startsWith('daily-');

function DayTooltip({ active, payload }: { active?: boolean; payload?: { payload: ForecastPoint }[] }) {
  const { M, S } = useMoney();
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const daily = p.movements.filter(isDaily).reduce((sum, e) => sum + e.amount, 0);
  return (
    <div className="max-w-[250px] rounded-xl border border-divider bg-panel p-3 text-xs shadow-md">
      <div className="text-muted">{fmtDate(p.date)}</div>
      <strong className="text-sm">{M(p.balance)}</strong>
      {p.movements.filter(e => !isDaily(e)).map(e => (
        <div key={e.id} className="mt-1 flex justify-between gap-3">
          <span className="truncate">{e.title}{e.expected && ' (est.)'}</span><span>{S(e.amount)}</span>
        </div>
      ))}
      {daily !== 0 && <div className="mt-1">Daily budget (est.) {S(daily)}</div>}
    </div>
  );
}

type Props = {
  cash: number;
  events: { upcoming: CashEvent[]; overdue: CashEvent[] };
  loading: boolean;
  error: boolean;
  stale: boolean;
  historyGap: boolean;
};

export function CashForecastPanel({ cash, events, loading, error, stale, historyGap }: Props) {
  const { C, M, S, currency, hidden } = useMoney();
  const [range, setRange] = useState<keyof typeof ranges>('90D');
  const assumptions = useRef<HTMLDetailsElement>(null);
  const [buffer, setBuffer] = useState(0);
  const [includeIncome, setIncludeIncome] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const today = new Date();
  const days = ranges[range];
  const months = forecastMonths(today, days);
  const budgets = useQueries({ queries: months.map(budgetQuery) });
  if (loading || budgets.some(q => q.isLoading)) return <Panel><Skeleton className="h-96 w-full" /></Panel>;
  if (error || budgets.some(q => q.isError || !q.data)) return (
    <Panel>
      <h2 className="text-lg font-semibold">Cash flow forecast</h2>
      <p className="mt-2 text-sm text-warn">Some financial records could not load. Refresh to retry the forecast.</p>
    </Panel>
  );

  const planned = forecastEvents(today, events.upcoming, budgets.map((q, i) => ({ month: months[i], ...q.data! })));
  const forecast = buildForecast(today, cash, includeIncome ? planned : planned.filter(e => e.amount < 0), days, buffer);
  const { points, lowest, shortfall, breach, periods, inflow, outflow, closing } = forecast;
  const movements = points.flatMap(p => p.movements);
  const dated = movements.filter(e => !isDaily(e));
  const spending = new Map<string, number>();
  for (const e of movements.filter(isDaily)) spending.set(e.title, (spending.get(e.title) ?? 0) - e.amount);
  const dailyTotal = Array.from(spending.values()).reduce((sum, value) => sum + value, 0);
  const todayCount = events.upcoming.filter(e => e.date === ymd(today)).length;
  const noExpensePlan = !movements.some(e => e.amount < 0 && (isDaily(e) || e.id.startsWith('plan-')));
  const warnings = [stale && 'Check bank balances', historyGap && 'Incomplete history', noExpensePlan && 'No budget expenses included'].filter(Boolean);
  const last = points[days].date;
  const show = (day: number) => day === 0 ? 'Today' : short(points[day].date);
  const net = closing - cash;

  return (
    <Panel className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[19px] font-semibold">Cash flow forecast</h2>
        <Segmented<keyof typeof ranges> className="seg-sm" ariaLabel="Forecast horizon"
          options={['30D', '60D', '90D']} value={range} onChange={setRange} />
      </div>
      {warnings.length > 0 && (
        <a href="#forecast-assumptions" onClick={() => { if (assumptions.current) assumptions.current.open = true; }} className="mt-2 flex items-center gap-1.5 text-xs text-warn hover:underline">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />{warnings.join(' · ')}
        </a>
      )}
      <div className="mt-4 text-[13px] text-muted">Projected cash on {fmtDate(last)}{!includeIncome && ' · Outflows only'}</div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 tabular-nums">
        <strong className={`text-[clamp(24px,3vw,34px)] leading-tight tracking-tight ${closing < 0 ? 'text-loss' : ''}`}>{M(closing)}</strong>
        <span className={`text-sm font-medium ${net < 0 ? 'text-loss' : net > 0 ? 'text-gain' : 'text-muted'}`}>{S(net, { compact: true })} net</span>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-tile px-3 py-3 text-xs text-muted">
        <div><dt>Current cash</dt><dd className="mt-1 text-sm font-semibold text-ink" title={M(cash)}>{C(cash)}</dd></div>
        <div><dt>Inflows</dt><dd title={M(inflow)} className="mt-1 text-sm font-semibold text-gain">{C(inflow)}</dd></div>
        <div><dt>Outflows</dt><dd title={M(outflow)} className="mt-1 text-sm font-semibold text-loss">{C(outflow)}</dd></div>
      </dl>

      <div className="mt-3 h-[182px]" aria-label="Daily projected cash balance">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 10, right: 23, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-divider)" strokeDasharray="3 5" />
            <XAxis dataKey="day" ticks={[0, days / 3, 2 * days / 3, days]} tickFormatter={show}
              tick={{ fontSize: 11, fill: 'var(--color-neutral-600)' }} axisLine={false} tickLine={false} padding={{ left: 5 }} />
            <YAxis width={70} domain={['auto', 'auto']} tickFormatter={C} tickCount={4}
              tick={{ fontSize: 11, fill: 'var(--color-neutral-600)' }} axisLine={false} tickLine={false} />
            <Tooltip content={<DayTooltip />} cursor={{ stroke: 'var(--color-divider)' }} />
            {shortfall && <ReferenceLine y={0} stroke="var(--fin-loss)" strokeDasharray="4 3" ifOverflow="extendDomain" />}
            {buffer > 0 && <ReferenceLine y={buffer} stroke="var(--fin-warn)" strokeDasharray="5 4" ifOverflow="extendDomain" />}
            <Line dataKey="balance" type="stepAfter" stroke="var(--color-accent)" strokeWidth={2.2}
              dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[13px]">
        <span className="text-muted">Lowest cash · {show(lowest.day)}</span>
        <strong className={lowest.balance < 0 ? 'text-loss' : ''}>{M(lowest.balance)}</strong>
      </div>
      {shortfall ? (
        <p role="status" className="mt-2 rounded-lg bg-loss-bg px-3 py-2 text-[13px] text-loss">
          Cash turns negative {shortfall.day ? 'on ' + show(shortfall.day) : 'today'}. Largest shortfall {M(-lowest.balance)}.
        </p>
      ) : breach ? (
        <p role="status" className="mt-2 rounded-lg bg-warn-bg px-3 py-2 text-[13px] text-warn">
          First below your buffer · {show(breach.day)}. Largest gap {M(buffer - lowest.balance)}.
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={includeIncome} onChange={e => setIncludeIncome(e.target.checked)} />
          Include inflows
        </label>
        <label className="flex items-center gap-2">
          {buffer > 0 && <span aria-hidden className="w-4 border-t border-dashed border-warn" />}
          Cash buffer ({currency})
          {hidden ? '••••' : <input key={currency} aria-label="Minimum cash buffer" className="w-24 rounded-lg border border-divider bg-panel px-2 py-1 text-right text-ink"
            type="number" min="0" step="any" placeholder="0" defaultValue={buffer ? buffer / convertToINR(1, currency) : ''}
            onChange={e => setBuffer(convertToINR(Math.max(0, e.target.valueAsNumber || 0), currency))} />}
        </label>
      </div>

      <details className="mt-4 border-t border-divider py-3 text-[13px]">
        <summary className="cursor-pointer font-semibold">Monthly breakdown · 30-day periods</summary>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-right text-xs tabular-nums">
            <thead className="text-muted"><tr><th className="text-left">Days</th><th>In</th><th>Out</th><th>Closing cash</th></tr></thead>
            <tbody>{periods.map(p => (
              <tr key={p.start} className="border-b border-divider">
                <th className="py-2 text-left font-medium">{p.start}–{p.end}<span className="block font-normal text-muted">{show(p.start)} – {show(p.end)}</span></th>
                <td className="text-gain" title={M(p.inflow)}>{C(p.inflow)}</td><td className="text-loss" title={M(p.outflow)}>{C(p.outflow)}</td><td title={M(p.closing)}>{C(p.closing)}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr className="font-semibold"><th className="pt-2 text-left">Total</th><td className="pt-2">{C(inflow)}</td><td className="pt-2">{C(outflow)}</td><td className="pt-2">{C(closing)}</td></tr></tfoot>
          </table>
        </div>
      </details>

      <div className="flex flex-wrap items-center justify-between gap-1 border-t border-divider pt-3">
        <h3 className="text-sm font-semibold">Upcoming movements</h3>
        <PanelLink href="/upcoming">Calendar →</PanelLink>
      </div>
      {!dated.length && <p className="mt-2 text-sm text-muted">No dated movements in this view.</p>}
      <ul>
        {dated.slice(0, expanded ? undefined : 3).map(e => (
          <li key={e.id}>
            <Link href={e.href} className="flex items-center gap-2 py-2 text-[13px] hover:text-accent-700">
              <span className="w-12 shrink-0 text-xs text-muted">{short(new Date(e.date + 'T00:00:00'))}</span>
              {e.amount > 0 ? <ArrowDownLeft className="h-4 w-4 shrink-0 text-gain" /> : <ArrowUpRight className="h-4 w-4 shrink-0 text-loss" />}
              <span className="min-w-0 flex-1 truncate" title={e.sub}>{e.title}{e.expected && <span className="text-xs text-muted"> · est.</span>}</span>
              <span className={e.amount > 0 ? 'text-gain' : 'text-loss'}>{S(e.amount, { compact: true })}</span>
            </Link>
          </li>
        ))}
      </ul>
      {dated.length > 3 && <PanelLink onClick={() => setExpanded(!expanded)}>{expanded ? 'Show fewer' : `Show all ${dated.length} movements`}</PanelLink>}
      {dailyTotal > 0 && (
        <details className="mt-2 text-xs text-muted">
          <summary className="cursor-pointer">Estimated daily spending · {M(dailyTotal)} over {days} days</summary>
          <ul className="mt-2 space-y-1 pl-4">
            {Array.from(spending, ([name, amount]) => (
              <li key={name} className="flex justify-between gap-2"><span>{name}</span><span>{M(amount)}</span></li>
            ))}
          </ul>
          <Link href="/budget" className="mt-2 inline-block pl-4 text-accent-700 hover:underline">Review budget →</Link>
        </details>
      )}
      <details ref={assumptions} id="forecast-assumptions" className="mt-3 scroll-mt-20 border-t border-divider pt-3 text-xs leading-relaxed text-muted">
        <summary className="cursor-pointer font-medium text-ink">Forecast assumptions</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">
          {stale && <li><Link className="text-accent-700 underline" href="/portfolio/bank-balances">Review bank balances</Link> before relying on this estimate. Some balances are stale or missing.</li>}
          {historyGap && <li>Recent transaction history is incomplete. Unbudgeted living costs may be missing.</li>}
          <li>Today’s available bank cash is the opening balance. Projections use end-of-day balances from tomorrow. Today’s {todayCount} scheduled items and {events.overdue.length} overdue items are excluded. Check the calendar for unpaid amounts.</li>
          <li>EMIs, subscriptions, ledger payments and maturity proceeds use scheduled dates. Receipts may arrive late. Deposits tagged auto-renew or reinvest are excluded.</li>
          <li><Link href="/budget" className="text-accent-700 underline">Budget</Link> amounts are reduced by recorded payments. Undated expenses are prorated daily, and undated income falls on the last day of the month.</li>
          <li>Budget salary takes priority. Otherwise we project the last one or two salary credits only if the latest is within 45 days. Other past transactions are not repeated.</li>
          <li>The buffer is a warning threshold for this visit. It does not reduce available cash.</li>
        </ul>
      </details>
    </Panel>
  );
}
