import { z } from 'zod';
import { epfBalance, shift, type Plan } from './epfPlan';
import type { PPFAccount } from '@/shared/types';

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const trackingSchema = z.object({
  start: month,
  expected: z.array(z.number().finite()).length(241),
  actuals: z.record(month, z.number().finite()),
});
export type Tracking = z.infer<typeof trackingSchema>;

export function passbookActual(items: { account: PPFAccount; plan: Plan }[]) {
  const included = items.filter(i => i.plan.status !== 'excluded');
  const key = included[0]?.plan.through;
  if (!key || !included.every(i => i.plan.through === key)) return null;
  return { key, amount: included.reduce((sum, i) => sum + epfBalance(i.account), 0) };
}

export function comparisonRows(track: Tracking, now: string, months: number, inflation = 0, estimates: Record<string, number> = {}) {
  const elapsed = (Number(now.slice(0, 4)) - Number(track.start.slice(0, 4))) * 12
    + Number(now.slice(5)) - Number(track.start.slice(5));
  if (elapsed < 0) return [];
  const earliest = [track.start, ...Object.keys(track.actuals), ...Object.keys(estimates)].sort()[0];
  const available = (Number(now.slice(0, 4)) - Number(earliest.slice(0, 4))) * 12
    + Number(now.slice(5)) - Number(earliest.slice(5));
  const length = Math.min(months, available);
  return Array.from({ length: length + 1 }, (_, i) => {
    const offset = i - length;
    const key = shift(now, offset);
    // Both series use the same purchasing power as the live projection.
    const scale = (1 + inflation / 100) ** (-offset / 12);
    const saved = track.expected[elapsed + offset];
    const target = saved == null ? null : saved * scale;
    const actual = track.actuals[key] == null ? null : track.actuals[key] * scale;
    const estimated = actual == null && estimates[key] != null;
    const recorded = estimated ? estimates[key] * scale : actual;
    return { key, months: offset, target, actual, recorded, estimated,
      difference: actual == null || target == null ? null : actual - target };
  });
}
