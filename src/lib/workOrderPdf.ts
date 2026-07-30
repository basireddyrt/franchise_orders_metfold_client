import jsPDF from 'jspdf';
import { formatCurrency as formatCurrencyRaw } from '@/lib/utils';

// ─────────────────────────────────────────────────────────────────────────────
// Metfold work-order / order-confirmation PDF, in a reusable form.
//
// This is the checkout PDF layout lifted out of the checkout component so the
// success page and the My Orders pages can rebuild the same document from a
// fetched order — most importantly to re-issue it with the MYOB SO number once
// the background sync produces it. `referenceLabel`/`referenceValue` drive the
// header reference cell: at checkout it's the PO number, on the SO re-download
// it's the SO number. `showPrices=false` produces the work-order (no prices).
// ─────────────────────────────────────────────────────────────────────────────

export interface WorkOrderItem {
  productName: string;
  slug?: string;
  sku: string;
  /** First product image, or the captured flashing diagram (svg/http/data URL). */
  imageUrl?: string;
  /** Storefront category name, when known, for grouping. */
  category?: string;
  selectedAttributes: Array<{ attributeName: string; value: string }>;
  pricingModel?: string;
  length?: number | null;
  quantity: number;
  lineTotal: number;
}

export interface WorkOrderData {
  /** false → work order (no prices); true → order confirmation (with prices). */
  showPrices: boolean;
  /** Big number top-right + footer (SO number once synced, else order number). */
  headerNumber: string;
  /** Header reference cell, e.g. PO NUMBER / SO NUMBER. */
  referenceLabel: string;
  referenceValue: string;
  customerName: string;
  contactName: string;
  email?: string;
  addressLine: string;
  deliveryDateFormatted?: string;
  deliveryTimeFormatted?: string;
  dispatch: string;
  comment?: string;
  items: WorkOrderItem[];
  subtotal: number;
  gst: number;
  total: number;
  /** Currency formatter (defaults to AUD). Lets callers honour price-hiding. */
  formatCurrency?: (n: number) => string;
}

function loadImageAsDataUrl(url: string, w: number, h: number): Promise<string> {
  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) { resolve(''); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h); resolve(canvas.toDataURL('image/png')); };
    img.onerror = () => resolve('');
    img.src = url;
  });
}

