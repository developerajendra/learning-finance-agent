import { NextResponse } from "next/server";
import { refreshEstimatedSnapshots } from "@/server/finance/reports/archiveService";
import { getSession } from "@/server/auth/session";
import { errorResponse } from "@/server/http/errors";

// POST: Recalculate every estimated snapshot so they cover the same records as today
export async function POST() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json(await refreshEstimatedSnapshots(session.userId));
  } catch (error) {
    return errorResponse(error, "Failed to recalculate estimated snapshots");
  }
}
