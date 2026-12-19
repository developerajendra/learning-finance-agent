import * as financialSnapshotRepo from "@/server/db/repositories/financialSnapshotRepository";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { ConflictError, ValidationError } from "@/server/finance/common";
import { calculateSnapshotAsOfDate, validateSnapshot } from "@/server/finance/reports/snapshotCalculator";
import type { FinancialSnapshot } from "@/shared/types";
import { isPeriodEndCapture } from "@/shared/utils/netWorthHistory";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const periodName = (year: number, month?: number) => (month ? `${MONTH_NAMES[month - 1]} ${year}` : String(year));

export async function loadSnapshots(userId: string): Promise<FinancialSnapshot[]> {
  return financialSnapshotRepo.findByUserId(userId);
}

export async function getSnapshot(userId: string, year: number, month?: number): Promise<FinancialSnapshot | null> {
  return financialSnapshotRepo.findByYearMonth(userId, year, month);
}

export async function getSnapshotsByYear(userId: string, year: number): Promise<FinancialSnapshot[]> {
  return financialSnapshotRepo.findByYear(userId, year);
}

export async function saveSnapshot(userId: string, snapshot: FinancialSnapshot): Promise<FinancialSnapshot> {
  return financialSnapshotRepo.upsert(userId, snapshot);
}

export async function getAvailableYears(userId: string): Promise<number[]> {
  return financialSnapshotRepo.getAvailableYears(userId);
}

export async function getAvailableMonths(userId: string, year: number): Promise<number[]> {
  return financialSnapshotRepo.getAvailableMonths(userId, year);
}

export async function calculateGrowthMetrics(
  userId: string,
  current: FinancialSnapshot,
  previous?: FinancialSnapshot
): Promise<{
  monthlyGrowth: {
    netWorth: number;
    totalInvestments: number;
    totalIncome: number;
    totalExpenses: number;
  };
  yearlyGrowth: {
    netWorth: number;
    totalInvestments: number;
    totalIncome: number;
    totalExpenses: number;
  };
}> {
  const pct = (c: number, p: number) => (p === 0 ? (c > 0 ? 100 : 0) : ((c - p) / p) * 100);

  const monthlyGrowth = previous
    ? {
        netWorth: pct(current.netWorth, previous.netWorth),
        totalInvestments: pct(current.totalInvestments, previous.totalInvestments),
        totalIncome: pct(current.totalIncome, previous.totalIncome),
        totalExpenses: pct(current.totalExpenses, previous.totalExpenses),
      }
    : { netWorth: 0, totalInvestments: 0, totalIncome: 0, totalExpenses: 0 };

  const lastYearSnapshot =
    current.month !== undefined
      ? await getSnapshot(userId, current.year - 1, current.month)
      : await getSnapshot(userId, current.year - 1);

  const yearlyGrowth = lastYearSnapshot
    ? {
        netWorth: pct(current.netWorth, lastYearSnapshot.netWorth),
        totalInvestments: pct(current.totalInvestments, lastYearSnapshot.totalInvestments),
        totalIncome: pct(current.totalIncome, lastYearSnapshot.totalIncome),
        totalExpenses: pct(current.totalExpenses, lastYearSnapshot.totalExpenses),
      }
    : { netWorth: 0, totalInvestments: 0, totalIncome: 0, totalExpenses: 0 };

  return { monthlyGrowth, yearlyGrowth };
}

export async function getPreviousSnapshot(userId: string, snapshot: FinancialSnapshot): Promise<FinancialSnapshot | null> {
  if (snapshot.month !== undefined) {
    if (snapshot.month > 1) {
      return await getSnapshot(userId, snapshot.year, snapshot.month - 1);
    }
    return await getSnapshot(userId, snapshot.year - 1, 12);
  }
  return await getSnapshot(userId, snapshot.year - 1);
}

