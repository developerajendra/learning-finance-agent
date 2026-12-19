import 'server-only';
import type { ZerodhaMutualFund } from '@/shared/types';
import type { FundDirectory } from '@/shared/utils/projectionFunds';
import { fundType } from '@/shared/schemas/projections';
import groups from '@/server/finance/reports/projectionFunds.json';

// Public AMFI report from 18 Dec 2026. Refresh with scripts/build-projection-funds.ts.
// Match locally so no portfolio identifiers are ever sent to the directory.
const index: FundDirectory = Object.create(null);
for (const [classification, name, symbols] of groups) {
  const entry = { name, type: fundType.parse(classification) };
  for (const symbol of symbols.split(' ')) index[symbol] = entry;
}

export function resolveFundTypes(funds: ZerodhaMutualFund[]): FundDirectory {
  const matches: FundDirectory = {};
  for (const { tradingsymbol, fund_name } of funds) {
    for (const symbol of [tradingsymbol, fund_name]) {
      if (index[symbol]) matches[symbol] = index[symbol];
    }
  }
  return matches;
}
