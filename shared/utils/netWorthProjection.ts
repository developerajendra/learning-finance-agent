import type { Investment, Loan } from '@/shared/types';
import type { AssetClassKey } from '@/shared/hooks/usePortfolioTotals';
import type { Preferences, Scenario } from '@/shared/schemas/projections';
import type { Exposure } from './projectionHoldings';
import type { NwView } from './netWorthHistory';
import { isLockedInvestment } from './liquidity';
import { amortize } from './loanSchedule';
import { getInvestmentValueAtDate, getMaturityAmount } from './investmentValue';

export const horizons = { '3M': 3, '6M': 6, '1Y': 12, '2Y': 24, '3Y': 36, '5Y': 60, '10Y': 120, '20Y': 240 } as const;
const factor = (percent: number, years: number) => Math.pow(1 + percent / 100, years);
export type ProjectionInput = {
  today: Date;
  /** Opening amounts for the selected view. Deposits always include both groups. */
  view?: NwView;
  balances: Record<AssetClassKey, number>;
  deposits: Investment[];
  loans: Loan[];
  payables: number;
  preferences: Preferences;
  scenario: Scenario;
  rows: Exposure[];
  annualInterest: number;
  epfGrowth?: Record<Scenario, number[]>;
};

export function projectWealth(input: ProjectionInput, months: number) {
  const { view = 'all', today, balances, deposits, loans, payables, preferences: prefs, scenario, rows, annualInterest } = input;
  const last = new Date(today.getFullYear(), today.getMonth() + months + 1, 0);
  const date = new Date(last.getFullYear(), last.getMonth(), Math.min(today.getDate(), last.getDate()));
  const values = { ...balances };
  const rates = prefs.rates[scenario];
  const years = months / 12;
  if (view !== 'liquid' && input.epfGrowth) values.pf += input.epfGrowth[scenario][months];
  values.property *= factor(rates.property, years);
  for (const row of rows) {
    if (!months || (view !== 'all' && row.fixed !== (view === 'locked'))) continue;
    const inv = row.investment;
    const type = row.fundId ? prefs.fundTypes[row.fundId] ?? row.type : row.type;
    const override = inv && prefs.overrides[inv.id];
    const rate = override ?? inv?.interestRate ?? rates[type];
    const future = inv?.ruleFormula && override == null
      ? getInvestmentValueAtDate(inv, date)
      : row.amount * factor(rate, years);
    values[row.key] += future - row.amount;
  }
  if (view !== 'locked') {
    values.recv += annualInterest * years;
    // End-of-month contributions earn savings interest from the following month.
    let contributions = 0;
    const monthlyFactor = factor(rates.bank, 1 / 12);
    for (let month = 0; month < months; month++) {
      contributions = contributions * monthlyFactor + prefs.monthlySavings * factor(prefs.stepUp, Math.floor(month / 12));
    }
    values.bank += contributions;
  }
  let payouts = 0;
  if (months > 0) {
    // Sum only deposits that are still held. Subtracting a newly calculated
    // principal from a cached portfolio total leaves a phantom residual.
    if (deposits.length) values.fd = 0;
    for (const deposit of deposits) {
      const fixed = isLockedInvestment(deposit);
      const included = view === 'all' || fixed === (view === 'locked');
      const maturity = deposit.maturityDate && new Date(deposit.maturityDate.slice(0, 10) + 'T00:00:00');
      // Keep unconfirmed past payouts in deposits, consistent with the opening portfolio.
      if (maturity && maturity <= today) {
        if (included) values.fd += getInvestmentValueAtDate(deposit, today);
      } else if (maturity && maturity <= date) {
        const payout = getMaturityAmount(deposit) ?? getInvestmentValueAtDate(deposit, maturity);
        const remainingYears = (date.getTime() - maturity.getTime()) / (365.25 * 86400000);
        if (prefs.renew) {
          if (included) values.fd += payout * factor(prefs.renewalRate, remainingYears);
        } else {
          if (included || view === 'liquid') payouts += payout;
          if (view !== 'locked') values.bank += payout * factor(rates.bank, remainingYears);
        }
      } else {
        if (included) values.fd += getInvestmentValueAtDate(deposit, date);
      }
    }
  }
  const nominalDebt = view !== 'all' ? 0 : loans.reduce((sum, l) => sum + (months && l.emiAmount > 0
    ? amortize(l.outstandingAmount, l.interestRate, l.emiAmount, months) : l.outstandingAmount), payables);
  const deflator = prefs.real ? factor(prefs.inflation, years) : 1;
  const debt = nominalDebt / deflator;
  for (const key of Object.keys(values) as AssetClassKey[]) values[key] /= deflator;
  const assets = Object.values(values).reduce((sum, value) => sum + value, 0);
  return { date, months, values, assets, debt, payouts, netWorth: assets - debt };
}
