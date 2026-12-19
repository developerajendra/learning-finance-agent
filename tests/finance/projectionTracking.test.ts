import { expect, it, vi } from 'vitest';
import { POST } from '@/app/api/portfolio/projection-tracking/route';
import { comparisonRows, passbookActual } from '@/shared/utils/projectionTracking';
import { defaultPlan, monthKey } from '@/shared/utils/epfPlan';
import { createUser } from '../helpers';

let userId: string;
vi.mock('@/server/auth/session', () => ({ getSession: async () => ({ userId }) }));
const expected = Array.from({ length: 241 }, (_, i) => 1000 + i * 10);

it('preserves the original forecast across edits and isolates accounts and views', async () => {
  userId = await createUser();
  const start = monthKey();
  const sync = async (scope: string, amount: number, values?: number[]) => {
    const res = await POST(new Request('http://localhost', { method: 'POST',
      body: JSON.stringify({ scope, start, actual: { key: start, amount }, expected: values }) }));
    expect(res.status).toBe(200);
    return res.json();
  };
  expect(await sync('all', 1000)).toBeNull();
  await sync('all', 1000, expected);
  const revised = await sync('all', 950, expected.map(v => v * 2));
  expect(revised.expected).toEqual(expected);
  expect(revised.actuals[start]).toBe(950);
  expect(await sync('epf', 100)).toBeNull();
  userId = await createUser();
  expect(await sync('all', 200)).toBeNull();
});

it('aligns actuals and saved targets with Today, leaving missing and future readings out', () => {
  const saved = { start: '2026-10', expected, actuals: { '2026-12': 1010, '2027-02': 1100, '2027-03': 10 } };
  const rows = comparisonRows(saved, '2027-02', 3);
  expect(rows.map(r => r.months)).toEqual([-3, -2, -1, 0]);
  expect(rows[1].difference).toBe(-10);
  expect(rows[2].actual).toBeNull();
  expect(rows[3].difference).toBe(60);
  expect(comparisonRows(saved, '2026-10', 12)).toHaveLength(1);
  expect(comparisonRows(saved, '2027-12', 12, 5)[0].actual).toBeCloseTo(1010 * 1.05);
});

it('requires aligned passbooks and omits pension, transfers and estimated growth', () => {
  const account = { id: 'a', depositEmployeeShare: 200, depositEmployerShare: 100, withdrawEmployeeShare: 50,
    withdrawEmployerShare: 0, pensionContribution: 70, grandTotal: 320, extractedAt: '2026-03-01' };
  const plan = defaultPlan(account, '2026-04');
  const item = { account, plan };
  expect(passbookActual([item, { account, plan: { ...plan, through: '2026-04' } }])).toBeNull();
  expect(passbookActual([item, { account, plan: { ...plan, status: 'excluded' } }])).toEqual({ key: '2026-03', amount: 250 });
});

it('shows earlier calendar history without inventing targets or scoring estimates', () => {
  const track = { start: '2026-12', expected, actuals: { '2025-11': 700, '2026-10': 920, '2026-12': 1000 } };
  const estimates = { '2026-09': 900, '2026-11': 950 };
  const rows = comparisonRows(track, '2026-12', 3, 0, estimates);
  expect(rows.map(r => r.key)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
  expect(rows.map(r => r.target)).toEqual([null, null, null, 1000]);
  expect(rows.map(r => r.recorded)).toEqual([900, 920, 950, 1000]);
  expect(rows[2]).toMatchObject({ actual: null, estimated: true, difference: null });
  expect(comparisonRows(track, '2026-12', Infinity)[0].key).toBe('2025-11');
});
