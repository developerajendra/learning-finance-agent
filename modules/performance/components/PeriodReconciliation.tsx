'use client';

import { useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { cn } from '@/shared/utils/cn';
import { Panel, PanelHeader, Segmented, Skeleton, Tag } from '@/shared/components/ui';
import { useMoney, fmtDate, pct } from '@/shared/hooks/useMoney';
import { useNetWorthHistory } from '@/shared/hooks/useNetWorthHistory';
import { NW_RANGES, buildPeriod, periodNotes, type NwRange } from '@/shared/utils/netWorthHistory';
import { attributeChange } from '@/shared/utils/netWorthAttribution';

const BASIS = { measured: 'Measured', estimated: 'Estimate', unavailable: 'Not measurable' } as const;

/** Opening net worth → closing net worth for one period: by balance-sheet line, then by cause. */
export function PeriodReconciliation() {
  const { M, S } = useMoney();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = params.get('period') as NwRange | null;
  const range: NwRange = asked && NW_RANGES.includes(asked) ? asked : 'YTD';
  const setRange = (r: NwRange) => {
    const next = new URLSearchParams(params.toString());
    next.set('period', r);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const { live, observations, issues, records, isLoading, snapsLoading } = useNetWorthHistory();
  const day = new Date().toDateString();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `day` moves "now" forward for tabs left open overnight
  const period = useMemo(() => buildPeriod(observations, live, range, 'all', new Date()), [observations, live, range, day]);
  const { opening, openingTarget, change, lines, unreconciled } = period;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const attribution = useMemo(() => (opening ? attributeChange(opening, live, records, new Date()) : null), [opening, live, records, day]);
  const notes = periodNotes(period, 'all', issues, { date: fmtDate, money: (n) => M(n) });

  const openLabel = openingTarget ? fmtDate(openingTarget) : '—';
  const closeLabel = fmtDate(new Date());
  const signed = (n: number) => <span className={cn('tabular-nums', n > 0.5 ? 'text-gain' : n < -0.5 ? 'text-loss' : 'text-muted')}>{Math.abs(n) < 0.5 ? '0' : S(n)}</span>;

  return (
    <Panel className="mb-4">
      <PanelHeader
        title="Period reconciliation"
        subtitle={opening ? `Net worth on ${openLabel}${opening.estimated ? ' (estimate)' : ''} → today, ${closeLabel}` : 'Opening month-end net worth → today'}
        action={<Segmented<NwRange> className="flex-wrap [&>button]:px-2" options={NW_RANGES} value={range} onChange={setRange} ariaLabel="Reconciliation period" />}
      />

      {isLoading || snapsLoading ? (
        <Skeleton className="h-[220px] w-full" />
      ) : !opening || !change ? (
        <p className="py-6 text-[14px] text-muted">
          {range === 'All' ? 'No month-end snapshot yet' : `No snapshot for ${openLabel}`}, so this period can&rsquo;t be reconciled. Month-end values are captured automatically from now on.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[15px]">
              {M(opening.netWorth)} → <span className="font-semibold">{M(live.netWorth)}</span>
            </span>
            <Tag tone={period.openingConflict ? 'neutral' : change.abs > 0.5 ? 'gain' : change.abs < -0.5 ? 'loss' : 'neutral'}>
              <span className="font-semibold">
                {period.openingConflict && 'Unverified difference · '}
                {S(change.abs)}
                {!period.openingConflict && change.pct != null && ` (${change.pct >= 0 ? '+' : '−'}${pct(Math.abs(change.pct))})`}
              </span>
            </Tag>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-8 lg:grid-cols-2">
            <div className="overflow-x-auto">
              <h3 className="mb-2 text-[14.5px] font-semibold">By balance-sheet line</h3>
              <table className="data-table min-w-[420px]">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th className="num">{openLabel}</th>
                    <th className="num">Today</th>
                    <th className="num">Effect</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key}>
                      <td>
                        {l.label}
                        {l.coverage === 'added' && <span className="ml-1.5 text-[12px] text-warn">newly tracked</span>}
                        {l.coverage === 'removed' && <span className="ml-1.5 text-[12px] text-warn">no longer tracked</span>}
                      </td>
                      <td className="num tabular-nums">{M(l.key === 'loans' ? -l.from : l.from)}</td>
                      <td className="num tabular-nums">{M(l.key === 'loans' ? -l.to : l.to)}</td>
                      <td className="num">{signed(l.effect)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td>Net worth</td>
                    <td className="num tabular-nums">{M(opening.netWorth)}</td>
                    <td className="num tabular-nums">{M(live.netWorth)}</td>
                    <td className="num">{signed(change.abs)}</td>
                  </tr>
                </tbody>
              </table>
              <p className={cn('mt-2 text-[12.5px]', Math.abs(unreconciled) > 1 ? 'text-warn' : 'text-muted')}>
                {Math.abs(unreconciled) > 1 ? `Lines differ from the net worth change by ${M(Math.abs(unreconciled))}: the opening snapshot's lines don't add up.` : 'Lines add up to the net worth change. A smaller loan counts as a lift.'}
              </p>
            </div>

            {attribution && (
              <div className="overflow-x-auto">
                <h3 className="mb-2 text-[14.5px] font-semibold">By cause</h3>
                <table className="data-table min-w-[420px]">
                  <thead>
                    <tr>
                      <th>Cause</th>
                      <th>Basis</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attribution.items.map((i) => (
                      <tr key={i.key}>
                        <td>
                          <div>{i.label}</div>
                          <div className="text-[12px] text-muted">{i.detail}</div>
                        </td>
                        <td className={cn('text-[12.5px]', i.basis === 'unavailable' ? 'text-warn' : 'text-muted')}>{BASIS[i.basis]}</td>
                        <td className="num">{i.amount == null ? <span className="text-muted">—</span> : signed(i.amount)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td>
                        <div>{attribution.remainder.label}</div>
                        <div className="text-[12px] text-muted">{attribution.remainder.detail}</div>
                      </td>
                      <td className="text-[12.5px] text-muted">Remainder</td>
                      <td className="num">{signed(attribution.remainder.amount)}</td>
                    </tr>
                    <tr className="font-semibold">
                      <td colSpan={2}>Net worth change</td>
                      <td className="num">{signed(attribution.total)}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="mt-2 text-[12.5px] text-muted">
                  Buying deposits or holdings, repaying loan principal and moving money between accounts change no net worth, so none of them appear here.
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {!isLoading && !snapsLoading && notes.length > 0 && (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-[12.5px] text-muted">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
