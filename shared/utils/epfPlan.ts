import { z } from 'zod';
import type { PPFAccount } from '@/shared/types';

const month = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
const amount = z.number().finite().min(0).max(1e8);
const contributions = z.object({ employee: amount, employer: amount, pension: amount });
export const planSchema = contributions.extend({
  status: z.enum(['active', 'stopped', 'excluded']),
  through: month,
  rate: z.number().finite().min(0).max(100),
  eligibleUntil: z.union([month, z.literal('')]),
  firstRaise: month.optional(),
  raise: z.number().finite().min(0).max(100),
  actuals: z.record(month, contributions.extend({ recurring: z.boolean() })),
});
export type Plan = z.infer<typeof planSchema>;

export function monthKey(date = new Date()) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
}

export function shift(key: string, delta: number) {
  const [year, m] = key.split('-').map(Number);
  return new Date(Date.UTC(year, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

export function nextOctober(key: string) {
  const october = key.slice(0, 4) + '-10';
  return october > key ? october : shift(october, 12);
}

export function defaultPlan(account: PPFAccount, now: string): Plan {
  const updated = (account.lastUpdated || account.extractedAt || '').slice(0, 7);
  return {
    status: 'stopped', through: month.safeParse(updated).success && updated <= now ? updated : now,
    firstRaise: nextOctober(now), rate: 8, eligibleUntil: '', raise: 3.5, employee: 0, employer: 0, pension: 0, actuals: {},
  };
}

export function epfBalance(a: PPFAccount) {
  return a.depositEmployeeShare - a.withdrawEmployeeShare + a.depositEmployerShare - a.withdrawEmployerShare;
}

export function projectEpf(account: PPFAccount, plan: Plan, now: string, raise = plan.raise, months = 120) {
  const rows = [];
  let balance = epfBalance(account);
  let pending = 0, interest = 0, deposits = 0;
  let base = { employee: plan.employee, employer: plan.employer, pension: plan.pension };
  const end = shift(now, months);
  const firstRaise = plan.firstRaise ?? nextOctober(plan.through);
  const applyRaise = (percent: number) => {
    if (plan.status !== 'active') return;
    const increase = (n: number) => Math.round(n + n * percent / 100);
    base = { ...base, employee: increase(base.employee), employer: increase(base.employer) };
  };
  // Keep the last salary change when a newer passbook absorbs earlier deposits.
  const prior = Object.keys(plan.actuals).filter(k => k <= plan.through && plan.actuals[k].recurring).sort().pop();
  if (prior) base = plan.actuals[prior];
  for (let k = firstRaise; k <= plan.through; k = shift(k, 12)) {
    if (!prior || k > prior) applyRaise(plan.raise);
  }
  // Opening balance includes everything through the selected passbook month.
  for (let key = shift(plan.through, 1); key <= end; key = shift(key, 1)) {
    const actual = key <= now ? plan.actuals[key] : undefined;
    if (key.endsWith('-10') && key >= firstRaise) applyRaise(key <= now ? plan.raise : raise);
    if (actual?.recurring) base = actual;
    const { employee, employer, pension } = actual ?? (plan.status === 'active' ? base : { employee: 0, employer: 0, pension: 0 });
    // Deposits earn from the following month. Only March credits compound.
    const earned = !plan.eligibleUntil || key <= plan.eligibleUntil ? balance * plan.rate / 1200 : 0;
    interest += earned;
    pending += earned;
    const credit = key.endsWith('-03') ? pending : 0;
    pending -= credit;
    deposits += employee + employer;
    balance += employee + employer + credit;
    rows.push({ key, employee, employer, pension, earned, credit, deposits, interest, total: balance + pending, actual: !!actual });
  }
  return rows;
}

/** Align passbooks with different closing dates to the same current month. */
export function epfSeries(account: PPFAccount, plan: Plan, now: string, months: number, raise: number) {
  const ledger = projectEpf(account, plan, now, raise, months);
  const start = ledger.length - months;
  const opening = ledger[start - 1];
  const current = opening?.total ?? epfBalance(account);
  return [{ total: current, deposits: 0, interest: 0 }, ...ledger.slice(start).map(row => ({
    total: row.total,
    deposits: row.deposits - (opening?.deposits ?? 0),
    interest: row.interest - (opening?.interest ?? 0),
  }))];
}

export function epfScenarios(account: PPFAccount, plan: Plan, now: string, months: number) {
  const series = (raise: number) => epfSeries(account, plan, now, months, raise);
  return {
    Conservative: series(Math.min(3, plan.raise)),
    Expected: series(plan.raise),
    Optimistic: series(Math.max(4, plan.raise)),
  };
}

/** The portfolio already includes each passbook. Add only forward growth to that opening value. */
export function epfGrowth(accounts: PPFAccount[], plans: Record<string, Plan>, now: string, months: number) {
  const paths = accounts.flatMap(account => {
    const plan = plans[account.id] ?? defaultPlan(account, now);
    return plan.status === 'excluded' ? [] : [epfScenarios(account, plan, now, months)];
  });
  const growth = (scenario: keyof typeof paths[number]) => Array.from({ length: months + 1 }, (_, i) =>
    paths.reduce((sum, path) => sum + (path[scenario][i].total - path[scenario][0].total), 0));
  return { Conservative: growth('Conservative'), Expected: growth('Expected'), Optimistic: growth('Optimistic') };
}


/** Each horizon starts this month, so past deposits and accrued interest are never added twice. */
export function epfMilestones(account: PPFAccount, plan: Plan, now: string, durations: readonly number[]) {
  const rows = projectEpf(account, plan, now, plan.raise, Math.max(0, ...durations));
  const openingInterest = rows.find(row => row.key === now)?.interest ?? 0;
  let employee = 0, employer = 0, pension = 0, offset = 0;
  const results = [];
  for (const row of rows) {
    if (row.key <= now) continue;
    employee += row.employee;
    employer += row.employer;
    pension += row.pension;
    if (durations.includes(++offset)) {
      results.push({ months: offset, key: row.key, employee, employer, pension,
        interest: row.interest - openingInterest, total: row.total });
    }
  }
  return results;
}
