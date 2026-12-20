import { expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import { defaults } from '@/shared/schemas/projections';
import { liquidityLadder } from '@/shared/utils/insights';
import { projectionHoldings } from '@/shared/utils/projectionHoldings';
import { projectWealth } from '@/shared/utils/netWorthProjection';
import { createInvestment, updateInvestment, listInvestments } from '@/server/finance/investments/service';
import { captureSnapshot } from '@/server/finance/reports/archiveService';
import { createUser } from '../helpers';

const investments = [
  { type: 'ppf', purpose: 'Wealth Creation', amount: 515200 },
  { type: 'ppf', purpose: 'Wealth Creation', amount: 1550000 },
  { type: 'epf', amount: 15000 },
  { type: 'nps', amount: 10000 },
].map((row, i) => ({ ...row, id: 'plan-' + i, name: 'Plan ' + i, assetType: 'liquid', startDate: '2020-01-01', status: 'active' }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: { investments, loans: [], bankBalances: [], properties: [], ppfAccounts: [], stocks: [], mutualFunds: [] } }),
}));

it('counts both liquid PPFs once across the dashboard, portfolio and forecast', () => {
  function Check() {
    const t = usePortfolioTotals();
    expect(t.totalLiquidAssets).toBe(2065200);
    expect(t.totalFixedAssets).toBe(25000);
    expect(t.netWorth).toBe(2090200);
    expect(t.composition.liquid).toMatchObject([{ key: 'investments', value: 2065200 }]);
    expect(t.composition.locked).toMatchObject([{ key: 'pf', value: 25000 }]);
    expect(t.otherInvestments.map(i => i.purpose)).toEqual(['Wealth Creation', 'Wealth Creation']);
    const ladder = liquidityLadder({ deposits: t.deposits, retirement: t.byKey.pf.value, cashAccounts: [], property: 0, marketValue: 0, receivables: 0 });
    expect(ladder.find(r => r.key === 'liquid-ppf')?.value).toBe(2065200);
    expect(ladder.find(r => r.key === 'locked')?.value).toBe(25000);
    const today = new Date();
    const holdings = projectionHoldings(t, {}, today);
    const projected = (view: 'liquid' | 'locked' | 'all') => projectWealth({
      ...holdings, view, today, scenario: 'Expected', preferences: defaults, loans: [], deposits: [], payables: 0,
      balances: { pf: view === 'liquid' ? 0 : 25000, investments: view === 'locked' ? 0 : 2065200,
        bank: 0, property: 0, stocks: 0, recv: 0, fd: 0 },
    }, 12);
    expect(projected('liquid').values.investments).toBeCloseTo(2065200 * (1 + defaults.rates.Expected.ppf / 100));
    expect(projected('liquid').values.pf).toBe(0);
    expect(projected('locked').values.investments).toBe(0);
    expect(projected('all').netWorth).toBeCloseTo(projected('liquid').netWorth + projected('locked').netWorth);
    return null;
  }
  renderToStaticMarkup(createElement(Check));
});

it('captures the same split for new snapshots and respects explicitly fixed PPF', async () => {
  const user = await createUser();
  for (const item of investments) await createInvestment(user, item);
  await createInvestment(user, { ...investments[0], id: 'fixed-ppf', assetType: 'fixed', amount: 500 });
  const today = new Date();
  const snapshot = await captureSnapshot(user, today.getFullYear(), today.getMonth() + 1);
  expect(snapshot.totalLiquidAssets).toBe(2065200);
  expect(snapshot.totalFixedAssets).toBe(25500);
  expect(snapshot.netWorth).toBe(2090700);
});

it('moves each PPF to fixed Other investments without changing purpose, retirement or net worth', async () => {
  const user = await createUser();
  for (const item of investments) await createInvestment(user, { ...item, id: "edit-" + item.id });
  const original = investments.slice();
  try {
    for (const [index, moved] of [515200, 2065200].entries()) {
      await updateInvestment(user, "edit-" + investments[index].id, { assetType: 'fixed' });
      const saved = await listInvestments(user);
      const updated = saved.find(i => i.id === "edit-" + investments[index].id)!;
      expect(updated).toMatchObject({ purpose: 'Wealth Creation', assetType: 'fixed' });
      investments[index] = { ...investments[index], assetType: updated.assetType! };
      function Check() {
        const t = usePortfolioTotals();
        expect(t.totalLiquidAssets).toBe(2065200 - moved);
        expect(t.totalFixedAssets).toBe(25000 + moved);
        expect(t.netWorth).toBe(2090200);
        expect(t.composition.locked.find(r => r.key === 'investments')?.value).toBe(moved);
        expect(t.composition.locked.find(r => r.key === 'pf')?.value).toBe(25000);
        return null;
      }
      renderToStaticMarkup(createElement(Check));
    }
  } finally {
    investments.splice(0, investments.length, ...original);
  }
});
