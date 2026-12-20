'use client';

import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Panel } from '@/shared/components/ui';
import { useMoney, fmtDate } from '@/shared/hooks/useMoney';
import type { Loan } from '@/shared/types';

const field = 'mt-1 block w-full rounded-lg border border-divider bg-transparent px-3 py-2 text-sm';
const modes = { payment: 'Part-payment', terms: 'Revise rate or EMI', balance: 'Confirm balance' };

export function LoanAdjustment({ loan }: { loan: Loan }) {
  const { M, hidden } = useMoney();
  const client = useQueryClient();
  const [mode, select] = useState<keyof typeof modes>('payment');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, report] = useState('');
  const [open, toggle] = useState(false);
  const preview = mode === 'payment' ? loan.outstandingAmount - Number(amount) : mode === 'balance' && amount ? Number(amount) : loan.outstandingAmount;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const fields = mode === 'payment' ? { prepayment: Number(amount) }
      : mode === 'balance' ? { outstandingAmount: Number(amount) }
      : { interestRate: Number(form.get('rate')), emiAmount: Number(form.get('emi')) };
    setBusy(true);
    report('');
    try {
      const res = await fetch('/api/portfolio/loans/' + encodeURIComponent(loan.id), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, expectedBalance: loan.outstandingAmount, expectedUpdatedAt: loan.updatedAt, note: form.get('note') }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Could not save this change.');
      await Promise.all(['portfolio-snapshot', 'loans', 'loan-analytics-snapshots'].map(key =>
        client.invalidateQueries({ queryKey: [key] })));
      toggle(false);
      setAmount('');
    } catch (e) { report(e instanceof Error ? e.message : 'Could not save this change.'); }
    finally { setBusy(false); }
  }
  return <Panel className="mb-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="font-semibold">Balance and payment changes · {loan.name}</h3>
      <Button variant="secondary" onClick={() => { toggle(!open); report(''); }} disabled={busy || hidden}>
        {open ? 'Cancel' : 'Record change'}
      </Button>
    </div>
    {hidden && <p className="text-xs text-muted">Show balances to record a change.</p>}
    {open && !hidden && <form onSubmit={save} className="mt-4 space-y-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-3">
        <label>Change<select className={field} value={mode} onChange={e => { select(e.target.value as keyof typeof modes); setAmount(''); report(''); }}>
          {Object.entries(modes).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select></label>
        {mode === 'terms' ? <>
          <label>Annual rate (%)<input className={field} name="rate" type="number" min="0" max="100" step="any" defaultValue={loan.interestRate} required /></label>
          <label>Monthly EMI (₹)<input className={field} name="emi" type="number" min="0.01" step="0.01" defaultValue={loan.emiAmount} required /></label>
        </> : <label>{mode === 'payment' ? 'Extra principal paid (₹)' : 'Current outstanding (₹)'}
          <input className={field} type="number" min={mode === 'payment' ? 0.01 : 0} max={mode === 'payment' ? loan.outstandingAmount : undefined}
            step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
        </label>}
      </div>
      <label className="block">Note (optional)<input name="note" maxLength={300} className={field} /></label>
      <p>Outstanding after change <strong>{M(preview, 2)}</strong>{preview === 0 && ' · This closes the loan.'}</p>
      <p className="text-xs text-muted">Effective today. Earlier lender statements stay unchanged. Use Confirm balance if a payment is already reflected. This updates the loan only. Keep the paying bank balance up to date separately.</p>
      {error && <p role="alert" className="text-loss">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save change'}</Button>
    </form>}
    {loan.changes?.slice().reverse().map(change => <div key={change.recordedAt} className="mt-3 border-t border-divider pt-3 text-sm">
      <span className="text-muted">{fmtDate(change.recordedAt)} · </span>
      {change.prepayment ? `Part-payment ${M(change.prepayment)} · ` : ''}
      {change.previousBalance !== change.outstandingAmount && <>{M(change.previousBalance)} → </>}
      {M(change.outstandingAmount)} outstanding · {change.interestRate}% · EMI {M(change.emiAmount)}
      {change.note && !hidden && <p className="text-xs text-muted">{change.note}</p>}
    </div>)}
  </Panel>;
}
