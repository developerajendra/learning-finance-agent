'use client';

import { useState } from 'react';
import { passbookActual } from '@/shared/utils/projectionTracking';
import { ProjectionChart, ProjectionRange } from '@/shared/components/ProjectionChart';
import { Segmented } from '@/shared/components/ui';
import { useMoney } from '@/shared/hooks/useMoney';
import { scenarios, type Scenario } from '@/shared/schemas/projections';
import type { PPFAccount } from '@/shared/types';
import { epfScenarios, epfSeries, shift, type Plan } from '@/shared/utils/epfPlan';
import { horizons } from '@/shared/utils/netWorthProjection';
import { useProjectionSettings } from '@/modules/dashboard/components/useProjectionSettings';

type Props = {
  items: { account: PPFAccount; plan: Plan }[];
  now: string;
  select: (id: string) => void;
};

export function EpfProjection({ items, now, select }: Props) {
  const { M, C, S } = useMoney();
  const [range, setRange] = useState<keyof typeof horizons>('1Y');
  const [scenario, setScenario] = useState<Scenario>('Expected');
  const [real, setReal] = useState<boolean>();
  const { prefs, loading, error } = useProjectionSettings();
  const adjusted = !loading && !error && (real ?? prefs.real);
  const months = horizons[range];
  const discount = (m: number) => adjusted ? (1 + prefs.inflation / 100) ** (m / 12) : 1;
  const rows = items.filter(i => i.plan.status !== 'excluded').map(({ account, plan }) => {
    const paths = epfScenarios(account, plan, now, months);
    return { account, paths, current: paths.Expected[0].total, future: paths[scenario][months].total / discount(months) };
  });
  if (!rows.length) return <h2>EPF Projection · No accounts included</h2>;
  const points = Array.from({ length: months + 1 }, (_, m) => {
    const sum = (name: Scenario) => rows.reduce((n, row) => n + row.paths[name][m].total, 0) / discount(m);
    const date = new Date(shift(now, m) + '-01T12:00:00');
    return { months: m, date, label: date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }),
      Conservative: sum('Conservative'), Expected: sum('Expected'), Optimistic: sum('Optimistic') };
  });
  const forecast = () => {
    const paths = items.filter(item => item.plan.status !== 'excluded')
      .map(({ account, plan }) => epfSeries(account, plan, now, 240, plan.raise));
    return Array.from({ length: 241 }, (_, m) => paths.reduce((n, path) => n + path[m].total, 0));
  };
  const current = points[0][scenario];
  const future = points[months][scenario];
  const sum = (key: 'interest' | 'deposits') => rows.reduce((n, row) => n + row.paths[scenario][months][key], 0);
  const cells = (start: number, end: number) => <>
    <td className="pl-3 text-muted" title={M(start)}>{C(start)}</td>
    <td className="pl-3" title={M(end)}>{C(end)}</td>
    <td className="pl-3" title={M(end - start)}>{S(end - start, { compact: true })}</td>
  </>;
  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-[19px] font-semibold">EPF Projection</h2>
      <ProjectionRange range={range} setRange={setRange} />
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <Segmented<Scenario> ariaLabel="EPF growth scenario" className="seg-sm flex-wrap" options={scenarios} value={scenario} onChange={setScenario} />
      {!loading && !error && <label className="flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={adjusted} onChange={e => setReal(e.target.checked)} />
        Today’s money · {prefs.inflation}% inflation
      </label>}
    </div>
    <div className="mt-5 grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="min-w-0">
        <div className="text-[13px] text-muted">Estimated EPF · {points[months].label}</div>
        <div className="mt-1 text-[clamp(25px,2.6vw,36px)] font-bold leading-tight tracking-tight">{M(future)}</div>
        <div className="mt-1 text-[13px] text-muted">{S(future - current, { compact: true })} from an estimated {C(current)} this month</div>
        <ProjectionChart points={points} scenario={scenario} comparison={{ scope: 'epf', actual: passbookActual(items), forecast, inflation: adjusted ? prefs.inflation : 0 }} />
      </div>
      <div className="min-w-0">
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-right text-[13px] tabular-nums">
            <thead className="text-xs text-muted"><tr><th className="pb-2 text-left">Employer</th><th>Current est.</th><th>In {range}</th><th>Change</th></tr></thead>
            <tbody>{rows.map(r => <tr key={r.account.id} className="border-t border-divider">
              <th className="py-3 text-left font-normal"><button className="text-accent-700" onClick={() => select(r.account.id)}>{r.account.establishmentName || 'EPF account'}</button></th>
              {cells(r.current, r.future)}
            </tr>)}</tbody>
            <tfoot><tr className="border-t border-divider font-semibold"><th className="py-3 text-left">Total EPF</th>{cells(current, future)}</tr></tfoot>
          </table>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-tile p-4 text-sm">
          <div>New contributions<strong className="mt-1 block">{M(sum('deposits'))}</strong></div>
          <div>Interest earned<strong className="mt-1 block">{M(sum('interest'))}</strong></div>
        </div>
        <p className="mt-3 text-xs text-muted">Contributions and interest are before inflation. Pension is excluded. Scenarios vary future October raises from 3% to 4% or wider if your saved plan falls outside that range. Interest rates follow each account’s settings.</p>
      </div>
    </div>
  </>;
}