/** Years before this are kept as one year-end snapshot; later years month by month. */
const FIRST_MONTHLY_YEAR = 2025;

/**
 * Calculate and store a period's snapshot. A snapshot captured at period end is never replaced by a
 * late (estimated) recalculation unless `force` is set, and future periods are refused.
 */
export async function captureSnapshot(
  userId: string,
  year: number,
  month: number | undefined,
  { force = false }: { force?: boolean } = {}
): Promise<FinancialSnapshot> {
  const now = new Date();
  const finalMonth = year < FIRST_MONTHLY_YEAR ? undefined : month ?? (year === now.getFullYear() ? now.getMonth() + 1 : 12);
  const periodStart = finalMonth ? new Date(year, finalMonth - 1, 1) : new Date(year, 0, 1);
  if (periodStart > now) throw new ValidationError(`${periodName(year, finalMonth)} hasn't started yet, so it can't have a snapshot.`);

  const calculated = await calculateSnapshotAsOfDate(userId, year, finalMonth);
  const existing = await getSnapshot(userId, year, finalMonth);
  if (existing && isPeriodEndCapture(existing) && calculated.isEstimated && !force) {
    throw new ConflictError(
      `${periodName(year, finalMonth)} was captured at period end. Recalculating now would replace it with an estimate built from today's values.`
    );
  }

  const end = finalMonth ? new Date(year, finalMonth, 0) : new Date(year, 11, 31);
  end.setHours(23, 59, 59, 999);
  const stamp = now.toISOString();
  const snapshot: FinancialSnapshot = {
    id: `${year}-${finalMonth || "year"}-${Date.now()}`,
    year,
    month: finalMonth,
    period: finalMonth ? "monthly" : "yearly",
    snapshotDate: end.toISOString(),
    totalInvestments: 0,
    totalLoans: 0,
    totalProperties: 0,
    totalBankBalances: 0,
    totalReceivables: 0,
    totalPayables: 0,
    totalStocks: 0,
    totalMutualFunds: 0,
    totalPPF: 0,
    totalFixedAssets: 0,
    totalLiquidAssets: 0,
    netWorth: 0,
    totalIncome: 0,
    totalExpenses: 0,
    netBalance: 0,
    investmentBreakdown: {},
    loanBreakdown: {},
    propertyBreakdown: {},
    categoryBreakdown: {},
    createdAt: stamp,
    updatedAt: stamp,
    ...calculated,
  };
  const validation = validateSnapshot(snapshot);
  if (!validation.valid) console.warn("Snapshot validation issues:", validation.errors);
  return saveSnapshot(userId, snapshot);
}

/**
 * Recalculate every estimated snapshot of a period that has ended (late ones, and ones captured
 * before their period ended) so they all cover the same records and classification.
 * Snapshots captured at period end, and periods still running, are left alone.
 */
export async function refreshEstimatedSnapshots(userId: string): Promise<{ refreshed: number }> {
  const all = await loadSnapshots(userId);
  const now = Date.now();
  let refreshed = 0;
  for (const s of all.filter((x) => !isPeriodEndCapture(x) && new Date(x.year, x.month ?? 12, 0).getTime() < now)) {
    await captureSnapshot(userId, s.year, s.month);
    refreshed++;
  }
  return { refreshed };
}

/**
 * Daily job: store the running month's snapshot for every user. The last run of a month leaves a
 * snapshot captured at month end, so history uses real month-end prices and balances.
 */
export async function captureCurrentMonthForAllUsers(): Promise<{ users: number; failed: number }> {
  const now = new Date();
  const rows = await db.select({ id: users.id }).from(users);
  let failed = 0;
  for (const { id } of rows) {
    try {
      await captureSnapshot(id, now.getFullYear(), now.getMonth() + 1);
    } catch (error) {
      failed++;
      console.error(`[snapshots] capture failed for user ${id}:`, error);
    }
  }
  return { users: rows.length, failed };
}
