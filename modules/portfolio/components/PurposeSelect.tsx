import { INVESTMENT_PURPOSES } from '@/shared/schemas/finance';
import type { Investment } from '@/shared/types';

export function PurposeSelect({ value, onChange }: {
  value: Investment['purpose'];
  onChange: (purpose: Investment['purpose']) => void;
}) {
  return (
    <label className="block text-sm font-medium text-neutral-800">
      Purpose
      <select
        className="mt-1 block w-full rounded-md border border-divider bg-[var(--input-bg)] px-3 py-2 font-normal text-ink focus:outline-none focus:ring-2 focus:ring-accent"
        value={value ?? ''}
        onChange={e => onChange(INVESTMENT_PURPOSES.find(p => p === e.target.value) ?? null)}
      >
        <option value="">Unassigned</option>
        {INVESTMENT_PURPOSES.map(p => <option key={p} value={p}>{p}</option>)}
      </select>
    </label>
  );
}
