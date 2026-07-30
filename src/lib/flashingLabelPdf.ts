import jsPDF from 'jspdf';

// ─────────────────────────────────────────────────────────────────────────────
// Flashing work-order label PDF.
//
// Renders one factory label per flashing line item in the format used on the
// folding floor: a Code128 barcode of the JID, the JID/Girth header, the folded
// profile diagram (reused straight from the cart's captured SVG), and the
// Material / Revision (colour) / Qty·Length / Tag block down the right side.
//
// The JID is the MYOB Sales Order number once the order has synced; before the
// background sync finishes we fall back to the internal order number so the
// label is still printable. Prices never appear on this document — it is a work
// order, not a customer invoice.
// ─────────────────────────────────────────────────────────────────────────────

export interface FlashingLabelItem {
  product: {
    name: string;
    sku: string;
    /** Identifies cladding panels ('cladding-cut') and accessories
     * ('cladding-accessory') so accessory lines fold into the panel label. */
    slug?: string;
    images?: Array<{ url: string; alt?: string }>;
  };
  selectedAttributes: Array<{ attributeName: string; value: string }>;
  length?: number;
  quantity: number;
}

// Cladding products carry no stored image (synced from CladdingPanel rows,
// which have none), so their label would show NO IMAGE. Fall back to the
// profile picture in /public/images, keyed by profile FAMILY — the same mapping
// the cut-optimizer uses (interlock / nail / snap / standing).
function cladProfileImageUrl(product: { name?: string; sku?: string; slug?: string }): string {
  const hay = `${product.name || ''} ${product.slug || ''} ${product.sku || ''}`.toLowerCase();
  const looksCladding = /interlock|nail\s*strip|snap\s*lock|standing\s*seam|cladding/.test(hay);
  if (!looksCladding) return '';
  const file = hay.includes('interlock') ? 'clad-interlocking.png'
    : hay.includes('nail') ? 'clad-nail-strip.png'
    : hay.includes('snap') ? 'clad-snap-lock.png'
    : hay.includes('standing') ? 'clad-standing-seam.png'
    : '';
  if (!file) return '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/images/${file}`;
}

export interface FlashingLabelOptions {
  /** Barcode/JID value + header number — MYOB SO number when available, else the order number. */
  jid: string;
  items: FlashingLabelItem[];
  customerName?: string;
  contactName?: string;
  email?: string;
  poNumber?: string;
  /** Header reference cell, e.g. PO NUMBER / SO NUMBER (label + value). */
  referenceLabel?: string;
  referenceValue?: string;
  addressLine?: string;
  dispatch?: string;
  /** Pre-formatted date string (falls back to today). */
  dateStr?: string;
  deliveryDate?: string;
  deliveryTime?: string;
  comment?: string;
}

// ── Colour swatch ────────────────────────────────────────────────────────────
// Hex values for the Colorbond / coil colours (mirrors COLOUR_HEX in
// FlashingConfigurator). The top-left label box is filled with this so the
// folding floor sees the colour at a glance instead of a generic dark chip.
const COLOUR_HEX: Record<string, string> = {
  'Basalt': '#646560', 'Bluegum': '#4A6670', 'Classic Cream': '#E8D8A8',
  'Cottage Green': '#3A5243', 'Deep Ocean': '#1B3A4B', 'Dover White': '#E8E4D8',
  'Dune': '#B5A78C', 'Evening Haze': '#C5BAA8', 'Gully': '#5B6B52',
  'Ironstone': '#4A3C30', 'Jasper': '#5C3A2E', 'Manor Red': '#7B2D26',
  'Monument': '#35393B', 'Night Sky': '#1E2326', 'Pale Eucalypt': '#8DA07E',
  'Paperbark': '#C5B9A0', 'Shale Grey': '#A8A49C', 'Southerly': '#969E98',
  'Surfmist': '#DDD9CE', 'Wallaby': '#817B6F', 'Windspray': '#7E8580',
  'Woodland Grey': '#4B4D46', 'Galvanised': '#B0B5B3', 'Zinc': '#B0B5B3',
};

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// Case-insensitive lookup (the revision/colour string arrives uppercased).
const COLOUR_RGB: Record<string, [number, number, number]> = Object.fromEntries(
  Object.entries(COLOUR_HEX).map(([k, v]) => [k.toUpperCase(), hexToRgb(v)]),
);

