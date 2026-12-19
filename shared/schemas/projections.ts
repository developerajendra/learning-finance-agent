import { z } from 'zod';

export const scenarios = ['Conservative', 'Expected', 'Optimistic'] as const;
export type Scenario = typeof scenarios[number];
export const rateLabels = {
  stocks: 'Stocks & equity funds', debtFunds: 'Debt funds', property: 'Property',
  epf: 'EPF', ppf: 'PPF', nps: 'NPS', gold: 'Gold', esop: 'ESOPs',
  bank: 'Savings accounts', cash: 'Other cash', other: 'Other / unclassified',
};
export type RateKey = keyof typeof rateLabels;
export const rateKeys = Object.keys(rateLabels) as RateKey[];
const percent = z.number().finite().min(-100).max(100);
const rates = z.object(Object.fromEntries(rateKeys.map(k => [k, percent])) as Record<RateKey, typeof percent>).strict();
export const fundType = z.enum(['stocks', 'debtFunds', 'gold', 'other']);
export type FundType = z.infer<typeof fundType>;
export const preferencesSchema = z.object({
  rates: z.object({ Conservative: rates, Expected: rates, Optimistic: rates }).strict(),
  monthlySavings: z.number().finite().min(0).max(1e10),
  stepUp: percent,
  inflation: percent.min(0),
  real: z.boolean(),
  renew: z.boolean(),
  renewalRate: percent.min(0),
  overrides: z.record(z.string().max(200), percent),
  fundTypes: z.record(z.string().max(200), fundType),
}).strict();
export type Preferences = z.infer<typeof preferencesSchema>;
export const defaults: Preferences = {
  rates: {
    Conservative: { stocks: 6, debtFunds: 5, property: 3, epf: 7, ppf: 6.5, nps: 7, gold: 3, esop: -10, bank: 2, cash: 0, other: 0 },
    Expected: { stocks: 10, debtFunds: 6.5, property: 5, epf: 8, ppf: 7.1, nps: 9, gold: 6, esop: 0, bank: 2.5, cash: 0, other: 0 },
    Optimistic: { stocks: 13, debtFunds: 8, property: 8, epf: 8.5, ppf: 8, nps: 11, gold: 9, esop: 12, bank: 4, cash: 0, other: 0 },
  },
  monthlySavings: 0, stepUp: 0, inflation: 5, real: false, renew: false, renewalRate: 6,
  overrides: {}, fundTypes: {},
};
