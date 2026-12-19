// Run with tsx and the local path to AMFI's complete NAV report.
// https://www.amfiindia.com/net-asset-value/nav-download
import { readFileSync, writeFileSync } from 'node:fs';
import { matchFunds } from '../shared/utils/projectionFunds';

const report = readFileSync(process.argv[2], 'utf8');
const symbols = new Set(report.match(/\bINF[A-Z0-9]{9}\b/g) ?? []);
const funds = matchFunds(report, symbols);
const groups = new Map<string, string[]>();
for (const [symbol, { name, type }] of Object.entries(funds)) {
  const key = JSON.stringify([type, name]);
  const ids = groups.get(key) ?? [];
  ids.push(symbol);
  groups.set(key, ids);
}
if (groups.size < 1000) throw new Error('Incomplete AMFI report');
const lines = Array.from(groups, ([key, ids]) => JSON.stringify([...JSON.parse(key), ids.sort().join(' ')]));
writeFileSync('server/finance/reports/projectionFunds.json', '[\n' + lines.sort().join(',\n') + '\n]\n');
