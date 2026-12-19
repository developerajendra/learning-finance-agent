'use client';

import { useState } from 'react';
import { EpfProjection } from './EpfProjection';
import { useEpfPlans, epfPlansUrl } from '@/shared/hooks/useEpfPlans';
import { useQueryClient } from '@tanstack/react-query';
import type { PPFAccount } from '@/shared/types';
import { horizons } from '@/shared/utils/netWorthProjection';
import { epfMilestones, defaultPlan, epfBalance, monthKey, nextOctober, planSchema, projectEpf, type Plan } from '@/shared/utils/epfPlan';
import { Button, Drawer, Panel } from '@/shared/components/ui';
import { useMoney } from '@/shared/hooks/useMoney';

const status = { active: 'Contributing', stopped: 'Contributions stopped', excluded: 'Transferred / excluded' };
const input = 'mt-1 block w-full rounded-lg border border-divider bg-transparent px-3 py-2 text-sm text-ink';
const names = { employee: 'Employee EPF', employer: 'Employer EPF', pension: 'Pension (EPS)' };
const keys = Object.keys(names) as (keyof typeof names)[];
const label = (key: string) => new Date(key + '-01T12:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
type AccountPlan = { account: PPFAccount; plan: Plan };

export function EpfPlanner({ accounts, selected, select }: {
  accounts: PPFAccount[]; selected: string | null; select: (id: string | null) => void;
}) {
  const { M } = useMoney();
  const now = monthKey();
  const { data, isError } = useEpfPlans();
  if (!data) return <Panel>{isError ? 'Unable to load EPF plans. Reload to retry.' : 'Loading EPF plans…'}</Panel>;
  const items = accounts.map(account => ({ account, plan: data[account.id] ?? defaultPlan(account, now) }));
  const current = items.find(i => i.account.id === selected);
  return <>
    <Panel>
      <EpfProjection items={items} now={now} select={select} />
      <p className="mt-1 text-sm text-muted">Estimated balances including accrued interest. Pension is tracked separately. Exclude transferred accounts to avoid counting the same balance twice.</p>
      <div className="my-4 grid gap-3 sm:grid-cols-2">
        {items.map(({ account, plan }) => <button key={account.id} onClick={() => select(account.id)}
          className="rounded-xl border border-divider p-4 text-left hover:border-accent-500">
          <span className="block font-semibold">{account.establishmentName || 'EPF account'}</span>
          <span className="text-xs text-muted">{status[plan.status]} · {data[account.id] ? 'Saved plan' : 'Review assumptions'}</span>
          <strong className="my-2 block text-xl">{M(epfBalance(account))} EPF</strong>
          <span className="block text-sm text-muted">{plan.rate}% interest assumption{plan.status === 'active' && ` · ${plan.raise}% October raise`}</span>
          {plan.status === 'stopped' && <span className="block text-sm text-muted">Interest only · No new EPF or pension deposits</span>}
          <span className="mt-2 block text-sm font-semibold text-accent-700">Projection &amp; settings →</span>
        </button>)}
      </div>
      <p className="mt-2 text-xs text-muted">Estimates start after each selected passbook month. Verify dates and interest eligibility. Saved passbook totals and net worth stay unchanged.</p>
    </Panel>
    <Drawer open={!!current} onClose={() => select(null)} width={900} title={current?.account.establishmentName || 'EPF plan'} subtitle="Balances, settings and projections">
      {current && <PlanEditor key={current.account.id} {...current} now={now} close={() => select(null)} />}
    </Drawer>
  </>;
}

function PlanEditor({ account, plan: initial, now, close }: AccountPlan & { now: string; close: () => void }) {
  const { M } = useMoney();
  const client = useQueryClient();
  const { queryKey } = useEpfPlans();
  const [plan, set] = useState<Plan>({ ...initial, firstRaise: initial.firstRaise ?? nextOctober(initial.through) });
  const [entry, setEntry] = useState(now);
  const [message, report] = useState('');
  const [busy, saving] = useState(false);
  const valid = planSchema.safeParse(plan).success && plan.through <= now;
  const rows = valid ? projectEpf(account, plan, now, plan.raise, 0) : [];
  const stopped = plan.status === 'stopped';
  const latest = rows[rows.length - 1];
  const milestones = valid ? epfMilestones(account, plan, now, Object.values(horizons)) : [];
  const past = stopped ? rows.filter(row => row.actual) : rows;
  const selected = past.find(row => row.key === entry) ?? past[past.length - 1];
  const save = async () => {
    saving(true);
    try {
      const response = await fetch(epfPlansUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: account.id, plan }) });
      if (!response.ok) throw new Error();
      await client.invalidateQueries({ queryKey });
      close();
    } catch { report('Could not save this plan. Please retry.'); }
    finally { saving(false); }
  };
  return <div className="space-y-5 text-sm">
    <div className="rounded-xl bg-accent-100 p-4">
      <strong>Opening EPF {M(epfBalance(account))}</strong> · Pension {M(account.pensionContribution)}
      <p className="my-1">Employee {M(account.depositEmployeeShare - account.withdrawEmployeeShare)} · Employer {M(account.depositEmployerShare - account.withdrawEmployerShare)}</p>
      <p>Estimated interest through {label(now)} · {M(latest?.interest ?? 0)}</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Account status<select className={input} value={plan.status} onChange={e => set({ ...plan, status: e.target.value as Plan['status'] })}>
        {Object.entries(status).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>
      <label>Balance includes deposits through<input className={input} type="month" max={now} value={plan.through} onChange={e => set({ ...plan, through: e.target.value })} /></label>
      <label>Annual interest estimate (%)<input className={input} type="number" min="0" max="100" step="0.01" value={plan.rate} onChange={e => set({ ...plan, rate: +e.target.value })} /></label>
      <label>Interest through (blank assumes ongoing)<input className={input} type="month" value={plan.eligibleUntil} onChange={e => set({ ...plan, eligibleUntil: e.target.value })} /></label>
    </div>
    {plan.status === 'active' && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {keys.map(k => <label key={k}>{names[k]} / month<input type="number" className={input} min="0" value={plan[k]} onChange={e => set({ ...plan, [k]: +e.target.value })} /></label>)}
      <label>October raise (%)<input className={input} type="number" min="0" max="100" step="0.1" value={plan.raise} onChange={e => set({ ...plan, raise: +e.target.value })} /></label>
    </div>}
    {!valid ? <p role="alert">Check the passbook month, nonnegative amounts and percentage ranges (0–100).</p> : plan.status !== 'excluded' && <>
      <p className="text-xs text-muted">Estimates use monthly opening EPF and credit interest in March. {stopped ? 'No new contributions are scheduled. Only eligible EPF earns interest.' : 'October increases apply to both EPF shares.'} Pension stays separate. Update the opening month after each passbook import.</p>
      <section>
        <h3 className="font-semibold">{stopped ? 'Interest-only projection' : 'EPF projection by period'}</h3>
        <p className="mt-1 text-xs text-muted">Cumulative estimates from {label(now)} at your saved or edited rates, before inflation. Each row starts from {M(latest?.total ?? epfBalance(account))}.</p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full whitespace-nowrap text-right text-[13px] tabular-nums">
            <thead className="text-xs text-muted"><tr>
              <th className="p-2 text-left">Period</th>
              {!stopped && <><th>Employee EPF</th><th>Employer EPF</th></>}
              <th className="p-2">Interest</th><th className="p-2">Projected EPF</th>
              {!stopped && <th className="p-2">Pension separately</th>}
            </tr></thead>
            <tbody>{milestones.map(r => <tr className="border-t border-divider" key={r.key}>
              <th className="p-2 text-left font-medium">{r.months % 12 ? r.months + 'M' : r.months / 12 + 'Y'} <span className="ml-1 font-normal text-muted">{label(r.key)}</span></th>
              {!stopped && <><td className="p-2">{M(r.employee)}</td><td className="p-2">{M(r.employer)}</td></>}
              <td className="p-2">{M(r.interest)}</td><td className="p-2 font-semibold text-accent-700">{M(r.total)}</td>
              {!stopped && <td className="p-2 text-muted">{M(r.pension)}</td>}
            </tr>)}</tbody>
          </table>
        </div>
      </section>
      {selected && <details>
        <summary className="cursor-pointer font-medium">Record or edit actual contributions</summary>
        <select aria-label="Contribution month" className="my-2 rounded border bg-transparent p-2" value={selected.key} onChange={e => setEntry(e.target.value)}>
          {past.map(row => <option key={row.key} value={row.key}>{label(row.key)}{row.actual ? ' · Confirmed' : ''}</option>)}
        </select>
        <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
        <thead><tr>{['Month', 'Employee', 'Employer', 'Pension', 'Contributions'].map(h => <th className="p-2" key={h}>{h}</th>)}</tr></thead>
        <tbody>{[selected].map(r => {
          const actual = plan.actuals[r.key];
          const update = (value: Plan['actuals'][string]) => set({ ...plan, actuals: { ...plan.actuals, [r.key]: value } });
          return <tr key={r.key} className="border-t border-divider">
            <td className="p-2">{label(r.key)}</td>
            {keys.map(k => <td className="p-1" key={k}>{actual ? <input type="number" min="0" aria-label={names[k] + ' ' + r.key}
              className="w-20 rounded border bg-transparent p-1" value={actual[k]} onChange={e => update({ ...actual, [k]: +e.target.value })} /> : M(r[k])}</td>)}
            <td className="p-2">{actual ? <>
              <label className="block"><input type="checkbox" checked={actual.recurring} onChange={e => update({ ...actual, recurring: e.target.checked })} /> Use going forward</label>
              <button className="text-accent-700" onClick={() => { const actuals = { ...plan.actuals }; delete actuals[r.key]; set({ ...plan, actuals }); }}>Undo confirmation</button>
            </> : <button className="font-semibold text-accent-700" onClick={() => update({ employee: r.employee, employer: r.employer, pension: r.pension, recurring: false })}>Confirm / edit</button>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      </details>}
    </>}
    {message && <p role="alert">{message}</p>}
    <div className="flex gap-2"><Button disabled={busy || !valid} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</Button><Button variant="secondary" onClick={close}>Cancel</Button></div>
  </div>;
}
