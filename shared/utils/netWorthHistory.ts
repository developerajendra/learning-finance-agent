import type { FinancialSnapshot } from '@/shared/types';
import { SNAPSHOT_CALC_VERSION } from '@/shared/utils/liquidity';

/**
 * Net worth history for the dashboard card: verified month-end observations from stored
 * snapshots, a monthly grid with gaps (never zeros) for missing months, and the change over
 * one selected period measured from a named opening snapshot to today's live value.
 */

export type NwRange = '3M' | '6M' | 'YTD' | 'All';
export type NwView = 'all' | 'liquid' | 'locked';

/** Balance-sheet lines as stored in snapshots (same grouping Performance uses). */
export const LINES = [
  { key: 'market', label: 'Stocks & funds' },
  { key: 'deposits', label: 'Deposits & other investments' },
  { key: 'epf', label: 'EPF' },
  { key: 'cash', label: 'Cash & bank' },
  { key: 'property', label: 'Property' },
  { key: 'receivables', label: 'Receivables' },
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
  /** locked-in asset value (fixed-marked assets, PPF/NPS/EPF, property); null as above */
  locked: number | null;
}

export interface Observation extends Valuation {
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

function valuationOf(s: FinancialSnapshot): Valuation {
  const balances: Balances = {
    market: (s.totalStocks || 0) + (s.totalMutualFunds || 0),
    deposits: s.totalInvestments || 0,
    epf: s.totalPPF || 0,
    cash: s.totalBankBalances || 0,
    property: s.totalProperties || 0,
    receivables: s.totalReceivables || 0,
    loans: s.totalLoans || 0,
  };
  return {
    balances,
    assets: (s.totalFixedAssets || 0) + (s.totalLiquidAssets || 0),
    liabilities: balances.loans,
    netWorth: s.netWorth,
    // Older snapshots may count PPF/NPS/EPF as liquid, so their split isn't comparable with today's
    liquid: (s.calcVersion ?? 1) >= SNAPSHOT_CALC_VERSION ? s.totalLiquidAssets || 0 : null,
    locked: (s.calcVersion ?? 1) >= SNAPSHOT_CALC_VERSION ? s.totalFixedAssets || 0 : null,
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
      issues.push({ key, message: `${label} snapshot is empty; shown as a gap rather than zero.` });
      continue;
    }
    if (Math.abs(v.assets - v.liabilities - s.netWorth) > 1) {
      issues.push({ key, message: `${label} net worth doesn't equal its assets minus loans.` });
    }
    if (Math.abs(sumAssets(v.balances) - v.assets) > 1) {
      issues.push({ key, message: `${label} asset lines don't add up to its total assets.` });
    }
    // Late recalculations and captures made before month-end are both estimates
    const estimated = !isPeriodEndCapture(s);
    observations.push({ ...v, key, year: s.year, month, t: end.getTime(), calculatedAt, estimated, marketCost: s.marketCost ?? null });
  }

  observations.sort((a, b) => a.t - b.t);
  return { observations, issues };
}

/** The month-end the selected period is measured from. */
export function openingDate(range: Exclude<NwRange, 'All'>, now = new Date()) {
  if (range === 'YTD') return monthEnd(now.getFullYear() - 1, 12);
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
      points.push(o && value != null ? { t, value, assets: o.assets, liabilities: o.liabilities, estimated: o.estimated, live: false } : { t, value: null, assets: null, liabilities: null, estimated: false, live: false });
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
  const unreconciled = opening ? lines.reduce((s, l) => s + l.effect, 0) - (live.netWorth - opening.netWorth) : 0;

  return { points, months, opening, openingNotComparable: !!opening && from == null, notComparable, openingTarget, change, lines, unreconciled };
}

/** Plain-language caveats for a period: estimates, gaps, non-comparable data and rejected snapshots. */
export function periodNotes(period: PeriodSeries, view: NwView, issues: SnapshotIssue[], fmt: { date: (d: Date | string | null) => string; money: (n: number) => string }) {
  const { opening, points, lines, unreconciled, notComparable } = period;
  const notes: string[] = [];
  if (opening?.estimated) notes.push(`The ${fmt.date(new Date(opening.t))} value was calculated on ${fmt.date(opening.calculatedAt)} from the holdings, balances and property values on that day, so it’s an estimate.`);
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const newly = lines.filter((l) => l.coverage === 'added').map((l) => l.label);
  const dropped = lines.filter((l) => l.coverage === 'removed').map((l) => l.label);
  if (view === 'all' && newly.length) notes.push(`Not like-for-like: ${newly.join(', ')} ${plural(newly.length, 'was', 'were')} zero in the opening snapshot but ${plural(newly.length, 'is', 'are')} tracked now.`);
  if (view === 'all' && dropped.length) notes.push(`Not like-for-like: ${dropped.join(', ')} ${plural(dropped.length, 'was', 'were')} in the opening snapshot but ${plural(dropped.length, 'is', 'are')} zero now.`);
  if (view === 'all' && Math.abs(unreconciled) > 1) notes.push(`The opening snapshot’s lines differ from its net worth by ${fmt.money(Math.abs(unreconciled))}.`);
  if (period.openingNotComparable) notes.push('The opening snapshot was calculated before PPF, NPS and EPF were always counted as locked, so its liquid/locked split isn’t comparable. Recalculate estimates on Monthly snapshots to fix estimated months.');
  else if (notComparable) notes.push(`${notComparable} month${plural(notComparable, '', 's')} used an older liquid/locked split and ${plural(notComparable, 'is', 'are')} left out of this view.`);
  const estimated = points.filter((p) => p.estimated).length;
  if (estimated && !(estimated === 1 && opening?.estimated)) notes.push(`${estimated} month-end point${plural(estimated, ' was', 's were')} calculated more than a week late (hollow dots) and may use later values.`);
  const gaps = points.filter((p) => p.value == null).length - notComparable;
  if (gaps > 0) notes.push(`${gaps} month${plural(gaps, '', 's')} in this range ${plural(gaps, 'has', 'have')} no snapshot and ${plural(gaps, 'is', 'are')} left as a gap.`);
  notes.push(...issues.map((i) => i.message));
  return notes;
}
