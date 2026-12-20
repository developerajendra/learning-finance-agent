import type { Loan, LoanMonthlySnapshot } from '@/shared/types';

/**
 * Outstanding loan balance at a past or future date, anchored on a known balance
 * (a quarterly statement, the loan record's current outstanding, or the opening principal)
 * and moved month by month with the loan's rate and EMI.
 */

export interface BalanceAnchor {
  date: Date;
  outstanding: number;
  source: 'statement' | 'record' | 'start';
}

export interface OutstandingAt {
  amount: number;
  /** false only when a statement or the record itself covers that month */
  estimated: boolean;
  source: BalanceAnchor['source'] | 'closed' | 'not-started';
}

const monthIndex = (d: Date) => d.getFullYear() * 12 + d.getMonth();

/** Move a balance `months` EMIs forward (positive) or back (negative) on a reducing-balance schedule. */
export function amortize(balance: number, annualRatePct: number, emi: number, months: number) {
  const r = (annualRatePct || 0) / 12 / 100;
  let b = balance;
  if (months >= 0) {
    for (let i = 0; i < months && b > 0; i++) b = Math.max(0, b * (1 + r) - emi);
  } else {
    for (let i = 0; i < -months; i++) b = (b + emi) / (1 + r);
  }
  return Math.round(b * 100) / 100;
}

type LoanTerms = Pick<Loan, 'principalAmount' | 'interestRate' | 'emiAmount' | 'tenureMonths'>;

