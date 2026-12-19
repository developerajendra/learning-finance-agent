'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, Droplets, Layers, Building2 } from 'lucide-react';
import { Panel, Segmented, Tag, Skeleton } from '@/shared/components/ui';
import { useMoney, fmtDate, monthShort, pct } from '@/shared/hooks/useMoney';
import { useNetWorthHistory } from '@/shared/hooks/useNetWorthHistory';
import { NW_RANGES, chartHistory, chartTicks, buildPeriod, monthToDate, periodNotes, sumAssets, valueOf, type ChartPoint, type NwRange, type NwView } from '@/shared/utils/netWorthHistory';
import { attributeChange } from '@/shared/utils/netWorthAttribution';

/**
 * Liquid = cash you could raise within days (bank balances, market holdings, liquid deposits,
 * receivables). Locked = property, fixed-marked assets, PPF/NPS and EPF.
 * Loans are not allocated to either, so both are asset values, not net worth.
 */
export const NW_VIEWS: Record<NwView, { eyebrow: string; series: string; note: string }> = {
  all: { eyebrow: 'Net worth', series: 'Net worth', note: 'Assets less liabilities' },
  liquid: { eyebrow: 'Liquid assets', series: 'Liquid assets', note: 'Cash, markets, receivables and other liquid holdings' },
  locked: { eyebrow: 'Fixed assets', series: 'Fixed assets', note: 'Property, retirement and fixed holdings' },
};

export const RANGE_LABEL: Record<NwRange, string> = { '3M': '3 months', '6M': '6 months', YTD: 'year to date', '1Y': '1 year', '3Y': '3 years', '5Y': '5 years', All: 'all history' };

export function useDashboardTrend(valuationNotes: string[], initialRange: NwRange = '1Y', initialView: NwView = 'all') {
  const { M } = useMoney();
  const { live, observations, issues, records, isLoading, snapsLoading } = useNetWorthHistory();
  const [range, setRange] = useState<NwRange>(initialRange);
  const [view, setView] = useState<NwView>(initialView);
  const v = NW_VIEWS[view];
  const current = valueOf(live, view) ?? 0;

  const now = new Date();
  const day = now.toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `day` moves "now" forward for tabs left open overnight
  const period = useMemo(() => buildPeriod(observations, live, range, view, new Date()), [observations, live, range, view, day]);
  const { points, opening } = period;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const attribution = useMemo(() => (opening && view === 'all' ? attributeChange(opening, live, records, new Date()) : null), [opening, live, records, view, day]);
  const loading = isLoading || snapsLoading;
  const recent = points.length > 2 ? monthToDate(points) : null;
  const gaps = points.filter(p => p.value == null).length;
  const historyNotes = periodNotes(period, view, issues, { date: fmtDate, money: (n) => M(n) });

  // Card total must agree with the balance sheet
  const totalsMismatch =
    Math.abs(sumAssets(live.balances) - live.assets) > 1 || Math.abs((live.liquid ?? 0) + (live.locked ?? 0) - live.assets) > 1 || Math.abs(live.assets - live.liabilities - live.netWorth) > 1;

  if (totalsMismatch) historyNotes.unshift('Current totals disagree with the balance sheet. Check Portfolio.');
  return { period, live, range, setRange, view, setView, v, current, now, attribution, loading,
    recent, gaps, historyNotes, valuationNotes, isLoading, totalsMismatch };
}

