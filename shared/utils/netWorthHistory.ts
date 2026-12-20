import type { FinancialSnapshot } from '@/shared/types';
// Preserve the historical estimate for legacy snapshots without individual asset tags.
const LEGACY_LOCKED_TYPES = ['ppf', 'nps', 'epf', 'retirement-other'] as const;

/**
 * Net worth history for the dashboard card: verified month-end observations from stored
 * snapshots, a monthly grid with gaps (never zeros) for missing months, and the change over
 * one selected period measured from a named opening snapshot to today's live value.
 */

export const NW_RANGES = ['3M', '6M', 'YTD', '1Y', '3Y', '5Y', 'All'] as const;
export type NwRange = typeof NW_RANGES[number];
export type NwView = 'all' | 'liquid' | 'locked';

/** Balance-sheet lines as stored in snapshots (same grouping Performance uses). */
export const LINES = [
  { key: 'market', label: 'Stocks & funds' },
  { key: 'deposits', label: 'Deposits & other investments' },
  { key: 'epf', label: 'EPF' },
  { key: 'cash', label: 'Cash & bank' },
  { key: 'property', label: 'Property' },
  { key: 'receivables', label: 'Personal Ledger' },
  { key: 'loans', label: 'Loans' },
] as const;
export type LineKey = (typeof LINES)[number]['key'];
export type Balances = Record<LineKey, number>;

export interface Valuation {
  balances: Balances;
  assets: number;
  liabilities: number;
  netWorth: number;
  /** liquid asset value; null when the snapshot used an older, non-comparable classification */
  liquid: number | null;
  /** locked-in asset value (fixed-marked assets, NPS/EPF, property); null as above */
  locked: number | null;
}

export interface Observation extends Valuation {
  estimatedSplit?: boolean;
  key: string;
  year: number;
  month: number;
  /** month-end, local time */
  t: number;
  /** when the stored values were last calculated */
  calculatedAt: string | null;
  /** calculated more than a week after month-end, so it uses later prices and balances */
  estimated: boolean;
  /** cost basis of market holdings at month-end; null when not measured */
  marketCost: number | null;
}