/** Standard reducing-balance EMI for the loan's principal, rate and tenure. */
export function scheduledEmi({ principalAmount, interestRate, tenureMonths }: Pick<Loan, 'principalAmount' | 'interestRate' | 'tenureMonths'>) {
  const n = Math.max(1, tenureMonths || 1);
  const r = (interestRate || 0) / 12 / 100;
  if (r === 0) return principalAmount / n;
  const f = Math.pow(1 + r, n);
  return (principalAmount * r * f) / (f - 1);
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * EMI used to move balances between known points: a statement's EMI when one is known, else the
 * recorded EMI when plausible (covers the interest, under 3× the schedule), else the scheduled one.
 */
export function effectiveEmi(loan: LoanTerms, statementEmi?: number) {
  const scheduled = scheduledEmi(loan);
  const interestOnly = (loan.principalAmount * (loan.interestRate || 0)) / 12 / 100;
  const plausible = loan.emiAmount > interestOnly && loan.emiAmount <= scheduled * 3;
  const emi = statementEmi && statementEmi > 0 ? statementEmi : plausible ? loan.emiAmount : scheduled;
  return { emi, plausible, scheduled };
}

/** A loan began no later than its first statement, whatever its start date says. */
export function effectiveLoanStart(loan: Pick<Loan, 'startDate'>, statements: { year: number; month: number }[] = []) {
  const start = new Date(loan.startDate);
  const first = statements.reduce<Date | null>((min, s) => {
    const d = new Date(s.year, s.month - 1, 1);
    return !min || d < min ? d : min;
  }, null);
  return first && (Number.isNaN(start.getTime()) || first < start) ? first : start;
}

/** Problems in a loan record that make its balances unreliable. */
export function loanIssues(loan: LoanTerms & Pick<Loan, 'name' | 'outstandingAmount' | 'status' | 'startDate' | 'latestStatement' | 'firstStatement'>): string[] {
  const issues: string[] = [];
  const st = loan.latestStatement;
  const { plausible, scheduled } = effectiveEmi(loan);
  if (!plausible) {
    issues.push(`${loan.name}: the recorded EMI (${inr(loan.emiAmount)}) doesn't fit its principal, rate and tenure (about ${inr(scheduled)})${st?.emiAmount ? `; statements say ${inr(st.emiAmount)}` : '; past balances use the scheduled EMI'}.`);
  }
  if (st) {
    const first = loan.firstStatement ?? st;
    if (new Date(loan.startDate) > new Date(first.year, first.month, 0)) {
      issues.push(`${loan.name}: the start date (${loan.startDate}) is after its first statement (${first.month}/${first.year}); history starts from the statement.`);
    }
  } else if (loan.status === 'active' && loan.outstandingAmount > loan.principalAmount * 1.001) {
    issues.push(`${loan.name}: outstanding (${inr(loan.outstandingAmount)}) is more than the principal (${inr(loan.principalAmount)}); check the loan record.`);
  }
  return issues;
}

/** When a closed loan stopped counting: its end date if set, otherwise when it was last edited. */
export function loanClosedAt(loan: Pick<Loan, 'status' | 'endDate' | 'updatedAt'>) {
  if (loan.status === 'active') return null;
  const d = new Date(loan.endDate || loan.updatedAt);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function loanOutstandingAt(
  loan: Pick<Loan, 'status' | 'startDate' | 'endDate' | 'updatedAt' | 'principalAmount' | 'outstandingAmount' | 'interestRate' | 'emiAmount' | 'tenureMonths' | 'outstandingSource' | 'changes'>,
  asOf: Date,
  statements: { year: number; month: number; outstandingAmount: number; emiAmount?: number }[] = [],
): OutstandingAt {
  const start = effectiveLoanStart(loan, statements);
  if (asOf < start) return { amount: 0, estimated: false, source: 'not-started' };
  const closed = loanClosedAt(loan);
  if (closed && asOf >= closed) return { amount: 0, estimated: false, source: 'closed' };

  // Reconstruct the terms in force before subsequent manual changes.
  const targetMonth = monthIndex(asOf);
  const nextChange = loan.changes?.find(c => monthIndex(new Date(c.recordedAt)) > targetMonth);
  if (nextChange) {
    loan = { ...loan, outstandingAmount: nextChange.previousBalance, updatedAt: nextChange.previousDate,
      interestRate: nextChange.previousRate, emiAmount: nextChange.previousEmi, outstandingSource: 'record' };
  }
  const revision = loan.changes?.filter(c => monthIndex(new Date(c.recordedAt)) === targetMonth).pop();
  if (revision && !statements.some(s => s.year * 12 + s.month - 1 === targetMonth &&
      'updatedAt' in s && String(s.updatedAt) > revision.recordedAt)) {
    return { amount: revision.outstandingAmount, estimated: false, source: 'record' };
  }
  const anchors: BalanceAnchor[] = statements.map((s) => ({ date: new Date(s.year, s.month, 0), outstanding: s.outstandingAmount, source: 'statement' as const }));
  // The record's balance is an anchor only when no statement is as recent (records often lag statements)
  const newestStatement = anchors.reduce((m, a) => Math.max(m, a.date.getTime()), -Infinity);
  if (loan.status === 'active' && loan.outstandingSource !== 'statement' && new Date(loan.updatedAt).getTime() > newestStatement) {
    anchors.push({ date: new Date(loan.updatedAt), outstanding: loan.outstandingAmount, source: 'record' });
  }
  anchors.push({ date: start, outstanding: loan.principalAmount, source: 'start' });

  const target = monthIndex(asOf);
  const rank = { statement: 0, record: 1, start: 2 } as const;
  const valid = anchors.filter((a) => !Number.isNaN(a.date.getTime()));
  const same = valid.filter((a) => monthIndex(a.date) === target).sort((a, b) => rank[a.source] - rank[b.source])[0];
  if (same) return { amount: same.outstanding, estimated: same.source === 'start', source: same.source };

  const lastStatement = [...statements].sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month))[0] as { emiAmount?: number } | undefined;
  const { emi } = effectiveEmi(loan, lastStatement?.emiAmount);
  const before = valid.filter((a) => monthIndex(a.date) < target).sort((a, b) => monthIndex(b.date) - monthIndex(a.date) || rank[a.source] - rank[b.source])[0];
  const later = valid.filter((a) => monthIndex(a.date) > target).sort((a, b) => monthIndex(a.date) - monthIndex(b.date) || rank[a.source] - rank[b.source])[0];
  const forward = before ? amortize(before.outstanding, loan.interestRate, emi, target - monthIndex(before.date)) : null;
  // Going back in time a balance can't exceed the larger of the principal and the later known balance
  const backward = later ? Math.min(amortize(later.outstanding, loan.interestRate, emi, target - monthIndex(later.date)), Math.max(loan.principalAmount, later.outstanding)) : null;

  if (forward != null && backward != null) {
    // Between two known balances: blend so the path meets both
    const w = (target - monthIndex(before!.date)) / (monthIndex(later!.date) - monthIndex(before!.date));
    return { amount: Math.round((forward * (1 - w) + backward * w) * 100) / 100, estimated: true, source: w < 0.5 ? before!.source : later!.source };
  }
  const anchor = (before ?? later)!;
  return { amount: (forward ?? backward)!, estimated: true, source: anchor.source };
}

