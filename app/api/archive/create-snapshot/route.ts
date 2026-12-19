import { NextResponse } from "next/server";
import { captureSnapshot, periodName } from "@/server/finance/reports/archiveService";
import { getSession } from "@/server/auth/session";
import { errorResponse } from "@/server/http/errors";

// POST: Create or recalculate a period's snapshot ({ year, month, force })
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => ({}));
    const now = new Date();
    const year = Number.isInteger(body.year) ? body.year : now.getFullYear();
    const month = Number.isInteger(body.month) ? body.month : undefined;

    const saved = await captureSnapshot(session.userId, year, month, { force: body.force === true });
    return NextResponse.json(
      {
        success: true,
        snapshot: saved,
        message: `Snapshot ${saved.isEstimated ? "estimated" : "created"} for ${periodName(saved.year, saved.month)}`,
      },
      { status: 201 }
    );
  } catch (error) {
    return errorResponse(error, "Failed to create snapshot");
  }
}
