"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Transaction, FinancialSummary } from "@/shared/types";

export function useFinancialData() {
  const { data: transactions = [], isLoading: isLoadingTransactions, isError: transactionsError } = useQuery<Transaction[]>({
    queryKey: ["transactions"],
    queryFn: async () => {
      const response = await fetch("/api/transactions");
      if (!response.ok) throw new Error("Failed to fetch transactions");
      return response.json();
    },
  });

  const { data: summary, isLoading: isLoadingSummary } = useQuery<FinancialSummary>({
    queryKey: ["financial-summary"],
    queryFn: async () => {
      const response = await fetch("/api/financial-summary");
      if (!response.ok) throw new Error("Failed to fetch summary");
      return response.json();
    },
  });

  const categories = useMemo(
    () => Array.from(new Set(transactions.map((t) => t.category))),
    [transactions]
  );

  return {
    transactions,
    transactionsError,
    summary: summary || {
      totalIncome: 0,
      totalExpenses: 0,
      netBalance: 0,
      categoryBreakdown: {},
    },
    categories,
    isLoading: isLoadingTransactions || isLoadingSummary,
  };
}
