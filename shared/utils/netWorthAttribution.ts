import type { BankBalance, Investment, Loan, Property } from '@/shared/types';
import { getInvestmentValueAtDate } from '@/shared/utils/investmentValue';
import { loanOutstandingAt } from '@/shared/utils/loanSchedule';
import { personalLedgerOutstanding } from '@/shared/utils/receivables';
import type { Observation, Valuation } from '@/shared/utils/netWorthHistory';

/**
 * Splits a net worth change (opening month-end snapshot → today) into causes that the records
 * can actually support. Moving money between your own accounts — buying a deposit, repaying loan
 * principal, buying or selling holdings at cost — changes no net worth, so it's never counted.
 * Whatever the records can't explain is reported as one remainder, named for what it may contain.
 */

export interface AttributionRecords {
  /** published records, including closed ones */
  investments: Investment[];
  properties: Property[];
  loans: Loan[];
  bankBalances: BankBalance[];
  /** Zerodha stocks and funds today */
  holdings: { quantity?: number; average_price?: number; last_price?: number }[];
}

export type AttributionKey = 'deposits' | 'market' | 'property' | 'epf' | 'corrections';

export interface AttributionItem {
  key: AttributionKey;
  label: string;
  /** null = can't be measured for this period */
  amount: number | null;
  /** measured from records/formulas, or estimated (owner values, modelled loan balances, assumptions) */
  basis: 'measured' | 'estimated' | 'unavailable';
  detail: string;
}

export interface Attribution {
  total: number;
  items: AttributionItem[];
  remainder: { label: string; amount: number; detail: string };
}

const MARKET_TYPES = ['stocks', 'mutual-fund'];
const isPersonalLedger = (b: BankBalance) =>
  !!b.tags?.includes('receivable') || !!b.tags?.includes('payable');
const isPayable = (b: BankBalance) => !!b.tags?.includes('payable');
const after = (iso: string | undefined | null, t: number) => !!iso && Date.parse(iso) > t;
const onOrBefore = (iso: string | undefined | null, t: number) => !!iso && Date.parse(iso) <= t;

