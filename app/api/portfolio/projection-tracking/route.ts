import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { getConfig, setConfig } from '@/server/db/repositories/userConfigRepository';
import { monthKey } from '@/shared/utils/epfPlan';
import { trackingSchema, type Tracking } from '@/shared/utils/projectionTracking';

const provider = 'projection-tracking';
const payload = z.object({
  scope: z.enum(['epf', 'all', 'locked', 'liquid']),
  start: trackingSchema.shape.start,
  expected: trackingSchema.shape.expected.optional(),
  actual: z.object({ key: trackingSchema.shape.start, amount: z.number().finite() }).nullable(),
});

// A new visit may supply another actual, but must never rebase the original forecast.
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 401 });
  const input = payload.safeParse(await request.json().catch(() => null));
  if (!input.success) return new NextResponse(null, { status: 400 });
  const { scope, start, expected, actual } = input.data;
  if (start !== monthKey() || (actual && actual.key > start)) return new NextResponse(null, { status: 400 });
  const stored = await getConfig(session.userId, provider, scope);
  if (!stored && !expected) return NextResponse.json(null);
  const track: Tracking = stored ? trackingSchema.parse(JSON.parse(stored)) : { start, expected: expected!, actuals: {} };
  const changed = actual && actual.key >= track.start && track.actuals[actual.key] !== actual.amount;
  if (changed) track.actuals[actual.key] = actual.amount;
  if (!stored || changed) await setConfig(session.userId, provider, scope, JSON.stringify(track));
  return NextResponse.json(track);
}
