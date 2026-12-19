import { defaultPlan, epfGrowth, epfScenarios } from '@/shared/utils/epfPlan';
import { defaults, scenarios } from '@/shared/schemas/projections';
import { expect, it } from 'vitest';
import { horizons, projectWealth, type ProjectionInput } from '@/shared/utils/netWorthProjection';
import type { Investment, Loan } from '@/shared/types';

const input: ProjectionInput = {
  today: new Date(2026, 0, 31),
  balances: { bank: 100, stocks: 1000, investments: 0, recv: 50, property: 2000, pf: 500, fd: 0 },
  scenario: 'Expected', annualInterest: 0,
  rows: [{ key: 'stocks', type: 'stocks', amount: 1000, fixed: false }],
  deposits: [],
  loans: [{ outstandingAmount: 500, interestRate: 0, emiAmount: 50 } as Loan],
  payables: 60,
  preferences: { ...defaults, monthlySavings: 10,
    rates: { ...defaults.rates, Expected: { ...defaults.rates.Expected, property: 0, bank: 0 } } },
};

it('preserves the opening balance and compounds growth separately from post-EMI savings', () => {
  expect(projectWealth(input, 0).netWorth).toBe(3090);
  const result = projectWealth(input, 24);
  expect(result.values.stocks).toBeCloseTo(1210);
  expect(result.values.bank).toBe(340);
  expect(result.debt).toBe(60);
  expect(result.netWorth).toBeCloseTo(4040);
  expect(projectWealth(input, 3).date).toEqual(new Date(2026, 3, 30));
});

it('moves deposit proceeds into cash only once and preserves the other balances', () => {
  const deposit = { amount: 100, startDate: '2026-01-31', maturityDate: '2027-01-31', maturityAmount: 110, type: 'fd' } as Investment;
  const portfolio = { ...input, deposits: [deposit], balances: { ...input.balances, fd: 100 } };
  for (const months of Object.values(horizons)) {
    const p = projectWealth(portfolio, months);
    if (months < 12) {
      expect(p.payouts).toBe(0);
      expect(p.values.fd).toBeGreaterThan(100);
    } else {
      expect(p.payouts).toBe(110);
      expect(p.values.fd).toBe(0);
      expect(p.netWorth - projectWealth(input, months).netWorth).toBeCloseTo(110);
    }
    expect(p.netWorth).toBeCloseTo(Object.values(p.values).reduce((a, b) => a + b, 0) - p.debt);
  }
});

it('reconciles liquid and fixed balances before and after maturity at every horizon', () => {
  const deposits = (['liquid', 'fixed'] as const).map(assetType => ({
    amount: 100, startDate: '2026-01-31', maturityDate: '2027-01-31', maturityAmount: 110, type: 'fd', assetType,
  } as Investment));
  const liquid = { ...input.balances, fd: 100, property: 0, pf: 0 };
  const fixed = { bank: 0, stocks: 0, investments: 0, recv: 0, property: 2000, pf: 500, fd: 100 };
  for (const months of [0, ...Object.values(horizons)]) {
    const all = projectWealth({ ...input, deposits, balances: { ...input.balances, fd: 200 } }, months);
    const l = projectWealth({ ...input, deposits, balances: liquid, view: 'liquid' }, months);
    const f = projectWealth({ ...input, deposits, balances: fixed, view: 'locked' }, months);
    expect(l.assets + f.assets - all.debt).toBeCloseTo(all.netWorth);
    expect(l.debt + f.debt).toBe(0);
    expect(f.values.bank).toBe(0);
    expect(l.values.bank).toBe(100 + months * 10 + (months >= 12 ? 220 : 0));
    if (months >= 12) expect(f.values.fd + l.values.fd).toBe(0);
  }
});

it('uses scenario rates, recorded rates, formulas and explicit overrides in order', () => {
  const investment = { id: 'plan', type: 'ppf', amount: 500, startDate: '2025-01-01', interestRate: 7.5 } as Investment;
  const p: ProjectionInput = { ...input, preferences: defaults, rows: [...input.rows,
    { type: 'ppf', key: 'pf', amount: 500, fixed: true, investment }] };
  expect(projectWealth(p, 12).values.pf).toBeCloseTo(537.5);
  expect(projectWealth({ ...p, scenario: 'Conservative' }, 12).values.stocks).toBeCloseTo(1060);
  expect(projectWealth({ ...p, scenario: 'Optimistic' }, 12).values.stocks).toBeCloseTo(1130);
  investment.ruleFormula = 'principal * 1.08';
  expect(projectWealth(p, 12).values.pf).toBeCloseTo(540);
  expect(projectWealth({ ...p, preferences: { ...defaults, overrides: { plan: 0 } } }, 12).values.pf).toBe(500);
});

