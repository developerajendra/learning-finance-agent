import 'server-only';
import { z } from 'zod';
import type { ToolDefinition } from '../contracts';
import { dashboardReport } from '@/server/finance/reports/dashboard';
import { verifiedOverview } from '@/server/finance/reports/overview';
import { loadSnapshots } from '@/server/finance/reports/archiveService';
import { listSubscriptions } from '@/server/finance/subscriptions/service';
import { getConfigsByProvider, getConfig } from '@/server/db/repositories/userConfigRepository';
import { defaults, preferencesSchema, scenarios } from '@/shared/schemas/projections';
import { defaultPlan, epfScenarios, monthKey, planSchema, shift } from '@/shared/utils/epfPlan';
import { buildObservations } from '@/shared/utils/netWorthHistory';
import { debtChecks, remainingPayments, repaymentSeries } from '@/shared/utils/loanSchedule';
import { isLockedInvestment } from '@/shared/utils/liquidity';
import { buildCashEvents } from '@/shared/utils/upcoming';
import { projectWealth } from '@/shared/utils/netWorthProjection';
import { wealthInputs } from '@/shared/utils/wealthInputs';
import { receivableExpected } from '@/shared/utils/receivables';
import { toMoney } from '@/shared/utils/money';

const descriptions = {
  get_financial_overview: 'Verified current portfolio totals and investment and loan breakdown, INR.',
  get_net_worth_breakdown: 'Current assets by dashboard category, debts and net worth.',
  get_asset_allocation: 'Asset class amounts, shares and liquid vs fixed split.',
  get_investment_details: 'All active published investments with current values, purpose, liquidity and maturity.',
  get_market_holdings: 'Stock and fund positions with recorded prices, P&L and quote dates.',
  get_account_details: 'Cash accounts, properties and personal ledger amounts, excluding settled entries.',
  get_loan_analysis: 'Active loan balances, EMIs, payoff and projected principal and interest over months.',
  get_epf_projection: 'Employer EPF projections excluding pension over months, with contributions and interest.',
  get_net_worth_projection: 'Wealth scenarios over months using saved dashboard assumptions. Optional INR target.',
  get_portfolio_history: 'Recorded monthly balances and changes over the last N months, with estimates flagged.',
  get_cash_flow_forecast: 'Scheduled and expected cash events for the next N months, up to 12.',
  get_data_health: 'Balance reconciliation, dated market holdings and stale loan warnings.',
};
export type ReadName = keyof typeof descriptions;
export function isDashboardRead(name: string): name is ReadName {
  return Object.hasOwn(descriptions, name);
}
export const dashboardTools: ToolDefinition[] = Object.entries(descriptions).map(([name, description]) => {
  const properties: ToolDefinition['parameters']['properties'] = {};
  if (/projection|forecast|history|analysis/.test(name))
    properties.months = { type: 'integer', description: 'Horizon in months (1–240), default 12.' };
  if (name.includes('projection')) properties.real = { type: 'boolean', description: 'Inflation adjusted. Omit to use saved preference.' };
  if (name === 'get_net_worth_projection') {
    properties.view = { type: 'string', enum: ['all', 'liquid', 'locked'] };
    properties.target = { type: 'number', description: 'Optional goal in rupees. Search up to 240 months.' };
  }
  return { name, description, parameters: { type: 'object', properties } };
});

const args = z.object({
  months: z.number().int().min(1).max(240).optional(), real: z.boolean().optional(),
  view: z.enum(['all', 'liquid', 'locked']).default('all'), target: z.number().positive().finite().optional(),
}).strict();

function freshness(rows: { lastUpdated?: string }[], now: Date, thresholdDays = 7) {
  const dates = rows.map(r => r.lastUpdated).filter((d): d is string => !!d && Number.isFinite(Date.parse(d))).sort();
  return { count: rows.length, oldest: dates[0], newest: dates.at(-1), unknownDates: rows.length - dates.length,
    thresholdDays, staleCount: dates.filter(d => now.getTime() - Date.parse(d) > thresholdDays * 86400000).length };
}

export function dashboardHealth(t: Awaited<ReturnType<typeof dashboardReport>>["totals"], now: Date) {
  const dates = { stocks: freshness(t.stocks, now), funds: freshness(t.funds, now),
    banks: freshness(t.cashAccounts, now, 60),
    passbooks: freshness(t.ppfAccounts.map(a => ({ lastUpdated: a.lastUpdated || a.extractedAt })), now, 60),
    propertyEstimates: freshness(t.properties.map(p => ({ lastUpdated: p.updatedAt })), now, 365) };
  const warnings = debtChecks(t);
  const loanSources = t.activeLoans.map(l => ({ name: l.name, asOf: l.balanceDate ?? l.updatedAt,
    source: l.outstandingSource, note: l.outstandingSource === 'record' ? l.changes?.at(-1)?.note : undefined }));
  return { dates, warnings, loanSources };
}

