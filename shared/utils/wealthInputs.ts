import type { portfolioTotals, AssetClassKey } from './portfolioTotals';
import type { Preferences } from '@/shared/schemas/projections';
import type { NwView } from './netWorthHistory';
import { epfGrowth, monthKey, type Plan } from './epfPlan';
import { projectionHoldings } from './projectionHoldings';

export function wealthInputs(t: ReturnType<typeof portfolioTotals>, view: NwView, today: Date,
  months: number, preferences: Preferences, plans: Record<string, Plan>) {
  const parts = view === 'all' ? [...t.composition.liquid, ...t.composition.locked] : t.composition[view];
  const balances = Object.fromEntries(t.classes.map(c => [c.key,
    parts.reduce((sum, p) => p.key === c.key ? sum + p.value : sum, 0),
  ])) as Record<AssetClassKey, number>;
  const growth = view !== 'liquid' && t.ppfAccounts.length
    ? epfGrowth(t.ppfAccounts, plans, monthKey(today), months) : undefined;
  return { epfGrowth: growth, view, today, balances, deposits: t.fixedDeposits, loans: t.activeLoans,
    payables: t.totalPayables, preferences, ...projectionHoldings(t, t.fundDirectory ?? {}, today) };
}
