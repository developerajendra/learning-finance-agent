'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowRight, Droplets, Layers, Lock } from 'lucide-react';
import { Panel, Segmented, Tag, Skeleton } from '@/shared/components/ui';
import { useMoney, fmtDate, monthShort, pct } from '@/shared/hooks/useMoney';
import { useNetWorthHistory } from '@/shared/hooks/useNetWorthHistory';
import { buildPeriod, periodNotes, sumAssets, valueOf, type ChartPoint, type NwRange, type NwView } from '@/shared/utils/netWorthHistory';
import { attributeChange } from '@/shared/utils/netWorthAttribution';

/**
 * Liquid = cash you could raise within days (bank balances, market holdings, liquid deposits,
 * receivables). Locked = property, fixed-marked assets, PPF/NPS and EPF.
 * Loans are not allocated to either, so both are asset values, not net worth.
 */
export const NW_VIEWS: Record<NwView, { eyebrow: string; series: string; note: string }> = {
  all: { eyebrow: 'Net worth', series: 'Net worth', note: 'Total assets minus outstanding loan balances' },
  liquid: { eyebrow: 'Liquid asset value', series: 'Liquid assets', note: 'Cash and holdings you could sell within days · asset value, loans not deducted' },
  locked: { eyebrow: 'Locked-in asset value', series: 'Locked-in assets', note: 'Property, fixed assets, PPF/NPS and EPF · asset value, loans not deducted' },
};

export const RANGE_LABEL: Record<NwRange, string> = { '3M': '3 months', '6M': '6 months', YTD: 'year to date', All: 'all history' };

