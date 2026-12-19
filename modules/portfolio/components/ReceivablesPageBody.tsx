'use client';

import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, PageHeader } from '@/shared/components/ui';
import { PortfolioGrid } from './PortfolioGrid';
import { ReceivablesSummary } from './ReceivablesSummary';

/** Personal Ledger page: header, summary and charts, and the ledger table. */
export function ReceivablesPageBody() {
  const [addRequest, setAddRequest] = useState(0);
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Portfolio', href: '/portfolio' }, { label: 'Personal Ledger' }]}
        title="Personal Ledger"
        meta="Track money owed to you and money you owe"
        actions={<Button icon={Plus} onClick={() => setAddRequest((n) => n + 1)}>Add entry</Button>}
      />
      <ReceivablesSummary />
      <PortfolioGrid lockedTab="receivables" addRequest={addRequest} />
    </>
  );
}
