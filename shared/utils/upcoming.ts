import type { BankBalance, Investment, Loan, Subscription, Transaction } from '@/shared/types';
import { personalLedgerOutstanding } from '@/shared/utils/receivables';
import { convertToINR, type Currency } from '@/shared/utils/currency';
import { getCurrentInvestmentValue, getMaturityAmount } from '@/shared/utils/investmentValue';

export interface CashEvent {
  id: string;
  /** yyyy-mm-dd */
  date: string;
  title: string;
  sub: string;
  /** INR, positive = money in */
  amount: number;
  /** projected rather than contractual (salary, maturity value not recorded) */
  expected?: boolean;
  href: string;
}

export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOfToday = () => {
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  return t;
};
const localDate = (iso: string) => new Date(iso.slice(0, 10) + 'T00:00:00');
const occurrence = (base: Date, offset: number, day: number) => {
  const last = new Date(base.getFullYear(), base.getMonth() + offset + 1, 0);
  return new Date(last.getFullYear(), last.getMonth(), Math.min(day, last.getDate()));
};
const fmt = (iso: string) => {
  const d = localDate(iso);
  return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })} ${d.getFullYear()}`;
};

function personalLedgerTotal(bb: BankBalance) {
  const principal = personalLedgerOutstanding(bb);
  if (!bb.interestRate || !bb.issueDate) return principal;
  const issue = new Date(bb.issueDate);
  const due = bb.dueDate ? new Date(bb.dueDate) : new Date();
  const days = Math.max(0, Math.floor((due.getTime() - issue.getTime()) / 864e5));
  return principal + principal * (bb.interestRate / 100) * (days / 365);
}

/**
 * Derive future and overdue cash events from existing records — no new table needed:
 * loan EMIs, deposit maturities, receivable due dates and a salary projection
 * from the last two salary credits.
 */
export function buildCashEvents(
  input: { loans: Loan[]; investments: Investment[]; bankBalances: BankBalance[]; transactions?: Transaction[]; subscriptions?: Subscription[] },
  months = 12,
) {
  const today = startOfToday();
  const horizon = new Date(today.getFullYear(), today.getMonth() + months, today.getDate());
  const upcoming: CashEvent[] = [];
  const overdue: CashEvent[] = [];

  // Loan EMIs
  for (const loan of input.loans) {
    if (loan.status !== 'active' || !loan.emiAmount) continue;
    let balance = loan.outstandingAmount;
    const end = loan.endDate ? localDate(loan.endDate) : null;
    const day = Math.max(loan.emiDate || 1, 1);
    for (let i = 0; i <= months; i++) {
      const d = occurrence(today, i, day);
      if (d < today || d > horizon || d < localDate(loan.startDate) || (end && d > end)) continue;
      if (balance <= 0) break;
      const due = balance * (1 + (loan.interestRate || 0) / 1200);
      const payment = Math.min(loan.emiAmount, due);
      balance = due - payment;
      upcoming.push({
        id: `emi-${loan.id}-${ymd(d)}`,
        date: ymd(d),
        title: `${loan.name} EMI`,
        sub: `${loan.interestRate}% · ${loan.type.replace('-', ' ')}`,
        amount: -Math.round(payment * 100) / 100,
        href: '/portfolio/loans',
      });
    }
  }

  // Deposit maturities (future) and matured-but-not-closed payouts (overdue)
  for (const inv of input.investments) {
    if (inv.status === 'closed' || !inv.maturityDate) continue;
    if (inv.tags?.some(tag => /^(auto[ _-]?renew(al)?|(?:auto[ _-]?)?reinvest(ment)?)$/i.test(tag.trim()))) continue;
    const d = localDate(inv.maturityDate);
    if (Number.isNaN(d.getTime())) continue;
    const maturityAmount = getMaturityAmount(inv);
    const amount = maturityAmount ?? getCurrentInvestmentValue(inv);
    if (d < today) {
      overdue.push({
        id: `mat-${inv.id}`,
        date: ymd(d),
        title: `${inv.name} payout`,
        sub: `Matured ${fmt(inv.maturityDate)} · payout not recorded`,
        amount,
        href: inv.type === 'fd' ? '/portfolio/fixed-deposits' : '/portfolio/investments',
      });
    } else if (d <= horizon) {
      upcoming.push({
        id: `mat-${inv.id}`,
        date: ymd(d),
        title: `${inv.name} matures`,
        sub: maturityAmount == null ? 'Maturity amount not recorded · using current value' : inv.maturityAmount == null ? 'Maturity proceeds · calculated from interest' : 'Maturity proceeds',
        amount,
        expected: inv.maturityAmount == null,
        href: inv.type === 'fd' ? '/portfolio/fixed-deposits' : '/portfolio/investments',
      });
    }
  }

  // Personal Ledger
  for (const bb of input.bankBalances) {
    const isReceivable = !!bb.tags?.includes('receivable');
    const isPayable = !!bb.tags?.includes('payable');
    if ((!isReceivable && !isPayable) || bb.paidDate || !bb.dueDate || bb.status === 'closed') continue;
    const d = localDate(bb.dueDate);
    if (Number.isNaN(d.getTime())) continue;
    const ev: CashEvent = {
      id: `ledger-${bb.id}`,
      date: ymd(d),
      title: `${bb.bankName} · ${isReceivable ? 'receivable' : 'payable'}`,
      sub: `Due ${fmt(bb.dueDate)}${bb.interestRate ? ` · principal + ${bb.interestRate}% simple interest` : ''}`,
      amount: isReceivable ? personalLedgerTotal(bb) : -personalLedgerTotal(bb),
      href: '/portfolio/personal-ledger',
    };
    if (d < today) overdue.push(ev);
    else if (d <= horizon) upcoming.push(ev);
  }

  // Salary projection from the last two salary credits
  const cutoff = new Date(today);
  cutoff.setDate(today.getDate() - 45);
  const salaries = (input.transactions ?? [])
    .filter((t) => t.type === 'credit' && t.date.slice(0, 10) <= ymd(today) && !/transfer/i.test(t.category) && /salary/i.test(`${t.category} ${t.description}`))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 2);
  if (salaries.length > 0 && localDate(salaries[0].date) >= cutoff) {
    const avg = salaries.reduce((s, t) => s + Math.abs(t.amount), 0) / salaries.length;
    const day = localDate(salaries[0]!.date).getDate();
    for (let i = 0; i <= months; i++) {
      const d = occurrence(today, i, day);
      if (d <= today || d > horizon) continue;
      upcoming.push({
        id: `sal-${ymd(d)}`,
        date: ymd(d),
        title: salaries[0]!.description || 'Salary',
        sub: `Projected from the last ${salaries.length === 1 ? 'salary credit' : 'two salary credits'}`,
        amount: avg,
        expected: true,
        href: '/budget',
      });
    }
  }

  // Subscription renewals (USD plans include 18% GST, matching the Subscriptions page)
  for (const sub of input.subscriptions ?? []) {
    if (sub.status !== 'Active' || sub.ends) continue;
    const cost = (sub.currency === 'USD' ? 1.18 : 1) * convertToINR(sub.amount, sub.currency as Currency);
    const step = sub.cycle === 'Yearly' ? 12 : 1;
    const first = new Date(`${sub.nextDate}T00:00:00`);
    if (Number.isNaN(first.getTime())) continue;
    // A renewal date left in the past rolls forward to its next occurrence
    const elapsed = (today.getFullYear() - first.getFullYear()) * 12 + today.getMonth() - first.getMonth();
    const offset = Math.max(0, Math.floor(elapsed / step) * step);
    for (let i = offset; i <= offset + months + step; i += step) {
      const d = occurrence(first, i, first.getDate());
      if (d < today) continue;
      if (d > horizon) break;
      upcoming.push({
        id: `sub-${sub.id}-${ymd(d)}`,
        date: ymd(d),
        title: `${sub.name} renews`,
        sub: `${sub.plan ? `${sub.plan} · ` : ''}${sub.cycle === 'Yearly' ? 'Yearly' : 'Monthly'} subscription${sub.paidWith ? ` · ${sub.paidWith}` : ''}`,
        amount: -cost,
        href: '/subscriptions',
      });
    }
  }

  upcoming.sort((a, b) => a.date.localeCompare(b.date));
  overdue.sort((a, b) => b.date.localeCompare(a.date));
  return { upcoming, overdue };
}