/** Current views use recorded balances. Never silently assume an EMI was paid. */
export function currentLoan(loan: Loan, statements: LoanMonthlySnapshot[], now = new Date()): Loan {
  const own = statements.filter(s => s.loanId === loan.id && s.year * 12 + s.month - 1 <= monthIndex(now))
    .sort((a, b) => (a.year - b.year) * 12 + a.month - b.month);
  const latest = own[own.length - 1];
  const change = loan.changes?.[loan.changes.length - 1];
  const newerChange = change && latest && (monthIndex(new Date(change.recordedAt)) > latest.year * 12 + latest.month - 1 ||
    (monthIndex(new Date(change.recordedAt)) === latest.year * 12 + latest.month - 1 &&
      change.recordedAt >= (latest.updatedAt || latest.createdAt || '')));
  const useStatement = loan.status === 'active' && latest && !newerChange;
  const previous = own[own.length - 2];
  let balanceWarning: string | undefined;
  if (useStatement && previous) {
    const gap = (latest.year - previous.year) * 12 + latest.month - previous.month;
    const paid = previous.outstandingAmount - latest.outstandingAmount;
    if (gap === 0) balanceWarning = `${loan.name} has multiple statements in the same month.`;
    else if (paid > latest.emiAmount * gap + 1 || paid < -1)
      balanceWarning = `${loan.name} balance changed beyond scheduled payments. Check for a prepayment or correction.`;
  }
  const balanceDate = useStatement ? latest.snapshotDate : change?.recordedAt ?? loan.updatedAt;
  return {
    ...loan,
    balanceDate, balanceWarning,
    outstandingSource: useStatement ? 'statement' : 'record',
    outstandingAmount: useStatement ? latest.outstandingAmount : loan.outstandingAmount,
    latestStatement: latest && { year: latest.year, month: latest.month, outstandingAmount: latest.outstandingAmount, emiAmount: latest.emiAmount },
    firstStatement: own[0] && { year: own[0].year, month: own[0].month },
  };
}

export function repaymentSeries(loans: Loan[], months: number) {
  const balances = loans.map(l => l.outstandingAmount);
  const opening = balances.reduce((s, n) => s + n, 0);
  let interest = 0;
  return Array.from({ length: months + 1 }, (_, month) => {
    if (month) loans.forEach((loan, i) => {
      if (balances[i] <= 0 || loan.emiAmount <= 0) return;
      const accrued = balances[i] * loan.interestRate / 1200;
      interest += accrued;
      balances[i] = Math.max(0, balances[i] + accrued - loan.emiAmount);
    });
    const outstanding = balances.reduce((s, n) => s + Math.round(n * 100) / 100, 0);
    const principal = opening - outstanding;
    return { month, outstanding, principal, interest, payments: principal + interest };
  });
}

export function remainingPayments(balance: number, rate: number, emi: number) {
  const r = rate / 1200;
  if (balance <= 0) return 0;
  if (emi <= balance * r) return null;
  return Math.ceil(r ? -Math.log1p(-balance * r / emi) / Math.log1p(r) : balance / emi);
}

export function debtChecks(input: {
  loans: Loan[]; totalLoans: number; totalPayables: number; assets: number; netWorth: number;
  totalLiquidAssets: number; totalFixedAssets: number;
}) {
  const issues: string[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  let debt = input.totalPayables;
  for (const loan of input.loans) {
    const signature = [loan.name.trim().toLowerCase(), loan.principalAmount, loan.startDate, loan.outstandingAmount].join('|');
    if (seen.has(loan.id) || names.has(signature)) issues.push(`${loan.name} may be counted twice. Check the loan records.`);
    seen.add(loan.id);
    names.add(signature);
    debt += loan.outstandingAmount;
    if (loan.outstandingAmount < 0 || loan.outstandingAmount > loan.principalAmount) issues.push(`${loan.name} balance is outside the original principal range.`);
    if (remainingPayments(loan.outstandingAmount, loan.interestRate, loan.emiAmount) == null)
      issues.push(`${loan.name} EMI does not cover interest. Check the repayment terms.`);
    if (loan.balanceWarning) issues.push(loan.balanceWarning);
    if (Date.now() - Date.parse(loan.balanceDate ?? loan.updatedAt) > 95 * 86400000)
      issues.push(`${loan.name} balance is over 95 days old. Confirm the latest outstanding amount.`);
  }
  if (Math.abs(input.totalLoans + input.totalPayables - debt) > 0.01) issues.push('Active loans and payables do not match total debt.');
  if (Math.abs(input.totalLiquidAssets + input.totalFixedAssets - input.assets) > 1) issues.push('Liquid and fixed amounts do not match total assets.');
  if (Math.abs(input.assets - debt - input.netWorth) > 1) issues.push('Assets less debt do not match net worth.');
  return issues;
}
