'use client';

import React, { useEffect, useState } from 'react';
import api from '@/lib/axios';
import Button from '@/components/ui/Button';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import { useMyobSync } from '@/lib/useMyobSync';
import SyncAllStatus from '@/components/admin/SyncAllStatus';
import { RefreshCw, Search, Users, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';

interface MyobCustomer {
  _id: string;
  customerName: string;
  businessAccount: string;
  priceClass: string;
  contactCount: number;
}

const PAGE_LIMIT = 50;

export default function AdminMyobSyncCustomersPage() {
  const [items, setItems] = useState<MyobCustomer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchItems = async (opts?: { page?: number; search?: string }) => {
    setLoading(true);
    try {
      const p = opts?.page ?? page;
      const search = opts?.search ?? searchQuery;
      const params = new URLSearchParams({ page: String(p), limit: String(PAGE_LIMIT) });
      if (search.trim()) params.set('search', search.trim());
      const { data } = await api.get(`/admin/myob-sync-customers?${params.toString()}`);
      setItems(data.data?.items || []);
      setLastSyncedAt(data.data?.lastSyncedAt || null);
      setTotal(data.meta?.total || 0);
      setTotalPages(data.meta?.totalPages || 1);
    } catch {
      toast.error('Failed to load synced customers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchItems({ page: 1 }); /* eslint-disable-next-line */ }, []);

  // Debounced search resets to page 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      fetchItems({ page: 1 });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  // The sweep runs in the background on the API (202 + poll) because the branch
  // company's ~360 customers / ~8.5k contacts take minutes — longer than the
  // proxy will hold the POST open. Polling also means the sync survives leaving
  // this page.
  const { syncing, startSync } = useMyobSync({
    basePath: '/admin/myob-sync-customers',
    successMessage: (r: Record<string, any>) =>
      `Synced ${r.customers || 0} customers + ${r.contacts || 0} contacts`,
    onCompleted: () => {
      setPage(1);
      fetchItems({ page: 1 });
    },
  });

  const goToPage = (p: number) => {
    const next = Math.min(Math.max(1, p), totalPages);
    setPage(next);
    fetchItems({ page: next });
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">MYOB Sync Customers</h1>
          <p className="text-sm text-steel-500">
            Active customers &amp; contacts pulled from the franchise MYOB company (admin reference only)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SyncAllStatus onCompleted={() => { setPage(1); fetchItems({ page: 1 }); }} />
          <Button
            size="sm"
            onClick={startSync}
            leftIcon={syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            disabled={syncing}
          >
            {syncing ? 'Syncing…' : 'Sync from MYOB'}
          </Button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search customer name or business account…"
            className="w-full rounded-lg border border-steel-200 bg-white py-2.5 pl-9 pr-4 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </div>
      </div>

      {lastSyncedAt && (
        <p className="mt-2 text-xs text-steel-500">
          Last synced: {new Date(lastSyncedAt).toLocaleString()}
        </p>
      )}

      {/* Table */}
      <div className="mt-4">
        {loading ? (
          <div className="py-12 text-center">
            <LogoLoader size="sm" text="Loading customers…" />
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl bg-white border border-steel-100 p-8 text-center">
            <Users className="mx-auto h-12 w-12 text-steel-300" />
            <p className="mt-3 text-sm text-steel-500">
              No synced customers yet. Click <strong>Sync from MYOB</strong> to pull active customers.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <p className="text-xs text-steel-500">{total.toLocaleString()} customers</p>
            </div>
            <div className="mt-2 overflow-x-auto rounded-xl border border-steel-100 bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-steel-100 bg-steel-50 text-left text-xs uppercase tracking-wide text-steel-500">
                    <th className="px-3 py-2.5 font-semibold">Customer Name</th>
                    <th className="px-3 py-2.5 font-semibold">Business Account</th>
                    <th className="px-3 py-2.5 font-semibold">Price Class</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Contacts</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item._id} className="border-b border-steel-50 last:border-0 hover:bg-steel-50/60">
                      <td className="px-3 py-2 font-medium text-steel-900">{item.customerName}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.businessAccount || '—'}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.priceClass || '—'}</td>
                      <td className="px-3 py-2 text-right text-steel-700 whitespace-nowrap">
                        {(item.contactCount || 0).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="mt-3 flex items-center justify-between">
                <p className="text-xs text-steel-500">
                  Page {page} of {totalPages}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(page - 1)}
                    disabled={page <= 1}
                    leftIcon={<ChevronLeft className="h-4 w-4" />}
                  >
                    Prev
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => goToPage(page + 1)}
                    disabled={page >= totalPages}
                    rightIcon={<ChevronRight className="h-4 w-4" />}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
