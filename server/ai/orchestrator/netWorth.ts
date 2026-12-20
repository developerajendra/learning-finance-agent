import "server-only";
import { dashboardReport } from "@/server/finance/reports/dashboard";
import { dashboardHealth } from "../tools/dashboardReads";
import { toMoney } from "@/shared/utils/money";

import { netWorthButtons } from "@/server/integrations/whatsapp/netWorthButtons";

export function netWorthIntent(message: string) {
  const text = message.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/[?!.\s]+$/, "").replace(/\s+/g, " ");
  const button = netWorthButtons.find(b => b.title.toLowerCase() === text);
  if (button) return button.id;
  // Match only standalone requests. Leave comparisons, explanations and forecasts to the orchestrator.
  if (/^(?:please )?(?:(?:what(?:'s| is)|show(?: me)?|tell me|how much is|check|calculate) )?(?:my |the )?(?:(?:current|total) ){0,2}net ?worth(?: today| now| right now| please)?$/.test(text)) return "summary";
}

const money = (amount: number) => "₹" + toMoney(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const sources = { stocks: "Stocks", funds: "Mutual funds", banks: "Bank balances", passbooks: "EPF", propertyEstimates: "Property estimates" };

export async function netWorthAnswer(userId: string, now: Date, whatsapp: boolean, intent: NonNullable<ReturnType<typeof netWorthIntent>>) {
  const { totals: t } = await dashboardReport(userId, now);
  const bold = whatsapp ? "*" : "**";
  const bullet = whatsapp ? "•" : "-";
  const loans = new Map<string, number>();
  for (const loan of t.activeLoans) {
    const label = loan.type === "other" ? "other loans" : loan.type.replace(/-/g, " ");
    loans.set(label, (loans.get(label) ?? 0) + loan.outstandingAmount);
  }
  if (t.totalPayables) loans.set("personal payables", t.totalPayables);
  const split = [...loans].map(([label, amount]) => label + " " + money(amount)).join(", ");
  const reply = [
    bold + "Your net worth is " + money(t.netWorth) + "." + bold,
    "",
    bullet + " " + bold + "Total assets" + bold + " " + money(t.assets),
    bullet + " " + bold + "Liabilities" + bold + " " + money(t.liabilities) + (split ? " (" + split + ")" : ""),
  ].join("\n");
  const followUps = netWorthButtons.filter(b => b.id !== intent).map(b => b.title);
  if (intent === "summary") return { reply, followUps };

  function detail(lines: string[]) {
    const title = netWorthButtons.find(b => b.id === intent)!.title;
    return { reply: [bold + title + bold, ...lines.map(line => bullet + " " + line)].join("\n"), followUps };
  }
  if (intent === "net_worth_assets") {

    const assets = t.classes.filter(c => c.value !== 0).sort((a, b) => b.value - a.value)
      .map(c => c.label + " · " + money(c.value) + (t.assets > 0 ? " (" + toMoney(c.share) + "%)" : ""));
    return detail(assets.length ? assets : ["No published assets."]);
  }
  const { dates, warnings, loanSources } = dashboardHealth(t, now);
  const checks = [...warnings];
  for (const [key, label] of Object.entries(sources)) {
    const row = dates[key as keyof typeof sources];
    if (row.staleCount) checks.push(label + " · " + row.staleCount + " of " + row.count + " older than " +
      row.thresholdDays + " days. Oldest update " + row.oldest?.slice(0, 10) + ".");
    if (row.unknownDates) checks.push(label + " · " + row.unknownDates + " missing update dates.");
  }
  for (const loan of loanSources) {
    if (loan.note) checks.push(loan.name + " · " + loan.note);
  }
  return detail(checks.length ? checks : ["No balance or freshness warnings found."]);
}
