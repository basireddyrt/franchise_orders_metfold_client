'use client';

import React, { useEffect, useState } from 'react';
import api from '@/lib/axios';
import Button from '@/components/ui/Button';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import { useMyobSync } from '@/lib/useMyobSync';
import SyncAllStatus from '@/components/admin/SyncAllStatus';
import { RefreshCw, Search, Package, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';

interface MyobProduct {
  _id: string;
  inventoryId: string;
  description: string;
  itemType: 'stock' | 'non-stock';
  itemStatus: string;
  itemClass: string;
  postingClass: string;
  // The MYOB item Price Class (ROOFING, CLADDING, …) — what the branch AR
  // discounts key on, hence the Discount column beside it.
  priceClass: string;
  defaultWarehouse: string;
  baseUOM: string;
  lastCost: number;
  defaultPrice: number;
  currentStdCost: number;
  // Branch only: the discount this item earns at each managed customer tier.
  discountTiers?: Array<{ tier: string; percent: number }>;
}

type ItemTypeFilter = 'all' | 'stock' | 'non-stock';

const PAGE_LIMIT = 50;

export default function AdminMyobSyncProductsPage() {
  const [items, setItems] = useState<MyobProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ItemTypeFilter>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const fetchItems = async (opts?: { page?: number; search?: string; itemType?: ItemTypeFilter }) => {
    setLoading(true);
    try {
      const p = opts?.page ?? page;
      const search = opts?.search ?? searchQuery;
      const itemType = opts?.itemType ?? typeFilter;
      const params = new URLSearchParams({ page: String(p), limit: String(PAGE_LIMIT) });
      if (search.trim()) params.set('search', search.trim());
      if (itemType !== 'all') params.set('itemType', itemType);
      const { data } = await api.get(`/admin/myob-sync-products?${params.toString()}`);
      setItems(data.data?.items || []);
      setLastSyncedAt(data.data?.lastSyncedAt || null);
      setTotal(data.meta?.total || 0);
      setTotalPages(data.meta?.totalPages || 1);
    } catch {
      toast.error('Failed to load synced products');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchItems({ page: 1 }); /* eslint-disable-next-line */ }, []);

  // Debounced search + type filter reset to page 1.
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      fetchItems({ page: 1 });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, typeFilter]);

  const { syncing, startSync } = useMyobSync({
    basePath: '/admin/myob-sync-products',
    successMessage: (r: Record<string, any>) =>
      `Synced ${r.stockItems || 0} stock + ${r.nonStockItems || 0} non-stock items`,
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

  const fmtMoney = (n: number) =>
    (n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const fmtPct = (n: number) => `${Number(n.toFixed(2))}%`;

  // Discounts are branch-only (the AR discount codes live in the branch MYOB
  // company and are keyed on branch price classes), so the column never renders
  // in this franchise-only build.
  const isBranch = false;

  // One cell summarising an item's discount across the managed tiers: a single
  // percentage when every tier agrees, otherwise the span. The exact per-tier
  // breakdown rides along in the tooltip, which keeps the table readable while
  // still answering "what does T7 pay?" on hover.
  const discountCell = (item: MyobProduct) => {
    const tiers = item.discountTiers || [];
    // Summarise over the tiers that actually earn something; the tooltip still
    // lists every tier, so a "—" there means that tier gets no discount.
    const earned = tiers.filter((t) => t.percent > 0).map((t) => t.percent);
    if (!earned.length) return <span className="text-steel-300">—</span>;
    const min = Math.min(...earned);
    const max = Math.max(...earned);
    return (
      <span
        className="text-steel-700"
        title={tiers.map((t) => `${t.tier} ${t.percent > 0 ? fmtPct(t.percent) : '—'}`).join(' · ')}
      >
        {min === max ? fmtPct(min) : `${fmtPct(min)}–${fmtPct(max)}`}
      </span>
    );
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">MYOB Sync Products</h1>
          <p className="text-sm text-steel-500">
            Active Stock &amp; Non-Stock items pulled from the franchise MYOB company (admin reference only)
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
            placeholder="Search inventory ID, description, class…"
            className="w-full rounded-lg border border-steel-200 bg-white py-2.5 pl-9 pr-4 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-steel-200 bg-white p-1">
          {(['all', 'stock', 'non-stock'] as ItemTypeFilter[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={
                'rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ' +
                (typeFilter === t ? 'bg-brand-600 text-white' : 'text-steel-600 hover:bg-steel-50')
              }
            >
              {t === 'all' ? 'All' : t === 'stock' ? 'Stock' : 'Non-Stock'}
            </button>
          ))}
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
            <LogoLoader size="sm" text="Loading products…" />
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl bg-white border border-steel-100 p-8 text-center">
            <Package className="mx-auto h-12 w-12 text-steel-300" />
            <p className="mt-3 text-sm text-steel-500">
              No synced products yet. Click <strong>Sync from MYOB</strong> to pull Active items.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <p className="text-xs text-steel-500">{total.toLocaleString()} items</p>
            </div>
            <div className="mt-2 overflow-x-auto rounded-xl border border-steel-100 bg-white">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-steel-100 bg-steel-50 text-left text-xs uppercase tracking-wide text-steel-500">
                    <th className="px-3 py-2.5 font-semibold">Inventory ID</th>
                    <th className="px-3 py-2.5 font-semibold">Description</th>
                    <th className="px-3 py-2.5 font-semibold">Type</th>
                    <th className="px-3 py-2.5 font-semibold">Class</th>
                    <th className="px-3 py-2.5 font-semibold">Posting Class</th>
                    <th className="px-3 py-2.5 font-semibold">Price Class</th>
                    {isBranch && <th className="px-3 py-2.5 font-semibold">Discount</th>}
                    <th className="px-3 py-2.5 font-semibold">Warehouse</th>
                    <th className="px-3 py-2.5 font-semibold">UOM</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Last Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item._id} className="border-b border-steel-50 last:border-0 hover:bg-steel-50/60">
                      <td className="px-3 py-2 font-medium text-steel-900 whitespace-nowrap">{item.inventoryId}</td>
                      <td className="px-3 py-2 text-steel-700">{item.description}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span
                          className={
                            'inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ' +
                            (item.itemType === 'stock'
                              ? 'bg-brand-50 text-brand-700'
                              : 'bg-steel-100 text-steel-600')
                          }
                        >
                          {item.itemType === 'stock' ? 'Stock' : 'Non-Stock'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.itemClass || '—'}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.postingClass || '—'}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.priceClass || '—'}</td>
                      {isBranch && (
                        <td className="px-3 py-2 whitespace-nowrap">{discountCell(item)}</td>
                      )}
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.defaultWarehouse || '—'}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.baseUOM || '—'}</td>
                      <td className="px-3 py-2 text-steel-600 whitespace-nowrap">{item.itemStatus || '—'}</td>
                      <td className="px-3 py-2 text-right text-steel-700 whitespace-nowrap">{fmtMoney(item.lastCost)}</td>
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
