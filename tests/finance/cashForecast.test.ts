import { expect, it, vi } from 'vitest';
import { buildForecast, forecastEvents, forecastMonths, plusDays } from '@/shared/utils/cashForecast';
import { buildCashEvents, ymd } from '@/shared/utils/upcoming';
import type { BudgetItem, Investment, Loan, Subscription, Transaction } from '@/shared/types';

const today = new Date(2026, 11, 19);
const event = (day: number, amount: number, id = String(day)) =>
  ({ id, date: ymd(plusDays(today, day)), amount, title: id, href: '/', sub: '' });
const item = (name: string, amount: number, patch: Partial<BudgetItem> = {}): BudgetItem => ({
  id: name, name, amount, active: true, category: 'Home', frequency: 'monthly', kind: 'expense',
  costType: 'fixed', createdAt: '', updatedAt: '', ...patch,
});

it('includes tomorrow through exactly day 90 and carries cash across 30-day periods', () => {
  const forecast = buildForecast(today, 100, [
    event(-1, 99), event(0, -50), event(1, -80), event(30, -40), event(31, 120),
    event(60, -20), event(61, 10), event(90, 120), event(91, 5),
  ], 90, 50);
  expect(forecast.points).toHaveLength(91);
  expect(forecast.periods.map(p => p.closing)).toEqual([-20, 80, 210]);
  expect(forecast).toMatchObject({ inflow: 250, outflow: 140, closing: 210 });
  expect(forecast.breach?.day).toBe(1);
  expect(forecast.lowest.day).toBe(30);
  expect(forecast.shortfall?.day).toBe(30);
  expect(forecastMonths(today, 90)).toEqual(['2026-12', '2027-01', '2027-02', '2027-03']);
});

it('nets same-day events after summing both directions and keeps an empty forecast flat', () => {
  const f = buildForecast(today, 10, [event(1, -30), event(1, 50)], 30);
  expect(f.points[1]).toMatchObject({ inflow: 50, outflow: 30, balance: 30 });
  expect(f.shortfall).toBeUndefined();
  expect(buildForecast(today, 25, [], 60).periods.map(p => p.closing)).toEqual([25, 25]);
});

it('excludes duplicates and applies recorded budget payments before estimating', () => {
  const scheduled = [event(20, 100, 'sal-1'), event(22, -40, 'emi-1'), { ...event(23, -10, 'sub-1'), title: 'Music renews' }];
  const events = forecastEvents(today, scheduled, [{
    month: '2027-01',
    items: [item('Salary', 300, { kind: 'income', dueDay: 4 }), item('Music', 10),
      item('EMI', 40), item('Loan', 40, { loanId: '1' }), item('Internal transfer', 20),
      item('Food', 100), item('Annual', 20, { frequency: 'yearly', dueMonth: 2 })],
    entries: [{ id: '1', itemId: 'Food', date: '2027-01-02', amount: 30, month: '2027-01', createdAt: '' }],
  }]);
  expect(buildForecast(today, 0, events, 60)).toMatchObject({ inflow: 300, outflow: 120, closing: 180 });
});

it('prorates undated spending and clamps budget dates to month end', () => {
  const events = forecastEvents(today, [], [
    { month: '2026-12', entries: [], items: [item('Food', 3100)] },
    { month: '2027-02', entries: [], items: [item('Insurance', 80, { dueDay: 31 })] },
  ]);
  expect(events.at(-1)?.date).toBe('2027-02-28');
  expect(buildForecast(today, 0, events, 90).outflow).toBe(1280);
});

it('skips old salaries and renewals of reinvested deposits and preserves month-end schedules', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2027, 0, 25));
    const { upcoming } = buildCashEvents({
      transactions: [{ date: '2026-09-01', category: 'Salary', type: 'credit', amount: 300 }] as Transaction[],
      investments: [{ maturityDate: '2027-02-03', tags: ['auto-renew'], maturityAmount: 45 }] as Investment[],
      loans: [{ id: '1', name: 'Home', type: 'home-loan', status: 'active', startDate: '2027-01-01', emiAmount: 80, emiDate: 31 }] as Loan[],
      subscriptions: [{ id: '1', status: 'Active', amount: 10, currency: 'INR', nextDate: '2026-12-31', cycle: 'Monthly' }] as Subscription[],
      bankBalances: [],
    }, 3);
    expect(upcoming.map(e => e.date)).toEqual(['2027-01-31', '2027-01-31', '2027-02-28', '2027-02-28', '2027-03-31', '2027-03-31']);
  } finally {
    vi.useRealTimers();
  }
});
