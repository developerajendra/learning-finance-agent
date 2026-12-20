'use client';

import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { portfolioData, type PortfolioSnapshot } from '@/shared/utils/portfolioData';
export type { PortfolioSnapshot } from '@/shared/utils/portfolioData';

export function usePortfolioData() {
  const { data, isLoading, isError } = useQuery<PortfolioSnapshot>({
    queryKey: ['portfolio-snapshot'],
    // Edits in a different tab do not invalidate this tab's query cache.
    refetchOnWindowFocus: 'always',
    queryFn: async () => {
      const response = await fetch('/api/portfolio/snapshot');
      if (!response.ok) throw new Error('Failed to fetch portfolio snapshot');
      return response.json();
    },
  });

  return useMemo(() => portfolioData(data, isLoading, isError), [data, isLoading, isError]);
}