/** Net worth hero: today's balance-sheet total, its change over one selected period, and a month-end trend. */
export function NetWorthPanel({ valuationNotes }: { /** stale or estimated inputs behind today's value */ valuationNotes: string[] }) {
  const { M, C, S } = useMoney();
  const { live, observations, issues, records, isLoading, snapsLoading } = useNetWorthHistory();
  const [range, setRange] = useState<NwRange>('YTD');
  const [view, setView] = useState<NwView>('all');
  const v = NW_VIEWS[view];
  const current = valueOf(live, view) ?? 0;

  const now = new Date();
  const day = now.toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `day` moves "now" forward for tabs left open overnight
  const period = useMemo(() => buildPeriod(observations, live, range, view, new Date()), [observations, live, range, view, day]);
  const { points, months, opening, openingTarget, change } = period;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const attribution = useMemo(() => (opening && view === 'all' ? attributeChange(opening, live, records, new Date()) : null), [opening, live, records, view, day]);
  const notes = periodNotes(period, view, issues, { date: fmtDate, money: (n) => M(n) });

  // Card total must agree with the balance sheet
  const totalsMismatch =
    Math.abs(sumAssets(live.balances) - live.assets) > 1 || Math.abs((live.liquid ?? 0) + (live.locked ?? 0) - live.assets) > 1 || Math.abs(live.assets - live.liabilities - live.netWorth) > 1;

  const verified = points.filter((p) => p.value != null);
  const multiYear = months.length > 0 && new Date(months[0]).getFullYear() !== now.getFullYear();
  const tickLabel = (t: number) => {
    const d = new Date(t);
    return multiYear ? `${monthShort(d.getMonth() + 1)} ’${String(d.getFullYear()).slice(2)}` : monthShort(d.getMonth() + 1);
  };
  // At most ~6 labels, always including the latest month-end
  const step = Math.max(1, Math.ceil(months.length / 6));
  const ticks = months.filter((_, i) => (months.length - 1 - i) % step === 0);

  const tone = (x: number) => (x > 0.5 ? 'gain' : x < -0.5 ? 'loss' : 'neutral');
  const openingLabel = openingTarget ? fmtDate(openingTarget) : null;

  return (
    <Panel className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="eyebrow">{v.eyebrow}</div>
        <Segmented<NwView>
          className="seg-sm"
          ariaLabel="Show net worth, or liquid or locked-in asset value"
          value={view}
          onChange={setView}
          options={[
            { value: 'all', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.all.note}><Layers className="h-3.5 w-3.5" />Net worth</span> },
            { value: 'liquid', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.liquid.note}><Droplets className="h-3.5 w-3.5" />Liquid</span> },
            { value: 'locked', label: <span className="inline-flex items-center gap-1" title={NW_VIEWS.locked.note}><Lock className="h-3.5 w-3.5" />Locked</span> },
          ]}
        />
      </div>

      {isLoading ? (
        <Skeleton className="mt-3 h-12 w-72" />
      ) : (
        <div className="mt-2 text-[clamp(36px,4.2vw,48px)] font-bold leading-none tracking-[-0.035em] text-ink">{M(current)}</div>
      )}
      <p className="mt-1.5 text-[13px] text-muted">
        As of {fmtDate(now)} · {v.note}
        {view !== 'all' && !isLoading && live.assets > 0 && ` · ${pct((current / live.assets) * 100, 0)} of assets`}
      </p>
      {!isLoading && (valuationNotes.length > 0 || totalsMismatch) && (
        <p className="mt-1.5 flex items-start gap-1.5 text-[12.5px] text-warn">
          <AlertTriangle className="mt-[2px] h-3.5 w-3.5 flex-none" aria-hidden />
          <span>{[totalsMismatch && 'Card totals disagree with the balance sheet — check Portfolio', ...valuationNotes].filter(Boolean).join(' · ')}</span>
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {snapsLoading ? (
          <Skeleton className="h-7 w-56" />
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
              {RANGE_LABEL[range]} · {openingLabel}
              {opening?.estimated && ' (estimate)'} → {fmtDate(now)}
            </span>
          </>
        ) : (
          <span className="text-[13px] text-muted">
            {period.openingNotComparable
              ? `The ${openingLabel} snapshot uses an older liquid/locked split, so this change isn't comparable.`
              : range === 'All' || !openingLabel
                ? 'No month-end snapshot yet, so there is no change to show.'
                : `No snapshot for ${openingLabel}, so the ${RANGE_LABEL[range]} change isn't available.`}
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Segmented<NwRange> options={['3M', '6M', 'YTD', 'All']} value={range} onChange={setRange} ariaLabel="Chart period" />
        <Link href={`/performance?period=${range}`} className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent-700 hover:underline">
          Reconcile in Performance <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="mt-3 h-[190px] min-h-[160px] flex-1">
        {snapsLoading ? (
          <Skeleton className="h-full w-full" />
        ) : verified.length < 2 ? (
          <p className="pt-10 text-[13.5px] text-muted">
            Not enough history for {RANGE_LABEL[range]}: the trend needs at least one verified month-end snapshot in this range. Month-end values are captured automatically from now on.
          </p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-accent)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--color-accent)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={['dataMin', 'dataMax']}
                ticks={ticks}
                tickFormatter={tickLabel}
                padding={{ left: 10, right: 10 }}
                axisLine={false}
                tickLine={false}
                tick={{ fill: 'var(--color-neutral-600)', fontSize: 12 }}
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
                      fill={p.payload.live ? 'var(--color-accent)' : 'var(--panel-bg)'}
                      stroke="var(--color-accent)"
                      strokeWidth={1.6}
                      strokeDasharray={p.payload.estimated ? '2 2' : undefined}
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

      {attribution && (
        <div className="mt-4 border-t border-divider pt-3">
          <div className="text-[13px] font-semibold text-ink">Why it changed since {openingLabel}</div>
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
          <p className="mt-2 text-[12.5px] text-muted">Transfers between your accounts and loan repayments move money without changing net worth, so they aren&rsquo;t counted. Hover a line for its basis.</p>
        </div>
      )}

      {!snapsLoading && notes.length > 0 && (
        <details className="mt-3 text-[12.5px]">
          <summary className="cursor-pointer text-warn">
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
            {notes.length} data note{notes.length === 1 ? '' : 's'} on this history
          </summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          {observations.some((o) => o.estimated) && (
            <Link href="/performance/snapshots" className="mt-1.5 inline-block pl-5 font-semibold text-accent-700 hover:underline">
              Review estimated months
            </Link>
          )}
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
      {p.estimated && <div className="mt-1 text-warn">Estimate — calculated after month-end</div>}
    </div>
  );
}