export function NetWorthPanel({ trend }: { trend: ReturnType<typeof useDashboardTrend> }) {
  const { M, C, S } = useMoney();
  const { period, live, range, setRange, view, setView, v, current, now, attribution, loading,
    recent, gaps, isLoading, totalsMismatch } = trend;
  const { points, months, openingTarget, change } = period;
  const [width, setWidth] = useState(480);
  const [year, setYear] = useState<number | null>(null);
  const years = Array.from(new Set(points.map(p => new Date(p.t).getFullYear())));
  const { data, stride } = chartHistory(points, year);
  const verified = data.filter(p => p.value != null);
  const ticks = chartTicks(data, width);
  const today = points[points.length - 1].t;
  const close = ticks[ticks.length - (ticks[ticks.length - 1] === today ? 2 : 1)];
  const tickLabel = (t: number) => {
    if (t === today) return 'Today';
    const d = new Date(t);
    const month = monthShort(d.getMonth() + 1);
    if (year != null || years.length < 2) return month;
    if (months.length > 12 && d.getMonth() === 11 && t !== close) return String(d.getFullYear());
    return months.length > 12 || t === months[0] ? `${month} ’${String(d.getFullYear()).slice(2)}` : month;
  };

  const tone = (x: number) => (x > 0.5 ? 'gain' : x < -0.5 ? 'loss' : 'neutral');
  const openingLabel = openingTarget ? fmtDate(openingTarget) : null;

  return (
    <Panel className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="eyebrow">{v.eyebrow}</div>
        <Segmented<NwView>
          className="seg-sm"
          ariaLabel="Show net worth, or liquid or fixed asset value"
          value={view}
          onChange={setView}
          options={[
            { value: 'all', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.all.note}><Layers className="h-3.5 w-3.5" />Net Worth</span> },
            { value: 'liquid', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.liquid.note}><Droplets className="h-3.5 w-3.5" />Liquid</span> },
            { value: 'locked', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.locked.note}><Building2 className="h-3.5 w-3.5" />Fixed</span> },
          ]}
        />
      </div>

      {isLoading ? (
        <Skeleton className="mt-3 h-12 w-72 max-w-full" />
      ) : (
        <div className="mt-2 text-[clamp(26px,4.2vw,44px)] font-bold leading-none tracking-[-0.035em] text-ink">{M(current)}</div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {loading ? (
          <Skeleton className="h-7 w-56" />
        ) : period.openingConflict || totalsMismatch ? (
          <span className="text-[13px] text-muted">{range} change pending review</span>
        ) : change ? (
          <>
            <Tag tone={tone(change.abs)}>
              <span className="font-semibold">
                {change.abs > 0.5 ? '▲ ' : change.abs < -0.5 ? '▼ ' : ''}
                {S(change.abs)}
                {change.pct != null && ` (${change.pct >= 0 ? '+' : '−'}${pct(Math.abs(change.pct))})`}
              </span>
            </Tag>
            <span className="text-[13px] text-muted">
              {range === 'YTD' ? 'YTD' : RANGE_LABEL[range]} · since {openingLabel}
              {points[0]?.estimated && ' (estimate)'}
            </span>
          </>
        ) : (
          <span className="text-[13px] text-muted">
            {range} change unavailable{openingLabel && ` · No comparable value for ${openingLabel}`}
          </span>
        )}
      </div>

      <p className="mt-2 text-[12.5px] text-muted">
        As of {fmtDate(now)}{view === 'all' && ` · ${v.note}`}
        {view !== 'all' && !isLoading && live.assets > 0 && ` · ${pct((current / live.assets) * 100)} of assets`}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Segmented<NwRange> className="flex-wrap [&>button]:px-2" options={NW_RANGES} value={range} onChange={r => { setYear(null); setRange(r); }} ariaLabel="Chart period" />
        {!loading && recent && (
          <span className="text-[13px] text-muted">
            Since {fmtDate(recent.date)}{recent.estimated && ' (est.)'}{' '}
            <strong className={recent.abs < 0 ? 'text-loss' : recent.abs > 0 ? 'text-gain' : 'text-ink'}>
              {S(recent.abs, { compact: true })}
            </strong>
          </span>
        )}
      </div>

      {!loading && months.length > 12 && (
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          Chart only
          <select className="rounded border bg-transparent px-2 py-1 text-ink" value={year ?? ''}
            onChange={e => setYear(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Full period</option>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          {stride === 12 ? 'Year-end' : stride === 3 ? 'Quarter-end' : 'Monthly'}
        </label>
      )}
      <div className={loading || verified.length >= 2 ? "mt-3 h-[180px]" : "mt-3"}>
        {loading ? (
          <Skeleton className="h-full w-full" />
        ) : verified.length < 2 ? (
          <p className="text-[13px] text-muted">
            {verified.length ? `${fmtDate(new Date(verified[0].t))} · ${M(verified[0].value)}` : 'No comparable values for this selection.'}
            {' '}Two values are needed to show a trend.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height="100%" onResize={w => setWidth(w)}>
            <AreaChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--color-accent)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--color-divider)" strokeDasharray="3 5" />
              <XAxis
                interval={0}
                dataKey="t"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                ticks={ticks}
                tickFormatter={tickLabel}
                padding={{ left: 32, right: 42 }}
                axisLine={false}
                tickLine={false}
                tick={({ x, y, payload }) => (
                  <text x={x} y={y + 12} fill="var(--color-neutral-600)" fontSize={12}
                    textAnchor={payload.value === today ? 'start' : payload.value === close ? 'end' : 'middle'}
                    dx={payload.value === today ? 3 : payload.value === close ? -3 : 0}>
                    {tickLabel(payload.value)}
                  </text>
                )}
              />
              <YAxis
                domain={['auto', 'auto']}
                tickFormatter={(x: number) => C(x)}
                width={68}
                tickCount={4}
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'var(--color-neutral-600)', fontSize: 11.5 }}
              />
              <Tooltip cursor={{ stroke: 'var(--color-divider)' }} content={<PointTooltip series={v.series} view={view} />} />
              <Area
                type="linear"
                dataKey="value"
                stroke="var(--color-accent)"
                strokeWidth={2}
                fill="url(#nwFill)"
                connectNulls={false}
                dot={(p: { cx?: number; cy?: number; index: number; payload: ChartPoint }) =>
                  p.payload.value == null || p.cx == null || p.cy == null ? (
                    <g key={p.index} />
                  ) : (
                    <circle
                      key={p.index}
                      cx={p.cx}
                      cy={p.cy}
                      r={p.payload.live ? 4.5 : 3.5}
                      fill={!p.payload.estimated ? 'var(--color-accent)' : 'var(--panel-bg)'}
                      stroke="var(--color-accent)"
                      strokeWidth={1.6}
                    />
                  )
                }
                activeDot={{ r: 5, fill: 'var(--color-accent)' }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {!loading && points.length >= 2 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
            {points.some(p => p.estimated) && '○ Estimated · '}
            {year != null && 'Full period · '}{months.length - gaps} of {months.length} month-ends
            {gaps > 0 && ' · Gaps indicate unavailable values'}
          </span>
          <Link href={`/performance?period=${range}`} className="inline-flex items-center gap-1 font-semibold text-accent-700 hover:underline">
            Performance <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {!loading && !period.openingConflict && !totalsMismatch && attribution && (
        <details className="mt-4 border-t border-divider pt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">
            Change breakdown
            <span className="ml-2 font-normal text-muted">{S(attribution.remainder.amount, { compact: true })} unattributed</span>
          </summary>
          <ul className="mt-1.5 space-y-1">
            {attribution.items.map((i) => (
              <li key={i.key} className="flex items-center gap-2 text-[13.5px]" title={i.detail}>
                <span className="flex-1">
                  {i.label}
                  {i.basis === 'estimated' && <span className="ml-1.5 text-[12px] text-muted">est.</span>}
                </span>
                {i.amount == null ? (
                  <span className="text-[12.5px] text-muted">can&rsquo;t measure</span>
                ) : (
                  <span className={`tabular-nums ${i.amount > 0 ? 'text-gain' : i.amount < 0 ? 'text-loss' : 'text-muted'}`}>{S(i.amount, { compact: true })}</span>
                )}
              </li>
            ))}
            <li className="flex items-center gap-2 text-[13.5px]" title={attribution.remainder.detail}>
              <span className="flex-1 text-muted">{attribution.remainder.label}</span>
              <span className="tabular-nums text-muted">{S(attribution.remainder.amount, { compact: true })}</span>
            </li>
          </ul>
          <p className="mt-2 text-[12.5px] text-muted">Transfers between accounts and principal repayments from tracked cash are excluded. Unattributed change is the difference between the total change and the measured amounts.</p>
        </details>
      )}
    </Panel>
  );
}

function PointTooltip({ active, payload, series, view }: { active?: boolean; payload?: { payload: ChartPoint }[]; series: string; view: NwView }) {
  const { M } = useMoney();
  const p = payload?.[0]?.payload;
  if (!active || !p || p.value == null) return null;
  return (
    <div className="rounded-[12px] px-3 py-2 text-[12.5px]" style={{ background: 'var(--dialog-bg)', boxShadow: 'var(--shadow-md)', color: 'var(--color-text)' }}>
      <div className="font-semibold">{p.live ? `Today, ${fmtDate(new Date(p.t))}` : `Month-end ${fmtDate(new Date(p.t))}`}</div>
      <div className="mt-1 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums">
        <span className="text-muted">{series}</span>
        <span className="text-right font-semibold">{M(p.value)}</span>
        <span className="text-muted">Assets</span>
        <span className="text-right">{M(p.assets)}</span>
        <span className="text-muted">Liabilities</span>
        <span className="text-right">{M(p.liabilities)}</span>
      </div>
      {view !== 'all' && <div className="mt-1 text-muted">Loans aren&rsquo;t allocated to this view</div>}
      {p.estimated && <div className="mt-1 text-warn">{p.estimatedSplit ? 'Estimated split from recorded balances' : 'Estimated month-end value'}</div>}
    </div>
  );
}
