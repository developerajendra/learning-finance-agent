'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { NwView } from '@/shared/utils/netWorthHistory';
import type { recentCashFlows } from '@/shared/utils/insights';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/shared/utils/cn';
import { Dot, IconTile, Panel, PanelHeader, PanelLink, Skeleton, StackBar, Tag, type Tone } from '@/shared/components/ui';
import { useMoney, pct, fmtDate } from '@/shared/hooks/useMoney';
import type { usePortfolioTotals } from '@/shared/hooks/usePortfolioTotals';
import type { HealthCheck, LadderRung } from '@/shared/utils/insights';

/* ------------------------------------------------------------ Allocation */

type AllocationProps = {
  portfolio: Pick<ReturnType<typeof usePortfolioTotals>, 'assets' | 'composition' | 'byKey' | 'totalLiquidAssets' | 'totalFixedAssets' | 'isLoading'>;
  view: NwView;
  onChange: (view: NwView) => void;
};

export function AllocationPanel({ portfolio, view, onChange }: AllocationProps) {
  const { M, C } = useMoney();
  const { assets, composition, byKey, totalLiquidAssets, totalFixedAssets, isLoading } = portfolio;
  const options = [
    { key: 'all', label: 'All assets', value: assets },
    { key: 'liquid', label: 'Liquid', value: totalLiquidAssets },
    { key: 'locked', label: 'Fixed', value: totalFixedAssets },
  ] as const;
  const selected = options.find(o => o.key === view)!;
  const parts = view === 'all' ? [...composition.liquid, ...composition.locked] : composition[view];
  const rows = Object.values(byKey).map(({ key, label, href }) => ({
    key, label, href,
    value: parts.reduce((sum, part) => part.key === key ? sum + part.value : sum, 0),
  })).filter(row => Math.abs(row.value) >= 0.005).sort((a, b) => b.value - a.value);
  const reconciled = Math.abs(rows.reduce((sum, row) => sum + row.value, 0) - selected.value) <= 1;
  return (
    // On wide screens only Net Worth sets the grid row height.
    <Panel className="min-w-0 lg:flex lg:min-h-0 lg:flex-col lg:self-stretch lg:[contain:size]">
      <PanelHeader title="Allocation" action={<PanelLink href="/portfolio">Portfolio</PanelLink>} />
      {isLoading ? <Skeleton className="h-64 w-full" /> : (
        <>
          <div role="group" aria-label="Allocation and trend" className="grid grid-cols-3 gap-1 rounded-xl bg-tile p-1">
            {options.map(o => (
              <button key={o.key} type="button" aria-pressed={view === o.key} onClick={() => onChange(o.key)}
                className={cn('rounded-lg px-1 py-2 text-center tabular-nums hover:bg-accent-100',
                  view === o.key ? 'bg-panel text-accent-700 shadow-sm' : 'text-ink')}>
                <span className="block text-xs">{o.label}</span>
                <span className="mt-0.5 block text-[13px] font-semibold" title={M(o.value)}>{C(o.value)}</span>
              </button>
            ))}
          </div>
          {assets > 0 && totalLiquidAssets >= 0 && totalFixedAssets >= 0 && Math.abs(totalLiquidAssets + totalFixedAssets - assets) <= 1 && (
            <div className="mt-4">
              <StackBar height={8} segments={[
                { label: 'Liquid', value: totalLiquidAssets, color: 'var(--color-accent)' },
                { label: 'Fixed', value: totalFixedAssets, color: 'var(--color-neutral-600)' },
              ]} />
              <div className="mt-1.5 flex justify-between text-xs tabular-nums text-muted">
                <span className="text-accent-700">Liquid {pct(totalLiquidAssets / assets * 100)}</span>
                <span>Fixed {pct(totalFixedAssets / assets * 100)}</span>
              </div>
            </div>
          )}
          <div className="mt-4 flex justify-between border-t border-divider pt-3 text-xs text-muted">
            <span>Asset class</span>
            <span>{view === 'all' ? 'Share of all assets' : `Share of ${selected.label.toLowerCase()} assets`}</span>
          </div>
          {!reconciled ? (
            <a className="mt-3 block text-sm text-warn" href="/dashboard/details#data-health">Totals need review · Data Health →</a>
          ) : rows.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No assets in this group.</p>
          ) : (
            <ul aria-label="Asset allocation" className="mt-2 space-y-2.5 lg:min-h-0 lg:overflow-y-auto lg:pr-2">
              {rows.map(row => {
                const share = selected.value > 0 ? row.value / selected.value * 100 : null;
                return (
                  <li key={row.key}>
                    <Link href={row.href} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-2 text-[13px] tabular-nums hover:text-accent-700">
                      <span>{row.label}</span>
                      <span title={M(row.value)} className="font-medium">{C(row.value)}</span>
                      <span className="w-14 text-right text-muted">{share == null ? '—' : pct(share)}</span>
                      {share != null && <span aria-hidden className="col-span-3 mt-1 h-1 overflow-hidden rounded-full bg-tile">
                        <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, share))}%`, background: 'var(--color-accent)' }} />
                      </span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}

export function CashFlowPanel({ rows, loading }: { rows: ReturnType<typeof recentCashFlows>; loading: boolean }) {
  const { C, S } = useMoney();
  return (
    <Panel className="min-w-0 sm:col-span-2">
      <PanelHeader title="Cash flow" className="mb-2" action={<PanelLink href="/budget">Budget</PanelLink>} />
      {loading ? <Skeleton className="h-24 w-full" /> : (
        <table className="w-full text-right text-xs tabular-nums sm:text-[13px]">
          <thead className="text-muted">
            <tr><th className="text-left font-normal">Month</th><th className="font-normal">In</th><th className="font-normal">Out</th><th className="font-normal">Net</th></tr>
          </thead>
          <tbody>
            {rows.map(({ key, date, flow, net }) => (
              <tr key={key} className="border-b border-divider last:border-0">
                <th scope="row" className="py-1 text-left font-medium">{date.toLocaleString('en-GB', { month: 'short', year: '2-digit' })}</th>
                {flow && net != null ? <>
                  <td>{C(flow.income)}</td><td>{C(flow.expenses)}</td>
                  <td className={cn('font-semibold', net > 0 && 'text-gain', net < 0 && 'text-loss')}>{S(net, { compact: true })}</td>
                </> : <td colSpan={3} className="text-muted">No records</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-xs text-muted">Recorded credits and debits include transfers.</p>
    </Panel>
  );
}

/* ------------------------------------------------------------- Stat card */

export function StatCard({
  icon,
  label,
  value,
  sub,
  subTone = 'muted',
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  sub?: string;
  subTone?: Tone | 'muted';
  href?: string;
}) {
  const body = (
    <>
      <IconTile icon={icon} />
      <div className="mt-4 text-[13.5px] text-muted">{label}</div>
      <div className="mt-2 text-[22px] font-bold leading-tight tracking-[-0.02em]">{value}</div>
      {sub && <div className={cn('mt-2 text-[13px]', { gain: 'text-gain', loss: 'text-loss', warn: 'text-warn', accent: 'text-accent-700', neutral: 'text-ink', muted: 'text-muted' }[subTone])}>{sub}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="panel panel-lift block px-6 py-[22px]">
      {body}
    </Link>
  ) : (
    <Panel>{body}</Panel>
  );
}

/* --------------------------------------------------------- Health checks */

export function HealthPanel({ checks }: { checks: HealthCheck[] }) {
  const healthy = checks.filter((c) => c.healthy).length;
  return (
    <Panel>
      <PanelHeader title="Financial health" action={<span className="text-[13px] text-muted">{healthy} of {checks.length} healthy</span>} />
      {checks.length === 0 ? (
        <p className="text-[14px] text-muted">Add transactions and holdings to see health ratios.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {checks.map((c) => (
            <div key={c.key} className="rounded-[14px] bg-tile px-4 py-3.5">
              <div className="text-[13px] text-muted">{c.label}</div>
              <div className="mt-1.5 text-[19px] font-bold tracking-[-0.01em]">{c.value}</div>
              <Tag tone={c.tone === 'neutral' ? 'neutral' : c.tone} className={`mt-2 font-semibold ${c.tone === 'neutral' ? '!bg-panel' : ''}`}>
                {c.verdict}
              </Tag>
              <p className="mt-2 text-[12.5px] leading-snug text-muted">{c.note}</p>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------------------------------- Needs attention */

export interface AttentionItem {
  key: string;
  title: string;
  body: string;
  tone: 'loss' | 'warn' | 'neutral';
  href: string;
}

export function AttentionPanel({ items }: { items: AttentionItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const tile = { loss: 'bg-loss-bg', warn: 'bg-warn-bg', neutral: 'bg-tile' };
  return (
    <Panel>
      <PanelHeader title="Needs attention" />
      {items.length === 0 ? (
        <p className="text-[14px] text-muted">Nothing needs your attention right now.</p>
      ) : (
        <ul>
          {(expanded ? items : items.slice(0, 5)).map((it) => (
            <li key={it.key} className="border-b border-divider last:border-0">
              <Link href={it.href} className="flex gap-3.5 py-3.5 hover:opacity-80">
                <span className={cn('mt-0.5 h-7 w-7 flex-none rounded-[8px]', tile[it.tone])} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-[14.5px] font-semibold">{it.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">{it.body}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {items.length > 5 && <PanelLink onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Show fewer' : `Show all ${items.length} items`}
      </PanelLink>}
    </Panel>
  );
}

/* ------------------------------------------------------- Liquidity ladder */

export function LadderPanel({ rungs, assets }: { rungs: LadderRung[]; assets: number }) {
  const { M } = useMoney();
  const reach90 = rungs.slice(0, 3).reduce((s, r) => s + r.value, 0);
  return (
    <Panel>
      <PanelHeader title="Liquidity ladder" subtitle={`${M(reach90)} (${pct(assets ? (reach90 / assets) * 100 : 0, 0)} of assets) reachable within 90 days`} />
      <StackBar segments={rungs.map((r) => ({ value: r.value, color: r.color, label: r.label }))} height={10} />
      <ul className="mt-4">
        {rungs.map((r) => (
          <li key={r.key} className="flex items-start gap-3 border-b border-divider py-3 last:border-0">
            <Dot color={r.color} size={9} className="mt-1.5" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px]">{r.label}</span>
              <span className="block text-[12.5px] text-muted">{r.note}</span>
            </span>
            <span className="text-right text-[14px] tabular-nums">{M(r.value)}</span>
            <span className="w-14 text-right text-[13px] tabular-nums text-muted">{pct(assets ? (r.value / assets) * 100 : 0)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/* --------------------------------------------------------- Balance sheet */

export function BalanceSheetPanel({ assets, loans, payables, netWorth }: {
  assets: number; loans: number; payables: number; netWorth: number;
}) {
  const { M } = useMoney();
  const lines = [
    { label: 'Total assets', value: assets, href: '/portfolio' },
    { label: 'Outstanding loans', value: -loans, href: '/portfolio/loans' },
    { label: 'Personal payables', value: -payables, href: '/portfolio/personal-ledger' },
  ];
  return (
    <Panel>
      <PanelHeader title="Balance sheet" subtitle="Total assets less outstanding liabilities" />
      <ul>
        {lines.map(line => (
          <li key={line.href} className="border-b border-divider">
            <Link href={line.href} className="flex flex-wrap justify-between gap-2 py-3 text-sm hover:text-accent-700">
              <span>{line.label}</span>
              <span className="tabular-nums">{M(line.value)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-4">
        <span className="font-semibold">Net worth</span>
        <span className="text-[19px] font-bold tabular-nums">{M(netWorth)}</span>
      </div>
    </Panel>
  );
}

/* -------------------------------------------------------- Data freshness */

export interface FreshnessRow {
  label: string;
  source: string;
  status: string;
  tone: Tone;
  when: string;
}

export function FreshnessPanel({ rows, notes, period, series }: { rows: FreshnessRow[]; notes: string[]; period: string; series: string }) {
  return (
    <Panel>
      <PanelHeader title="Data Health" />
      {notes.length > 0 && (
        <section className="mb-3 border-b border-divider pb-4">
          <h3 className="text-sm font-semibold">{series} · {period}</h3>
          <ul className="my-3 list-disc space-y-2 pl-4 text-[13px] text-muted">
            {notes.map((note, i) => <li key={i}>{note}</li>)}
          </ul>
          <div className="flex flex-wrap gap-4">
            <PanelLink href={`/performance?period=${period}`}>Reconcile</PanelLink>
            <PanelLink href="/performance/snapshots">Monthly snapshots</PanelLink>
          </div>
        </section>
      )}
      <h3 className="text-sm font-semibold">Balances and prices</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className="flex items-start justify-between gap-3 py-2.5">
            <span>
              <span className="block text-[14.5px]">{r.label}</span>
              <span className="block text-[12.5px] text-muted">{r.source}</span>
            </span>
            <span className="flex flex-col items-end gap-1">
              <Tag tone={r.tone} className="font-semibold">
                {r.status}
              </Tag>
              <span className="text-[12.5px] text-muted">{r.when}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-2">
        <PanelLink href="/settings">Manage connections</PanelLink>
      </div>
    </Panel>
  );
}

/** Freshness verdict from the age of the newest/oldest record. */
export function freshness(iso: string | undefined | null, staleAfterDays = 45): { status: string; tone: Tone; when: string } {
  if (!iso) return { status: 'No data', tone: 'neutral', when: '—' };
  const age = (Date.now() - new Date(iso).getTime()) / 864e5;
  if (age <= staleAfterDays / 3) return { status: 'Current', tone: 'gain', when: fmtDate(iso) };
  if (age <= staleAfterDays) return { status: 'Partly stale', tone: 'warn', when: fmtDate(iso) };
  return { status: 'Stale', tone: 'loss', when: fmtDate(iso) };
}
