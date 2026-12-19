'use client';

import { useState } from 'react';
import { Segmented } from './ui';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useProjectionComparison, type Comparison } from '@/shared/hooks/useProjectionComparison';
import { fmtDate, useMoney } from '@/shared/hooks/useMoney';
import { horizons } from '@/shared/utils/netWorthProjection';
import { scenarios, type Scenario } from '@/shared/schemas/projections';

const windows = { '3M': 3, '6M': 6, '1Y': 12, All: Infinity };
type Window = keyof typeof windows;
type Horizon = keyof typeof horizons;
type Point = Record<Scenario, number> & { months: number; date: Date; label?: string; assets?: number; debt?: number };

export function ProjectionRange({ range, setRange }: { range: Horizon; setRange: (range: Horizon) => void }) {
  return (
    <div role="group" aria-label="Projection horizon" className="flex flex-wrap gap-1 rounded-xl bg-tile p-1">
      {(Object.keys(horizons) as Horizon[]).map(h => (
        <button type="button" aria-pressed={range === h} key={h} onClick={() => setRange(h)}
          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium hover:text-accent-700 ${range === h ? 'bg-panel text-accent-700 shadow-sm' : 'text-muted'}`}>{h}</button>
      ))}
    </div>
  );
}

export function ProjectionChart({ points, scenario, comparison }: { points: Point[]; scenario: Scenario; comparison: Comparison }) {
  const { C, M } = useMoney();
  const end = points[points.length - 1];
  const months = end.months;
  const [window, setWindow] = useState<Window>('3M');
  const { past, isError, refetch } = useProjectionComparison(comparison, windows[window]);
  const first = past[0]?.months ?? 0;
  const latest = past.filter(row => row.actual != null).pop();
  const series = [
    ...past.slice(0, -1).map(row => ({ ...row, label: new Date(row.key + '-01T12:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) })),
    { ...points[0], ...past[past.length - 1] },
    ...points.slice(1),
  ];
  const ticks = months >= 36
    ? [0, Math.round(months / 36) * 12, Math.round(months / 18) * 12, months]
    : [0, Math.round(months / 3), Math.round(2 * months / 3), months];
  if (first < 0) {
    const step = Math.ceil(-first / 3);
    for (let i = step; i < -first; i += step) ticks.unshift(-i);
    ticks.unshift(first);
  }
  const pastLabel = (m: number) => new Date(past[m - first].key + '-01T12:00:00')
    .toLocaleDateString('en-IN', { month: 'short', year: first < -12 ? '2-digit' : undefined });
  return <>
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      History
      <Segmented<Window> ariaLabel="Projection history" className="seg-sm" options={['3M', '6M', '1Y', 'All']} value={window} onChange={setWindow} />
    </div>
    <div className="mt-4 h-[202px]">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={series} margin={{ top: 8, right: 25, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-divider)" strokeDasharray="3 5" />
          <XAxis dataKey="months" type="number" domain={[first, months]} padding={{ left: 6 }} ticks={ticks}
            tickFormatter={m => m < 0 ? pastLabel(m) : !m ? 'Today' : m % 12 ? `${m}M` : `${m / 12}Y`}
            axisLine={false} tickLine={false} tick={{ fill: 'var(--color-neutral-600)', fontSize: 11 }} />
          <YAxis width={70} tickCount={4} domain={['auto', 'auto']} tickFormatter={C}
            axisLine={false} tickLine={false} tick={{ fill: 'var(--color-neutral-600)', fontSize: 11 }} />
          <Tooltip content={({ active, payload }) => {
            const p = payload?.[0]?.payload as (Point & Partial<typeof past[number]>) | undefined;
            if (!active || !p) return null;
            return <div className="rounded-xl border border-divider bg-panel p-3 text-xs shadow-md">
              <strong>{p.label ?? fmtDate(p.date)}</strong>
              {p.assets != null && p.debt != null && <><div className="mt-1">Assets {M(p.assets)}</div><div>Debt {M(p.debt)}</div></>}
              {p.estimated && <div>Estimated snapshot {M(p.recorded)}</div>}
              {p.actual != null && <div>Actual {M(p.actual)}</div>}
              {p.target != null && <div>Saved Expected {M(p.target)}</div>}
              {p.difference != null && <div>{Math.abs(p.difference) < 0.5 ? 'On target' : M(Math.abs(p.difference)) + (p.difference > 0 ? ' ahead' : ' behind')}</div>}
              {p.months >= 0 && scenarios.map(name => <div key={name} className={name === scenario ? 'mt-1 font-semibold' : 'mt-1 text-muted'}>{name} {M(p[name])}</div>)}
            </div>;
          }} />
          {scenarios.filter(name => name !== scenario).map(name => (
            <Line key={name} dataKey={name} type="linear" stroke="var(--color-neutral-600)" strokeOpacity={0.55}
              strokeDasharray={name === 'Conservative' ? '2 3' : '6 4'} dot={false} activeDot={false} isAnimationActive={false} />
          ))}
          <Line dataKey={scenario} type="linear" stroke="var(--color-accent)" strokeWidth={2.5}
            dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          <Line dataKey="target" type="linear" stroke="var(--color-accent)" strokeDasharray="5 3" strokeWidth={2}
            dot={false} activeDot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
          <Line dataKey="recorded" type="linear" stroke="#3677ef" strokeWidth={2.5} connectNulls={false}
            dot={({ cx, cy, payload, index }) => payload.recorded == null ? <g key={index} /> :
              <circle key={index} cx={cx} cy={cy} r={3.5} fill={payload.estimated ? 'var(--panel-bg)' : '#3677ef'} stroke="#3677ef" strokeWidth={1.5} />} activeDot={{ r: 5 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <div className="my-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
      {past.some(row => row.estimated) && <span>○ Estimated snapshot</span>}
      {!isError && past.length === 1 && <span>No earlier records available</span>}
      {isError ? <button className="text-warn" onClick={() => refetch()}>Actuals unavailable · Retry</button> : latest ? <>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-[#3677ef]" />Actual {C(latest.actual)}</span>
        {latest.target != null && <span><span className="mr-1 inline-block w-4 border-t-2 border-dashed border-accent-700 align-middle" />Saved Expected {C(latest.target)}</span>}
        {latest.difference != null && <strong>{Math.abs(latest.difference) < 0.5 ? 'On target' : M(Math.abs(latest.difference)) + (latest.difference > 0 ? ' ahead' : ' behind')}</strong>}
        {latest.months < 0 && <span>As of {latest.key}</span>}
      </> : comparison.scope === 'epf' && !comparison.actual ? 'Actuals pending matching passbook months' : null}
    </div>
    <div className="mt-1 grid grid-cols-3 gap-1 text-xs tabular-nums">
      {scenarios.map(name => <div key={name} className={name === scenario ? 'font-semibold text-accent-700' : 'text-muted'}>
        {name}<span className="mt-1 block">{C(end[name])}</span>
      </div>)}
    </div>
  </>;
}
