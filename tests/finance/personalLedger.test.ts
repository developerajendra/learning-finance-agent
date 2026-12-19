import { describe, expect, it } from 'vitest';
import type { BankBalance } from '@/shared/types';
import { personalLedgerOutstanding, receivableExpected } from '@/shared/utils/receivables';

const entry = (over: Partial<BankBalance>): BankBalance => ({
  id: 'bb-1',
  bankName: 'Person',
  accountType: 'other',
  balance: 10_000,
  currency: 'INR',
  lastUpdated: '2026-01-01',
  status: 'active',
  isPublished: true,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  ...over,
});

describe('personal ledger outstanding amounts', () => {
  it('subtracts a partial receipt from a receivable', () => {
    const balance = entry({ tags: ['receivable'], settledAmount: 2_000 });
    expect(personalLedgerOutstanding(balance)).toBe(8_000);
    expect(receivableExpected(balance).total).toBe(8_000);
  });

  it('never returns a negative outstanding amount', () => {
    expect(personalLedgerOutstanding(entry({ settledAmount: 12_000 }))).toBe(0);
  });
});
