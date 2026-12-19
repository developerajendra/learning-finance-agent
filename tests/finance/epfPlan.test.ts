import { describe, expect, it, vi } from 'vitest';
import { defaultPlan, epfMilestones, epfSeries, projectEpf, planSchema } from '@/shared/utils/epfPlan';
import { createUser } from '../helpers';
import { create, findById } from '@/server/db/repositories/ppfAccountRepository';
import { GET, PUT } from '@/app/api/portfolio/ppf-accounts/plans/route';

let userId: string;
vi.mock('@/server/auth/session', () => ({ getSession: async () => ({ userId }) }));
const account = {
  id: 'test-pf', extractedAt: '2025-01-01', depositEmployeeShare: 8000, depositEmployerShare: 5000,
  withdrawEmployeeShare: 1000, withdrawEmployerShare: 0, pensionContribution: 3000, grandTotal: 15000,
};
const now = '2025-01';
const plan = { ...defaultPlan(account, now), rate: 12, employee: 100, employer: 100, pension: 50, raise: 4 };

describe('EPF ledger', () => {
  it('excludes pension and compounds March credits only while eligible', () => {
    const rows = projectEpf(account, { ...plan, eligibleUntil: '2025-04' }, now);
    expect(rows[0]).toMatchObject({ total: 12120, employee: 0, pension: 0, credit: 0 });
    expect(rows[1]).toMatchObject({ total: 12240, credit: 240 });
    expect(rows[2].earned).toBeCloseTo(122.4);
    expect(rows[119].total).toBeCloseTo(12362.4);
  });

  it('applies raises in October, preserves pension and carries forward a confirmed change', () => {
    const active = { ...plan, status: 'active' as const };
    const rows = projectEpf(account, active, now);
    expect(rows[1].earned).toBe(122);
    expect(rows[7].employee).toBe(100);
    expect(rows[8]).toMatchObject({ employee: 104, employer: 104, pension: 50 });
    expect(projectEpf(account, active, '2025-11')[8].employee).toBe(104);
    const actuals = { '2025-10': { employee: 112, employer: 113, pension: 55, recurring: true } };
    const updated = projectEpf(account, { ...active, actuals, through: '2025-10' }, '2025-11');
    expect(updated[0]).toMatchObject({ employee: 112, employer: 113, pension: 55 });
    expect(updated[120 - 1].key).toBe('2035-10');
  });

  it('keeps stopped shares and pension fixed across October while active deposits rise', () => {
    const through = '2026-12';
    const setup = { ...plan, through, firstRaise: '2027-10', raise: 3.5, rate: 8 };
    const stopped = projectEpf(account, setup, through, 4, 240);
    expect(stopped.every(r => r.employee === 0 && r.employer === 0 && r.pension === 0)).toBe(true);
    expect(stopped[239].total).toBeCloseTo(12000 + stopped[239].interest);
    const active = projectEpf(account, { ...setup, status: 'active' }, through);
    expect(active[8]).toMatchObject({ employee: 100, employer: 100, pension: 50 });
    expect(active[9]).toMatchObject({ employee: 104, employer: 104, pension: 50 });
  });

  it('aligns earlier passbooks and reconciles growth for every projection horizon', () => {
    for (const months of [3, 6, 12, 24, 36, 60, 120, 240]) {
      const active = { ...plan, status: 'active' as const };
      const rows = epfSeries(account, active, '2025-03', months, 4);
      expect(rows).toHaveLength(months + 1);
      expect(rows[0].total).toBeCloseTo(12642);
      expect(rows[months].total).toBeCloseTo(rows[0].total + rows[months].deposits + rows[months].interest);
      const stopped = epfSeries(account, plan, now, months, 3);
      expect(stopped[0].total).toBe(12000);
      expect(stopped[months].deposits).toBe(0);
    }
  });

  it('shows only requested horizons with cumulative future deposits and separate pension', () => {
    const durations = [3, 6, 12, 24, 36, 60, 120, 240];
    for (const status of ['stopped', 'active'] as const) {
      const config = { ...plan, status };
      const milestones = epfMilestones(account, config, '2025-03', durations);
      const series = epfSeries(account, config, '2025-03', 240, plan.raise);
      expect(milestones.map(row => row.months)).toEqual(durations);
      for (const row of milestones) {
        expect(row.total).toBeCloseTo(series[row.months].total);
        expect(row.employee + row.employer + row.interest).toBeCloseTo(row.total - series[0].total);
        expect(row.pension).toBe(status === 'active' ? 50 * row.months : 0);
        if (status === 'stopped') expect(row.employee + row.employer).toBe(0);
      }
    }
  });

  it('saves settings only for the owner without changing the passbook', async () => {
    const owner = userId = await createUser();
    const before = await create(owner, account);
    const save = () => PUT(new Request('http://localhost', { method: 'PUT', body: JSON.stringify({ id: account.id, plan }) }));
    expect((await save()).status).toBe(200);
    expect((await (await GET()).json())[account.id]).toEqual(plan);
    expect(await findById(owner, account.id)).toEqual(before);
    userId = await createUser();
    expect((await save()).status).toBe(404);
    expect(await (await GET()).json()).toEqual({});
    expect(planSchema.safeParse({ ...plan, rate: -1 }).success).toBe(false);
  });
});
