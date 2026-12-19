'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { defaults, preferencesSchema, type Preferences } from '@/shared/schemas/projections';

const path = '/api/settings/projections';
export function useProjectionSettings() {
  const { data: session } = useSession();
  const client = useQueryClient();
  const account = session?.user?.email;
  const key = ['projection-settings', account] as const;
  const saved = useQuery({
    queryKey: key, retry: 1,
    queryFn: async () => {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) throw new Error('Settings unavailable');
      return preferencesSchema.parse(await res.json());
    },
  });
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const prefs = draft ?? saved.data ?? defaults;
  function update(next: Preferences | null) {
    setNotice('');
    setDraft(next);
  }
  async function save() {
    if (saving || !draft) return;
    setSaving(true);
    try {
      const res = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) });
      if (!res.ok) throw new Error();
      const result = preferencesSchema.parse(await res.json());
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, result);
      setDraft(null);
      setNotice('Saved to your account');
    } catch {
      setNotice('Could not save. Your edits are still here. Try again.');
    } finally {
      setSaving(false);
    }
  }
  return { prefs, loading: saved.isLoading,
    error: saved.isError, retry: saved.refetch, saving, save, update, dirty: !!draft, notice, discard: () => update(null) };
}
