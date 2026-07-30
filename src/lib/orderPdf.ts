import type jsPDF from 'jspdf';
import { generateFlashingLabelPdf, type FlashingLabelItem } from './flashingLabelPdf';

// Rebuilds the work-order / flashing-label PDF from a fetched order (success
// page, My Orders). The order carries slug + imageUrl snapshots so the document
// matches what was produced at checkout — and can be re-issued with the MYOB SO
// number once the background sync sets it.

export interface FetchedOrderItem {
  productName: string;
  productSku: string;
  slug?: string;
  imageUrl?: string;
  selectedAttributes?: Array<{ attributeName: string; value: string }>;
  pricingModel?: string;
  length?: number | null;
  quantity: number;
  lineTotal: number;
}

export interface FetchedOrder {
  orderNumber: string;
  myobOrderNbr?: string;
  myobOrderType?: string;
  myobSyncStatus?: 'pending' | 'synced' | 'failed' | 'skipped';
  myobSyncedAt?: string | null;
  isQuoteRequest?: boolean;
  createdAt?: string;
  poNumber?: string;
  customerName?: string;
  selectedCustomerName?: string;
  contactName?: string;
  customerEmail?: string;
  deliveryMethod?: string;
  notes?: string;
  shippingAddress?: {
    street?: string; city?: string; state?: string; postcode?: string; country?: string;
  };
  items: FetchedOrderItem[];
  subtotal?: number;
  taxAmount?: number;
  total?: number;
}

/** A line is a custom flashing if tagged by slug, or (legacy rows) if it carries
 * the configurator's Total Girth + Folds attributes. */
function isFlashingItem(it: FetchedOrderItem): boolean {
  if (it.slug === 'custom-flashing') return true;
  const names = (it.selectedAttributes || []).map((a) => a.attributeName);
  return names.includes('Total Girth') && names.includes('Folds');
}

export function orderIsFlashingOnly(order: FetchedOrder): boolean {
  return order.items.length > 0 && order.items.every(isFlashingItem);
}

/** Parse "… | Scheduled: 2026-05-26 09:30" out of the order notes. */
function parseSchedule(notes?: string): { date: string; time: string; comment: string } {
  if (!notes) return { date: '', time: '', comment: '' };
  const match = notes.match(/Scheduled:\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?/);
  const comment = notes.replace(/\|?\s*Scheduled:\s*\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2})?\s*/i, '').trim();
  return { date: match?.[1] || '', time: match?.[2] || '', comment };
}

function formatDate(iso: string): string {
  if (!iso) return '';
  try {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch { return iso; }
}

function formatTime(hhmm: string): string {
  if (!hhmm) return '';
  const [hh, mm] = hhmm.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return hhmm;
  return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')}${hh < 12 ? 'AM' : 'PM'}`;
}

function toLabelItems(order: FetchedOrder): FlashingLabelItem[] {
  return order.items.map((it) => ({
    product: {
      name: it.productName,
      sku: it.productSku,
      slug: it.slug,
      images: it.imageUrl ? [{ url: it.imageUrl }] : [],
    },
    selectedAttributes: it.selectedAttributes || [],
    length: it.length ?? undefined,
    quantity: it.quantity,
  }));
}

export interface BuildOrderPdfOpts {
  /** Header/JID number — pass the SO number to stamp the SO on the document. */
  jid: string;
  /** Priced (order confirmation) vs work order. SO downloads use false. */
  showPrices?: boolean;
  /** Currency formatter (honour price-hiding); only used when showPrices. */
  formatCurrency?: (n: number) => string;
}

/**
 * Build the label-sheet PDF for an order — every product gets a label cell
 * (flashing → fold diagram + Girth; other products → photo + Size), with the
 * JID/barcode set to `jid` (the MYOB SO number on re-downloads). No prices.
 */
export async function buildOrderPdf(order: FetchedOrder, opts: BuildOrderPdfOpts): Promise<jsPDF> {
  const sched = parseSchedule(order.notes);
  const addr = order.shippingAddress;
  const addressLine = addr
    ? [addr.street, addr.city, addr.state, addr.postcode].filter(Boolean).join(', ')
    : '';
  const isSo = opts.jid === order.myobOrderNbr && !!order.myobOrderNbr;
  return generateFlashingLabelPdf({
    jid: opts.jid,
    items: toLabelItems(order),
    customerName: order.selectedCustomerName || order.customerName,
    contactName: order.contactName || order.customerName,
    email: order.customerEmail,
    addressLine,
    dispatch: order.deliveryMethod === 'pickup' ? 'Pickup' : 'Delivery',
    // SO re-download stamps the SO number in the reference cell; otherwise PO.
    referenceLabel: isSo ? 'SO NUMBER' : 'PO NUMBER',
    referenceValue: isSo ? order.myobOrderNbr! : (order.poNumber || ''),
    poNumber: order.poNumber || '',
    deliveryDate: formatDate(sched.date),
    deliveryTime: formatTime(sched.time),
    comment: sched.comment,
  });
}