export interface SnapshotIssue {
  kind?: 'empty' | 'assets';
  key: string;
  message: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 864e5;
/** A snapshot recalculated within this many days of month-end still reflects month-end values closely enough. */
const ESTIMATE_AFTER_DAYS = 7;

export const keyOf = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
export const monthEnd = (year: number, month: number) => new Date(year, month, 0);
export const monthLabel = (year: number, month: number) => `${MONTHS[month - 1]} ${year}`;

export function sumAssets(b: Balances) {
  return b.market + b.deposits + b.epf + b.cash + b.property + b.receivables;
}

// Version 1 stored retirement accounts in liquid assets. Only infer the split
// when property accounts for the entire fixed balance and both ledgers reconcile.
function estimateLegacySplit(s: FinancialSnapshot, v: Valuation) {
  const items = s.investmentBreakdown ?? {};
  const amounts = Object.values(items);
  if (!amounts.length || amounts.some(n => !Number.isFinite(n) || n < 0)) return null;
  const b = v.balances;
  const investments = amounts.reduce((sum, n) => sum + n, 0);
  const retirement = LEGACY_LOCKED_TYPES.reduce((sum, key) => sum + (items[key] ?? 0), 0);
  const fixed = b.property + b.epf + retirement;
  if (Math.abs(s.totalFixedAssets - b.property) > 1 ||
      Math.abs(sumAssets(b) - v.assets) > 1 ||
      Math.abs(v.assets - v.liabilities - v.netWorth) > 1 ||
      Math.abs(investments - b.deposits - b.market - b.epf) > 1 ||
      Math.abs((items['provident-fund'] ?? 0) - b.epf) > 1 ||
      retirement > b.deposits + 1 || fixed > v.assets) return null;
  return { locked: fixed, liquid: v.assets - fixed, estimatedSplit: true };
}

function valuationOf(s: FinancialSnapshot): Valuation {
  const balances: Balances = {
    market: (s.totalStocks || 0) + (s.totalMutualFunds || 0),
    deposits: s.totalInvestments || 0,
    epf: s.totalPPF || 0,
    cash: s.totalBankBalances || 0,
    property: s.totalProperties || 0,
    receivables: s.totalReceivables || 0,
    loans: (s.totalLoans || 0) + (s.totalPayables || 0),
  };
  return {
    balances,
    assets: (s.totalFixedAssets || 0) + (s.totalLiquidAssets || 0),
    liabilities: balances.loans,
    netWorth: s.netWorth,
    // Keep captured splits from version 2 onward, even when a holding is later reclassified.
    liquid: (s.calcVersion ?? 1) >= 2 ? s.totalLiquidAssets || 0 : null,
    locked: (s.calcVersion ?? 1) >= 2 ? s.totalFixedAssets || 0 : null,
  };
}

const laterOf = (a?: string, b?: string) => [a, b].filter((x): x is string => !!x && !Number.isNaN(Date.parse(x))).sort().pop() ?? null;

/**
 * True when a stored snapshot holds its period-end values: calculated no more than a day before
 * the period ended (the daily capture's last run) and not flagged as a late estimate. One made
 * earlier in the period — or before it began — is provisional and counts as an estimate.
 */
export function isPeriodEndCapture(
  s: Pick<FinancialSnapshot, 'year' | 'month' | 'isEstimated' | 'createdAt' | 'updatedAt' | 'netWorth' | 'totalFixedAssets' | 'totalLiquidAssets' | 'totalLoans'>,
) {
  // An all-zero snapshot is a failed or premature capture, never a real month end
  if (!s.netWorth && !s.totalFixedAssets && !s.totalLiquidAssets && !s.totalLoans) return false;
  const calculatedAt = laterOf(s.createdAt, s.updatedAt);
  if (!calculatedAt) return false;
  const lag = Date.parse(calculatedAt) - monthEnd(s.year, s.month ?? 12).getTime();
  if (lag < -DAY) return false;
  return s.isEstimated != null ? !s.isEstimated : lag <= ESTIMATE_AFTER_DAYS * DAY;
}

/**
 * Turns stored snapshots into one verified observation per month-end, oldest first.
 * Year-end snapshots count as December. Rejected rows are reported, never zero-filled.
 */
export function buildObservations(monthly: FinancialSnapshot[], yearly: FinancialSnapshot[], now = new Date()) {
  const issues: SnapshotIssue[] = [];
  const byKey = new Map<string, { s: FinancialSnapshot; monthly: boolean; calculatedAt: string | null }>();

  for (const [list, isMonthly] of [[yearly, false], [monthly, true]] as const) {
    for (const s of list) {
      const month = s.month ?? 12;
      const key = keyOf(s.year, month);
      const calculatedAt = laterOf(s.createdAt, s.updatedAt);
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, { s, monthly: isMonthly, calculatedAt });
        continue;
      }
      // A month-end snapshot beats a year-end one for December; otherwise the latest calculation wins
      if (prev.monthly === isMonthly) issues.push({ key, message: `${monthLabel(s.year, month)} has more than one snapshot; using the latest calculation.` });
      if ((isMonthly && !prev.monthly) || (prev.monthly === isMonthly && (calculatedAt ?? '') > (prev.calculatedAt ?? ''))) {
        byKey.set(key, { s, monthly: isMonthly, calculatedAt });
      }
    }
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const observations: Observation[] = [];
  for (const [key, { s, calculatedAt }] of byKey) {
    const month = s.month ?? 12;
    const end = monthEnd(s.year, month);
    // The current month's snapshot is still in progress; the live value stands in for it
    if (end >= today) continue;
    const label = monthLabel(s.year, month);

    const stamped = Date.parse(s.snapshotDate);
    if (Number.isNaN(stamped) || Math.abs(stamped - end.getTime()) > 2 * DAY) {
      issues.push({ key, message: `${label} snapshot is dated ${s.snapshotDate || 'nothing'}, not its month-end; left out.` });
      continue;
    }
    if (!Number.isFinite(s.netWorth)) {
      issues.push({ key, message: `${label} snapshot has no net worth value; shown as a gap.` });
      continue;
    }
    const v = valuationOf(s);
    if (v.assets === 0 && v.liabilities === 0 && s.netWorth === 0) {
      issues.push({ key, kind: 'empty', message: `${label} snapshot is empty; shown as a gap rather than zero.` });
      continue;
    }
    if (Math.abs(v.assets - v.liabilities - s.netWorth) > 1) {
      issues.push({ key, message: `${label} net worth doesn't equal its assets minus loans.` });
    }
    if (Math.abs(sumAssets(v.balances) - v.assets) > 1) {
      issues.push({ key, kind: 'assets', message: `${label} asset lines don't add up to its total assets.` });
    }
    // Late recalculations and captures made before month-end are both estimates
    const estimated = !isPeriodEndCapture(s);
    const split = (s.calcVersion ?? 1) === 1 ? estimateLegacySplit(s, v) : null;
    observations.push({ ...v, ...split, key, year: s.year, month, t: end.getTime(), calculatedAt, estimated, marketCost: s.marketCost ?? null });
  }

