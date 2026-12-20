import "server-only";
import { db } from "@/server/db/client";
import * as loanRepo from "@/server/db/repositories/loanRepository";
import * as loanSnapshotRepo from "@/server/db/repositories/loanSnapshotRepository";
import { loanInputSchema, loanUpdateSchema } from "@/shared/schemas/finance";
import type { Loan, LoanMonthlySnapshot } from "@/shared/types";
import { toMoney } from "@/shared/utils/money";
import { z } from "zod";
import { currentLoan } from "@/shared/utils/loanSchedule";
import { clearedFields, ConflictError, ValidationError, parseInput, NotFoundError } from "@/server/finance/common";
import { createEntityService } from "@/server/finance/entityService";

const baseLoanService = createEntityService({
  entity: "Loan",
  idPrefix: "loan",
  repo: loanRepo,
  createSchema: loanInputSchema,
  updateSchema: loanUpdateSchema,
  clearable: ["endDate", "description"],
  toValues: (parsed, { id, now, isPublished }): loanRepo.LoanValues => ({
    ...parsed,
    id,
    isPublished,
    createdAt: now,
    updatedAt: now,
  }),
});

const changeSchema = z.object({
  expectedBalance: z.number().finite().nonnegative(),
  expectedUpdatedAt: z.string(),
  prepayment: z.number().finite().positive().optional(),
  outstandingAmount: z.number().finite().nonnegative().optional(),
  interestRate: z.number().finite().min(0).max(100).optional(),
  emiAmount: z.number().finite().positive().optional(),
  note: z.string().trim().max(300).optional(),
}).strict().refine(v => !(v.prepayment && v.outstandingAmount != null), "Enter a prepayment or a revised balance, not both.");

async function saveChange(userId: string, id: string, input: unknown, explicit: boolean) {
  return db.transaction(async tx => {
    const raw = await loanRepo.findById(userId, id, tx);
    if (!raw) throw new NotFoundError("Loan");
    const loan = currentLoan(raw, await loanSnapshotRepo.findByLoanId(userId, id, tx));
    const change = explicit ? parseInput(changeSchema, input) : undefined;
    if (change && (change.expectedBalance !== loan.outstandingAmount || change.expectedUpdatedAt !== loan.updatedAt)) {
      throw new ConflictError("The balance changed. Reload before recording another payment.");
    }
    if (change && loan.status !== "active") throw new ValidationError("Select an active loan.");
    const prepayment = change?.prepayment == null ? undefined : toMoney(change.prepayment);
    if (prepayment != null && (prepayment <= 0 || prepayment > loan.outstandingAmount)) {
      throw new ValidationError("Prepayment must be positive and cannot exceed the outstanding balance.");
    }
    const patch = parseInput(loanUpdateSchema, input);
    const outstandingAmount = prepayment ? toMoney(loan.outstandingAmount - prepayment) : patch.outstandingAmount ?? loan.outstandingAmount;
    const interestRate = patch.interestRate ?? loan.interestRate;
    const emiAmount = patch.emiAmount ?? loan.emiAmount;
    if (outstandingAmount < 0 || interestRate < 0 || emiAmount < 0) throw new ValidationError("Negative loan values are not allowed.");
    if (!explicit && outstandingAmount === loan.outstandingAmount && interestRate === loan.interestRate && emiAmount === loan.emiAmount) {
      return baseLoanService.update(userId, id, input, tx);
    }
    const recordedAt = new Date().toISOString();
    const previousDate = loan.balanceDate ?? loan.updatedAt;
    const changes = [...(loan.changes ?? []), {
      recordedAt, previousDate, previousBalance: loan.outstandingAmount, previousRate: loan.interestRate,
      previousEmi: loan.emiAmount, outstandingAmount, interestRate, emiAmount, prepayment, note: change?.note,
    }];
    const result = await loanRepo.update(userId, id, {
      ...patch, outstandingAmount, interestRate, emiAmount, changes,
      ...clearedFields(input, ["endDate", "description"]),
      ...(explicit && !outstandingAmount ? { status: "closed", endDate: recordedAt } : {}),
    }, tx);
    if (!result) throw new NotFoundError("Loan");
    return result;
  });
}

export const loanService = {
  ...baseLoanService,
  update: (userId: string, id: string, patch: unknown) => saveChange(userId, id, patch, false),
  adjust: (userId: string, id: string, patch: unknown) => saveChange(userId, id, patch, true),
};

/**
 * Apply a quarterly statement atomically: the loan's outstanding amount and
 * rate change together with the month's snapshot, or not at all.
 */
export async function applyLoanStatement(
  userId: string,
  loanId: string,
  update: { outstandingAmount: number; interestRate: number },
  snapshot: LoanMonthlySnapshot
): Promise<{ loan: Loan; snapshot: LoanMonthlySnapshot }> {
  return db.transaction(async (tx) => {
    const loan = await loanRepo.update(
      userId,
      loanId,
      { outstandingAmount: toMoney(update.outstandingAmount), interestRate: update.interestRate },
      tx
    );
    if (!loan) throw new NotFoundError("Loan");
    const saved = await loanSnapshotRepo.upsert(userId, { ...snapshot, loanId }, tx);
    return { loan, snapshot: saved };
  });
}

/**
 * Change a loan's rate and re-rate every snapshot on/after the effective date
 * in one transaction.
 */
export async function applyLoanRateChange(
  userId: string,
  loanId: string,
  newRate: number,
  effectiveDate: Date
): Promise<{ loan: Loan; updatedSnapshots: number }> {
  return db.transaction(async (tx) => {
    const loan = await loanRepo.update(userId, loanId, { interestRate: newRate }, tx);
    if (!loan) throw new NotFoundError("Loan");
    const all = await loanSnapshotRepo.findByLoanId(userId, loanId, tx);
    let updatedSnapshots = 0;
    const effective = new Date(effectiveDate);
    effective.setHours(0, 0, 0, 0);
    for (const snapshot of all) {
      const snapshotDate = new Date(snapshot.year, snapshot.month, 0);
      snapshotDate.setHours(0, 0, 0, 0);
      if (snapshotDate >= effective) {
        await loanSnapshotRepo.upsert(
          userId,
          { ...snapshot, interestRate: newRate, updatedAt: new Date().toISOString() },
          tx
        );
        updatedSnapshots++;
      }
    }
    return { loan, updatedSnapshots };
  });
}
