'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { UserRound, ChevronDown, Check, Search, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';
import { useCustomerStore, type SelectedCustomer } from '@/store/customerStore';
import { useCartStore } from '@/store/cartStore';
import { cn } from '@/lib/utils';
import LogoLoader from '@/components/ui/LogoLoader';

interface CustomerRow {
  _id: string;
  customerName: string;
  businessAccount: string;
  priceClass?: string;
}

// Header customer picker. The selection drives storefront pricing by that
// customer's MYOB price class (persisted via customerStore → X-Price-Class
// header), so a change re-prices the cart and reloads to refresh every displayed
// price.
export default function CustomerSelector() {
  const { customer, setCustomer, clear } = useCustomerStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!containerRef.current) return;
      if (!containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Fetch the active scope's cached customer list. axios attaches the scope
  // headers, so the server returns branch or franchise rows accordingly.
  const fetchCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/imported-customers');
      setCustomers(res.data?.data || []);
    } catch {
      setCustomers([]);
    } finally {
      setLoading(false);
      setLoaded(true);
    }
  }, []);

  // Lazy-load the customer list the first time the dropdown opens.
  useEffect(() => {
    if (!open || loaded) return;
    fetchCustomers();
  }, [open, loaded, fetchCustomers]);

  // Pull the latest customers+contacts from MYOB into this scope's cache, then
  // re-fetch. The storefront list is a cache refreshed only on demand, so newly
  // created MYOB customers won't appear until someone syncs — this is that
  // button, right where the customer is chosen (branch and franchise alike).
  const sync = async () => {
    if (syncing) return;
    setSyncing(true);
    const tid = toast.loading('Syncing customers from MYOB…');
    try {
      const { data } = await api.post('/imported-customers/sync');
      await fetchCustomers();
      toast.success(`Synced ${data?.data?.customers ?? 0} customers`, { id: tid });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Sync failed — please try again', { id: tid });
    } finally {
      setSyncing(false);
    }
  };

  // Persist the selection, re-price the cart to the new customer, then hard
  // reload. Re-pricing runs in BOTH scopes now: franchise moves to the new price
  // class, branch moves to the new customer's Base-minus-discount. Must AWAIT the
  // backend push before the reload, else loadFromBackend restores the previous
  // customer's cart prices (reprice→reload persist race). The reload also matters
  // because checkout binds the header customer once per mount, so a soft change
  // while sitting on /checkout would not rebind the Customer/Contact fields.
  const apply = async (next: SelectedCustomer | null) => {
    setOpen(false);
    setApplying(true);
    if (next) setCustomer(next);
    else clear();
    try {
      await useCartStore.getState().repriceAll();
    } catch {
      /* ignore — reload still refreshes displayed prices */
    }
    window.setTimeout(() => window.location.reload(), 50);
  };

  // Default the header to CASH SALE instead of leaving it unset. An unset
  // customer prices everything off Base with no tier and no discount, which is
  // never the number staff want to see first. Each scope has its OWN cash-sale
  // account (branch C0016 / T5, franchise MC00002 / T05), so it is matched BY
  // NAME against the scope's own cached list rather than hardcoded — a hardcoded
  // code (or price class) would silently price the wrong company.
  //
  // Runs at most once per browser: apply() persists the selection, so after the
  // reload this effect sees a customer and no-ops. If the scope's list has no
  // cash-sale row (never synced), it leaves the header unset rather than guess.
  const defaultedRef = useRef(false);
  useEffect(() => {
    if (customer || defaultedRef.current) return;
    defaultedRef.current = true;
    (async () => {
      try {
        const res = await api.get('/imported-customers');
        const rows: CustomerRow[] = res.data?.data || [];
        const cash = rows.find((c) => /^\s*cash\s*sale\s*$/i.test(c.customerName || ''));
        if (!cash) return;
        await apply({
          businessAccount: cash.businessAccount,
          name: cash.customerName,
          priceClass: cash.priceClass || '',
        });
      } catch {
        /* leave unset — the picker still works */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer]);

  const q = search.trim().toLowerCase();
  const filtered = q
    ? customers.filter(
        (c) =>
          c.customerName.toLowerCase().includes(q) ||
          (c.businessAccount || '').toLowerCase().includes(q) ||
          (c.priceClass || '').toLowerCase().includes(q)
      )
    : customers;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="hidden sm:inline-flex items-center gap-2 rounded-xl border border-brand-500 bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 shadow-sm animate-blink hover:bg-brand-100 hover:animate-none"
      >
        <UserRound className="h-4 w-4 shrink-0" />
        <span className="whitespace-nowrap">{customer ? customer.name : 'Select customer'}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>

      {applying && (
        <LogoLoader fullPage text="Applying customer pricing..." />
      )}

      {open && (
        <div className="absolute right-0 top-full mt-1 z-50 w-[300px] rounded-xl bg-white py-2 shadow-xl border border-steel-100 animate-fade-in-up">
          {/* Header row: label + Sync. Newly-created MYOB customers only appear
              after a sync (the list is a cache), so keep the button here where
              the customer is picked. */}
          <div className="flex items-center justify-between px-3 pb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-steel-400">Customer</span>
            <button
              type="button"
              onClick={sync}
              disabled={syncing}
              title="Sync customers from MYOB"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} />
              {syncing ? 'Syncing…' : 'Sync'}
            </button>
          </div>
          {/* Search */}
          <div className="px-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customer…"
                className="w-full rounded-lg border border-steel-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </div>
          </div>

          {/* No "No customer" row: the header always carries a customer now
              (CASH SALE by default), so an explicit un-select would only ever
              produce undiscounted Base prices nobody quotes from. */}
          <div className="max-h-[320px] overflow-y-auto">
            {loading ? (
              <div className="px-4 py-6 text-center text-sm text-steel-400">Loading…</div>
            ) : filtered.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-steel-400">No customers found</div>
            ) : (
              filtered.map((c) => {
                const isActive = customer?.businessAccount === c.businessAccount;
                return (
                  <button
                    key={c._id || c.businessAccount}
                    type="button"
                    onClick={() =>
                      apply({
                        businessAccount: c.businessAccount,
                        name: c.customerName,
                        priceClass: c.priceClass || '',
                      })
                    }
                    className={cn(
                      'flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-steel-50',
                      isActive ? 'text-brand-600 font-semibold' : 'text-steel-700'
                    )}
                  >
                    <div className="min-w-0 text-left">
                      <div className="truncate">{c.customerName}</div>
                      <div className="text-[11px] text-steel-400">
                        {c.businessAccount}
                        {/* Shown in BOTH scopes: the tier drives franchise pricing
                            outright, and in branch it selects roof-sheet tier
                            prices — so a customer with no price class silently
                            prices everything off Base, which staff need to see. */}
                        {c.priceClass ? ` · ${c.priceClass}` : ' · no price class'}
                      </div>
                    </div>
                    {isActive && <Check className="h-4 w-4 ml-auto shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
