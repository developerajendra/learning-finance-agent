import { describe, expect, it } from 'vitest';
import { createUser, scriptedProvider } from '../helpers';
import { handleMessage } from '@/server/ai/orchestrator';
import { routeQuestion } from '@/server/ai/orchestrator/intent';
import { dashboardReader } from '@/server/ai/tools/dashboardReads';
import { dashboardReport } from '@/server/finance/reports/dashboard';
import { createInvestment } from '@/server/finance/investments/service';
import { bankBalanceService } from '@/server/finance/accounts/service';
import { loanService } from '@/server/finance/loans/service';
import { create } from '@/server/db/repositories/ppfAccountRepository';
import { setConfig } from '@/server/db/repositories/userConfigRepository';
import { defaultPlan } from '@/shared/utils/epfPlan';
import { defaults } from '@/shared/schemas/projections';
import { captureSnapshot } from '@/server/finance/reports/archiveService';

const now = new Date('2026-12-19T12:00:00Z');
const investment = { name: 'PPF', type: 'ppf', purpose: 'Wealth Creation', assetType: 'liquid',
  amount: 100, startDate: '2024-01-01', ruleFormula: 'principal * 2' };
const loan = { name: 'Home', type: 'home-loan', principalAmount: 2000000, outstandingAmount: 1100000,
  startDate: '2024-01-01', interestRate: 7.45, emiAmount: 28597, emiDate: 4, tenureMonths: 120, isPublished: true };

describe('verified dashboard reads', () => {
  it('values every active investment and separates liabilities, settlements, drafts and closed records', async () => {
    const user = await createUser();
    for (let i = 0; i < 13; i++) await createInvestment(user, { ...investment, name: 'Plan ' + i });
    await createInvestment(user, investment, { isPublished: false });
    await createInvestment(user, { ...investment, status: 'closed' });
    await loanService.create(user, { ...loan, status: 'closed' });
    const account = { bankName: 'Savings', accountType: 'other', isPublished: true, balance: 1000 };
    await bankBalanceService.create(user, { ...account, accountNumber: '998877665544' });
    await bankBalanceService.create(user, { ...account, tags: ['payable'], settledAmount: 200 });
    await bankBalanceService.create(user, { ...account, tags: ['receivable'], settledAmount: 500 });
    await bankBalanceService.create(user, { ...account, tags: ['payable'], paidDate: '2025-01-01' });
    const { totals } = await dashboardReport(user);
    const reader = dashboardReader(user, now);
    const summary = JSON.parse((await reader.query('get_financial_overview')).content);
    expect(summary.totals).toMatchObject({ investments: 2600, bankBalances: 1000, loansOutstanding: 0,
      receivables: 500, payables: 800, assets: 4100, liquid: 4100, netWorth: 3300 });
    expect(summary.totals.netWorth).toBe(totals.netWorth);
    const details = JSON.parse((await reader.query('get_investment_details')).content);
    expect(details).toHaveLength(13);
    expect(details[0]).toMatchObject({ currentValue: 200, principal: 100, purpose: 'Wealth Creation', liquidity: 'liquid' });
    const other = dashboardReader(await createUser(), now);
    expect(JSON.parse((await other.query('get_investment_details')).content)).toEqual([]);
    const provider = scriptedProvider([{ text: 'OK', toolCalls: [] }], { supportsTools: false });
    await handleMessage({ userId: user, channel: 'web', message: 'What is my bank balance and net worth?' }, { provider });
    expect(provider.calls[0].system).toContain('"netWorth":3300');
    expect(provider.calls[0].system).not.toContain('998877665544');
    expect(provider.calls[0].system).not.toContain('Plan 12');
  });

  it('reconciles net worth debt to the repayment chart and follows the selected horizon', async () => {
    const user = await createUser();
    await loanService.create(user, loan);
    await loanService.create(user, { ...loan, name: 'Car', type: 'car-loan', outstandingAmount: 1000000, interestRate: 5, emiAmount: 55000 });
    const reader = dashboardReader(user, now);
    const loans = JSON.parse((await reader.query('get_loan_analysis')).content);
    const wealth = JSON.parse((await reader.query('get_net_worth_projection')).content);
    expect(loans).toMatchObject({ outstandingToday: 2100000, closingMonth: '2027-12',
      projected: { outstanding: 1205504.29, interest: 108668.29 } });
    expect(wealth.projections[1].debt).toBe(loans.projected.outstanding);
    const provider = scriptedProvider([{ text: 'OK', toolCalls: [] }]);
    const first = await handleMessage({ userId: user, channel: 'whatsapp', message: 'Project my loans for 1 year' }, { provider });
    await handleMessage({ userId: user, channel: 'whatsapp', message: 'And after five years?', conversationId: first.conversationId }, { provider });
    expect(provider.calls[0].system).toContain('"outstanding":1205504.29');
    expect(provider.calls[1].system).toContain('get_loan_analysis {"months":60');
    expect((await reader.query('get_loan_analysis', { months: 241 })).kind).toBe('error');
    expect((await reader.query('get_loan_analysis', { userId: 'other' })).kind).toBe('error');
  });

  it('excludes pension from standalone EPF, holds it flat in wealth and respects saved plans', async () => {
    const user = await createUser();
    const account = { id: 'pf-read', extractedAt: '2026-12-01', depositEmployeeShare: 8000, depositEmployerShare: 5000,
      withdrawEmployeeShare: 1000, withdrawEmployerShare: 0, pensionContribution: 3000, grandTotal: 15000 };
    await create(user, account);
    const plan = { ...defaultPlan(account, '2026-12'), status: 'active', rate: 12, employee: 200, employer: 100, pension: 50 };
    await setConfig(user, 'epf-plans', account.id, JSON.stringify(plan));
    await setConfig(user, 'wealth-projection', 'assumptions-v1', JSON.stringify({ ...defaults, real: false }));
    const reader = dashboardReader(user, now);
    const epf = JSON.parse((await reader.query('get_epf_projection', { months: 1 })).content);
    expect(epf.current).toBe(12000);
    expect(epf.combined[1].total).toBe(12420);
    const wealth = JSON.parse((await reader.query('get_net_worth_projection', { months: 1 })).content);
    expect(wealth.projections[1].values.pf).toBe(15420);
    await setConfig(user, 'epf-plans', account.id, '{}');
    expect((await reader.query('get_epf_projection')).kind).toBe('error');
  });

  it('preserves gaps and compares only against the requested starting month', async () => {
    const user = await createUser();
    await createInvestment(user, investment);
    await captureSnapshot(user, 2025, 11);
    const reader = dashboardReader(user, now);
    const missing = await reader.query('get_portfolio_history', { months: 1 });
    expect(JSON.parse(missing.content).change).toBeNull();
    const historical = await reader.query('get_portfolio_history', { months: 13 });
    expect(JSON.parse(historical.content).since).toBe('2025-11');
  });

  it('refreshes the verified report after a write and keeps account numbers out of follow-ups', async () => {
    const user = await createUser();
    await createInvestment(user, investment);
    const provider = scriptedProvider([
      { text: '', toolCalls: [{ id: 'edit', name: 'update_investment', input: {
        investmentName: 'PPF', assetType: 'fixed', purpose: 'Education',
      } }] },
      { text: '', toolCalls: [{ id: 'read', name: 'get_financial_overview', input: {} }] },
      { text: 'Updated.', toolCalls: [] },
    ]);
    await handleMessage({ userId: user, channel: 'web',
      message: 'Change PPF account number 123456789012 to fixed for Education and check my allocation.' }, { provider });
    expect(provider.calls[0].system).toContain('"liquid":200');
    const last = provider.calls[2].messages.at(-1);
    expect(JSON.stringify(last)).toContain('fixed');
    expect(JSON.stringify(provider.calls)).not.toContain('123456789012');
    if (last?.role !== 'tool') throw new Error('No verified result');
    expect(JSON.parse(last.results[0].content).totals).toMatchObject({ fixed: 200, liquid: 0 });
  });

  it('routes goals, historical questions and follow-ups without creating write calls', () => {
    const route = (text: string, history: string[] = []) => routeQuestion(text, history, now).reads;
    expect(route('How much will I owe in a year?').get('get_loan_analysis')).toEqual({ months: 12 });
    expect(route('When will I reach ₹5 crore?').get('get_net_worth_projection')).toMatchObject({ target: 50000000 });
    expect(route('Show my public provident fund').has('get_epf_projection')).toBe(false);
    expect(route('What about the optimistic scenario?', ['And 10 years?', 'EPF in 3 years']).get('get_epf_projection')).toMatchObject({ months: 120 });
    expect(route('When will my net worth reach ₹5 crore?').get('get_net_worth_projection')).toMatchObject({ target: 50000000 });
    expect(route('Why did my net worth change last month?').get('get_portfolio_history')).toEqual({ months: 1 });
    expect(route('What about 10 years?', ['EPF in 3 years']).get('get_epf_projection')).toMatchObject({ months: 120 });
    expect(route('How much liquid wealth in 6 months?').get('get_net_worth_projection')).toMatchObject({ months: 6, view: 'liquid' });
  });
});

