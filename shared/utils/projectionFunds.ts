import type { FundType } from '@/shared/schemas/projections';

export type FundDirectory = Record<string, { name: string; type: FundType }>;

export function classifyFund(name: string, category = ''): FundType {
  const text = category + ' ' + name;
  if (/\b(gold|silver)\b/i.test(text)) return /\bsilver\b/i.test(text) ? 'other' : 'gold';
  if (/hybrid|balanced|multi.asset|arbitrage|equity savings/i.test(text)) return 'other';
  if (/\b(debt|liquid|gilt|bond|overnight|treasury|duration|money market|fixed maturity|target maturity|credit risk|income fund)\b/i.test(text)) return 'debtFunds';
  if (/\b(equity|bluechip|elss|nifty|sensex|small\s?cap|mid\s?cap|large\s?cap|flexi\s?cap|multi\s?cap)\b/i.test(text)) return 'stocks';
  return 'other';
}

// Resolve only the signed-in portfolio's public scheme identifiers locally.
export function matchFunds(report: string, symbols: Set<string>): FundDirectory {
  const result: FundDirectory = {};
  let category = '';
  for (const line of report.split(/\r?\n/)) {
    if (!line.includes(';')) {
      if (/schemes?\s*\(/i.test(line)) category = line;
      continue;
    }
    const [, growth, reinvest, name] = line.split(';');
    if (!name) continue;
    for (const symbol of [growth, reinvest]) {
      if (symbol && symbol !== '-' && symbols.has(symbol)) result[symbol] = { name, type: classifyFund(name, category) };
    }
  }
  return result;
}
