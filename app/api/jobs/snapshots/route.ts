import { NextRequest, NextResponse } from "next/server";
import { jobsSecret } from "@/config/server";
import { captureCurrentMonthForAllUsers } from "@/server/finance/reports/archiveService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Daily month-end capture: refreshes every user's running-month snapshot so the last run of each
 * month stores real month-end values. Vercel Cron sends `Authorization: Bearer $CRON_SECRET`.
 */
async function handle(request: NextRequest) {
  const secret = jobsSecret();
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await captureCurrentMonthForAllUsers();
  return NextResponse.json({ ok: true, ...result });
}

export const GET = handle;
export const POST = handle;
