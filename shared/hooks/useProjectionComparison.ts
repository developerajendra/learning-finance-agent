'use client';

import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { monthKey } from '@/shared/utils/epfPlan';
import { comparisonRows, type Tracking } from '@/shared/utils/projectionTracking';
import type { NwView } from '@/shared/utils/netWorthHistory';

export type Comparison = {
  inflation: number;
  disabled?: boolean;
  scope: NwView | 'epf';
  actual: { key: string; amount: number } | null;
  estimates?: Record<string, number>;
  history?: Record<string, number>;
  forecast: () => number[];
};


export function useProjectionComparison({ scope, actual, history, estimates, forecast, disabled, inflation }: Comparison, months: number) {
  const { data: session } = useSession();
  const start = monthKey();
  const { data, isError, refetch } = useQuery<Tracking>({
    queryKey: ['projection-tracking', session?.user?.email, scope, start, actual?.key, actual?.amount],
    enabled: !disabled,
    staleTime: 60000,
    queryFn: async () => {
      async function sync(expected?: number[]): Promise<Tracking | null> {
        const res = await fetch('/api/portfolio/projection-tracking', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope, start, actual, expected }),
        });
        if (!res.ok) throw new Error('Comparison unavailable');
        return res.json();
      }
      const saved = await sync() ?? await sync(forecast());
      if (!saved) throw new Error('Forecast unavailable');
      return saved;
    },
  });
  const past = data ? comparisonRows({ ...data, actuals: { ...data.actuals, ...history, ...(actual ? { [actual.key]: actual.amount } : {}) } }, start, months, inflation, estimates) : [];
  return { past, isError, refetch };
}
