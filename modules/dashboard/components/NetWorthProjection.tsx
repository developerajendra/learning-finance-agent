'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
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
  const { prefs } = settings;
  if (t.isLoading || settings.loading) return <Panel><Skeleton className="h-72 w-full" /></Panel>;
  if (settings.error) return <Panel>Cannot load your projection settings. <button className="text-accent-700" onClick={() => settings.retry()}>Retry</button></Panel>;
  if (t.isError) return <Panel>Portfolio unavailable. Refresh to retry the projection.</Panel>;

  const label = { all: 'Net worth', liquid: 'Liquid assets', locked: 'Fixed assets' }[view];
  const parts = view === 'all' ? [...t.composition.liquid, ...t.composition.locked] : t.composition[view];
  const balances = Object.fromEntries(t.classes.map(c => [c.key,
    parts.reduce((sum, p) => p.key === c.key ? sum + p.value : sum, 0),
  ])) as Record<AssetClassKey, number>;
  const today = new Date();
  const holdings = projectionHoldings(t, t.fundDirectory ?? {}, today);
  const input = { view, today, balances, deposits: t.fixedDeposits, loans: t.activeLoans,
    payables: t.totalPayables, preferences: prefs, ...holdings };
  const months = horizons[range];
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
  const ticks = months >= 36
    ? [0, Math.round(months / 36) * 12, Math.round(months / 18) * 12, months]
    : [0, Math.round(months / 3), Math.round(2 * months / 3), months];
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
        <div role="group" aria-label="Projection horizon" className="flex flex-wrap gap-1 rounded-xl bg-tile p-1">
          {(Object.keys(horizons) as Horizon[]).map(h => (
            <button type="button" aria-pressed={range === h} key={h} onClick={() => setRange(h)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium hover:text-accent-700 ${range === h ? 'bg-panel text-accent-700 shadow-sm' : 'text-muted'}`}>{h}</button>
          ))}
        </div>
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
          <div className="mt-4 h-[202px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 25, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--color-divider)" strokeDasharray="3 5" />
                <XAxis dataKey="months" type="number" domain={[0, months]} ticks={ticks}
                  tickFormatter={m => !m ? 'Today' : m % 12 ? `${m}M` : `${m / 12}Y`}
                  axisLine={false} tickLine={false} tick={{ fill: 'var(--color-neutral-600)', fontSize: 11 }} />
                <YAxis width={70} tickCount={4} domain={['auto', 'auto']} tickFormatter={C}
                  axisLine={false} tickLine={false} tick={{ fill: 'var(--color-neutral-600)', fontSize: 11 }} />
                <Tooltip content={({ active, payload }) => {
                  const p = payload?.[0]?.payload as typeof now | undefined;
                  if (!active || !p) return null;
                  return <div className="rounded-xl border border-divider bg-panel p-3 text-xs shadow-md">
                    <strong>{fmtDate(p.date)}</strong>
                    {view === 'all' && <><div className="mt-1">Assets {M(p.assets)}</div><div>Debt {M(p.debt)}</div></>}
                    {scenarios.map(name => <div key={name} className={name === scenario ? 'mt-1 font-semibold' : 'mt-1 text-muted'}>{name} {M(p[name])}</div>)}
                  </div>;
                }} />
                {scenarios.filter(name => name !== scenario).map(name => (
                  <Line key={name} dataKey={name} type="linear" stroke="var(--color-neutral-600)" strokeOpacity={0.55}
                    strokeDasharray={name === 'Conservative' ? '2 3' : '6 4'} dot={false} activeDot={false} isAnimationActive={false} />
                ))}
                <Line dataKey={scenario} type="linear" stroke="var(--color-accent)" strokeWidth={2.5}
                  dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 grid grid-cols-3 gap-1 text-xs tabular-nums">
            {scenarios.map(name => <div key={name} className={name === scenario ? 'font-semibold text-accent-700' : 'text-muted'}>
              {name}<span className="mt-1 block">{C(end[name])}</span>
            </div>)}
          </div>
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
