import { NextResponse } from 'next/server';
import { getSession } from '@/server/auth/session';
import { getConfig, setConfig } from '@/server/db/repositories/userConfigRepository';
import { defaults, preferencesSchema } from '@/shared/schemas/projections';

export const dynamic = 'force-dynamic';
const provider = 'wealth-projection';
const key = 'assumptions-v1';

export async function GET() {
  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 401 });
  const saved = await getConfig(session.userId, provider, key);
  return NextResponse.json(saved ? preferencesSchema.parse(JSON.parse(saved)) : defaults, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}

export async function PUT(request: Request) {
  const session = await getSession();
  if (!session) return new NextResponse(null, { status: 401 });
  const result = preferencesSchema.safeParse(await request.json().catch(() => null));
  if (!result.success) return new NextResponse(null, { status: 400 });
  await setConfig(session.userId, provider, key, JSON.stringify(result.data));
  return NextResponse.json(result.data);
}
