import type { ReadName } from '../tools/dashboardReads';
import { monthKey, shift } from '@/shared/utils/epfPlan';

// Prefetch only read operations. User text and conversation history never trigger a write here.
const topics = /\b(net\s*worth|wealth|portfolio|assets?|liquid|fixed|retirement|epf|pf|provident|loans?|debt|liabilities|emis?|funds?|stocks?|shares?|holdings?|allocations?|investments?|ppfs?|fds?|deposits?|bank|cash|accounts?|ledger|payables?|receivables?|propert\w*|subscriptions?|budget|expenses?|income|spending|transactions?|payments?|savings?|outstanding|owes?|owed|cashflow|spent|upcoming|purpose|renewals?|maturities|nps|summary|reach|hit|cross)\b/i;
const duration = /\b(\d+|one|two|three|five|six|ten|twenty)\s*(years?|yrs?|y|months?|mos?|m)\b/i;
const words: Record<string, number> = { one: 1, two: 2, three: 3, five: 5, six: 6, ten: 10, twenty: 20 };
function monthsIn(text: string) {
  const match = duration.exec(text);
  if (!match) return undefined;
  return (words[match[1].toLowerCase()] ?? Number(match[1])) * (/^y/i.test(match[2]) ? 12 : 1);
}

export function routeQuestion(message: string, previous: string[], now: Date) {
  const prior = previous.find(m => topics.test(m));
  const previousMonths = prior ? previous.slice(0, previous.indexOf(prior) + 1).map(monthsIn).find(Boolean) : undefined;
  const follow = /^(and\b|what about|how about|why\b|how (so|much|was|did)|show me|break (it|that)|same\b|compare|instead|in\b|after\b|what if)|\b(that|those|these|it|them|optimistic|conservative|inflation)\b/i.test(message.trim()) || duration.test(message);
  const inherit = follow && !topics.test(message);
  const text = (inherit && prior ? prior + ' ' : '') + message;
  const months = monthsIn(message) ?? (/\b(last|previous|next|this|in a|after a) month\b/i.test(message) ? 1 :
    /\b(next|last|in a|after a) year\b/i.test(message) ? 12 : follow && !/today|current|now/i.test(message) ? previousMonths : undefined);
  const history = /\b(history|historical|previous|last|ago|past|decline|decrease|drop|fell|since|changed|growth so far)\b/i.test(text);
  const forecast = /project|forecast|future|when (will|can)|reach|hit|cross|next|optimistic|conservative|inflation/i.test(text) || (!!months && !history);
  const reads = new Map<ReadName, Record<string, unknown>>();
  const period = { months };
  const real = /before inflation|nominal/i.test(message) ? false : /inflation.adjusted|today.s money|after inflation/i.test(text) ? true : undefined;
  const wealth = /\b(reach|hit|cross|net\s*worth|wealth|portfolio|assets?|liquid|allocations?)\b/i.test(text);
  const epf = /\b(epf|pf|provident|retirement)\b/i.test(text.replace(/public provident fund/ig, ''));
  const transactions = /\b(expenses?|transactions?|income|spending|spent|earnings?)\b/i.test(text);
  if (topics.test(text) || /financial (health|summary)|data health|stale|outdated/i.test(text)) {
    if (wealth || (!transactions && !/budget|subscriptions?/i.test(text))) reads.set('get_financial_overview', {});
    if (/net\s*worth/i.test(text) && !forecast && !history) reads.set('get_net_worth_breakdown', {});
    if (wealth && history) reads.set('get_portfolio_history', { months: months ?? 12 });
    if (wealth && forecast) {
      const goal = /(?:reach|hit|cross)\s*(?:₹|rs\.?|inr)?\s*([\d.,]+)\s*(crores?|cr|lakhs?|lacs?|l)?\b/i.exec(text);
      const target = goal ? Number(goal[1].replace(/,/g, "")) * (/^c/i.test(goal[2]) ? 1e7 : /^l/i.test(goal[2]) ? 1e5 : 1) : undefined;
      reads.set('get_net_worth_projection', { months, target, real,
        view: /liquid/i.test(text) ? 'liquid' : /fixed assets/i.test(text) ? 'locked' : 'all' });
    }
    if (!reads.has('get_net_worth_breakdown') && ((wealth && !forecast) || /allocation|breakdown|retirement/i.test(text))) reads.set('get_asset_allocation', {});
    if (epf) reads.set('get_epf_projection', { months, real });
    if (/\b(loans?|debt|liabilities|emis?|outstanding)\b/i.test(text) || /will i owe/i.test(text)) reads.set('get_loan_analysis', period);
    if (/investments?|\b(ppfs?|fds?|nps|public provident)\b|deposit|purpose|retirement|matur/i.test(text)) reads.set('get_investment_details', {});
    if (/\b(stocks?|mutual funds?|holdings?|shares?|funds?)\b/i.test(text.replace(/provident funds?/ig, ''))) reads.set('get_market_holdings', {});
    if (/bank|cash balance|accounts?|ledger|payable|receivable|propert|owe/i.test(text)) reads.set('get_account_details', {});
    if (/cash flow|cashflow|upcoming|payments? due|need next/i.test(text)) reads.set('get_cash_flow_forecast', period);
    if (/health|stale|outdated|last updated|freshness/i.test(text)) reads.set('get_data_health', {});
  }
  const month = monthKey(now);
  const transactionMonth = /last month/i.test(text) ? shift(month, -1) : /this month/i.test(text) ? month : undefined;
  return { reads, budget: /budget/i.test(text), subscriptions: /subscription|renewals?/i.test(text),
    transactions, transactionMonth };
}
