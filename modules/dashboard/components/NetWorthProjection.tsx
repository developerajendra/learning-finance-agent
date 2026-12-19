'use client';

import Link from 'next/link';
import { useNetWorthHistory } from '@/shared/hooks/useNetWorthHistory';
import { valueOf } from '@/shared/utils/netWorthHistory';
import { useEpfPlans } from '@/shared/hooks/useEpfPlans';
import { epfGrowth, monthKey } from '@/shared/utils/epfPlan';
import { useState } from 'react';
import { ProjectionChart, ProjectionRange } from '@/shared/components/ProjectionChart';
import type { NwView } from '@/shared/utils/netWorthHistory';
import { Panel, Segmented, Skeleton } from '@/shared/components/ui';
import { fmtDate, useMoney } from '@/shared/hooks/useMoney';
import type { AssetClassKey, usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import { horizons, projectWealth } from '@/shared/utils/netWorthProjection';
import { scenarios, type Scenario } from '@/shared/schemas/projections';
import { projectionHoldings } from '@/shared/utils/projectionHoldings';
import { ProjectionEditor } from './ProjectionEditor';
import { useProjectionSettings } from './useProjectionSettings';

type Horizon = keyof typeof horizons;
type Props = { view: NwView; onChange: (view: NwView) => void; portfolio: ReturnType<typeof usePortfolioTotals>; review: boolean };

export function NetWorthProjection({ portfolio: t, review, view, onChange }: Props) {
  const { C, M, S } = useMoney();
  const [range, setRange] = useState<Horizon>('1Y');
  const [scenario, setScenario] = useState<Scenario>('Expected');
  const settings = useProjectionSettings();
  const { observations } = useNetWorthHistory();
  const { prefs } = settings;
  const hasPassbooks = view !== 'liquid' && t.ppfAccounts.length > 0;
  const plans = useEpfPlans(hasPassbooks);
  if (hasPassbooks && plans.isError) return <Panel>Cannot load EPF plans. <button className="text-accent-700" onClick={() => plans.refetch()}>Retry</button></Panel>;
  if (t.isLoading || settings.loading || (hasPassbooks && !plans.data)) return <Panel><Skeleton className="h-72 w-full" /></Panel>;
  if (settings.error) return <Panel>Cannot load your projection settings. <button className="text-accent-700" onClick={() => settings.retry()}>Retry</button></Panel>;
  if (t.isError) return <Panel>Portfolio unavailable. Refresh to retry the projection.</Panel>;

  const label = { all: 'Net worth', liquid: 'Liquid assets', locked: 'Fixed assets' }[view];
  const parts = view === 'all' ? [...t.composition.liquid, ...t.composition.locked] : t.composition[view];
  const balances = Object.fromEntries(t.classes.map(c => [c.key,
    parts.reduce((sum, p) => p.key === c.key ? sum + p.value : sum, 0),
  ])) as Record<AssetClassKey, number>;
  const today = new Date();
  const holdings = projectionHoldings(t, t.fundDirectory ?? {}, today);
  const months = horizons[range];
  const growth = hasPassbooks ? epfGrowth(t.ppfAccounts, plans.data ?? {}, monthKey(today), months) : undefined;
  const input = { epfGrowth: growth, view, today, balances, deposits: t.fixedDeposits, loans: t.activeLoans,
    payables: t.totalPayables, preferences: prefs, ...holdings };
  const estimates: Record<string, number> = {};
  const history: Record<string, number> = {};
  for (const observation of observations) {
    const amount = valueOf(observation, view);
    if (amount == null) continue;
    const estimated = observation.estimated || (view !== 'all' && observation.estimatedSplit);
    (estimated ? estimates : history)[observation.key] = amount;
  }
  const forecast = () => {
    const expected = { ...input, preferences: { ...prefs, real: false }, scenario: 'Expected' as const,
      epfGrowth: hasPassbooks ? epfGrowth(t.ppfAccounts, plans.data ?? {}, monthKey(today), 240) : undefined };
    return Array.from({ length: 241 }, (_, i) => projectWealth(expected, i).netWorth);
  };
  const steps = Math.min(24, months);
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const offset = Math.round(i * months / steps);
    const projections = scenarios.map(name => projectWealth({ ...input, scenario: name }, offset));
    return { ...projections[scenarios.indexOf(scenario)], Conservative: projections[0].netWorth,
      Expected: projections[1].netWorth, Optimistic: projections[2].netWorth };
  });
  const now = points[0];
  const end = points[steps];
  const delta = end.netWorth - now.netWorth;
  const unclassified = holdings.rows.some(r => r.fundId && (prefs.fundTypes[r.fundId] ?? r.type) === 'other');
  const rows: { key: AssetClassKey | 'debt'; label: string; current: number; future: number }[] = t.classes.map(c => ({ key: c.key, label: c.label, current: balances[c.key], future: end.values[c.key] }))
    .filter(r => Math.max(Math.abs(r.current), Math.abs(r.future)) >= 0.5)
    .sort((a, b) => b.current - a.current);
  if (view === 'all') rows.push({ key: 'debt', label: 'Outstanding debt', current: now.debt, future: end.debt });

  return (
    <Panel className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[19px] font-semibold">{view === 'all' ? 'Net Worth Projection' : view === 'liquid' ? 'Liquid Asset Projection' : 'Fixed Asset Projection'}</h2>
        <Segmented<NwView> ariaLabel="Projection type" className="seg-sm" value={view} onChange={onChange}
          options={[{ value: 'all', label: 'Net Worth' }, { value: 'liquid', label: 'Liquid' }, { value: 'locked', label: 'Fixed' }]} />
        <ProjectionRange range={range} setRange={setRange} />
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented<Scenario> ariaLabel="Growth scenario" className="seg-sm" options={scenarios} value={scenario} onChange={setScenario} />
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={prefs.real} disabled={settings.saving}
            onChange={e => settings.update({ ...prefs, real: e.target.checked })} />
          Today’s money · {prefs.inflation}% inflation
        </label>
      </div>
      <div className="mt-5 grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0">
          <div className="text-[13px] text-muted">Estimated {label.toLowerCase()} · {fmtDate(end.date)}</div>
          <div className="mt-1 text-[clamp(25px,2.6vw,36px)] font-bold leading-tight tracking-tight">{M(end.netWorth)}</div>
          <div className="mt-1 text-[13px] text-muted">
            <span className={delta > 0.5 ? 'text-gain' : delta < -0.5 ? 'text-loss' : ''}>{S(delta, { compact: true })}</span> from {C(now.netWorth)} today
          </div>
          <ProjectionChart points={points} scenario={scenario} comparison={{ scope: view, actual: { key: monthKey(today), amount: now.netWorth }, history, estimates, forecast, disabled: settings.dirty, inflation: prefs.real ? prefs.inflation : 0 }} />
        </div>
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full text-right text-[13px] tabular-nums">
            <thead className="text-xs text-muted">
              <tr><th className="pb-2 text-left font-medium">Category</th><th className="pb-2 font-medium">Today</th><th className="pb-2 font-medium">In {range}</th><th className="pb-2 font-medium">Change</th></tr>
            </thead>
            <tbody>{rows.map(r => {
              const change = r.future - r.current;
              const transfer = end.payouts > 0 && (r.key === 'fd' || r.key === 'bank');
              const impact = transfer ? 0 : r.key === 'debt' ? -change : change;
              return (
                <tr key={r.key} className="border-t border-divider">
                  <th className="py-2 pr-2 text-left font-normal">{r.label}</th>
                  <td title={M(r.current)} className="whitespace-nowrap pl-2 text-muted">{C(r.current)}</td>
                  <td title={M(r.future)} className="whitespace-nowrap pl-2 font-medium">{C(r.future)}</td>
                  <td className={`whitespace-nowrap pl-2 ${impact > 0.5 ? 'text-gain' : impact < -0.5 ? 'text-loss' : 'text-muted'}`}>
                    {Math.abs(change) < 0.5 ? '—' : S(change, { compact: true })}
                  </td>
                </tr>
              );
            })}</tbody>
            <tfoot><tr className="border-t border-divider font-semibold">
              <th className="py-2 text-left">{label}</th><td>{C(now.netWorth)}</td><td>{C(end.netWorth)}</td><td>{S(delta, { compact: true })}</td>
            </tr></tfoot>
          </table>
          {growth && <p className="mt-2 text-xs text-muted">
            <Link href="/portfolio/provident-fund" className="font-medium text-accent-700">EPF projection ↗</Link>
            {' · '}{S(growth[scenario][months], { compact: true })} in new contributions and interest before inflation, included in Retirement.
            {' '}Opening balances stay as recorded. Pension and excluded accounts receive no growth.
          </p>}
          {end.payouts > 0 && <p className="mt-1 text-xs text-muted">{prefs.real ? 'Maturing deposits move to liquid cash.' : `${C(end.payouts)} moves from deposits to liquid cash at maturity.`}</p>}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{scenario} · {prefs.real ? 'Inflation-adjusted' : 'Before inflation'} · {prefs.renew ? `FDs renew at ${prefs.renewalRate}%` : 'FD proceeds move to savings'}{view !== 'all' && ' · Debt excluded'}</span>
        {review && <Link href="/dashboard/details#data-health" className="text-warn hover:underline">Review starting balances →</Link>}
      </div>
      {unclassified && <p className="mt-2 text-xs text-warn">
        Some funds use the Other rate. Review fund classifications under assumptions.
      </p>}
      <ProjectionEditor {...settings} scenario={scenario} exposures={holdings.rows} />
    </Panel>
  );
}