  observations.sort((a, b) => a.t - b.t);
  return { observations, issues };
}

/** The month-end the selected period is measured from. */
export function openingDate(range: Exclude<NwRange, 'All'>, now = new Date()) {
  if (range === 'YTD') return monthEnd(now.getFullYear() - 1, 12);
  // Annual comparisons start at the close of the same calendar month N years ago.
  if (range === '1Y' || range === '3Y' || range === '5Y') {
    return monthEnd(now.getFullYear() - Number(range[0]), now.getMonth() + 1);
  }
  const months = range === '3M' ? 3 : 6;
  // Last month-end before the same day N months ago (5 Oct → 30 Jun for 3M)
  return new Date(now.getFullYear(), now.getMonth() - months, 0);
}

export const valueOf = (v: Valuation, view: NwView): number | null => (view === 'all' ? v.netWorth : view === 'liquid' ? v.liquid : v.locked);

export interface ChartPoint {
  t: number;
  /** null = no verified snapshot for this month (a gap in the line) */
  value: number | null;
  assets: number | null;
  liabilities: number | null;
  estimated: boolean;
  live: boolean;
  estimatedSplit?: boolean;
}

export interface LineChange {
  key: LineKey;
  label: string;
  from: number;
  to: number;
  /** effect on net worth (a smaller loan is positive) */
  effect: number;
  /** zero at the opening and not now (or the reverse): a tracking change, not growth */
  coverage: 'added' | 'removed' | null;
}

export interface PeriodSeries {
  points: ChartPoint[];
  /** month-end ticks inside the range (one per month, never repeated) */
  months: number[];
  opening: Observation | null;
  /** the opening snapshot exists but isn't comparable for this view (older liquid/locked split) */
  openingDifference: number;
  openingConflict: boolean;
  openingNotComparable: boolean;
  /** points left out of this view because their liquid/locked split isn't comparable */
  notComparable: number;
  /** the month-end the period needs, whether or not a snapshot exists for it */
  openingTarget: Date | null;
  change: { abs: number; pct: number | null } | null;
  lines: LineChange[];
  /** sum of line effects minus the net worth change (non-zero means snapshot fields disagree) */
  unreconciled: number;
}

/** Compare only adjacent observations. A missing month-end cannot stand in for a flat month. */
export function monthToDate(points: ChartPoint[]) {
  const previous = points[points.length - 2];
  const today = points[points.length - 1];
  if (!today?.live || today.value == null || previous?.value == null) return null;
  return { date: new Date(previous.t), estimated: previous.estimated, abs: today.value - previous.value };
}

