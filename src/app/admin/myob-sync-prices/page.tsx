'use client';

import React, { useEffect, useState } from 'react';
import api from '@/lib/axios';
import Button from '@/components/ui/Button';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import { useMyobSync } from '@/lib/useMyobSync';
import SyncAllStatus from '@/components/admin/SyncAllStatus';
import { RefreshCw, Search, DollarSign, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';

interface PriceRow {
  _id: string;
  inventoryId: string;
  data: Record<string, any>;
}

const PAGE_LIMIT = 50;

// MYOB returns booleans/dates/numbers — render them readably.
function fmtCell(v: any): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  const s = String(v);
  // ISO date → local date
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d.getTime())) return d.toLocaleDateString();
  }
  return s;
}

const NUMERIC_COLS = new Set(['Price', 'UnitPrice', 'SalesPrice', 'CuryUnitPrice']);

export default function AdminMyobSyncPricesPage() {
  const [items, setItems] = useState<PriceRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchRows = async (opts?: { page?: number; search?: string }) => {
    setLoading(true);
    try {
      const p = opts?.page ?? page;
      const search = opts?.search ?? searchQuery;
      const params = new URLSearchParams({ page: String(p), limit: String(PAGE_LIMIT) });
      if (search.trim()) params.set('search', search.trim());
      const { data } = await api.get(`/admin/myob-sync-prices?${params.toString()}`);
      setItems(data.data?.items || []);
      setColumns(data.data?.columns || []);
      setLastSyncedAt(data.data?.lastSyncedAt || null);
      setTotal(data.meta?.total || 0);
      setTotalPages(data.meta?.totalPages || 1);
    } catch {
      toast.error('Failed to load sales prices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchRows({ page: 1 }); /* eslint-disable-next-line */ }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      fetchRows({ page: 1 });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const { syncing, startSync } = useMyobSync({
    basePath: '/admin/myob-sync-prices',
    successMessage: (r: Record<string, any>) => `Synced ${r.rows || 0} sales price rows`,
    onCompleted: () => {
      setPage(1);
      fetchRows({ page: 1 });
    },
  });

  const goToPage = (p: number) => {
    const next = Math.min(Math.max(1, p), totalPages);
    setPage(next);
    fetchRows({ page: next });
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">MYOB Sync Prices</h1>
          <p className="text-sm text-steel-500">
            Sales Prices pulled from the franchise MYOB company (Receivables → Sales Prices) — admin reference only
          </p>
        </div>
        <div className="flex items-center gap-2">
          <SyncAllStatus onCompleted={() => { setPage(1); fetchRows({ page: 1 }); }} />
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

      {/* Search */}
      <div className="mt-4 relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search inventory ID…"
          className="w-full rounded-lg border border-steel-200 bg-white py-2.5 pl-9 pr-4 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
      </div>

      {lastSyncedAt && (
        <p className="mt-2 text-xs text-steel-500">Last synced: {new Date(lastSyncedAt).toLocaleString()}</p>
      )}

      <div className="mt-4">
        {loading ? (
          <div className="py-12 text-center">
            <LogoLoader size="sm" text="Loading sales prices…" />
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl bg-white border border-steel-100 p-8 text-center">
            <DollarSign className="mx-auto h-12 w-12 text-steel-300" />
            <p className="mt-3 text-sm text-steel-500">
              No sales prices synced yet. Click <strong>Sync from MYOB</strong> to pull them.
            </p>
          </div>
        ) : (
          <>
            <p className="text-xs text-steel-500">{total.toLocaleString()} rows</p>
            <div className="mt-2 overflow-x-auto rounded-xl border border-steel-100 bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-steel-100 bg-steel-50 text-left text-xs uppercase tracking-wide text-steel-500">
                    {columns.map((col) => (
                      <th
                        key={col}
                        className={
                          'px-3 py-2.5 font-semibold whitespace-nowrap ' +
                          (NUMERIC_COLS.has(col) ? 'text-right' : '')
                        }
                      >
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item._id} className="border-b border-steel-50 last:border-0 hover:bg-steel-50/60">
                      {columns.map((col) => (
                        <td
                          key={col}
                          className={
                            'px-3 py-2 whitespace-nowrap ' +
                            (col === 'InventoryID'
                              ? 'font-medium text-steel-900'
                              : NUMERIC_COLS.has(col)
                              ? 'text-right text-steel-700'
                              : 'text-steel-600')
                          }
                        >
                          {fmtCell(item.data?.[col])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-3 flex items-center justify-between">
                <p className="text-xs text-steel-500">Page {page} of {totalPages}</p>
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
