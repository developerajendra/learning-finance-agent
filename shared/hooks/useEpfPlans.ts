'use client';

import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import type { Plan } from '@/shared/utils/epfPlan';

export const epfPlansUrl = '/api/portfolio/ppf-accounts/plans';

export function useEpfPlans(enabled = true) {
  const { data: session } = useSession();
  const queryKey = ['epf-plans', session?.user?.email] as const;
  const query = useQuery<Record<string, Plan>>({
    queryKey, enabled,
    queryFn: async () => {
      const response = await fetch(epfPlansUrl, { cache: 'no-store' });
      if (!response.ok) throw new Error('Unable to load EPF plans');
      return response.json();
    },
  });
  return { ...query, queryKey };
}
