import { resolveFundTypes } from '@/server/finance/reports/fundDirectory';
import { NextResponse } from "next/server";
import { getSession } from "@/server/auth/session";
import { loadPortfolio, loadStocks, loadMutualFunds } from "@/server/finance/portfolio/service";
import { loadPPFAccounts } from "@/server/finance/provident-fund/ppfStorage";
import { loadLoanSnapshots } from "@/server/finance/loans/loanAnalytics";

export async function GET() {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = session.userId;

    const {
      investments: rawInvestments,
      loans: rawLoans,
      properties: rawProperties,
      bankBalances: rawBankBalances,
    } = await loadPortfolio(userId);

    const investments = rawInvestments
      .map((inv) => ({ ...inv, isPublished: inv.isPublished ?? false }))
      .filter((inv) => inv.isPublished);

    // Outstanding = the latest statement up to this month (as the Loans page shows), else the record
    const now = new Date();
    const thisMonth = now.getFullYear() * 12 + now.getMonth() + 1;
    const statements = (await loadLoanSnapshots(userId)).filter((s) => s.year * 12 + s.month <= thisMonth);
    const loans = rawLoans
      .filter((l) => l.isPublished ?? false)
      .map((l) => {
        const own = statements.filter((s) => s.loanId === l.id).sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month));
        const latest = own[0];
        const first = own[own.length - 1];
        if (!latest) return { ...l, outstandingSource: "record" as const };
        return {
          ...l,
          outstandingAmount: latest.outstandingAmount,
          outstandingSource: "statement" as const,
          latestStatement: { year: latest.year, month: latest.month, outstandingAmount: latest.outstandingAmount, emiAmount: latest.emiAmount },
          firstStatement: { year: first.year, month: first.month },
        };
      });
    const properties = rawProperties.filter((p) => p.isPublished ?? false);
    const bankBalances = rawBankBalances.filter((bb) => bb.isPublished ?? false);

    const [stocks, mutualFunds, ppfAccounts] = await Promise.all([
      loadStocks(userId),
      loadMutualFunds(userId),
      loadPPFAccounts(userId),
    ]);

    return NextResponse.json({
      investments,
      loans,
      properties,
      bankBalances,
      stocks,
      mutualFunds,
      fundDirectory: resolveFundTypes(mutualFunds),
      ppfAccounts,
    });
  } catch (error) {
    console.error("Error fetching portfolio snapshot:", error);
    return NextResponse.json({ error: "Failed to fetch portfolio data" }, { status: 500 });
  }
}
