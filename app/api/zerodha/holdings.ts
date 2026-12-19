import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";

export function holdingsRoute<T>(
  key: "stocks" | "mutualFunds",
  load: (userId: string) => Promise<T[]>,
  save: (userId: string, rows: T[]) => Promise<void>,
  fetchHoldings: (token: string, userId: string) => Promise<T[]>,
) {
  return async function GET(request: NextRequest) {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { userId } = session;
    const token = request.cookies.get("zerodha_access_token")?.value;
    const params = request.nextUrl.searchParams;
    const refresh = params.get("refresh") === "true" || params.get("sync") === "true";
    const cached = await load(userId);
    const fallback = { [key]: cached, isAuthenticated: !!token, fromCache: true };
    if (!token || (!refresh && cached.length)) {
      return NextResponse.json({
        ...fallback,
        message: token ? "Loaded from cache" : cached.length
          ? "Not connected to Zerodha. Using saved holdings." : "Not connected to Zerodha.",
      });
    }

    try {
      const rows = await fetchHoldings(token, userId);
      await save(userId, rows);
    } catch {
      // A failed sync must never overwrite the previous holdings or their timestamps.
      return NextResponse.json({
        ...fallback,
        error: "Zerodha refresh failed. Check your connection and try again.",
      });
    }
    // Return the timestamp persisted by the repository, including after an initial sync.
    return NextResponse.json({ [key]: await load(userId), isAuthenticated: true, fromCache: false });
  };
}