export function buildPeriod(observations: Observation[], live: Valuation, range: NwRange, view: NwView, now = new Date()): PeriodSeries {
  const openingTarget = range === 'All' ? (observations[0] ? new Date(observations[0].t) : null) : openingDate(range, now);
  const opening = openingTarget ? observations.find((o) => o.t === openingTarget.getTime()) ?? null : null;

  const byT = new Map(observations.map((o) => [o.t, o]));
  const months: number[] = [];
  const points: ChartPoint[] = [];
  let notComparable = 0;
  if (openingTarget) {
    const lastEnd = monthEnd(now.getFullYear(), now.getMonth());
    for (let y = openingTarget.getFullYear(), m = openingTarget.getMonth() + 1; monthEnd(y, m) <= lastEnd; m === 12 ? ((y += 1), (m = 1)) : (m += 1)) {
      const t = monthEnd(y, m).getTime();
      const o = byT.get(t);
      const value = o ? valueOf(o, view) : null;
      if (o && value == null) notComparable++;
      months.push(t);
      points.push(o && value != null ? { t, value, assets: o.assets, liabilities: o.liabilities, estimated: o.estimated || (view !== 'all' && !!o.estimatedSplit), estimatedSplit: view !== 'all' && o.estimatedSplit, live: false } : { t, value: null, assets: null, liabilities: null, estimated: false, live: false });
    }
  }
  points.push({ t: now.getTime(), value: valueOf(live, view), assets: live.assets, liabilities: live.liabilities, estimated: false, live: true });

  let change: PeriodSeries['change'] = null;
  const from = opening ? valueOf(opening, view) : null;
  const to = valueOf(live, view);
  if (from != null && to != null) {
    const abs = to - from;
    change = { abs, pct: from > 0 ? (abs / from) * 100 : null };
  }

  const lines: LineChange[] = opening
    ? LINES.map(({ key, label }) => {
        const from = opening.balances[key];
        const to = live.balances[key];
        const coverage = Math.abs(from) < 0.5 && Math.abs(to) >= 0.5 ? 'added' : Math.abs(from) >= 0.5 && Math.abs(to) < 0.5 ? 'removed' : null;
        return { key, label, from, to, effect: key === 'loans' ? from - to : to - from, coverage };
      })
    : [];
  const openingDifference = opening ? sumAssets(opening.balances) - opening.assets : 0;
  const openingConflict = view === 'all' && !!opening &&
    (Math.abs(openingDifference) > 1 || Math.abs(opening.assets - opening.liabilities - opening.netWorth) > 1);
  const unreconciled = opening ? lines.reduce((s, l) => s + l.effect, 0) - (live.netWorth - opening.netWorth) : 0;

  return { points, months, opening, openingConflict, openingDifference, openingNotComparable: !!opening && from == null, notComparable, openingTarget, change, lines, unreconciled };
}

