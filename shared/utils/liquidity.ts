import type { Investment } from '@/shared/types';

/**
 * Liquid vs locked-in classification shared by today's totals and stored snapshots.
 * Retirement and lock-in schemes (PPF, NPS, EPF) are locked whatever their asset-type tag says,
 * and EPF passbook balances always count as locked.
 */
export const LOCKED_INVESTMENT_TYPES = ['ppf', 'nps', 'epf', 'retirement-other'] as const;

export const isLockedInvestment = (inv: Pick<Investment, 'assetType' | 'type'>) =>
  inv.assetType === 'fixed' || (LOCKED_INVESTMENT_TYPES as readonly string[]).includes(inv.type);

/** Snapshots calculated with this classification; older ones may count PPF/NPS/EPF as liquid. */
export const SNAPSHOT_CALC_VERSION = 2;
