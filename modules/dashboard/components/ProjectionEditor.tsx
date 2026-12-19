'use client';

import { useState } from 'react';
import { defaults, rateKeys, rateLabels, fundType, type Preferences, type Scenario, type FundType } from '@/shared/schemas/projections';
import type { Exposure } from '@/shared/utils/projectionHoldings';
import { convertFromINR, convertToINR } from '@/shared/utils/currency';
import { useMoney } from '@/shared/hooks/useMoney';

function Numeric({ label, value, change, min = -100, max = 100, placeholder }: {
  label: string; value?: number; change: (value: number | undefined) => void;
  min?: number; max?: number; placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return <label className="block text-[13px]">{label}
    <input className="mt-1 block w-full rounded-xl border border-divider bg-panel px-3 py-2 text-sm tabular-nums invalid:border-loss"
      type="number" step="any" min={min} max={max} required={!placeholder} placeholder={placeholder}
      value={draft ?? value ?? ''} onBlur={() => setDraft(null)}
      onChange={e => {
        setDraft(e.target.value);
        if (e.target.validity.valid) change(e.target.value === '' ? undefined : e.target.valueAsNumber);
      }} />
  </label>;
}

type Props = {
  prefs: Preferences;
  scenario: Scenario;
  exposures: Exposure[];
  update: (next: Preferences) => void;
  save: () => void;
  discard: () => void;
  dirty: boolean;
  saving: boolean;
  notice: string;
};

export function ProjectionEditor({ prefs, scenario, exposures, update, save, discard, dirty, saving, notice }: Props) {
  const { currency, hidden } = useMoney();
  const rates = prefs.rates[scenario];
  const funds = Array.from(new Map(exposures.filter(e => e.fundId).map(e => [e.fundId!, e])).entries());
  const investments = exposures.flatMap(e => e.investment ? [e.investment] : []);
  const patch = (changes: Partial<Preferences>) => update({ ...prefs, ...changes });
  return (
    <details className="mt-3 border-t border-divider pt-3">
      <summary className="cursor-pointer text-[13px] font-semibold">Adjust assumptions
        <span className="ml-2 font-normal text-muted">{dirty ? 'Unsaved changes' : notice}</span>
      </summary>
      <form className="mt-4" onSubmit={e => { e.preventDefault(); save(); }}>
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          <div>
            <h3 className="text-sm font-semibold">{scenario} · annual growth (%)</h3>
            <div key={scenario} className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {rateKeys.map(key => <Numeric key={key} label={rateLabels[key]} value={rates[key]}
                change={value => patch({ rates: { ...prefs.rates, [scenario]: { ...rates, [key]: value! } } })} />)}
            </div>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Shared across scenarios</h3>
            <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {hidden ? <span>Monthly savings · ••••</span> :
                <Numeric key={currency} label={`Monthly savings (${currency})`} min={0} max={convertFromINR(1e10, currency)}
                  value={Number(convertFromINR(prefs.monthlySavings, currency).toFixed(2))}
                  change={value => patch({ monthlySavings: convertToINR(value!, currency) })} />}
              <Numeric label="Annual savings increase (%)" value={prefs.stepUp} change={value => patch({ stepUp: value! })} />
              <Numeric label="Inflation (%)" min={0} value={prefs.inflation} change={value => patch({ inflation: value! })} />
              <Numeric label="FD renewal rate (%)" min={0} value={prefs.renewalRate} change={value => patch({ renewalRate: value! })} />
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={prefs.renew} onChange={e => patch({ renew: e.target.checked })} />
              Reinvest future FD maturities at the renewal rate
            </label>
          </div>
          {funds.length > 0 && <details>
            <summary className="cursor-pointer text-sm font-medium">Fund classifications ({funds.length})</summary>
            <p className="my-2 text-xs text-muted">Review estimated categories. Unclassified funds use the Other rate.</p>
            {funds.map(([id, row]) => <label key={id} className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2 text-xs">
              {row.name}
              <select className="rounded-lg border border-divider bg-panel p-1.5" value={prefs.fundTypes[id] ?? ''}
                onChange={e => {
                  const fundTypes = { ...prefs.fundTypes };
                  if (e.target.value) fundTypes[id] = e.target.value as FundType;
                  else delete fundTypes[id];
                  patch({ fundTypes });
                }}>
                <option value="">Auto · {rateLabels[row.type]}</option>
                {fundType.options.map(k => <option key={k} value={k}>{rateLabels[k]}</option>)}
              </select>
            </label>)}
          </details>}
          {investments.length > 0 && <details>
            <summary className="cursor-pointer text-sm font-medium">Individual growth overrides (%)</summary>
            <p className="my-2 text-xs text-muted">Leave blank to use the recorded formula, recorded rate or category assumption, in that order. An override applies across all scenarios.</p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {investments.map(i => <Numeric key={i.id} label={i.name} value={prefs.overrides[i.id]}
                placeholder={i.ruleFormula ? 'Recorded formula' : i.interestRate != null ? `${i.interestRate}% recorded` : 'Category rate'}
                change={value => {
                  const overrides = { ...prefs.overrides };
                  if (value == null) delete overrides[i.id];
                  else overrides[i.id] = value;
                  patch({ overrides });
                }} />)}
            </div>
          </details>}
          <p className="text-xs leading-relaxed text-muted">Savings enter liquid cash at month-end after expenses and EMIs. Exclude payroll EPF from savings. Passbooks use employer plans. The EPF rate here applies to manual accounts. Savings increase each year. Loans follow the recorded EMI and rate. FDs follow recorded terms until maturity, then earn the savings rate unless renewed. Dated receivables already include agreed interest. No taxes or new purchases are assumed.</p>
          <div className="flex flex-wrap items-center gap-4 text-[13px]">
            <button type="submit" disabled={!dirty} className="rounded-lg bg-accent-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save assumptions'}</button>
            <button type="button" disabled={!dirty} onClick={discard} className="text-accent-700 disabled:text-muted">Discard changes</button>
            <button type="button" className="text-accent-700" onClick={() => update(defaults)}>Restore all defaults</button>
            <span role="status">{notice}</span>
          </div>
        </fieldset>
      </form>
    </details>
  );
}