export function attributeChange(opening: Observation, live: Valuation, records: AttributionRecords, now = new Date()): Attribution {
  const openT = opening.t;
  const openDate = new Date(openT);
  const total = live.netWorth - opening.netWorth;
  // Records created after the opening snapshot was calculated weren't in it
  const calcT = opening.calculatedAt ? Date.parse(opening.calculatedAt) : null;
  const missedByOpening = (r: { createdAt?: string }, datedOnOrBefore: boolean) => calcT != null && datedOnOrBefore && after(r.createdAt, calcT);

  const items: AttributionItem[] = [];
  let corrections = 0;
  let correctionsEstimated = false;
  const corrected: string[] = [];

  // Deposits, bonds, PPF and other rule-valued investments: growth from their own value formulas
  let growth = 0;
  for (const inv of records.investments) {
    if (MARKET_TYPES.includes(inv.type) && !inv.ruleFormula) continue;
    const start = Date.parse(inv.startDate);
    if (Number.isNaN(start) || start > now.getTime()) continue;
    const closedAt = inv.status === 'closed' ? Date.parse(inv.endDate || inv.updatedAt) : null;
    if (closedAt != null && closedAt <= openT) continue;
    const startedBefore = start <= openT;
    const base = startedBefore ? getInvestmentValueAtDate(inv, openDate) : getInvestmentValueAtDate(inv, new Date(start));
    const end = closedAt != null && closedAt <= now.getTime() ? getInvestmentValueAtDate(inv, new Date(closedAt)) : getInvestmentValueAtDate(inv, now);
    growth += end - base;
    if (missedByOpening(inv, startedBefore)) {
      corrections += base;
      corrected.push(inv.name);
    }
  }
  items.push({ key: 'deposits', label: 'Interest & growth on deposits', amount: growth, basis: 'measured', detail: 'From each deposit’s interest rate or growth rule; new deposits count from their start date' });

  // Market holdings: change in unrealised gain (value − cost). Buying or selling at cost is a transfer
  const hasMarket = opening.balances.market > 0.5 || live.balances.market > 0.5;
  if (hasMarket) {
    const liveCost = records.holdings.reduce((s, h) => s + (h.average_price || 0) * (h.quantity || 0), 0);
    if (opening.marketCost != null) {
      const amount = live.balances.market - liveCost - (opening.balances.market - opening.marketCost);
      items.push({ key: 'market', label: 'Market gains & losses (unrealised)', amount, basis: 'measured', detail: 'Change in value above cost; profit booked on a sale moves to cash and sits in the remainder' });
    } else {
      items.push({ key: 'market', label: 'Market gains & losses', amount: null, basis: 'unavailable', detail: 'The opening snapshot has no cost basis for your holdings, so gains can’t be told apart from purchases' });
    }
  }

  // Property: owner revaluations. New purchases are funded by cash or a loan, so they're transfers
  const hasProperty = opening.balances.property > 0.5 || live.balances.property > 0.5;
  if (hasProperty) {
    if (opening.estimated) {
      items.push({ key: 'property', label: 'Property revaluations', amount: null, basis: 'unavailable', detail: 'The opening snapshot was calculated late and already uses today’s property values' });
    } else {
      let bought = 0;
      for (const p of records.properties) {
        const value = p.currentValue || p.purchasePrice || 0;
        if (after(p.purchaseDate, openT)) bought += p.purchasePrice || 0;
        else if (missedByOpening(p, onOrBefore(p.purchaseDate, openT))) {
          bought += value;
          corrections += value;
          correctionsEstimated = true;
          corrected.push(p.name);
        }
      }
      items.push({ key: 'property', label: 'Property revaluations', amount: live.balances.property - opening.balances.property - bought, basis: 'estimated', detail: 'Your own valuation updates; purchases at cost are excluded' });
    }
  }

  // EPF: the passbook total doesn't separate contributions from interest
  const hasEpf = opening.balances.epf > 0.5 || live.balances.epf > 0.5;
  if (hasEpf) {
    if (opening.balances.epf < 0.5) {
      corrections += live.balances.epf;
      correctionsEstimated = true;
      corrected.push('EPF');
    } else if (opening.estimated) {
      items.push({ key: 'epf', label: 'EPF contributions & interest', amount: null, basis: 'unavailable', detail: 'The opening snapshot was calculated late and already uses a later EPF balance' });
    } else {
      items.push({ key: 'epf', label: 'EPF contributions & interest', amount: live.balances.epf - opening.balances.epf, basis: 'measured', detail: 'Passbook change; contributions and interest aren’t split' });
    }
  }

  // Records dated before the opening but added afterwards: corrections, not growth
  if (calcT != null) {
    for (const l of records.loans) {
      if (!missedByOpening(l, onOrBefore(l.startDate, openT))) continue;
      const owed = loanOutstandingAt(l, openDate, l.latestStatement ? [l.latestStatement] : []).amount;
      if (owed > 0) {
        corrections -= owed;
        correctionsEstimated = true;
        corrected.push(l.name);
      }
    }
    for (const b of records.bankBalances) {
      if (isPersonalLedger(b)) {
        if (b.paidDate || !missedByOpening(b, onOrBefore(b.issueDate, openT))) continue;
      } else if (b.status === 'closed' || !missedByOpening(b, true)) continue;
      const amount = isPersonalLedger(b) ? personalLedgerOutstanding(b) : b.balance || 0;
      corrections += isPayable(b) ? -amount : amount;
      correctionsEstimated = true;
      corrected.push(b.bankName);
    }
    if (corrected.length) {
      items.push({
        key: 'corrections',
        label: 'Newly tracked records',
        amount: corrections,
        basis: correctionsEstimated ? 'estimated' : 'measured',
        detail: `Added after the opening snapshot but dated before it: ${corrected.slice(0, 4).join(', ')}${corrected.length > 4 ? ` and ${corrected.length - 4} more` : ''}. Bank balances and loans use today’s or modelled values`,
      });
    }
  } else {
    items.push({ key: 'corrections', label: 'Newly tracked records', amount: null, basis: 'unavailable', detail: 'The opening snapshot has no calculation date, so later additions can’t be found' });
  }

  const explained = items.reduce((s, i) => s + (i.amount ?? 0), 0);
  const missing = items.filter((i) => i.amount == null).map((i) => i.label.toLowerCase());
  const remainder = missing.length
    ? { label: 'Not attributed', amount: total - explained, detail: `Savings and spending plus ${missing.join(', ')}, which can’t be measured for this period` }
    : { label: 'Net savings & other cash changes', amount: total - explained, detail: 'Income minus spending (incl. loan interest), booked profits and anything the records don’t itemise — the remainder after the lines above' };

  return { total, items: items.filter((i) => i.amount == null || Math.abs(i.amount) >= 0.5), remainder };
}
