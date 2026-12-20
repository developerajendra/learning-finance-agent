import type { Investment } from '@/shared/types';
import { RETIREMENT_INVESTMENT_TYPES } from '@/shared/schemas/finance';

/** Retirement accounts stay fixed. A PPF follows its asset tag, defaulting to fixed for untagged legacy records. */
export const isLockedInvestment = (inv: Pick<Investment, 'assetType' | 'type'>) =>
  inv.assetType === 'fixed' ||
  (inv.type === 'ppf' && inv.assetType !== 'liquid') ||
  (RETIREMENT_INVESTMENT_TYPES as readonly string[]).includes(inv.type);

/** Version 2 forced PPF into fixed assets. Version 3 respects its recorded classification. */
export const SNAPSHOT_CALC_VERSION = 3;
