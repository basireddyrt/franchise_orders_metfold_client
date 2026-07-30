'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Button from '@/components/ui/Button';
import { CheckCircle, ArrowRight, Package, FileDown, Loader2, AlertTriangle } from 'lucide-react';
import LogoLoader from '@/components/ui/LogoLoader';
import api from '@/lib/axios';
import { buildOrderPdf, orderIsFlashingOnly, type FetchedOrder } from '@/lib/orderPdf';

export default function CheckoutSuccessPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-[60vh]"><LogoLoader size="lg" text="Loading..." /></div>}>
      <CheckoutSuccessContent />
    </Suspense>
  );
}

function CheckoutSuccessContent() {
  const searchParams = useSearchParams();
  const orderNumber = searchParams.get('order');
  const [order, setOrder] = useState<FetchedOrder | null>(null);
  const [downloading, setDownloading] = useState(false);
  // Whether the background MYOB sync is still running for this order. Starts
  // true so we don't flash a failed/pending state before the first poll lands.
  const [syncing, setSyncing] = useState(true);

  useEffect(() => {
    if (!orderNumber) return;
    let attempts = 0;
    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const { data } = await api.get(`/orders/${orderNumber}`);
        if (data?.data) setOrder(data.data as FetchedOrder);
        const nbr = data?.data?.myobOrderNbr;
        if (nbr) { setSyncing(false); return; }
        // Stop on any terminal MYOB sync status — no point polling once the backend gave up.
        const status = data?.data?.myobSyncStatus;
        if (status === 'failed' || status === 'skipped' || status === 'synced') { setSyncing(false); return; }
      } catch { /* ignore */ }
      attempts++;
      // Poll every 2s for up to ~2 minutes (60 attempts × 2s). A tighter
      // interval means the number shows within ~2s of MYOB assigning it.
      if (attempts < 60) setTimeout(poll, 2000);
      else setSyncing(false);
    };
    poll();
    return () => { stopped = true; };
  }, [orderNumber]);

  const myobOrderNbr = order?.myobOrderNbr || '';
  const poNumber = order?.poNumber || '';
  const isQuote = !!order?.isQuoteRequest;
  const docName = isQuote ? 'Quote' : 'Sales Order';
  // The backend confirmed it gave up (failed/skipped).
  const syncFailed = !myobOrderNbr && (order?.myobSyncStatus === 'failed' || order?.myobSyncStatus === 'skipped');
  // We stopped polling without a number and the backend hasn't reported a
  // terminal status yet — the sync (e.g. a slow retry) is likely still running
  // server-side.
  const syncPending = !syncing && !myobOrderNbr && !syncFailed;

  // Show the MYOB SO/Quote number once synced, falling back to PO or internal
  // order number. Label it as a Quote number when the order is a quote request.
  const displayNumber = myobOrderNbr || poNumber || orderNumber;
  const displayLabel = myobOrderNbr
    ? `MYOB ${docName} Number`
    : (poNumber ? 'PO Number' : 'Order Number');

  const flashingOnly = order ? orderIsFlashingOnly(order) : false;

  // Download the work-order PDF (no prices) stamped with the SO number. For
  // flashing-only orders this is the barcode/label format.
  const downloadSoPdf = async () => {
    if (!order || !myobOrderNbr) return;
    setDownloading(true);
    try {
      const doc = await buildOrderPdf(order, { jid: myobOrderNbr, showPrices: false });
      // Flashing labels download as just the SO number; other orders keep the
      // work-order suffix.
      doc.save(flashingOnly ? `${myobOrderNbr}.pdf` : `${myobOrderNbr}_work_order.pdf`);
    } catch {
      /* swallow — button stays available for a retry */
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="container-main py-16 text-center">
      <CheckCircle className="mx-auto h-16 w-16 text-green-500" />

      <h1 className="mt-6 text-3xl font-bold text-steel-900">Order Confirmed!</h1>

      <p className="mt-3 text-lg text-steel-600">
        Thank you for your order. We&apos;ve received your order and will begin processing it shortly.
      </p>

      {displayNumber && (
        <div className="mt-6 inline-block rounded-lg bg-steel-50 px-6 py-3 border border-steel-100">
          <p className="text-sm text-steel-500">{displayLabel}</p>
          <p className="text-xl font-bold text-steel-900">{displayNumber}</p>
        </div>
      )}

      {/* MYOB sync status: surfaces a clear failed / still-processing state.
          The in-progress and success states are intentionally silent. */}
      <div className="mt-4">
        {syncing || myobOrderNbr ? null : syncFailed ? (
          <div className="inline-flex items-center gap-2 rounded-full bg-red-50 px-4 py-2 text-sm font-medium text-red-700 border border-red-100">
            <AlertTriangle className="h-4 w-4" />
            {docName} couldn&apos;t be created in MYOB yet — our team has been notified and will finish it shortly.
          </div>
        ) : syncPending ? (
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-50 px-4 py-2 text-sm font-medium text-amber-700 border border-amber-100">
            <AlertTriangle className="h-4 w-4" />
            Your {docName} is still being created in MYOB — the number will appear in My Orders shortly.
          </div>
        ) : null}
      </div>

      {/* Download the SO-stamped PDF (no prices) once the MYOB sync produces the
          SO number. Available for every order; flashing-only orders get the
          barcode/label format. */}
      <div className="mt-6 flex flex-col items-center gap-2">
        {myobOrderNbr ? (
          <Button
            onClick={downloadSoPdf}
            disabled={downloading}
            leftIcon={downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
          >
            {downloading
              ? 'Preparing…'
              : `Download ${flashingOnly ? 'Flashing Labels' : 'Work Order'} (${isQuote ? 'Quote' : 'SO'} ${myobOrderNbr})`}
          </Button>
        ) : syncing ? (
          <div className="inline-flex items-center gap-2 text-sm text-steel-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            The download unlocks as soon as the {docName} number is ready…
          </div>
        ) : null}
      </div>

      <p className="mt-6 text-sm text-steel-500">
        A confirmation email has been sent to your email address.
      </p>

      <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-3">
        <Link href="/account/orders">
          <Button leftIcon={<Package className="h-4 w-4" />}>
            View My Orders
          </Button>
        </Link>
        <Link href="/products">
          <Button variant="outline" rightIcon={<ArrowRight className="h-4 w-4" />}>
            Continue Shopping
          </Button>
        </Link>
      </div>
    </div>
  );
}