/** Plain-language caveats for a period: estimates, gaps, non-comparable data and rejected snapshots. */
export function periodNotes(period: PeriodSeries, view: NwView, issues: SnapshotIssue[], fmt: { date: (d: Date | string | null) => string; money: (n: number) => string }) {
  const { opening, points, lines, openingDifference, notComparable } = period;
  const notes: string[] = [];
  if (opening?.estimated) notes.push(`The ${fmt.date(new Date(opening.t))} value was calculated on ${fmt.date(opening.calculatedAt)} from the holdings, balances and property values on that day, so it’s an estimate.`);
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const newly = lines.filter((l) => l.coverage === 'added').map((l) => l.label);
  const dropped = lines.filter((l) => l.coverage === 'removed').map((l) => l.label);
  if (view === 'all' && newly.length) notes.push(`Not like-for-like: ${newly.join(', ')} ${plural(newly.length, 'was', 'were')} zero in the opening snapshot but ${plural(newly.length, 'is', 'are')} tracked now.`);
  if (view === 'all' && dropped.length) notes.push(`Not like-for-like: ${dropped.join(', ')} ${plural(dropped.length, 'was', 'were')} in the opening snapshot but ${plural(dropped.length, 'is', 'are')} zero now.`);
  if (opening && Math.abs(openingDifference) > 1) {
    notes.push(`${fmt.date(new Date(opening.t))}: individual assets total ${fmt.money(sumAssets(opening.balances))}, ${fmt.money(Math.abs(openingDifference))} ${openingDifference > 0 ? 'above' : 'below'} the recorded ${fmt.money(opening.assets)}.`);
  }
  if (notComparable) notes.push(`${notComparable} month-end ${plural(notComparable, 'record lacks', 'records lack')} a reliable Liquid / Fixed split and cannot be compared.`);
  if (points.some(p => p.estimatedSplit)) notes.push('Earlier splits are estimates. Property and recorded retirement balances count as Fixed. Remaining assets count as Liquid because older records lack individual asset tags.');
  const estimated = points.filter((p) => p.estimated).length;
  if (estimated && !(estimated === 1 && opening?.estimated)) notes.push(`${estimated} month-end ${plural(estimated, 'value is', 'values are')} estimated and may reflect balances from other dates.`);
  const inRange = new Set(period.months.map(t => {
    const d = new Date(t);
    return keyOf(d.getFullYear(), d.getMonth() + 1);
  }));
  const gaps = points.filter(p => !p.live && p.value == null).length - notComparable;
  if (gaps > 0) {
    const empty = period.months.filter(t => {
      const d = new Date(t);
      return issues.some(i => i.kind === 'empty' && i.key === keyOf(d.getFullYear(), d.getMonth() + 1));
    }).map(t => fmt.date(new Date(t)));
    notes.push(`${gaps} unavailable month-end ${plural(gaps, 'value', 'values')} shown as gaps.${empty.length ? ' Empty snapshots: ' + empty.join(', ') + '.' : ''}`);
  }
  for (const issue of issues) {
    if (/^\d{4}-\d{2}$/.test(issue.key) && !inRange.has(issue.key)) continue;
    if (issue.kind === 'empty' || (issue.kind === 'assets' && issue.key === opening?.key)) continue;
    notes.push(issue.message);
  }
  return notes;
}

/** Keep the full period for reconciliation. Only thin the chart, retaining breaks in coverage. */
export function chartHistory(points: ChartPoint[], year: number | null) {
  const visible = year == null ? points : points.filter(p => new Date(p.t).getFullYear() === year);
  const completed = visible.length - Number(!!visible[visible.length - 1]?.live);
  const stride = completed > 60 ? 12 : completed > 36 ? 3 : 1;
  const data: ChartPoint[] = [];
  let gap: ChartPoint | undefined;
  for (const [i, p] of visible.entries()) {
    if (i !== 0 && i < completed - 1 && (new Date(p.t).getMonth() + 1) % stride !== 0) {
      if (p.value == null) gap = p;
      continue;
    }
    if (gap && data[data.length - 1]?.value != null && p.value != null) data.push(gap);
    data.push(p);
    gap = undefined;
  }
  return { data, stride };
}

/** Reserve separate, outward-facing labels for the latest close and Today. */
export function chartTicks(data: ChartPoint[], width: number) {
  const last = data[data.length - 1];
  if (!last) return [];
  const close = last.live && data.length > 1 ? data[data.length - 2] : last;
  const ticks: number[] = [];
  const span = last.t - data[0].t;
  const multi = span > 366 * DAY;
  const spacing = multi ? 64 : 36;
  const plot = Math.max(1, width - 154);
  let previous = -Infinity;
  for (const p of data) {
    if (p.t >= close.t) break;
    const x = (p.t - data[0].t) * plot / span;
    if ((close.t - p.t) * plot / span < spacing * 1.4) break;
    if (x - previous >= spacing && (!multi || p === data[0] || (new Date(p.t).getMonth() + 1) % (span < 4 * 366 * DAY ? 6 : 12) === 0)) {
      ticks.push(p.t);
      previous = x;
    }
  }
  ticks.push(close.t);
  if (last !== close) ticks.push(last.t);
  return ticks;
}