// A request owns one valuation. No cross-user cache, and writes invalidate it.
export function dashboardReader(userId: string, now: Date) {
  let pending: ReturnType<typeof dashboardReport> | undefined;
  const read = async (name: ReadName, input: unknown = {}) => {
    const { months, view, real, target } = args.parse(input);
    const horizon = months ?? (target ? 240 : 12);
    const month = monthKey(now);
    const report = await (pending ??= dashboardReport(userId, now));
    const { totals: t, transactions } = report;
    const { dates, warnings, loanSources } = dashboardHealth(t, now);
    switch (name) {
      case 'get_financial_overview': {
        const { currency, totals, counts, breakdown } = verifiedOverview(report);
        return { currency, totals, counts, breakdown, dates, warnings, loanSources };
      }
      case 'get_data_health':
        return { dates, warnings, loanSources, passbooks: t.ppfAccounts.map(a => ({ employer: a.establishmentName, updated: a.lastUpdated })) };
      case 'get_net_worth_breakdown':
      case 'get_asset_allocation':
        return { totals: verifiedOverview(report).totals, classes: t.classes.map(({ label, value, share }) => ({ label, value, share })),
          ...t.composition };
      case 'get_investment_details':
        return t.investments.map(i => ({ name: i.name, type: i.type, purpose: i.purpose ?? 'Unassigned',
          liquidity: isLockedInvestment(i) ? 'fixed' : 'liquid', principal: i.amount,
          currentValue: t.currentValue(i), rate: i.interestRate, maturity: i.maturityDate }));
      case 'get_market_holdings':
        return [...t.stocks, ...t.funds].map(h => ({ name: ('fund_name' in h && h.fund_name) || h.tradingsymbol,
          quantity: h.quantity, price: h.last_price, value: h.quantity * h.last_price, pnl: h.pnl, updated: h.lastUpdated ?? 'unknown' }));
      case 'get_account_details':
        return { accounts: t.cashAccounts.map(b => ({ bank: b.bankName, type: b.accountType, balance: b.balance, liquidity: b.assetType })),
          properties: t.properties.map(p => ({ name: p.name, value: p.currentValue || p.purchasePrice })),
          ledger: [...t.receivables, ...t.payables].map(b => ({ name: b.bankName, due: b.dueDate,
            direction: b.tags?.includes('payable') ? 'owe' : 'receive', ...receivableExpected(b) })) };
      case 'get_loan_analysis': {
        const projected = repaymentSeries(t.activeLoans, horizon)[horizon];
        return { months: horizon, closingMonth: shift(month, horizon), projected,
          outstandingToday: t.totalLoans, separatePayables: t.totalPayables, loanSources, warnings,
          monthlyEmi: t.activeLoans.reduce((s, l) => s + (l.outstandingAmount > 0 ? l.emiAmount : 0), 0),
          loans: t.activeLoans.map(l => ({ name: l.name, type: l.type, outstandingToday: l.outstandingAmount,
            rate: l.interestRate, emi: l.emiAmount, remainingMonths: remainingPayments(l.outstandingAmount, l.interestRate, l.emiAmount),
            projected: repaymentSeries([l], horizon)[horizon] })) };
      }
      case 'get_cash_flow_forecast': {
        if (horizon > 12) return { unavailable: 'Cash flow supports up to 12 months.' };
        const events = buildCashEvents({ ...t, transactions, subscriptions: await listSubscriptions(userId) }, horizon);
        const compact = ({ date, title, amount, expected }: typeof events.upcoming[number]) => ({ date, title, amount, expected });
        const incoming = events.upcoming.reduce((s, e) => s + Math.max(0, e.amount), 0);
        const outgoing = events.upcoming.reduce((s, e) => s + Math.max(0, -e.amount), 0);
        return { months: horizon, incoming, outgoing, net: incoming - outgoing,
          upcoming: events.upcoming.map(compact), overdue: events.overdue.map(compact) };
      }
      case 'get_portfolio_history': {
        const all = await loadSnapshots(userId);
        const { observations, issues } = buildObservations(all.filter(s => s.month), all.filter(s => !s.month), now);
        const series = observations.filter(o => o.key >= shift(month, -horizon) && o.key < month)
          .map(({ key, estimated, estimatedSplit, netWorth, liquid, locked, balances }) =>
            ({ key, estimated, estimatedSplit, netWorth, liquid, locked, balances }));
        const opening = series.find(o => o.key === shift(month, -horizon));
        const live = { market: t.totalStocks + t.totalMutualFunds, deposits: t.totalInvestments, epf: t.totalPPF,
          cash: t.totalBankBalances, property: t.totalProperties, receivables: t.totalReceivables, loans: t.liabilities };
        return { series, issues, today: t.netWorth, currentBalances: live, since: opening?.key,
          change: opening ? t.netWorth - opening.netWorth : null,
          drivers: opening && Object.entries(live).map(([line, value]) => ({ line,
            impact: (line === 'loans' ? -1 : 1) * (value - opening.balances[line as keyof typeof live]) })) };
      }
    }

    const saved = await getConfig(userId, 'wealth-projection', 'assumptions-v1');
    const prefs = saved ? preferencesSchema.parse(JSON.parse(saved)) : defaults;
    const preferences = { ...prefs, real: real ?? prefs.real };
    const configs = t.ppfAccounts.length && (view !== 'liquid' || name === 'get_epf_projection')
      ? await getConfigsByProvider(userId, 'epf-plans') : [];
    const plans = Object.fromEntries(configs.filter(c => t.ppfAccounts.some(a => a.id === c.configKey))
      .map(c => [c.configKey, planSchema.parse(JSON.parse(c.configValue))]));
    const basis = { months: horizon, through: shift(month, horizon), inflationAdjusted: preferences.real, inflationRate: prefs.inflation };
    if (name === 'get_epf_projection') {
      const discount = preferences.real ? (1 + prefs.inflation / 100) ** (horizon / 12) : 1;
      const employers = t.ppfAccounts.flatMap(a => {
        const plan = plans[a.id] ?? defaultPlan(a, month);
        if (plan.status === 'excluded') return [];
        const paths = epfScenarios(a, plan, month, horizon);
        return [{ employer: a.establishmentName, updated: a.lastUpdated, status: plan.status, rate: plan.rate,
          annualRaise: plan.status === 'active' ? plan.raise : 0, through: plan.through, eligibleUntil: plan.eligibleUntil,
          current: paths.Expected[0].total, pensionSeparate: a.pensionContribution,
          employeeBalance: a.depositEmployeeShare - a.withdrawEmployeeShare, employerBalance: a.depositEmployerShare - a.withdrawEmployerShare,
          projections: scenarios.map(scenario => ({ scenario, ...paths[scenario][horizon],
            total: paths[scenario][horizon].total / discount })) }];
      });
      return { ...basis, pensionExcluded: true, depositsAndInterestBeforeInflation: true, employers, current: employers.reduce((s, e) => s + e.current, 0),
        combined: employers.length ? scenarios.map((scenario, i) => ({ scenario,
          total: employers.reduce((s, e) => s + e.projections[i].total, 0) })) : null };
    }
    const inputs = wealthInputs(t, view, now, horizon, preferences, plans);
    const project = (months: number) => projectWealth({ ...inputs, scenario: 'Expected' }, months);
    let reached: string | null = null;
    if (target) for (let i = 0; i <= horizon; i++) {
      if (project(i).netWorth >= target) { reached = shift(month, i); break; }
    }
    const current = project(0).netWorth;
    return { ...basis, view, current, monthlySavings: preferences.monthlySavings, stepUp: preferences.stepUp,
      renewDeposits: preferences.renew, target, expectedTargetMonth: target ? reached : undefined,
      projections: scenarios.map(scenario => {
        const { values, netWorth, debt, assets } = projectWealth({ ...inputs, scenario }, horizon);
        return { scenario, values, debt, assets, projected: netWorth, change: netWorth - current };
      }) };
  };
  return {
    invalidate() { pending = undefined; },
    async query(name: ReadName, input: unknown = {}) {
      try {
        const data = await read(name, input);
        return { kind: 'result' as const, content: JSON.stringify(data, (key, v) => {
          if (typeof v !== 'number') return v;
          if (!Number.isFinite(v)) throw new Error('Invalid financial input');
          return ['quantity', 'price', 'rate', 'inflationRate', 'annualRaise', 'stepUp'].includes(key) ? v : toMoney(v);
        }) };
      } catch (error) {
        const reason = error instanceof z.ZodError ? 'Invalid parameters or saved settings.' : 'Could not verify the requested data.';
        return { kind: 'error' as const, content: name + ' unavailable. ' + reason + ' Do not estimate missing values.' };
      }
    },
  };
}