it('steps up contributions annually and deflates assets and debt consistently', () => {
  const preferences = { ...input.preferences, monthlySavings: 100, stepUp: 10, inflation: 5 };
  const nominal = projectWealth({ ...input, preferences }, 24);
  expect(nominal.values.bank).toBeCloseTo(2620);
  const real = projectWealth({ ...input, preferences: { ...preferences, real: true } }, 24);
  expect(real.netWorth).toBeCloseTo(nominal.netWorth / 1.05 ** 2);
  expect(real.debt).toBeCloseTo(nominal.debt / 1.05 ** 2);
});

it('reinvests a fixed maturity in its original group without also adding it to cash', () => {
  const deposit = { amount: 100, assetType: 'fixed', startDate: '2026-01-31', maturityDate: '2027-01-31', maturityAmount: 110, type: 'fd' } as Investment;
  const p = { ...input, deposits: [deposit], preferences: { ...defaults, renew: true } };
  const fixed = projectWealth({ ...p, view: 'locked' }, 24);
  expect(fixed.payouts).toBe(0);
  expect(fixed.values.fd).toBeCloseTo(116.6, 1);
  expect(projectWealth({ ...p, view: 'liquid' }, 24).values.fd).toBe(0);
});

it('keeps all scenarios additive across real and nominal split views with renewal and savings', () => {
  const deposit = { type: 'fd', amount: 500, assetType: 'fixed', maturityAmount: 540,
    startDate: '2026-01-31', maturityDate: '2027-01-31' } as Investment;
  const rows: ProjectionInput['rows'] = [
    { key: 'stocks', amount: 1000, type: 'other', fundId: 'f', fixed: false },
    { key: 'pf', amount: 500, type: 'epf', fixed: true },
    { key: 'bank', amount: 100, type: 'bank', fixed: false },
  ];
  for (const scenario of ['Conservative', 'Expected', 'Optimistic'] as const) {
    for (const real of [true, false]) for (const renew of [true, false]) {
      const preferences = { ...defaults, real, renew, stepUp: 5, monthlySavings: 100, fundTypes: { f: 'debtFunds' as const } };
      const base = { ...input, preferences, scenario, deposits: [deposit], rows, annualInterest: 2 };
      for (const months of Object.values(horizons)) {
        const all = projectWealth({ ...base, balances: { ...input.balances, fd: 500 } }, months);
        const fixed = projectWealth({ ...base, view: 'locked', balances: { ...input.balances, bank: 0, stocks: 0, recv: 0, fd: 500 } }, months);
        const liquid = projectWealth({ ...base, view: 'liquid', balances: { ...input.balances, property: 0, pf: 0 } }, months);
        expect(all.netWorth).toBeCloseTo(fixed.assets + liquid.assets - all.debt, 5);
        if (months === 12 && !real) expect(liquid.values.stocks).toBeCloseTo(1000 * (1 + defaults.rates[scenario].debtFunds / 100));
      }
    }
  }
});

it('uses the same passbook growth once in net worth and fixed assets, keeping pension flat', () => {
  const now = '2026-01';
  const active = { id: 'active', depositEmployeeShare: 300, depositEmployerShare: 100, pensionContribution: 100,
    withdrawEmployeeShare: 0, withdrawEmployerShare: 0, grandTotal: 500, extractedAt: '2025-12-01' };
  const stopped = { ...active, id: 'stopped' };
  const excluded = { ...active, id: 'excluded' };
  const plan = { ...defaultPlan(active, now), status: 'active' as const, employee: 200, employer: 100, pension: 50 };
  const interestOnly = { ...plan, status: 'stopped' as const };
  const growth = epfGrowth([active, stopped, excluded], { active: plan, stopped: interestOnly,
    excluded: { ...plan, status: 'excluded' } }, now, 240);
  const a = epfScenarios(active, plan, now, 240);
  const b = epfScenarios(stopped, interestOnly, now, 240);
  for (const scenario of scenarios) for (const months of [0, ...Object.values(horizons)]) {
    const gain = a[scenario][months].total - a[scenario][0].total + b[scenario][months].total - b[scenario][0].total;
    const baseline = { ...input, scenario, balances: { ...input.balances, pf: 1500 } };
    const portfolio = { ...baseline, epfGrowth: growth };
    expect(projectWealth(portfolio, months).netWorth - projectWealth(baseline, months).netWorth).toBeCloseTo(gain);
    expect(projectWealth({ ...portfolio, view: 'locked' }, months).values.pf).toBeCloseTo(1500 + gain);
    expect(projectWealth({ ...portfolio, view: 'liquid', balances: { ...input.balances, pf: 0 } }, months).values.pf).toBe(0);
    const real = projectWealth({ ...portfolio, preferences: { ...input.preferences, real: true, inflation: 5 } }, months);
    expect(real.values.pf).toBeCloseTo((1500 + gain) / 1.05 ** (months / 12));
  }
});