export async function generateWorkOrderPdf(data: WorkOrderData): Promise<jsPDF> {
  const { showPrices, items } = data;
  const fmt = data.formatCurrency || ((n: number) => formatCurrencyRaw(n));
  const doc = new jsPDF('p', 'mm', 'a4');
  const pw = 210, ph = 297, m = 10;
  const cw = pw - m * 2;
  let y = m;
  const navy = [20, 40, 65] as const;
  const dateFormatted = new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  const getAttr = (item: WorkOrderItem, name: string) =>
    item.selectedAttributes.find((a) => a.attributeName === name)?.value || '';

  const checkPage = (needed: number) => {
    if (y + needed > ph - 12) { doc.addPage(); y = m; }
  };

  // ═══ HEADER BAR ═══
  doc.setFillColor(...navy);
  doc.rect(m, y, cw, 22, 'F');
  let logoLoaded = false;
  try {
    const logoUrl = `${window.location.origin}/images/logo.png`;
    const logoData = await new Promise<string>((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = 800; canvas.height = 200;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(''); return; }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => { ctx.drawImage(img, 0, 0, 800, 200); resolve(canvas.toDataURL('image/png')); };
      img.onerror = () => resolve('');
      img.src = logoUrl;
    });
    if (logoData && logoData.startsWith('data:image')) {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(m + 2, y + 2, 52, 18, 2, 2, 'F');
      doc.addImage(logoData, 'PNG', m + 3, y + 3, 50, 16);
      logoLoaded = true;
    }
  } catch { /* skip */ }
  if (!logoLoaded) {
    doc.setFontSize(18); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    doc.text('METFOLD', m + 5, y + 10);
    doc.setFontSize(8); doc.setFont('helvetica', 'normal');
    doc.text('SHEET METAL', m + 5, y + 16);
  }
  doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(220, 160, 40);
  doc.text(showPrices ? 'ORDER CONFIRMATION' : 'WORK ORDER', pw - m - 5, y + 6, { align: 'right' });
  doc.setFontSize(12); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
  doc.text(data.headerNumber, pw - m - 5, y + 13, { align: 'right' });
  doc.setFontSize(8); doc.setFont('helvetica', 'normal');
  doc.text(dateFormatted, pw - m - 5, y + 18, { align: 'right' });
  y += 26;

  // ═══ CUSTOMER INFO TABLE ═══
  const customerDisplayName = data.customerName || data.contactName;
  const leftW = cw * 0.55, rightW = cw * 0.45;
  const lbl = 28, rLbl = 32, rh = 7, pad = 3;
  doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.2);

  const drawInfoRow = (l1: string, v1: string, l2: string, v2: string) => {
    doc.rect(m, y, leftW, rh); doc.rect(m + leftW, y, rightW, rh);
    doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text(l1, m + pad, y + 5);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    doc.text(v1.substring(0, 45), m + lbl, y + 5);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text(l2, m + leftW + pad, y + 5);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    doc.text(v2.substring(0, 35), m + leftW + rLbl, y + 5);
    y += rh;
  };

  drawInfoRow('CUSTOMER:', customerDisplayName, data.referenceLabel, data.referenceValue || '');
  drawInfoRow('CONTACT:', data.contactName, 'DELIVERY DATE', data.deliveryDateFormatted || '');
  drawInfoRow('ADDRESS:', (data.addressLine || '').substring(0, 50), 'DELIVERY TIME', data.deliveryTimeFormatted || '');
  drawInfoRow('EMAIL:', data.email || '', 'DISPATCH', data.dispatch);
  y += 1;

  if (data.comment) {
    doc.setFillColor(255, 248, 220);
    doc.rect(m, y, cw, 8, 'F');
    doc.setDrawColor(180, 180, 180); doc.rect(m, y, cw, 8);
    doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text('COMMENTS:', m + pad, y + 5.5);
    doc.setFont('helvetica', 'italic'); doc.setTextColor(0, 0, 0);
    doc.text(data.comment.substring(0, 100), m + 28, y + 5.5);
    y += 10;
  }
  y += 2;

  // ═══ Column layout ═══
  const colW = { uom: 16, length: 18, pieces: 16, price: 22 };
  const rightColsW = colW.uom + colW.length + colW.pieces + (showPrices ? colW.price : 0);
  const detailsW = cw - rightColsW;

  const drawColHeaders = (barY: number, barH: number) => {
    let cx = m + detailsW;
    const cols = ['UOM', 'LENGTH', 'PIECES'];
    const widths = [colW.uom, colW.length, colW.pieces];
    if (showPrices) { cols.push('PRICE'); widths.push(colW.price); }
    doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    for (let i = 0; i < cols.length; i++) {
      doc.setDrawColor(80, 100, 120); doc.setLineWidth(0.2);
      doc.line(cx, barY, cx, barY + barH);
      doc.text(cols[i], cx + widths[i] / 2, barY + barH / 2 + 1.5, { align: 'center' });
      cx += widths[i];
    }
  };

  const getUom = (item: WorkOrderItem) => (item.pricingModel === 'per_metre' ? 'LM' : 'EA');

  const drawCategoryLabel = (label: string) => {
    checkPage(12);
    const barH = 7;
    doc.setFillColor(...navy);
    doc.rect(m, y, cw, barH, 'F');
    doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    doc.text(label.toUpperCase(), m + 4, y + 5);
    drawColHeaders(y, barH);
    y += barH + 1;
  };

  const drawItemRow = async (item: WorkOrderItem) => {
    const rowH2 = 38;
    checkPage(rowH2 + 4);
    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
    doc.rect(m, y, cw, rowH2);

    const imgW = 40;
    if (item.imageUrl) {
      try {
        let imgData = item.imageUrl;
        if (item.imageUrl.startsWith('data:image/svg+xml') || item.imageUrl.startsWith('http')) {
          imgData = await loadImageAsDataUrl(item.imageUrl, 400, 300);
        }
        if (imgData && imgData.startsWith('data:image')) {
          doc.addImage(imgData, 'PNG', m + 2, y + 2, imgW - 4, rowH2 - 4);
        }
      } catch { /* skip */ }
    } else {
      doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(180, 180, 180);
      doc.text('No image', m + imgW / 2, y + rowH2 / 2, { align: 'center' });
    }
    doc.setDrawColor(200, 200, 200);
    doc.line(m + imgW, y, m + imgW, y + rowH2);

    const ix = m + imgW + 3;
    let iy = y + 6;
    const isFlashing = item.slug === 'custom-flashing';
    const girthVal = getAttr(item, 'Total Girth').replace('mm', '');
    const tagVal = getAttr(item, 'Tag Name');
    const displayName = isFlashing ? 'Flashing' : item.productName;
    const title = girthVal ? `${displayName} | Girth: ${girthVal}` : displayName;

    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(title, ix, iy);
    if (tagVal) {
      const titleW = doc.getTextWidth(title);
      const bx = ix + titleW + 3;
      doc.setFillColor(30, 50, 80);
      const bw = doc.getTextWidth(tagVal.toUpperCase()) + 4;
      doc.roundedRect(bx, iy - 3.5, bw, 5, 1, 1, 'F');
      doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
      doc.text(tagVal.toUpperCase(), bx + 2, iy - 0.5);
    }
    iy += 6;

    const col1X = ix;
    const availW = (m + detailsW) - ix - 2;
    const halfW = availW / 2;
    const col2X = col1X + halfW;
    const lblW = 14;
    const sp = 4;
    const fitText = (s: string) => {
      const max = halfW - lblW - 2;
      let t = s || '';
      while (t.length > 0 && doc.getTextWidth(t) > max) t = t.slice(0, -1);
      return t === s ? t : t.slice(0, -1) + '…';
    };
    doc.setFontSize(6.5);

    type Cell = { label: string; value: string; isSku?: boolean };
    let cells: Cell[];

    if (isFlashing) {
      const materialVal = getAttr(item, 'Material') || getAttr(item, 'Finish Category') || '';
      const colourVal = getAttr(item, 'Colour') || '';
      const gaugeVal = getAttr(item, 'Gauge') || '';
      const lengthVal = item.length ? `${item.length}m` : getAttr(item, 'Length');
      const foldsVal = getAttr(item, 'Folds');
      const gaugeLenStr = [gaugeVal, lengthVal].filter(Boolean).join(', ') || '—';
      cells = [
        { label: 'SKU', value: item.sku, isSku: true },
        { label: 'COLOUR', value: colourVal.toUpperCase() },
        { label: 'MATERIAL', value: materialVal.toUpperCase() },
        { label: 'GAUGE/LEN', value: gaugeLenStr },
        { label: 'FOLDS', value: foldsVal || '—' },
      ];
    } else {
      const isDownpipe = item.productName.toLowerCase().includes('downpipe')
        || (item.slug || '').toLowerCase().includes('downpipe');
      cells = [{ label: 'SKU', value: item.sku, isSku: true }];
      for (const at of item.selectedAttributes) {
        if (at.attributeName.startsWith('Segment ')) continue;
        if (item.length && at.attributeName === 'Length') continue;
        if (isDownpipe && at.attributeName === 'Length') continue;
        const rawVal = String(at.value ?? '').trim();
        if (!rawVal) continue;
        cells.push({ label: at.attributeName.toUpperCase().slice(0, 11), value: rawVal.toUpperCase() });
      }
      if (isDownpipe) {
        cells.push({ label: 'LENGTH', value: '1' });
      } else if (item.length) {
        cells.push({ label: 'LENGTH', value: `${item.length}M` });
      }
    }

    const maxCells = 8;
    for (let i = 0; i < cells.length && i < maxCells; i++) {
      const isLeftCol = i % 2 === 0;
      const cellX = isLeftCol ? col1X : col2X;
      const cell = cells[i];
      doc.setFont('helvetica', 'bold'); doc.setTextColor(100, 100, 100);
      doc.text(cell.label, cellX, iy);
      if (cell.isSku) {
        doc.setFont('helvetica', 'bold'); doc.setTextColor(30, 80, 160);
      } else {
        doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
      }
      doc.text(fitText(cell.value), cellX + lblW, iy);
      if (!isLeftCol) iy += sp;
    }

    const uomVal = getUom(item);
    const isDownpipeRow = item.productName.toLowerCase().includes('downpipe')
      || (item.slug || '').toLowerCase().includes('downpipe');
    const lengthAttrFallback = getAttr(item, 'Length') || getAttr(item, 'Size') || '';
    const itemLengthVal = isDownpipeRow
      ? '1'
      : (item.length ? `${item.length}m` : (lengthAttrFallback || '—'));
    const piecesVal = `${item.quantity}`;
    const rowMidY = y + rowH2 / 2;

    let cx = m + detailsW;
    const colVals = [uomVal, itemLengthVal, piecesVal];
    const colWidths = [colW.uom, colW.length, colW.pieces];

    for (let i = 0; i < colVals.length; i++) {
      doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2);
      doc.line(cx, y, cx, y + rowH2);
      if (i === colVals.length - 1) {
        doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      } else {
        doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 60, 60);
      }
      doc.text(colVals[i], cx + colWidths[i] / 2, rowMidY, { align: 'center', baseline: 'middle' });
      cx += colWidths[i];
    }

    if (showPrices) {
      doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2);
      doc.line(cx, y, cx, y + rowH2);
      doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text(fmt(item.lineTotal), cx + colW.price / 2, rowMidY, { align: 'center', baseline: 'middle' });
    }

    y += rowH2 + 1;
  };

  const categorize = (item: WorkOrderItem) => {
    const sku = (item.sku || '').toUpperCase();
    if (sku.startsWith('POLY-') || sku.startsWith('POLY ')) return 'POLYCARBONATE';
    if (item.category) return item.category.toUpperCase();
    if (item.slug === 'custom-flashing') return 'FLASHING';
    const n = item.productName.toLowerCase();
    const s = (item.slug || '').toLowerCase();
    if (n.includes('polycarbonate') || s.includes('polycarbonate')) return 'POLYCARBONATE';
    if (n.includes('gutter') || n.includes('quad') || n.includes('stop end')) return 'GUTTER';
    if (n.includes('fascia') || n.includes('barge') || n.includes('ridge') || n.includes('valley') || n.includes('mitre')) return 'FASCIA & GUTTER';
    if (n.includes('downpipe') || s.includes('downpipe')) return 'DOWNPIPE';
    if (n.includes('clip') || n.includes('offset')) return 'DOWNPIPE ACCESSORIES';
    if (n.includes('screw') || n.includes('rivet')) return 'SCREWS';
    if (n.includes('batten') || n.includes('nail')) return 'ACCESSORIES';
    if (n.includes('corodek') || n.includes('cliplock') || n.includes('nailstrip') || n.includes('trimdek') || n.includes('rib') || n.includes('cladding') || s.includes('cladding') || s.includes('roof-sheet')) return 'CLADDING';
    if (n.includes('rainhead') || n.includes('sump') || n.includes('outlet') || n.includes('rainwater')) return 'RAINWATER GOODS';
    return 'PRODUCTS';
  };

  const grouped: Record<string, WorkOrderItem[]> = {};
  for (const item of items) {
    const cat = categorize(item);
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(item);
  }

  const catOrder = ['FLASHING', 'CLADDING', 'GUTTER', 'FASCIA & GUTTER', 'DOWNPIPE', 'DOWNPIPE ACCESSORIES', 'RAINWATER GOODS', 'SCREWS', 'ACCESSORIES', 'POLYCARBONATE', 'PRODUCTS'];
  const extras = Object.keys(grouped).filter((k) => !catOrder.includes(k)).sort();
  for (const cat of [...catOrder, ...extras]) {
    if (!grouped[cat] || grouped[cat].length === 0) continue;
    drawCategoryLabel(cat);
    for (const item of grouped[cat]) await drawItemRow(item);
  }

  // ═══ SUMMARY FOOTER BAR ═══
  const totalLineItems = items.length;
  const totalQty = items.reduce((s, i) => s + i.quantity, 0);
  checkPage(20);
  y += 4;
  doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
  doc.rect(m, y, cw, 10);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
  doc.text('TOTAL LINE ITEMS', m + 4, y + 4);
  doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
  doc.text(`${totalLineItems}`, m + 4, y + 8.5);
  doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
  doc.text('TOTAL QTY', m + 40, y + 4);
  doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
  doc.text(`${totalQty}`, m + 40, y + 8.5);
  if (showPrices) {
    doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
    doc.text('TOTAL', m + 70, y + 4);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(fmt(data.total), m + 70, y + 8.5);
  }
  doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
  doc.text('STATUS', m + cw - 50, y + 4);
  doc.setFillColor(220, 160, 40);
  doc.roundedRect(m + cw - 50, y + 5.5, 42, 4, 1, 1, 'F');
  doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
  doc.text('PENDING PRODUCTION', m + cw - 49, y + 8.5);
  y += 14;

  // ═══ PRICE SUMMARY (priced PDF only) ═══
  if (showPrices) {
    checkPage(25);
    const sumX = m + cw - 60;
    doc.setDrawColor(180, 180, 180); doc.line(sumX, y, m + cw, y); y += 5;
    doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 80, 80);
    doc.text('Subtotal (excl. GST):', sumX, y);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(fmt(data.subtotal), m + cw, y, { align: 'right' }); y += 5;
    doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 80, 80);
    doc.text('GST (10%):', sumX, y);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(fmt(data.gst), m + cw, y, { align: 'right' }); y += 6;
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(sumX, y - 2, m + cw, y - 2);
    doc.setFontSize(11); doc.setFont('helvetica', 'bold');
    doc.text('Total (inc. GST):', sumX, y + 3);
    doc.text(fmt(data.total), m + cw, y + 3, { align: 'right' });
  }

  // ═══ FOOTER ═══
  doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(150, 150, 150);
  doc.text('Metfold Sheet Metal — www.metfoldsm.com.au', m, ph - 4);
  doc.text(data.headerNumber, pw - m, ph - 4, { align: 'right' });

  return doc;
}
