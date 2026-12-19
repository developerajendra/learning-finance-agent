import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { findById, findByUserId } from '@/server/db/repositories/ppfAccountRepository';
import { getConfigsByProvider, setConfig } from '@/server/db/repositories/userConfigRepository';
import { monthKey, planSchema } from '@/shared/utils/epfPlan';

const provider = 'epf-plans';

export async function GET() {
  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 401 });
  const accounts = await findByUserId(session.userId);
  const plans = await getConfigsByProvider(session.userId, provider);
  return NextResponse.json(Object.fromEntries(plans.filter(p => accounts.some(a => a.id === p.configKey))
    .map(p => [p.configKey, planSchema.parse(JSON.parse(p.configValue))])));
}

export async function PUT(request: Request) {
  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 401 });
  const input = z.object({ id: z.string(), plan: planSchema }).safeParse(await request.json().catch(() => null));
  const now = monthKey();
  if (!input.success || input.data.plan.through > now || Object.keys(input.data.plan.actuals).some(k => k > now))
    return new NextResponse(null, { status: 400 });
  const { id, plan } = input.data;
  if (!await findById(session.userId, id)) return new NextResponse(null, { status: 404 });
  await setConfig(session.userId, provider, id, JSON.stringify(plan));
  return NextResponse.json(plan);
}