it('answers net worth and fetches only the selected follow-up without model calls', async () => {
  const userId = await createUser();
  await loanService.create(userId, loan);
  await loanService.create(userId, { ...loan, name: 'Car', type: 'car-loan', outstandingAmount: 1000000 });
  await bankBalanceService.create(userId, { bankName: 'Savings', accountType: 'other', isPublished: true, balance: 31625577.54 });
  const provider = scriptedProvider([]);
  const ask = (message: string, conversationId?: string) =>
    handleMessage({ userId, channel: 'web', message, conversationId }, { provider });
  const result = await ask('What’s my net worth?');
  expect(result.reply).toContain('₹2,95,25,577.54');
  expect(result.reply).toContain('₹3,16,25,577.54');
  expect(result.reply).toContain('₹21,00,000');
  expect(result.reply).toContain('home loan ₹11,00,000');
  expect(result.reply).toContain('car loan ₹10,00,000');
  expect(result.reply).not.toMatch(/Assets by class|Data to check/);
  expect(result.followUps).toEqual(['Assets by class', 'Data to check']);
  const assets = await ask('Assets by class', result.conversationId);
  expect(assets.reply).toContain('₹3,16,25,577.54');
  expect(assets.followUps).toEqual(['Data to check']);
  const checks = await ask('Data to check', result.conversationId);
  expect(checks.reply).toContain('Data to check');
  expect(checks.followUps).toEqual(['Assets by class']);
  expect(provider.calls).toHaveLength(0);
});
