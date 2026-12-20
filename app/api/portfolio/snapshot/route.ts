import { loadDashboard } from "@/server/finance/reports/dashboard";
import { NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
export async function GET() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.userId;

    const { snapshot } = await loadDashboard(userId);
    return NextResponse.json(snapshot);
  } catch (error) {
    console.error("Error fetching portfolio snapshot:", error);
    return NextResponse.json({ error: "Failed to fetch portfolio data" }, { status: 500 });
  }
}