/** Colour name → RGB for the swatch; unknown/blank falls back to white. */
function colourToRgb(name: string): [number, number, number] {
  return COLOUR_RGB[(name || '').trim().toUpperCase()] || [255, 255, 255];
}

// ── Code128 ─────────────────────────────────────────────────────────────────
// Module-width patterns for code values 0..106 (106 = stop). Each entry is the
// six (stop = seven) bar/space widths, alternating bar-first.
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const CODE128_STOP = 106;

/** Encode a string to the ordered list of Code128 code values (incl. start + checksum + stop). */
function encodeCode128(input: string): number[] {
  const isAllDigits = /^\d+$/.test(input);
  const useC = isAllDigits && input.length >= 2 && input.length % 2 === 0;
  const codes: number[] = [];

  if (useC) {
    codes.push(105); // Start C
    for (let i = 0; i < input.length; i += 2) {
      codes.push(parseInt(input.slice(i, i + 2), 10));
    }
  } else {
    codes.push(104); // Start B
    for (let i = 0; i < input.length; i++) {
      // Map printable ASCII (32..126) to code value; anything else → space.
      const c = input.charCodeAt(i);
      codes.push(c >= 32 && c <= 126 ? c - 32 : 0);
    }
  }

  // Checksum = (start + Σ valueᵢ · positionᵢ) mod 103, positions starting at 1.
  let sum = codes[0];
  for (let i = 1; i < codes.length; i++) sum += codes[i] * i;
  codes.push(sum % 103);
  codes.push(CODE128_STOP);
  return codes;
}

/** Draw a Code128 barcode for `value` filling the given box. */
function drawBarcode(
  doc: jsPDF,
  value: string,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const codes = encodeCode128(value || '0');
  // Total module count across every pattern.
  let totalModules = 0;
  for (const code of codes) totalModules += widthOfPattern(code);
  if (totalModules <= 0) return;

  const moduleW = width / totalModules;
  let cx = x;
  doc.setFillColor(0, 0, 0);
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code];
    let isBar = true; // patterns always start with a bar
    for (let i = 0; i < pattern.length; i++) {
      const w = parseInt(pattern[i], 10) * moduleW;
      if (isBar) doc.rect(cx, y, w, height, 'F');
      cx += w;
      isBar = !isBar;
    }
  }
}

function widthOfPattern(code: number): number {
  const p = CODE128_PATTERNS[code];
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += parseInt(p[i], 10);
  return sum;
}

// ── Diagram rasterisation ────────────────────────────────────────────────────
// The cart stores the folded-profile diagram as an SVG data URL. jsPDF can't
// embed SVG, so render it onto a canvas (white background) and hand back a PNG.
function rasterize(url: string, maxW = 700): Promise<{ data: string; w: number; h: number } | null> {
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const iw = img.naturalWidth || img.width || maxW;
        const ih = img.naturalHeight || img.height || Math.round(maxW * 0.7);
        const scale = maxW / iw;
        const w = Math.max(1, Math.round(iw * scale));
        const h = Math.max(1, Math.round(ih * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(null); return; }
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ data: canvas.toDataURL('image/png'), w, h });
      };
      img.onerror = () => resolve(null);
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

// ── Label PDF ────────────────────────────────────────────────────────────────
interface LabelPiece { qty: number; length: number; tag: string; }
interface AccessoryLine { name: string; code: string; uom: string; qty: number; }
interface LabelGroup {
  isFlashing: boolean;
  isCladdingPanel: boolean; // slug === 'cladding-cut' — eligible to host accessories
  matKey: string;         // MATERIAL|COLOUR — links accessories to their panel
  sku: string;            // inventory code — what the barcode encodes
  girth: string;          // flashing only
  size: string;           // non-flashing primary dimension (gauge/size/thickness)
  material: string;       // right-column "Material:" text
  revision: string;       // right-column "Revision:" value
  imageUrl?: string;      // product photo, or flashing fold-diagram (svg)
  pieces: LabelPiece[];
  accessories: AccessoryLine[]; // folds/corners/types billed against this panel
}

