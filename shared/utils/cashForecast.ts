import type { BudgetEntry, BudgetItem } from '@/shared/types';
import { ymd, type CashEvent } from './upcoming';

export type ForecastDays = 30 | 60 | 90;
export type BudgetMonth = { month: string; items: BudgetItem[]; entries: BudgetEntry[] };
export const plusDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

export function forecastMonths(today: Date, days: ForecastDays) {
  const end = ymd(plusDays(today, days)).slice(0, 7);
  const months: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const month = ymd(new Date(today.getFullYear(), today.getMonth() + i, 1)).slice(0, 7);
    months.push(month);
    if (month === end) break;
  }
  return months;
}

const money = (value: number) => Math.round(value * 100) / 100;
const normalize = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ').trim().replace(/\s+/g, ' ');

// Only explicit plans and scheduled events are projected. Historical debits
// can already contain subscriptions, investments, transfers and EMIs.
export function forecastEvents(today: Date, upcoming: CashEvent[], budgets: BudgetMonth[]) {
  const events = [...upcoming];
  const todayKey = ymd(today);
  const salaryMonths = new Set<string>();
  for (const { month, items, entries } of budgets) {
    const [year, m] = month.split('-').map(Number);
    const last = new Date(year, m, 0).getDate();
    const first = month === todayKey.slice(0, 7) ? today.getDate() + 1 : 1;
    const scheduled = upcoming.filter(e => e.date.startsWith(month));
    for (const item of items) {
      if (!item.active || item.loanId || (item.frequency === 'yearly' && item.dueMonth !== m)) continue;
      if (/\b(emi|subscriptions?|transfers?)\b/i.test(item.name)) continue;
      if (item.kind === 'income' && /salary/i.test(item.category + ' ' + item.name)) salaryMonths.add(month);
      const name = normalize(item.name);
      if (item.kind === 'expense' && scheduled.some(e =>
        (e.id.startsWith('sub-') && normalize(e.title.replace(/ renews$/, '')) === name) ||
        (e.id.startsWith('emi-') && normalize(e.title.replace(/ EMI$/, '')) === name))) continue;
      const paid = entries.filter(e => e.itemId === item.id && e.month === month).reduce((s, e) => s + e.amount, 0);
      const remaining = money(item.amount - paid);
      if (remaining <= 0 || first > last) continue;
      const add = (day: number, amount: number, spread: boolean) => {
        const date = month + '-' + String(day).padStart(2, '0');
        if (!amount || date <= todayKey) return;
        events.push({
          id: (spread ? 'daily-' : 'plan-') + item.id + '-' + date,
          date, title: item.name, amount: item.kind === 'income' ? amount : -amount,
          expected: true, sub: spread ? 'Daily budget estimate' : 'Budget estimate', href: '/budget',
        });
      };
      if (item.dueDay || item.kind === 'income') {
        add(Math.min(item.dueDay || last, last), remaining, false);
      } else {
        // Without a due date, reserve a pro-rata share capped at the unspent plan.
        const count = last - first + 1;
        const cents = Math.round(Math.min(remaining, item.amount * count / last) * 100);
        for (let i = 1; i <= count; i++) {
          add(first + i - 1, (Math.round(cents * i / count) - Math.round(cents * (i - 1) / count)) / 100, true);
        }
      }
    }
  }
  return events.filter(e => !e.id.startsWith('sal-') || !salaryMonths.has(e.date.slice(0, 7)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function buildForecast(today: Date, opening: number, events: CashEvent[], days: ForecastDays, buffer = 0) {
  const byDay = new Map<string, CashEvent[]>();
  for (const e of events) {
    if (!Number.isFinite(e.amount) || e.amount === 0) continue;
    const list = byDay.get(e.date) ?? [];
    list.push(e);
    byDay.set(e.date, list);
  }
  let balance = money(opening);
  const points = Array.from({ length: days + 1 }, (_, day) => {
    const date = plusDays(today, day);
    const movements = day ? byDay.get(ymd(date)) ?? [] : [];
    const inflow = money(movements.reduce((s, e) => s + Math.max(0, money(e.amount)), 0));
    const outflow = money(movements.reduce((s, e) => s + Math.max(0, -money(e.amount)), 0));
    balance = money(balance + inflow - outflow);
    return { day, date, movements, inflow, outflow, balance };
  });
  const totals = (group: typeof points) => ({
    inflow: money(group.reduce((s, p) => s + p.inflow, 0)),
    outflow: money(group.reduce((s, p) => s + p.outflow, 0)),
    closing: group[group.length - 1].balance,
  });
  const periods = Array.from({ length: days / 30 }, (_, i) => {
    const start = i * 30 + 1;
    const end = start + 29;
    return { start, end, ...totals(points.slice(start, end + 1)) };
  });
  return {
    points, periods, ...totals(points),
    lowest: points.reduce((a, b) => b.balance < a.balance ? b : a),
    shortfall: points.find(p => p.balance < 0),
    breach: points.find(p => p.balance < buffer),
  };
}

export type ForecastPoint = ReturnType<typeof buildForecast>['points'][number];
