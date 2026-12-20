'use client';

import type { LucideIcon } from 'lucide-react';
import { Landmark, BadgeIndianRupee, BadgePercent, TrendingUp, PiggyBank, Building2, HandCoins } from 'lucide-react';
import { useMemo } from 'react';
import { usePortfolioData } from './usePortfolioData';
import { portfolioTotals, type AssetClassKey, type AssetClass as ClassData } from '@/shared/utils/portfolioTotals';
export * from '@/shared/utils/portfolioTotals';

const icons = { bank: Landmark, stocks: TrendingUp, pf: PiggyBank, property: Building2, recv: HandCoins, fd: BadgePercent, investments: BadgeIndianRupee };
export type AssetClass = ClassData & { icon: LucideIcon };

export function usePortfolioTotals() {
  const data = usePortfolioData();
  return useMemo(() => {
    const totals = portfolioTotals(data);
    const classes = totals.classes.map(c => ({ ...c, icon: icons[c.key] }));
    const byKey = Object.fromEntries(classes.map(c => [c.key, c])) as Record<AssetClassKey, AssetClass>;
    return { ...totals, classes, byKey };
  }, [data]);
}
