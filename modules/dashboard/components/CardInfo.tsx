'use client';

import { Info } from 'lucide-react';
import { useId, type ReactNode } from 'react';

export function CardInfo({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <>
    <button type="button" aria-label={label} popoverTarget={id}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-tile hover:text-ink"
      onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const panel = document.getElementById(id);
        if (!panel) return;
        panel.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - 332)) + 'px';
        const above = rect.top > window.innerHeight / 2;
        panel.style.top = above ? 'auto' : rect.bottom + 4 + 'px';
        panel.style.bottom = above ? window.innerHeight - rect.top + 4 + 'px' : 'auto';
      }}>
      <Info size={16} aria-hidden />
    </button>
    <div id={id} popover="auto" aria-label={label}
      className="fixed m-0 max-h-[40dvh] w-80 max-w-[calc(100vw-24px)] space-y-2 overflow-auto rounded-xl border border-divider bg-panel p-4 text-left text-sm font-normal text-ink shadow-lg">
      {children}
    </div>
  </>;
}