// Whole-order label sheet, two labels per row. EVERY product gets a label cell:
//   - flashing → Girth + fold diagram (reused from the captured cart SVG)
//   - other    → Size + product photo (or a "NO IMAGE" placeholder)
// Identical configs collapse into one label that lists each Qty/Length·Tag
// underneath. Name kept as generateFlashingLabelPdf for back-compat with
// existing imports — it now renders all product types.
export async function generateFlashingLabelPdf(opts: FlashingLabelOptions): Promise<jsPDF> {
  const doc = new jsPDF('p', 'mm', 'a4');
  const pw = 210, ph = 297, m = 10;
  const cw = pw - m * 2;
  const navy = [20, 40, 65] as const;

  const attr = (it: FlashingLabelItem, name: string) =>
    it.selectedAttributes.find((a) => a.attributeName === name)?.value || '';
  const hasAttr = (it: FlashingLabelItem, name: string) =>
    it.selectedAttributes.some((a) => a.attributeName === name);

  const allItems = opts.items || [];
  // Cladding fold/corner/type accessory lines don't get their own label — they
  // fold into the matching cladding panel's label (listed under Qty/Length).
  // Detect by slug, or (older/re-downloaded orders that predate the slug) by the
  // 'Inventory ID' attribute the cut-optimizer stamps only on accessory lines.
  const isAccessory = (it: FlashingLabelItem) =>
    it.product.slug === 'cladding-accessory' || hasAttr(it, 'Inventory ID');
  const items = allItems.filter((it) => !isAccessory(it));
  const accessoryItems = allItems.filter(isAccessory);

  // Group identical configs so one label can carry multiple cut lengths/tags.
  const groupMap = new Map<string, LabelGroup>();
  for (const it of items) {
    const girth = attr(it, 'Total Girth').replace(/mm/i, '').trim();
    const folds = attr(it, 'Folds');
    const isFlashing = !!girth && !!folds;
    // A cladding panel hosts the accessory list. Detect by slug, or (older
    // orders) by the 'Client Code' attribute the cut-optimizer puts on panels.
    const isCladdingPanel = it.product.slug === 'cladding-cut' || hasAttr(it, 'Client Code');
    const materialAttr = (attr(it, 'Material') || attr(it, 'Finish Category')).toUpperCase();
    const revision = (attr(it, 'Colour') || '').toUpperCase();
    const size = (attr(it, 'Size') || attr(it, 'Gauge') || attr(it, 'Thickness') || attr(it, 'BMT')).trim();
    // Flashing shows just the coil material; other products show name + material.
    const material = isFlashing
      ? materialAttr
      : [it.product.name, materialAttr].filter(Boolean).join(' ');
    const matKey = `${materialAttr}|${revision}`;
    // Key on SKU + every attribute except the per-piece Tag/Length so distinct
    // products never merge, but repeat pieces of the same config do.
    const keyAttrs = it.selectedAttributes
      .filter((a) => a.attributeName !== 'Tag Name' && a.attributeName !== 'Length')
      .map((a) => `${a.attributeName}=${a.value}`).sort().join(',');
    const key = [it.product.sku, keyAttrs].join('|');
    const lengthM = it.length != null ? it.length : parseFloat(attr(it, 'Length')) || 0;
    if (!groupMap.has(key)) {
      groupMap.set(key, { isFlashing, isCladdingPanel, matKey, sku: it.product.sku || '', girth, size, material, revision, imageUrl: it.product.images?.[0]?.url || cladProfileImageUrl(it.product) || undefined, pieces: [], accessories: [] });
    }
    groupMap.get(key)!.pieces.push({ qty: it.quantity, length: lengthM, tag: attr(it, 'Tag Name') });
  }
  const groups = [...groupMap.values()];

  // Fold accessories into their cladding panel. Aggregate by Material|Colour and
  // MYOB code (summing quantity), then attach to the first cladding panel of the
  // same Material|Colour — or, if none matches, the first cladding panel on the
  // order. Accessories with no panel at all fall back to their own label so
  // nothing is silently dropped.
  const cladGroups = groups.filter((g) => g.isCladdingPanel);
  const accByKey = new Map<string, Map<string, AccessoryLine>>();
  for (const it of accessoryItems) {
    const mat = (attr(it, 'Material') || '').toUpperCase();
    const col = (attr(it, 'Colour') || '').toUpperCase();
    const matKey = `${mat}|${col}`;
    const code = it.product.sku || '';
    const byCode = accByKey.get(matKey) || new Map<string, AccessoryLine>();
    const ex = byCode.get(code);
    if (ex) {
      ex.qty = +(ex.qty + it.quantity).toFixed(3);
    } else {
      byCode.set(code, { name: it.product.name || code, code, uom: attr(it, 'UOM'), qty: +Number(it.quantity).toFixed(3) });
    }
    accByKey.set(matKey, byCode);
  }
  for (const [matKey, byCode] of accByKey) {
    const target = cladGroups.find((g) => g.matKey === matKey) || cladGroups[0];
    if (target) {
      target.accessories.push(...byCode.values());
    } else {
      // No cladding panel on the order — render each accessory as its own label.
      for (const acc of byCode.values()) {
        const [mat, col] = matKey.split('|');
        groups.push({
          isFlashing: false, isCladdingPanel: false, matKey,
          sku: acc.code, girth: '', size: '', material: [acc.name, mat].filter(Boolean).join(' '),
          revision: col, imageUrl: undefined,
          pieces: [{ qty: acc.qty, length: 0, tag: '' }], accessories: [],
        });
      }
    }
  }

  // ── Grid geometry (2-up) ──
  const gap = 6;
  const labelW = (cw - gap) / 2;   // ~92mm
  const labelH = 96;
  const rightW = 28;               // right info column
  const colX = [m, m + labelW + gap];

  const drawLabel = async (x: number, y: number, g: LabelGroup) => {
    const dividerX = x + labelW - rightW;

    // Outer box
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.4);
    doc.rect(x, y, labelW, labelH);

    // Top-left swatch — indicates the flashing colour (Revision). Bordered so
    // pale colours (creams / whites) stay visible against the white label.
    const sw = colourToRgb(g.revision);
    doc.setFillColor(sw[0], sw[1], sw[2]);
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.2);
    doc.rect(x + 2.5, y + 2.5, 10, 6.5, 'FD');

    // Girth (flashing) or Size (other) header
    doc.setTextColor(0, 0, 0);
    if (g.isFlashing) {
      doc.setFontSize(10.5); doc.setFont('helvetica', 'bold');
      doc.text(`Girth: ${g.girth}`, x + 15, y + 7.5);
    } else if (g.size) {
      doc.setFontSize(10); doc.setFont('helvetica', 'bold');
      doc.text(`Size: ${g.size}`, x + 15, y + 6.5);
      doc.setFontSize(8); doc.setFont('helvetica', 'bold');
      doc.text(`A-${g.size}`, x + 15, y + 11);
    }

    // Vertical divider before the right column
    doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.3);
    doc.line(dividerX, y, dividerX, y + labelH);

    // Barcode encodes the inventory code (product SKU). Reduced and tucked into
    // the top-right of the left area — the slot the per-label "JID:" text used
    // to occupy — so the fold diagram below gets more room. The JID still shows
    // in the page header and footer.
    const invCode = g.sku || opts.jid;
    const bcW = 28, bcH = 8;
    const bcX = dividerX - 2 - bcW;
    const bcY = y + 2.5;
    drawBarcode(doc, invCode, bcX, bcY, bcW, bcH);
    doc.setFontSize(6.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    doc.text(invCode, bcX + bcW / 2, bcY + bcH + 2.6, { align: 'center' });

    // Right info column
    const rx = dividerX + 2.5;
    const colMax = x + labelW - rx - 1;
    const clip = (s: string) => {
      let t = s || '';
      while (t.length > 1 && doc.getTextWidth(t) > colMax) t = t.slice(0, -1);
      return t;
    };
    let ry = y + 6;
    // Material (wrapped to the column)
    doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text('Material:', rx, ry); ry += 3.8;
    doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(30, 30, 30);
    const matLines: string[] = doc.splitTextToSize(g.material || '—', colMax);
    for (const ln of matLines.slice(0, 4)) { doc.text(ln, rx, ry); ry += 3.4; }
    ry += 1.5;
    // Revision
    doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text('Revision:', rx, ry); ry += 3.8;
    doc.setFontSize(7.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(30, 30, 30);
    doc.text(clip(g.revision || '------'), rx, ry); ry += 6;
    // Qty/Length list
    doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text('Qty/Length', rx, ry); ry += 4.5;
    for (const p of g.pieces) {
      doc.setFontSize(8.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      const ql = p.length > 0 ? `${p.qty} X${p.length.toFixed(3)}` : `${p.qty}`;
      doc.text(clip(ql), rx, ry); ry += 3.4;
      if (p.tag) {
        doc.setFontSize(6); doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 60, 60);
        doc.text(clip(`Tag: ${p.tag}`), rx, ry); ry += 4.4;
      } else { ry += 1.2; }
    }

    // Accessories (folds / corners / type) for this cladding panel — listed here
    // instead of on their own label cards. Each line is the MYOB code + quantity.
    if (g.accessories.length) {
      // Clip the code so it never spills past the column.
      const codeMax = colMax - 2;
      const clipCode = (s: string) => {
        let t = s || '';
        while (t.length > 1 && doc.getTextWidth(t) > codeMax) t = t.slice(0, -1);
        return t;
      };
      ry += 2;
      doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text('Accessories', rx, ry); ry += 4;
      for (const a of g.accessories) {
        if (ry > y + labelH - 3) break; // never spill past the label box
        doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
        doc.text(clipCode(a.code || a.name), rx, ry);
        ry += 3.6;
      }
    }

    // Image area: flashing diagram or product photo (centred), else NO IMAGE.
    // Starts just under the header row now that the barcode no longer spans the
    // full width of the left area.
    const imgTop = y + 15;
    const areaH = (y + labelH - 3) - imgTop;
    const areaW = dividerX - x - 6;
    let drew = false;
    if (g.imageUrl) {
      try {
        const ras = await rasterize(g.imageUrl, 700);
        if (ras) {
          const aspect = ras.w / ras.h;
          let dw = areaW;
          let dh = dw / aspect;
          if (dh > areaH) { dh = areaH; dw = dh * aspect; }
          const dx = x + 3 + (areaW - dw) / 2;
          const dy = imgTop + (areaH - dh) / 2;
          doc.addImage(ras.data, 'PNG', dx, dy, dw, dh);
          drew = true;
        }
      } catch { /* fall through to NO IMAGE */ }
    }
    if (!drew) {
      const phW = Math.min(areaW, 60);
      const phH = Math.min(areaH, 60);
      const px = x + 3 + (areaW - phW) / 2;
      const py = imgTop + (areaH - phH) / 2;
      doc.setFillColor(236, 236, 236); doc.rect(px, py, phW, phH, 'F');
      doc.setFontSize(11); doc.setFont('helvetica', 'normal'); doc.setTextColor(170, 170, 170);
      doc.text('NO IMAGE', px + phW / 2, py + phH / 2, { align: 'center', baseline: 'middle' });
    }
  };

  // ── Order header (customer + reference + delivery) ──
  let y = m;
  const dateStr = opts.dateStr
    || new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  doc.setFillColor(...navy);
  doc.rect(m, y, cw, 16, 'F');
  // Metfold logo, aspect-fitted onto a white chip (text fallback). Loading the
  // PNG at its natural ratio (not a fixed 800×200 canvas) stops it stretching.
  let logoLoaded = false;
  let logoRightEdge = m + 4;
  try {
    const logo = await rasterize(`${window.location.origin}/images/logo.png`, 600);
    if (logo && logo.w > 0) {
      const maxW = 48, maxH = 11;
      let lw = maxW, lh = (maxW * logo.h) / logo.w;
      if (lh > maxH) { lh = maxH; lw = (maxH * logo.w) / logo.h; }
      const chipW = lw + 5, chipH = 14;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(m + 2, y + 1, chipW, chipH, 1.5, 1.5, 'F');
      doc.addImage(logo.data, 'PNG', m + 4.5, y + 1 + (chipH - lh) / 2, lw, lh);
      logoRightEdge = m + 2 + chipW;
      logoLoaded = true;
    }
  } catch { /* fall back to text */ }
  if (!logoLoaded) {
    doc.setTextColor(255, 255, 255); doc.setFontSize(12); doc.setFont('helvetica', 'bold');
    doc.text('METFOLD — WORK ORDER', m + 4, y + 10);
  } else {
    doc.setTextColor(220, 160, 40); doc.setFontSize(9); doc.setFont('helvetica', 'bold');
    doc.text('WORK ORDER', logoRightEdge + 5, y + 10);
  }
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10); doc.setFont('helvetica', 'bold');
  doc.text(opts.jid, pw - m - 4, y + 6.5, { align: 'right' });
  doc.setFontSize(8); doc.setFont('helvetica', 'normal');
  doc.text(dateStr, pw - m - 4, y + 11.5, { align: 'right' });
  y += 18;

  const leftW = cw * 0.55, rightW2 = cw * 0.45, rh = 7, pad = 3;
  doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.2);
  const infoRow = (l1: string, v1: string, l2: string, v2: string) => {
    doc.rect(m, y, leftW, rh); doc.rect(m + leftW, y, rightW2, rh);
    doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text(l1, m + pad, y + 5);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    doc.text((v1 || '').substring(0, 48), m + 26, y + 5);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text(l2, m + leftW + pad, y + 5);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
    doc.text((v2 || '').substring(0, 34), m + leftW + 32, y + 5);
    y += rh;
  };
  infoRow('CUSTOMER:', opts.customerName || '', opts.referenceLabel || 'REFERENCE', opts.referenceValue || opts.poNumber || '');
  infoRow('CONTACT:', opts.contactName || '', 'DELIVERY DATE', opts.deliveryDate || '');
  infoRow('ADDRESS:', opts.addressLine || '', 'DELIVERY TIME', opts.deliveryTime || '');
  infoRow('EMAIL:', opts.email || '', 'DISPATCH', opts.dispatch || '');
  if (opts.comment) {
    doc.setFillColor(255, 248, 220); doc.rect(m, y, cw, 7, 'F');
    doc.setDrawColor(180, 180, 180); doc.rect(m, y, cw, 7);
    doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
    doc.text('COMMENTS:', m + pad, y + 5);
    doc.setFont('helvetica', 'italic'); doc.setTextColor(0, 0, 0);
    doc.text(opts.comment.substring(0, 110), m + 26, y + 5);
    y += 7;
  }
  y += 3;

  let col = 0;
  for (let i = 0; i < groups.length; i++) {
    if (col === 0 && y + labelH > ph - m) { doc.addPage(); y = m; }
    await drawLabel(colX[col], y, groups[i]);
    col++;
    if (col === 2) { col = 0; y += labelH + gap; }
  }

  if (groups.length === 0) {
    doc.setFontSize(11); doc.setFont('helvetica', 'normal'); doc.setTextColor(120, 120, 120);
    doc.text('No items on this order.', m + 4, y + 10);
  }

  // Footer
  doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(150, 150, 150);
  doc.text('Metfold Sheet Metal — www.metfoldsm.com.au', m, ph - 4);
  doc.text(`JID: ${opts.jid}`, pw - m, ph - 4, { align: 'right' });

  return doc;
}

/** True when every line on the order is a configurator-built flashing item. */
export function isFlashingOnlyOrder(items: Array<{ product: { slug?: string } }>): boolean {
  return items.length > 0 && items.every((it) => it.product?.slug === 'custom-flashing');
}
