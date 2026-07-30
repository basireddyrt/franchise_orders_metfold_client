'use client';

import React from 'react';
import { useMyobSync } from '@/lib/useMyobSync';
import { useAuthStore } from '@/store/authStore';
import { Loader2 } from 'lucide-react';

// Read-only status for the "Sync All" background job — the button was removed
// (2026-07-23); each page's own "Sync from MYOB" button is the way to refresh a
// mirror. This still follows a full sync already in flight (started via the API
// or before the button was removed) so the page refreshes when it lands, and
// shows when the last full sync completed. Global-manager only, per scope.
export default function SyncAllStatus({ onCompleted }: { onCompleted?: () => void }) {
  const { user } = useAuthStore();
  const { syncing, lastCompletedAt } = useMyobSync({
    basePath: '/admin/myob-sync-all',
    successMessage: (r) => {
      const parts: string[] = [];
      if (r.products) parts.push('products');
      if (r.prices) parts.push('prices');
      if (r.customers) parts.push('customers');
      if (r.discounts) parts.push('discounts');
      return `Full MYOB sync finished (${parts.join(', ') || 'all mirrors'})`;
    },
    onCompleted: onCompleted || (() => {}),
  });

  if ((user as any)?.role !== 'franchise_global_manager') return null;

  if (syncing) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-steel-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Full MYOB sync running…
      </span>
    );
  }

  if (lastCompletedAt) {
    return (
      <span
        className="text-xs text-steel-500"
        title="Products, prices, customers and discounts were all re-synced from MYOB at this time"
      >
        Full sync completed: {new Date(lastCompletedAt).toLocaleString()}
      </span>
    );
  }

  return null;
}
