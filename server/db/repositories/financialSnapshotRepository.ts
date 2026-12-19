import "server-only";
import { db } from "@/server/db/client";
import { financialSnapshots } from "@/server/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import type { FinancialSnapshot } from "@/shared/types";

type SnapshotRow = typeof financialSnapshots.$inferSelect;

function toAppModel(row: SnapshotRow): FinancialSnapshot {
  return {
    id: row.id,
    year: row.year,
    month: row.month ?? undefined,
    period: row.period as FinancialSnapshot["period"],
    snapshotDate: row.snapshotDate,
    totalInvestments: row.totalInvestments,
    totalLoans: row.totalLoans,
    totalProperties: row.totalProperties,
    totalBankBalances: row.totalBankBalances,
    totalReceivables: row.totalReceivables,
    totalPayables: row.totalPayables,
    totalStocks: row.totalStocks,
    totalMutualFunds: row.totalMutualFunds,
    totalPPF: row.totalPPF,
    totalFixedAssets: row.totalFixedAssets,
    totalLiquidAssets: row.totalLiquidAssets,
    netWorth: row.netWorth,
    totalIncome: row.totalIncome,
    totalExpenses: row.totalExpenses,
    netBalance: row.netBalance,
    investmentBreakdown: row.investmentBreakdown ?? {},
    loanBreakdown: row.loanBreakdown ?? {},
    propertyBreakdown: row.propertyBreakdown ?? {},
    categoryBreakdown: row.categoryBreakdown ?? {},
    isEstimated: row.isEstimated,
    calcVersion: row.calcVersion,
    marketCost: row.marketCost,
    createdAt: row.createdAt ?? new Date().toISOString(),
    updatedAt: row.updatedAt ?? new Date().toISOString(),
  };
}

export async function findByUserId(userId: string): Promise<FinancialSnapshot[]> {
  const rows = await db.select().from(financialSnapshots).where(eq(financialSnapshots.userId, userId));
  return rows.map(toAppModel);
}

export async function findByYearMonth(userId: string, year: number, month?: number): Promise<FinancialSnapshot | null> {
  let rows;
  if (month === undefined) {
    rows = await db
      .select()
      .from(financialSnapshots)
      .where(and(eq(financialSnapshots.userId, userId), eq(financialSnapshots.year, year), isNull(financialSnapshots.month)))
      .limit(1);
  } else {
    rows = await db
      .select()
      .from(financialSnapshots)
      .where(and(eq(financialSnapshots.userId, userId), eq(financialSnapshots.year, year), eq(financialSnapshots.month, month)))
      .limit(1);
  }
  return rows.length > 0 ? toAppModel(rows[0]) : null;
}

export async function findByYear(userId: string, year: number): Promise<FinancialSnapshot[]> {
  const rows = await db
    .select()
    .from(financialSnapshots)
    .where(and(eq(financialSnapshots.userId, userId), eq(financialSnapshots.year, year)));
  return rows
    .map(toAppModel)
    .sort((a, b) => {
      if (a.month !== undefined && b.month !== undefined) return a.month - b.month;
      return new Date(a.snapshotDate).getTime() - new Date(b.snapshotDate).getTime();
    });
}

const isUniqueViolation = (error: unknown) => {
  for (let e: unknown = error, depth = 0; e && depth < 5; e = (e as { cause?: unknown }).cause, depth++) {
    if (/UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e))) return true;
  }
  return false;
};

function rowValues(userId: string, data: FinancialSnapshot) {
  const { id: _id, createdAt: _createdAt, ...rest } = data;
  return {
    ...rest,
    userId,
    month: data.month ?? null,
    isEstimated: data.isEstimated ?? false,
    calcVersion: data.calcVersion ?? 1,
    marketCost: data.marketCost ?? null,
    investmentBreakdown: data.investmentBreakdown ?? null,
    loanBreakdown: data.loanBreakdown ?? null,
    propertyBreakdown: data.propertyBreakdown ?? null,
    categoryBreakdown: data.categoryBreakdown ?? null,
  };
}

/**
 * Insert or recalculate a period's snapshot. A recalculation keeps the row's id and createdAt
 * (when it was first captured). A concurrent insert for the same period becomes an update.
 */
export async function upsert(userId: string, data: FinancialSnapshot): Promise<FinancialSnapshot> {
  const now = new Date().toISOString();
  const update = (id: string) =>
    db.update(financialSnapshots)
      .set({ ...rowValues(userId, data), updatedAt: now })
      .where(and(eq(financialSnapshots.userId, userId), eq(financialSnapshots.id, id)));

  const existing = await findByYearMonth(userId, data.year, data.month);
  if (existing) {
    await update(existing.id);
  } else {
    try {
      await db.insert(financialSnapshots).values({ ...rowValues(userId, data), id: data.id, createdAt: now, updatedAt: now });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await findByYearMonth(userId, data.year, data.month);
      if (!raced) throw error;
      await update(raced.id);
    }
  }
  return findByYearMonth(userId, data.year, data.month) as Promise<FinancialSnapshot>;
}

export async function remove(userId: string, id: string): Promise<boolean> {
  const result = await db.delete(financialSnapshots).where(and(eq(financialSnapshots.userId, userId), eq(financialSnapshots.id, id)));
  return result.rowsAffected > 0;
}

export async function getAvailableYears(userId: string): Promise<number[]> {
  const all = await findByUserId(userId);
  return [...new Set(all.map((s) => s.year))].sort((a, b) => b - a);
}

export async function getAvailableMonths(userId: string, year: number): Promise<number[]> {
  const byYear = await findByYear(userId, year);
  return byYear.filter((s) => s.month !== undefined).map((s) => s.month!).sort((a, b) => a - b);
}
