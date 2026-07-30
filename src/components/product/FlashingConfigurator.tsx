'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingCart, Zap, RotateCcw, ChevronDown, Undo, Plus, X, Check } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';
import { useCartStore, requireCustomerForFranchise } from '@/store/cartStore';
import { cn } from '@/lib/utils';
import Button from '@/components/ui/Button';
import toast from 'react-hot-toast';

// ── TYPES ──

interface Point {
  x: number;
  y: number;
}

interface Segment {
  lengthMm: number;
}

type FoldType = 'Nothing' | 'Hook Fold' | 'Squash Fold' | 'Semi Squash Fold';

const FOLD_OPTIONS: FoldType[] = ['Nothing', 'Hook Fold', 'Squash Fold', 'Semi Squash Fold'];

// Available girths (rounded up to nearest)
const AVAILABLE_GIRTHS = [100, 150, 200, 240, 300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 900, 1000, 1100, 1200];

// Physical limits imposed by the press brake / coil width.
//   - MAX_FOLDS: drawn bend points (interior points) the press will fold in one
//     pass; deeper profiles require splitting into two flashings.
//   - MAX_LENGTH_M: each piece is cut from an 8 m roll, longer pieces must be
//     spliced and are sold as separate items.
//   - MAX_GIRTH_MM: the widest coil stocked is 1200 mm so the unfolded width
//     can't exceed that.
const MAX_FOLDS = 10;
const MAX_LENGTH_M = 8;
const MAX_GIRTH_MM = 1200;

function roundUpGirth(girth: number): number {
  for (const g of AVAILABLE_GIRTHS) {
    if (girth <= g) return g;
  }
  return AVAILABLE_GIRTHS[AVAILABLE_GIRTHS.length - 1]; // max 1200
}

const canonicalMaterialKey = (m: string): string => {
  const s = (m || '').toLowerCase().trim();
  if (s === 'matt') return 'matt colorbond';
  if (s === 'ultra') return 'ultra colorbond';
  if (s === 'galvanized') return 'galvanised';
  if (s === 'zinc') return 'zincalume';
  if (s === 'colourbond') return 'colorbond';
  return s;
};

const formatMaterialName = (m: string): string => {
  const key = canonicalMaterialKey(m);
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : '';
};

const MATERIAL_DISPLAY_ORDER = [
  'colorbond',
  'zincalume',
  'matt colorbond',
  'ultra colorbond',
  'galvanised',
];
const sortMaterials = (mats: string[]): string[] =>
  [...mats].sort((a, b) => {
    const ai = MATERIAL_DISPLAY_ORDER.indexOf(canonicalMaterialKey(a));
    const bi = MATERIAL_DISPLAY_ORDER.indexOf(canonicalMaterialKey(b));
    const aw = ai === -1 ? Number.MAX_SAFE_INTEGER : ai;
    const bw = bi === -1 ? Number.MAX_SAFE_INTEGER : bi;
    if (aw !== bw) return aw - bw;
    return a.localeCompare(b);
  });

const COLOUR_OPTIONS: Record<string, string[]> = {
  'Colorbond': [
    'Basalt', 'Bluegum', 'Classic Cream', 'Cottage Green', 'Deep Ocean', 'Dover White', 'Dune',
    'Evening Haze', 'Gully', 'Ironstone', 'Jasper', 'Manor Red',
    'Monument', 'Night Sky', 'Pale Eucalypt', 'Paperbark',
    'Shale Grey', 'Southerly', 'Surfmist', 'Wallaby',
    'Windspray', 'Woodland Grey',
  ],
  'Matt Colorbond': ['Basalt', 'Bluegum', 'Dune', 'Monument', 'Shale Grey', 'Surfmist'],
  'Ultra Colorbond': ['Deep Ocean', 'Dune', 'Monument', 'Shale Grey', 'Surfmist', 'Wallaby', 'Windspray', 'Woodland Grey'],
  'Galvanised': ['Galvanised'],
  'Zinc': ['Zinc'],
};

const COLOUR_HEX: Record<string, string> = {
  'Basalt': '#646560',
  'Bluegum': '#4A6670',
  'Classic Cream': '#E8D8A8',
  'Cottage Green': '#3A5243',
  'Deep Ocean': '#1B3A4B',
  'Dover White': '#E8E4D8',
  'Dune': '#B5A78C',
  'Evening Haze': '#C5BAA8',
  'Gully': '#5B6B52',
  'Ironstone': '#4A3C30',
  'Jasper': '#5C3A2E',
  'Manor Red': '#7B2D26',
  'Monument': '#35393B',
  'Night Sky': '#1E2326',
  'Pale Eucalypt': '#8DA07E',
  'Paperbark': '#C5B9A0',
  'Shale Grey': '#A8A49C',
  'Southerly': '#969E98',
  'Surfmist': '#DDD9CE',
  'Wallaby': '#817B6F',
  'Windspray': '#7E8580',
  'Woodland Grey': '#4B4D46',
  'Galvanised': '#B0B5B3',
  'Zinc': '#B0B5B3',
};

const GAUGE_BY_MATERIAL: Record<string, string[]> = {
  'Colorbond': ['0.55mm'],
  'Matt Colorbond': ['0.55mm'],
  'Ultra Colorbond': ['0.55mm'],
  'Galvanised': ['0.55mm', '0.75mm', '0.95mm'],
  'Zinc': ['0.55mm', '0.75mm', '0.95mm'],
};

const GAUGE_MULTIPLIERS: Record<string, number> = {
  '0.35mm': 0.85,
  '0.42mm': 1.0,
  '0.48mm': 1.15,
  '0.55mm': 1.30,
  '0.75mm': 1.60,
  '0.95mm': 2.00,
};

const FOLD_TYPE_COST: Record<FoldType, number> = {
  'Nothing': 0,
  'Hook Fold': 2.00,
  'Squash Fold': 2.50,
  'Semi Squash Fold': 3.00,
};

// ── HELPERS ──

function formatCurrency(amount: number) {
  return `$${amount.toFixed(2)}`;
}

function pointsToSvgPath(points: Point[]): string {
  if (points.length < 2) return '';
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
}

// Length-driven layout: the drawn profile is derived from the typed segment
// lengths (mm) so a 200mm segment is always drawn longer than a 100mm one.
// Each segment keeps its current DIRECTION (the angle set by drawing/dragging),
// but its on-screen length comes from segments[i].lengthMm. The whole shape is
// then scaled to fit the 700×400 canvas and centred, so large flashings don't
// overflow and small ones aren't tiny. Segments with no length yet (lengthMm 0)
// keep their freehand pixel length so the diagram still works mid-draw.
// Lay out the profile AND report the model→canvas scale used. `scale` is the
// number of SVG user-space units per millimetre, which the grid uses to draw
// real 10mm cells. Returns null when there's no length-driven layout yet
// (freehand mid-draw / empty canvas), so callers keep their pixel coordinates.
function layoutWithScale(points: Point[], segments: Segment[]): { points: Point[]; scale: number } | null {
  if (points.length < 2) return null;
  // Until at least one length is typed, leave the freehand drawing untouched.
  if (!segments.some((s) => s && s.lengthMm > 0)) return null;

  // Give very short segments a minimum drawn length — a fraction of the longest
  // segment — so a tiny one (e.g. 10mm beside 200mm) stays visible and clickable
  // instead of collapsing to a near-zero nub. The typed mm label is still the
  // source of truth; only segments below the floor are boosted, so normal
  // segments stay proportional (200 is still drawn longer than 100).
  const longest = Math.max(1, ...segments.map((s) => s?.lengthMm || 0));
  const minUnits = longest * 0.15;

  // 1. Lay out in model space using each segment's current unit direction.
  const raw: Point[] = [{ x: 0, y: 0 }];
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i], n = points[i + 1];
    const dx = n.x - p.x, dy = n.y - p.y;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const mm = segments[i]?.lengthMm || 0;
    const segLen = mm > 0 ? Math.max(mm, minUnits) : len; // typed (floored), else keep px
    const prev = raw[i];
    raw.push({ x: prev.x + (dx / len) * segLen, y: prev.y + (dy / len) * segLen });
  }

  // 2. Fit the model-space bounding box into the canvas (with padding for labels).
  const xs = raw.map((p) => p.x), ys = raw.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = maxX - minX || 1, h = maxY - minY || 1;
  const PAD = 85; // leaves room for the length/angle labels (offset ~45px)
  const availW = 700 - PAD * 2, availH = 400 - PAD * 2;
  const scale = Math.min(availW / w, availH / h, 3); // cap so tiny shapes aren't huge
  const offX = (700 - w * scale) / 2 - minX * scale;
  const offY = (400 - h * scale) / 2 - minY * scale;
  return { points: raw.map((p) => ({ x: p.x * scale + offX, y: p.y * scale + offY })), scale };
}

function layoutPoints(points: Point[], segments: Segment[]): Point[] {
  return layoutWithScale(points, segments)?.points ?? points;
}

// ── COMPONENT ──

export default function FlashingConfigurator() {
  const { isAuthenticated } = useAuthStore();
  const { addItem, isOpen: cartDrawerOpen, items: cartItems } = useCartStore();
  const drawerVisible = cartItems.length > 0 && cartDrawerOpen;
  const router = useRouter();

  // Drawing state
  const [points, setPoints] = useState<Point[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  // Tapered flashing: the BACK of the piece is the SAME drawn profile (same
  // folds/angles) but its segment lengths differ from the front. `backSegments`
  // mirrors `segments` index-for-index; the piece is billed on whichever end has
  // the highest total girth.
  const [tapered, setTapered] = useState(false);
  const [backSegments, setBackSegments] = useState<Segment[]>([]);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const wasDragging = useRef(false);

  // Diagram zoom + pan. `pan` is the viewBox top-left in SVG user space; `zoom`
  // shrinks the viewBox. The +/- buttons zoom around the view centre, the mouse
  // wheel zooms toward the cursor (so you can scroll straight onto a tiny 10mm
  // segment and magnify exactly there), and Reset returns to the full 1× view.
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const MAX_ZOOM = 8, MIN_ZOOM = 0.5;
  const VIEW_W = 700, VIEW_H = 400;
  const vbW = VIEW_W / zoom, vbH = VIEW_H / zoom;
  const vbMinX = pan.x, vbMinY = pan.y;

  // Zoom to `nextZoom`, keeping the point at screen-fraction (fx,fy) anchored.
  const zoomAt = useCallback((nextZoom: number, fx: number, fy: number) => {
    const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
    setPan((prev) => {
      const curW = VIEW_W / zoom, curH = VIEW_H / zoom;
      const worldX = prev.x + fx * curW, worldY = prev.y + fy * curH;
      const nw = VIEW_W / nz, nh = VIEW_H / nz;
      return { x: worldX - fx * nw, y: worldY - fy * nh };
    });
    setZoom(nz);
  }, [zoom]);

  const resetView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };

  // Label position offsets (user can drag labels away from default position)
  const [segLabelOffsets, setSegLabelOffsets] = useState<Record<number, { dx: number; dy: number }>>({});
  const [angleLabelOffsets, setAngleLabelOffsets] = useState<Record<number, { dx: number; dy: number }>>({});

  // Which label is currently in edit mode (null = show static text)
  const [editingSegment, setEditingSegment] = useState<number | null>(null);
  const [editingAngle, setEditingAngle] = useState<number | null>(null);
  // Raw text of the angle input while editing — kept as a string so a leading
  // "-" (and partial entries) survive instead of being reset to 0.
  const [angleText, setAngleText] = useState('');
  const labelDragRef = useRef<{ type: 'seg' | 'angle'; idx: number; startX: number; startY: number; origDx: number; origDy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // ── Tapered BACK canvas ──
  // Mirrors the front diagram but renders the SAME shape laid out with the back
  // segment lengths. The shape (points, folds, angles, colour side) is shared and
  // read-only here — only the per-segment back lengths are editable. Its own
  // zoom/pan + label-edit state so it pans/edits independently of the front.
  const [backZoom, setBackZoom] = useState(1);
  const [backPan, setBackPan] = useState({ x: 0, y: 0 });
  const backVbW = VIEW_W / backZoom, backVbH = VIEW_H / backZoom;
  const [backSegLabelOffsets, setBackSegLabelOffsets] = useState<Record<number, { dx: number; dy: number }>>({});
  const backLabelDragRef = useRef<{ idx: number; startX: number; startY: number; origDx: number; origDy: number } | null>(null);
  const backSvgRef = useRef<SVGSVGElement>(null);
  // Drag-a-Far-point-to-set-its-length interaction. The near-end drag sets a
  // segment's DIRECTION (angle); the Far end shares those angles (read-only), so
  // dragging a Far point instead resolves to that segment's LENGTH. Everything
  // that turns a cursor delta into mm (segment direction, draw scale, svg rect,
  // viewBox size, start length) is frozen at mousedown so the length tracks
  // smoothly instead of wobbling as the auto-fit layout re-scales mid-drag.
  const backPointDragRef = useRef<
    | {
        segIdx: number;
        startX: number;
        startY: number;
        ux: number;
        uy: number;
        startLen: number;
        scale: number;
        rectW: number;
        rectH: number;
        vbW: number;
        vbH: number;
      }
    | null
  >(null);
  const [backDraggingIdx, setBackDraggingIdx] = useState<number | null>(null);
  const zoomBackAt = useCallback((nextZoom: number, fx: number, fy: number) => {
    const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(nextZoom * 100) / 100));
    setBackPan((prev) => {
      const curW = VIEW_W / backZoom, curH = VIEW_H / backZoom;
      const worldX = prev.x + fx * curW, worldY = prev.y + fy * curH;
      const nw = VIEW_W / nz, nh = VIEW_H / nz;
      return { x: worldX - fx * nw, y: worldY - fy * nh };
    });
    setBackZoom(nz);
  }, [backZoom]);
  const resetBackView = () => { setBackZoom(1); setBackPan({ x: 0, y: 0 }); };

  // Which diagram the single canvas area shows when tapered: the front editor or
  // the back length editor. Only the front exists when not tapered, so this is
  // ignored then.
  const [diagramView, setDiagramView] = useState<'front' | 'back' | 'both'>('front');

  // Mouse-wheel zoom toward the cursor. Registered as a non-passive native
  // listener so preventDefault() can stop the page from scrolling while zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const fy = (e.clientY - rect.top) / rect.height;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomAt(zoom * factor, fx, fy);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoom, zoomAt]);

  // Same wheel-zoom for the tapered back canvas. `tapered` is in the deps so the
  // listener (re)attaches when the back canvas mounts on toggle.
  useEffect(() => {
    const svg = backSvgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width;
      const fy = (e.clientY - rect.top) / rect.height;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      zoomBackAt(backZoom * factor, fx, fy);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [backZoom, zoomBackAt, tapered]);

  // Fold state
  const [startFold, setStartFold] = useState<FoldType>('Nothing');
  const [startFoldMm, setStartFoldMm] = useState(10);
  const [startFoldDir, setStartFoldDir] = useState<'Up' | 'Down'>('Up'); // Up=inside diagram, Down=outside diagram
  const [startFoldAngle, setStartFoldAngle] = useState(150); // default Hook=150, Squash=180
  const [endFold, setEndFold] = useState<FoldType>('Nothing');
  const [endFoldMm, setEndFoldMm] = useState(10);
  const [endFoldDir, setEndFoldDir] = useState<'Up' | 'Down'>('Up');
  const [endFoldAngle, setEndFoldAngle] = useState(150);
  const [showStartFoldMenu, setShowStartFoldMenu] = useState(false);
  const [showEndFoldMenu, setShowEndFoldMenu] = useState(false);

  // Angle at each interior fold point (index maps to interior point index: points[1], points[2], ...)
  const [foldAngles, setFoldAngles] = useState<number[]>([]);

  // Config state
  const [material, setMaterial] = useState('');
  const [colour, setColour] = useState('');
  const [colourSide, setColourSide] = useState<'Inside' | 'Outside'>('Outside'); // Which side has the colour
  const [gauge, setGauge] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [flashingLength, setFlashingLength] = useState(0); // length in metres (max 8m)
  // Additional pieces of the SAME drawn profile, each with its OWN material,
  // gauge, colour, quantity and length (and the price/SKU fetched for that
  // combo at the time it was added). The fields below edit the "next" piece;
  // "+ Add more length" commits it here. Add to Cart adds every entry (the
  // committed ones plus the pending field) as its own cart line.
  type LengthEntry = {
    material: string; gauge: string; colour: string; colourSide: 'Inside' | 'Outside';
    length: number; qty: number; unitPrice: number; sku: string;
    // Per-metre rate BEFORE the branch customer discount (when one applied), so
    // the summary can strike it through next to the discounted unitPrice — the
    // same way the normal product configurator shows baseRateBeforeDiscount.
    unitPriceBeforeDiscount?: number;
  };
  const [lengthEntries, setLengthEntries] = useState<LengthEntry[]>([]);
  const [tagName, setTagName] = useState('');

  // Load saved flashing config from localStorage (for Edit Flashing)
  useEffect(() => {
    try {
      const saved = localStorage.getItem('flashingConfig');
      if (saved) {
        const cfg = JSON.parse(saved);
        if (cfg.segments?.length > 0) setSegments(cfg.segments);
        if (cfg.tapered) setTapered(true);
        if (cfg.backSegments?.length > 0) setBackSegments(cfg.backSegments);
        // Re-derive the drawing from the saved lengths so the loaded shape is
        // proportional even if it was saved under the old freehand model.
        if (cfg.points?.length > 0) {
          setPoints(cfg.segments?.length > 0 ? layoutPoints(cfg.points, cfg.segments) : cfg.points);
        }
        if (cfg.foldAngles) setFoldAngles(cfg.foldAngles);
        if (cfg.colourSide) setColourSide(cfg.colourSide);
        if (cfg.quantity) setQuantity(cfg.quantity);
        if (cfg.flashingLength) setFlashingLength(cfg.flashingLength);
        if (cfg.tagName) setTagName(cfg.tagName);
        if (cfg.startFold) setStartFold(cfg.startFold);
        if (cfg.startFoldMm) setStartFoldMm(cfg.startFoldMm);
        if (cfg.startFoldAngle) setStartFoldAngle(cfg.startFoldAngle);
        if (cfg.startFoldDir) setStartFoldDir(cfg.startFoldDir);
        if (cfg.endFold) setEndFold(cfg.endFold);
        if (cfg.endFoldMm) setEndFoldMm(cfg.endFoldMm);
        if (cfg.endFoldAngle) setEndFoldAngle(cfg.endFoldAngle);
        if (cfg.endFoldDir) setEndFoldDir(cfg.endFoldDir);
      }
    } catch { /* ignore */ }
  }, []);

  // Keep segments array in sync with points count
  useEffect(() => {
    if (points.length >= 2 && segments.length !== points.length - 1) {
      const newSegments: Segment[] = [];
      for (let i = 0; i < points.length - 1; i++) {
        newSegments.push(segments[i] || { lengthMm: 0 });
      }
      setSegments(newSegments);
    }
  }, [points.length, segments]);

  // Keep the tapered "back" lengths aligned with the drawn segment count. New
  // back segments default to the matching front length so a back the user hasn't
  // touched equals the front (no taper) until they change it.
  useEffect(() => {
    setBackSegments((prev) => {
      if (prev.length === segments.length) return prev;
      return segments.map((s, i) => prev[i] || { lengthMm: s.lengthMm });
    });
  }, [segments]);

  // Keep foldAngles in sync with interior points count
  useEffect(() => {
    const interiorCount = Math.max(0, points.length - 2);
    if (foldAngles.length !== interiorCount) {
      const newAngles: number[] = [];
      for (let i = 0; i < interiorCount; i++) {
        newAngles.push(foldAngles[i] ?? 90); // default 90°
      }
      setFoldAngles(newAngles);
    }
  }, [points.length, foldAngles]);

  // Reset colour when material changes
  useEffect(() => {
    setColour('');
  }, [material]);

  // ── CALCULATIONS ──

  // Fold mm contributes to the total girth shown in the UI (and sent for
  // pricing). The fold-type count bump (Hook = +1, Squash = +2, Semi Squash
  // = +1) is backend-only and not reflected in the displayed Folds counter.
  const foldTypeExtraFolds = (t: FoldType): number =>
    t === 'Hook Fold' ? 1 : t === 'Squash Fold' ? 2 : t === 'Semi Squash Fold' ? 1 : 0;
  const startFoldExtraMm = startFold !== 'Nothing' ? startFoldMm : 0;
  const endFoldExtraMm = endFold !== 'Nothing' ? endFoldMm : 0;
  const segmentsGirth = segments.reduce((sum, s) => sum + s.lengthMm, 0);
  const totalGirth = segmentsGirth + startFoldExtraMm + endFoldExtraMm;
  // Tapered back girth — same start/end folds as the front, only the segment
  // lengths differ. 0 when not tapered so `billedGirth` collapses to the front.
  const backSegmentsGirth = backSegments.reduce((sum, s) => sum + s.lengthMm, 0);
  const backGirth = tapered ? backSegmentsGirth + startFoldExtraMm + endFoldExtraMm : 0;
  // A tapered piece is cut from coil sized for its widest end, so it's priced
  // and coded on the highest total girth of the two ends.
  const billedGirth = Math.max(totalGirth, backGirth);
  // Interior bend points = the drawn folds. A straight strip (no bends) is
  // still counted and priced as a single fold, so floor at 1 once at least one
  // line is drawn: a straight line "takes as" 1 fold and a one-fold profile
  // stays 1 fold. This flows into the G{folds}F SKU/price lookup, so it applies
  // to both Branch and Franchise (pricing is scope-shared).
  const drawnFolds = Math.max(0, points.length - 2);
  const foldCount = points.length >= 2 ? Math.max(1, drawnFolds) : drawnFolds;
  const roundedGirth = roundUpGirth(billedGirth);
  const pricingRoundedGirth = roundedGirth;
  const pricingFoldCount = foldCount + foldTypeExtraFolds(startFold) + foldTypeExtraFolds(endFold);

  // Signed BEND angle at interior point `i`, measured live from the geometry so
  // it updates as the point is dragged. |value| = how far the segment turns from
  // straight (0 = straight, 90 = right angle, 140 = sharp — the opening between
  // the two segments is 180 − |value|, so 140 ⇒ a 40° V). Sign = bend direction
  // (− left, + right) — the same convention the angle editor writes.
  const signedAngleAt = (pts: Point[], i: number): number => {
    if (i <= 0 || i >= pts.length - 1) return 0;
    const prev = pts[i - 1], curr = pts[i], next = pts[i + 1];
    const inA = Math.atan2(curr.y - prev.y, curr.x - prev.x);
    const outA = Math.atan2(next.y - curr.y, next.x - curr.x);
    let turn = ((outA - inA) * 180) / Math.PI;
    while (turn > 180) turn -= 360;
    while (turn < -180) turn += 360;
    return Math.round(-turn);
  };

  // Open the angle editor on a fold point, seeding the stored value with the
  // current measured angle so the input starts from the real shape.
  const openAngleEditor = (i: number) => {
    const a = signedAngleAt(points, i);
    setFoldAngles((prev) => { const n = [...prev]; n[i - 1] = a; return n; });
    setAngleText(String(a));
    setEditingAngle(i);
  };

  // Press-brake / coil-width limit checks. Flagged independently so the UI can
  // highlight the offending input AND block Add to Cart without ambiguity.
  const foldsExceeded = foldCount > MAX_FOLDS;
  const lengthExceeded = flashingLength > MAX_LENGTH_M;
  const girthExceeded = billedGirth > MAX_GIRTH_MM;
  const hasLimitViolation = foldsExceeded || lengthExceeded || girthExceeded;

  // Price lookup state — fetched from backend based on girth + folds + material + thickness
  const [lookupPrice, setLookupPrice] = useState<number | null>(null);
  const [lookupSku, setLookupSku] = useState('');
  const [priceLoading, setPriceLoading] = useState(false);
  // Pre-discount per-metre rate + the branch customer discount % the backend
  // applied (both undefined/0 when no discount — franchise, no customer, or an
  // unmanaged tier). Used to strike the original rate through in the summary.
  const [lookupBaseRate, setLookupBaseRate] = useState<number | null>(null);
  const [lookupDiscountPct, setLookupDiscountPct] = useState<number>(0);

  // Fetch price from backend when girth/folds/material/gauge/colour changes.
  // Colour is sent so the backend can match colour-suffixed SKUs (e.g.
  // "FC1000G1F-IR" for Ironstone) — that's the format the bulk Excel
  // importer uses for coloured materials.
  useEffect(() => {
    if (totalGirth <= 0 || !material) { setLookupPrice(null); setLookupSku(''); setLookupBaseRate(null); setLookupDiscountPct(0); return; }
    const thickness = parseFloat(gauge) || 0.55;

    setPriceLoading(true);
    import('@/lib/axios').then(({ default: api }) => {
      api.get(`/products/flashing-price`, {
        params: {
          girth: pricingRoundedGirth,
          folds: pricingFoldCount,
          material: material.toUpperCase(),
          thickness,
          ...(colour ? { colour } : {}),
        },
      })
        .then((res: any) => {
          const d = res.data?.data;
          setLookupPrice(d?.price ?? null);
          setLookupSku(d?.sku || `FC${pricingRoundedGirth}G${pricingFoldCount}F`);
          // baseRateBeforeDiscount is present only when a branch discount applied.
          setLookupBaseRate(typeof d?.baseRateBeforeDiscount === 'number' ? d.baseRateBeforeDiscount : null);
          setLookupDiscountPct(typeof d?.discountPercent === 'number' ? d.discountPercent : 0);
        })
        .catch(() => { setLookupPrice(null); setLookupSku(''); setLookupBaseRate(null); setLookupDiscountPct(0); })
        .finally(() => setPriceLoading(false));
    });
  }, [pricingRoundedGirth, pricingFoldCount, material, gauge, colour, totalGirth]);

  const unitPrice = lookupPrice ?? 0;
  // Every piece to be added: the committed entries plus the value currently in
  // the Length field (the "pending" piece — uses the live material/gauge/colour
  // selection and its fetched price). Used for the summary totals and Add to Cart.
  const pendingEntry: LengthEntry | null =
    flashingLength > 0 && material && gauge && colour
      ? { material, gauge, colour, colourSide, length: flashingLength, qty: quantity, unitPrice, sku: lookupSku || '', unitPriceBeforeDiscount: lookupBaseRate ?? undefined }
      : null;
  const allLengthEntries: LengthEntry[] = [...lengthEntries, ...(pendingEntry ? [pendingEntry] : [])];
  const totalLengthMetres = allLengthEntries.reduce((s, e) => s + e.length * e.qty, 0);
  const totalPieces = allLengthEntries.reduce((s, e) => s + e.qty, 0);
  const lineTotal = allLengthEntries.reduce((s, e) => s + e.unitPrice * e.length * e.qty, 0);
  // Pre-discount total (each entry falls back to its own rate when it carries no
  // discount) and the resulting savings — drives the struck-through original
  // total and the "Customer discount" line in the summary.
  const lineTotalBeforeDiscount = allLengthEntries.reduce(
    (s, e) => s + (e.unitPriceBeforeDiscount ?? e.unitPrice) * e.length * e.qty, 0);
  const totalSavings = lineTotalBeforeDiscount - lineTotal;
  const hasDiscount = totalSavings > 0.005;
  const effectiveDiscountPct = hasDiscount && lineTotalBeforeDiscount > 0
    ? Math.round((totalSavings / lineTotalBeforeDiscount) * 1000) / 10
    : 0;

  // ── DRAWING HANDLERS ──

  const getSvgPoint = useCallback((e: React.MouseEvent): Point => {
    const svg = svgRef.current;
    const rect = svg?.getBoundingClientRect();
    // Guard a zero-size / missing rect (SVG hidden or mid-layout) so we never
    // produce NaN/Infinity coordinates that could poison the drawing.
    if (!rect || !rect.width || !rect.height) return { x: vbMinX, y: vbMinY };
    return {
      x: Math.round(vbMinX + ((e.clientX - rect.left) / rect.width) * vbW),
      y: Math.round(vbMinY + ((e.clientY - rect.top) / rect.height) * vbH),
    };
  }, [vbMinX, vbMinY, vbW, vbH]);

  const handleSvgClick = useCallback((e: React.MouseEvent) => {
    // Don't add a point if we just finished dragging
    if (wasDragging.current) { wasDragging.current = false; return; }
    if (draggingIdx !== null) return;
    const target = e.target as SVGElement;
    if (target.closest('.point-handle')) return;

    // Cap drawn folds at MAX_FOLDS — interior bend points = points.length - 2,
    // so once we already have MAX_FOLDS + 1 points the next click would push
    // past the press limit. Show a toast and ignore.
    if (points.length - 1 >= MAX_FOLDS) {
      toast.error(`Maximum ${MAX_FOLDS} folds — remove a point or start a new flashing`);
      return;
    }

    const pt = getSvgPoint(e);
    setPoints((prev) => [...prev, pt]);
    setSegments((prev) => [...prev, { lengthMm: 0 }]);
  }, [draggingIdx, getSvgPoint, points.length]);

  const handlePointMouseDown = useCallback((idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setDraggingIdx(idx);
    wasDragging.current = false;
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (draggingIdx === null) return;
    wasDragging.current = true;
    const pt = getSvgPoint(e);
    setPoints((prev) => {
      const next = [...prev];
      next[draggingIdx] = pt;
      return next;
    });
  }, [draggingIdx, getSvgPoint]);

  const handleMouseUp = useCallback(() => {
    if (draggingIdx !== null) {
      setDraggingIdx(null);
      // Dragging changes a segment's DIRECTION (the angle). Re-apply the typed
      // lengths so the segment snaps back to its proper proportional length.
      setPoints((prev) => layoutPoints(prev, segments));
    }
  }, [draggingIdx, segments]);

  // Remove first segment/point
  const removeFirst = () => {
    if (points.length <= 2) return;
    setPoints((prev) => prev.slice(1));
    setSegments((prev) => prev.slice(1));
  };

  // Remove last segment/point
  // const removeLast = () => {
  //   if (points.length <= 2) return;
  //   setPoints((prev) => prev.slice(0, -1));
  //   setSegments((prev) => prev.slice(0, -1));
  // };

  const resetDiagram = () => {
    setPoints([]);
    setSegments([]);
    setTapered(false);
    setBackSegments([]);
    setStartFold('Nothing');
    setStartFoldMm(10);
    setStartFoldDir('Up');
    setStartFoldAngle(150);
    setEndFold('Nothing');
    setEndFoldMm(10);
    setEndFoldDir('Up');
    setEndFoldAngle(150);
    setFoldAngles([]);
    setColourSide('Outside');
    setFlashingLength(0);
    setTagName('');
  };

  const updateSegmentLength = (idx: number, value: number) => {
    setSegments((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], lengthMm: Math.max(0, Math.min(8000, value)) };
      return next;
    });
  };

  // Per-segment length for the tapered BACK end (same profile, different mm).
  const updateBackSegmentLength = (idx: number, value: number) => {
    setBackSegments((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], lengthMm: Math.max(0, Math.min(8000, value)) };
      return next;
    });
  };

  // Drag a Far-end point to set the length of the segment that ends at it —
  // no typing required (mirrors the near-end "draw, don't enter" interaction).
  // Point `i` (i >= 1) is the movable end of segment `i - 1`; point 0 is the
  // fixed anchor. The segment direction is shared with the near end, so we take
  // it from the drawn `points` and project the cursor delta onto it, then divide
  // by the current draw scale to get the length change in mm.
  const handleBackPointMouseDown = useCallback(
    (i: number, e: React.MouseEvent) => {
      e.stopPropagation();
      if (i < 1) return; // point 0 is the fixed anchor — nothing to resize
      const segIdx = i - 1;
      const a = points[i - 1];
      const b = points[i];
      let ux = (b?.x ?? 0) - (a?.x ?? 0);
      let uy = (b?.y ?? 0) - (a?.y ?? 0);
      const dlen = Math.hypot(ux, uy);
      if (dlen > 0.0001) {
        ux /= dlen;
        uy /= dlen;
      } else {
        ux = 1;
        uy = 0;
      }
      const rect = backSvgRef.current?.getBoundingClientRect();
      const scale = layoutWithScale(points, backSegments)?.scale || 1;
      backPointDragRef.current = {
        segIdx,
        startX: e.clientX,
        startY: e.clientY,
        ux,
        uy,
        startLen: backSegments[segIdx]?.lengthMm || 0,
        scale,
        rectW: rect?.width || 1,
        rectH: rect?.height || 1,
        vbW: backVbW,
        vbH: backVbH,
      };
      setBackDraggingIdx(i);
      const onMove = (ev: MouseEvent) => {
        const d = backPointDragRef.current;
        if (!d) return;
        // client px → viewBox units → project onto segment dir → mm
        const dxVb = (ev.clientX - d.startX) * (d.vbW / d.rectW);
        const dyVb = (ev.clientY - d.startY) * (d.vbH / d.rectH);
        const deltaMm = (dxVb * d.ux + dyVb * d.uy) / d.scale;
        updateBackSegmentLength(d.segIdx, Math.round(d.startLen + deltaMm));
      };
      const onUp = () => {
        backPointDragRef.current = null;
        setBackDraggingIdx(null);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [points, backSegments, backVbW, backVbH],
  );

  // Re-draw the profile from the current typed lengths. Call this when a length
  // edit is committed (blur / Enter) so the drawing matches the numbers.
  const applyLengthLayout = useCallback(() => {
    setPoints((prev) => layoutPoints(prev, segments));
  }, [segments]);

  // ── ADD TO CART ──

  // Returns true when the flashing was added to the cart, false on any
  // validation failure — so callers (e.g. Add more length / Buy Now) can react.
  const handleAddToCart = (): boolean => {
    // Franchise: require a selected customer (pricing depends on their class).
    if (!requireCustomerForFranchise()) return false;
    if (quantity < 1) {
      toast.error('Please select a quantity');
      return false;
    }
    if (!tagName.trim()) {
      toast.error('Please enter a tag name for this flashing');
      return false;
    }
    if (points.length < 2) {
      toast.error('Please draw at least one line on the diagram');
      return false;
    }
    // The current selection only needs material/gauge/colour when there's a
    // length typed in the field (a "pending" piece). Already-added pieces carry
    // their own material/gauge/colour.
    if (flashingLength > 0) {
      if (!material) { toast.error('Please select a material'); return false; }
      if (!colour) { toast.error('Please select a colour'); return false; }
      if (!gauge) { toast.error('Please select a gauge'); return false; }
    }
    if (allLengthEntries.length === 0) {
      toast.error(`Please enter the flashing length (max ${MAX_LENGTH_M}m)`);
      return false;
    }
    const missingIdx = segments.findIndex((s) => !s.lengthMm || s.lengthMm <= 0);
    if (missingIdx !== -1) {
      toast.error(`Please enter length (mm) for segment ${String.fromCharCode(65 + missingIdx)}`);
      return false;
    }
    if (tapered) {
      const missingBack = backSegments.findIndex((s) => !s.lengthMm || s.lengthMm <= 0);
      if (missingBack !== -1) {
        toast.error(`Please enter the far-end length (mm) for segment ${String.fromCharCode(65 + missingBack)}`);
        return false;
      }
    }
    // Block the press-limit violations explicitly so the user gets a clear
    // reason rather than a silent failure when the SKU resolver can't find a
    // matching girth/fold combination.
    if (foldsExceeded) {
      toast.error(`Maximum ${MAX_FOLDS} folds — your profile has ${foldCount}. Remove a bend point.`);
      return false;
    }
    if (lengthExceeded) {
      toast.error(`Length must be ${MAX_LENGTH_M}m or less — split longer runs into multiple pieces.`);
      return false;
    }
    if (girthExceeded) {
      toast.error(`Total girth must be ${MAX_GIRTH_MM}mm or less — your profile is ${billedGirth}mm.`);
      return false;
    }

    const label = tagName.trim() || `Custom Flashing`;
    // Attributes shared by every piece (the drawn profile). Material/Gauge/
    // Colour/Length are per-piece and inserted in the loop below.
    const sharedTailAttrs = [
      // For a tapered piece the billed girth is the widest end; record both ends
      // so the workshop can cut the taper.
      // Always the billed (highest) girth — for a tapered piece that's whichever
      // end is widest (near or far). We deliberately show only the highest, not
      // both ends, so the work-order label reads a single clean girth value.
      { attributeName: 'Total Girth', value: `${billedGirth}mm` },
      ...(tapered ? [{ attributeName: 'Tapered', value: 'Yes' }] : []),
      { attributeName: 'Folds', value: String(foldCount) },
      ...(startFold !== 'Nothing' ? [{ attributeName: 'Start Fold', value: `${startFold} — ${startFoldMm}mm, ${startFoldAngle}°, ${startFoldDir === 'Up' ? 'Inside' : 'Outside'}` }] : []),
      ...(endFold !== 'Nothing' ? [{ attributeName: 'End Fold', value: `${endFold} — ${endFoldMm}mm, ${endFoldAngle}°, ${endFoldDir === 'Up' ? 'Inside' : 'Outside'}` }] : []),
      // Save the live measured angle per interior fold point so the stored
      // value always matches the drawn shape (even after dragging).
      ...Array.from({ length: Math.max(0, points.length - 2) }, (_, k) => ({
        attributeName: `Fold ${k + 1} Angle`,
        value: `${signedAngleAt(points, k + 1)}°`,
      })),
      ...segments.map((s, i) => ({
        attributeName: `Segment ${String.fromCharCode(65 + i)}`,
        value: tapered
          ? `${s.lengthMm}mm (near) → ${backSegments[i]?.lengthMm ?? s.lengthMm}mm (far)`
          : `${s.lengthMm}mm`,
      })),
    ];

    // Capture the diagram as an image for the cart
    const diagramImage = captureDiagramImage();

    // Save flashing config to localStorage so Edit can restore it
    try {
      localStorage.setItem('flashingConfig', JSON.stringify({
        points, segments, foldAngles, material, colour, colourSide, gauge, quantity,
        flashingLength, tagName, startFold, startFoldMm, startFoldAngle, startFoldDir,
        endFold, endFoldMm, endFoldAngle, endFoldDir, tapered, backSegments,
      }));
    } catch { /* ignore */ }

    try {
      // One cart line per piece, each with its own material/gauge/colour/length
      // and price, all sharing the same drawn profile.
      allLengthEntries.forEach((entry) => {
        const attrs = [
          { attributeName: 'Tag Name', value: label },
          { attributeName: 'Material', value: entry.material },
          { attributeName: 'Colour', value: entry.colour },
          { attributeName: 'Colour Side', value: entry.colourSide },
          { attributeName: 'Gauge', value: entry.gauge },
          { attributeName: 'Length', value: `${entry.length}m` },
          ...sharedTailAttrs,
        ];
        addItem({
          _id: '',
          product: {
            _id: 'flashing-custom',
            name: `${label} — ${entry.material} ${entry.colour}`,
            slug: 'custom-flashing',
            sku: entry.sku || `FC${roundedGirth}G${foldCount}F`,
            images: diagramImage ? [{ url: diagramImage, alt: `${label} diagram` }] : [],
          },
          selectedAttributes: attrs,
          pricingModel: 'per_metre',
          unitPrice: entry.unitPrice * entry.length,
          length: entry.length,
          quantity: entry.qty,
          lineTotal: entry.unitPrice * entry.length * entry.qty,
        });
      });
      toast.success(
        allLengthEntries.length > 1
          ? `${allLengthEntries.length} flashing pieces added to cart!`
          : 'Custom flashing added to cart!'
      );
      setLengthEntries([]);
      setFlashingLength(0);
      useCartStore.getState().setCartOpen(true);
      return true;
    } catch (err) {
      console.error('Add to cart error:', err);
      toast.error('Failed to add to cart. Please try again.');
      return false;
    }
  };

  // "+ Add more length" — commit the current selection (material, gauge, colour,
  // quantity, length + the price fetched for that combo) as another piece of the
  // same drawn profile, then clear the length so the next piece can be set up.
  const addLengthEntry = () => {
    if (!material) { toast.error('Please select a material'); return; }
    if (!gauge) { toast.error('Please select a gauge'); return; }
    if (!colour) { toast.error('Please select a colour'); return; }
    if (!flashingLength || flashingLength <= 0) {
      toast.error('Enter a length first');
      return;
    }
    if (flashingLength > MAX_LENGTH_M) {
      toast.error(`Each piece must be ${MAX_LENGTH_M}m or less`);
      return;
    }
    if (priceLoading || lookupPrice === null) {
      toast.error('Price still loading — try again in a moment');
      return;
    }
    setLengthEntries((prev) => [
      ...prev,
      { material, gauge, colour, colourSide, length: flashingLength, qty: quantity, unitPrice, sku: lookupSku || '', unitPriceBeforeDiscount: lookupBaseRate ?? undefined },
    ]);
    setFlashingLength(0);
  };

  const removeLengthEntry = (idx: number) => {
    setLengthEntries((prev) => prev.filter((_, i) => i !== idx));
  };

  // ── RENDER ──

  const availableColours = COLOUR_OPTIONS[material] || [];

  // Grid cells represent real millimetres: each box = GRID_MM × GRID_MM mm.
  // The profile is scaled to fit the canvas (layoutWithScale → SVG units per
  // mm), so the cell size in user units is GRID_MM × that scale. Zoom is applied
  // via the viewBox, so cells grow/shrink on screen but always read as 10mm.
  // Falls back to a plain 20-unit decorative grid until a length-driven layout
  // exists (empty / freehand canvas), where there's no mm scale yet.
  const GRID_MM = 10;
  const mmPerUnit = layoutWithScale(points, segments)?.scale ?? null;
  const gridUnits = mmPerUnit ? GRID_MM * mmPerUnit : 20;

  // Capture SVG diagram as a data URL image for cart
  const captureDiagramImage = (): string => {
    try {
      const svg = svgRef.current;
      if (!svg || points.length < 2) return '';

      // Calculate bounding box of all points with padding. The length labels sit
      // ~45px outside each segment, so pad generously to keep them from being
      // clipped at the edges of the cropped diagram.
      const pad = 95;
      const minX = Math.min(...points.map(p => p.x)) - pad;
      const minY = Math.min(...points.map(p => p.y)) - pad;
      const maxX = Math.max(...points.map(p => p.x)) + pad;
      const maxY = Math.max(...points.map(p => p.y)) + pad;
      const w = maxX - minX;
      const h = maxY - minY;

      // Clone SVG and crop viewBox to the drawing area
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('viewBox', `${minX} ${minY} ${w} ${h}`);
      clone.setAttribute('width', String(w));
      clone.setAttribute('height', String(h));

      // White background instead of grid
      const gridRect = clone.querySelector('rect');
      if (gridRect) gridRect.setAttribute('fill', 'white');

      // Thicken the black profile outline so the folded shape reads as a strong,
      // bold line when the diagram is rasterised small inside the work-order PDF.
      clone.querySelectorAll('path').forEach((p) => {
        if ((p.getAttribute('stroke') || '').toLowerCase() === '#111111') {
          p.setAttribute('stroke-width', '6');
        }
      });

      // Remove instruction text and colour label
      clone.querySelectorAll('text').forEach(t => {
        const txt = t.textContent || '';
        if (txt.includes('Click to add') || txt.includes('Colour')) t.remove();
      });

      // The on-screen segment length labels are HTML <foreignObject> elements.
      // Tailwind classes (incl. font-bold) don't apply once the SVG is
      // rasterised to an image, so they'd render thin or not at all. Replace
      // each with a native, BOLD SVG <text> "<len>mm" so the PDF diagram shows
      // crisp bold measurements. The foreignObjects appear in segment order.
      const SVGNS = 'http://www.w3.org/2000/svg';
      Array.from(clone.querySelectorAll('foreignObject')).forEach((fo, i) => {
        const parent = fo.parentNode;
        const x = parseFloat(fo.getAttribute('x') || '0');
        const y = parseFloat(fo.getAttribute('y') || '0');
        const w = parseFloat(fo.getAttribute('width') || '0');
        const h = parseFloat(fo.getAttribute('height') || '0');
        fo.remove();
        const seg = segments[i];
        if (!parent || !seg || seg.lengthMm <= 0) return;
        const t = document.createElementNS(SVGNS, 'text');
        t.setAttribute('x', String(x + w / 2));
        t.setAttribute('y', String(y + h / 2));
        t.setAttribute('text-anchor', 'middle');
        t.setAttribute('dominant-baseline', 'middle');
        t.setAttribute('font-family', 'Arial, Helvetica, sans-serif');
        t.setAttribute('font-size', '26');
        t.setAttribute('font-weight', 'bold');
        t.setAttribute('fill', '#1e3a8a');
        t.textContent = `${seg.lengthMm}`;
        parent.appendChild(t);
      });

      // Native SVG <text> labels (angles, fold labels) use Tailwind classes for
      // weight/colour, which also don't survive rasterisation — pin them to
      // explicit bold + fill so the whole diagram reads bold in the PDF.
      clone.querySelectorAll('text').forEach((t) => {
        const cls = t.getAttribute('class') || '';
        if (!t.getAttribute('font-weight')) t.setAttribute('font-weight', 'bold');
        if (!t.getAttribute('font-family')) t.setAttribute('font-family', 'Arial, Helvetica, sans-serif');
        if (!t.getAttribute('fill')) {
          t.setAttribute('fill', /red/.test(cls) ? '#dc2626' : '#1e3a8a');
        }
      });

      const svgData = new XMLSerializer().serializeToString(clone);
      return `data:image/svg+xml,${encodeURIComponent(svgData)}`;
    } catch {
      return '';
    }
  };

  // Draw fold indicator at start/end using actual angle
  // Up = inside the diagram, Down = outside the diagram
  const renderFoldIndicator = (point: Point, foldType: FoldType, isStart: boolean, pts: Point[] = points) => {
    if (foldType === 'Nothing') return null;
    const foldMm = isStart ? startFoldMm : endFoldMm;
    const foldDir = isStart ? startFoldDir : endFoldDir;
    const foldAngle = isStart ? startFoldAngle : endFoldAngle;
    if (foldMm <= 0) return null;

    const secondPoint = isStart ? pts[1] : pts[pts.length - 2];
    if (!secondPoint) return null;

    // Direction along the line FROM the endpoint TOWARD its neighbor
    const dx = secondPoint.x - point.x;
    const dy = secondPoint.y - point.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len === 0) return null;

    // Angle of the line segment in radians
    const lineAngle = Math.atan2(dy, dx);

    // Perpendicular direction sign: Up (inside) vs Down (outside)
    const sign = foldDir === 'Up' ? -1 : 1;

    // Determine the OUTWARD perpendicular direction using the flashing's
    // centroid — "outward" = away from the rest of the shape. Needed because
    // a naive perpendicular doesn't know which side is actually outside for
    // bent shapes (L-shapes, U-shapes, etc.).
    let outwardX = -dy / len;
    let outwardY = dx / len;
    if (pts.length >= 3) {
      const cx = pts.reduce((s, pt) => s + pt.x, 0) / pts.length;
      const cy = pts.reduce((s, pt) => s + pt.y, 0) / pts.length;
      const testX = point.x + outwardX * 20;
      const testY = point.y + outwardY * 20;
      const distOut = (testX - cx) ** 2 + (testY - cy) ** 2;
      const distHere = (point.x - cx) ** 2 + (point.y - cy) ** 2;
      if (distOut < distHere) {
        outwardX = -outwardX;
        outwardY = -outwardY;
      }
    }

    // Scale fold line length proportionally (1mm = ~0.8px in SVG, min 25px for visibility)
    const foldLen = Math.max(25, foldMm * 0.8);

    // The fold goes perpendicular to the line (90 degrees)
    const perpAngle = lineAngle + (sign * Math.PI / 2);
    const foldEndX = point.x + Math.cos(perpAngle) * foldLen;
    const foldEndY = point.y + Math.sin(perpAngle) * foldLen;

    // Convert fold angle to radians — angle is measured from the fold line back
    const angleRad = (foldAngle * Math.PI) / 180;

    // Label
    const foldLabel = foldType === 'Hook Fold' ? 'HF' : foldType === 'Squash Fold' ? 'SF' : 'SSF';

    // Default label position (for hook / semi-squash) — past the perpendicular fold-end
    let labelX = foldEndX + (foldEndX - point.x) * 0.5;
    let labelY = foldEndY + (foldEndY - point.y) * 0.5;

    let foldPath = '';
    let squashRefPath = '';   // short black reference line for Squash Fold (angle indicator)
    if (foldType === 'Hook Fold') {
      // Hook: single line from the endpoint showing the hook direction
      // hookSign: -1 for Inside, +1 for Outside (flipped for end point)
      const hookSign = isStart ? sign : -sign;
      // True geometric mirror: hookSign * (π/2 - angleRad) ensures
      // Inside and Outside are symmetric reflections about the line
      const hookAngle = lineAngle + hookSign * (Math.PI / 2 - angleRad);
      const hookX = point.x + Math.cos(hookAngle) * foldLen;
      const hookY = point.y + Math.sin(hookAngle) * foldLen;
      foldPath = `M ${point.x} ${point.y} L ${hookX} ${hookY}`;
    } else if (foldType === 'Squash Fold') {
      // Squash fold: starts on the main blue line above the endpoint, slants
      // down-and-outward as a 45° red line, then CURVES back to the endpoint
      // on the blue line — closes the shape smoothly.
      const axisX = -dx / len;       // line continuation (past the endpoint)
      const axisY = -dy / len;
      const alongX = dx / len;       // along main line toward secondPoint
      const alongY = dy / len;
      const latX = outwardX * sign;
      const latY = outwardY * sign;

      // A: start point on the blue line, above the endpoint
      const startOffset = Math.max(20, foldMm * 1.8);
      const startX = point.x + alongX * startOffset;
      const startY = point.y + alongY * startOffset;

      // 45° direction — halfway between axis (past endpoint) and lat (outward)
      const dirX = (axisX + latX) / Math.SQRT2;
      const dirY = (axisY + latY) / Math.SQRT2;

      const lineLen = Math.max(20, foldMm * 1.2);

      // B: end of the straight 45° red line
      const midX = startX + dirX * lineLen;
      const midY = startY + dirY * lineLen;

      // Curve from B back to the endpoint. First control continues slightly
      // in the 45° direction, second control approaches from the outward side.
      const curveReach = Math.max(8, foldMm * 0.45);
      const cC1X = midX + dirX * curveReach;
      const cC1Y = midY + dirY * curveReach;
      const cC2X = point.x + latX * curveReach * 0.9 + axisX * curveReach * 0.3;
      const cC2Y = point.y + latY * curveReach * 0.9 + axisY * curveReach * 0.3;

      foldPath =
        `M ${startX} ${startY} ` +
        `L ${midX} ${midY} ` +
        `C ${cC1X} ${cC1Y} ${cC2X} ${cC2Y} ${point.x} ${point.y}`;

      labelX = midX + dirX * 20 + latX * 7;
      labelY = midY + dirY * 20 + latY * 7;
    } else if (foldType === 'Semi Squash Fold') {
      // Semi squash: inverted-U (∩) hairpin. The 180° bend sits AT the
      // endpoint — two parallel legs extend outward along the main-line axis,
      // joined by a rounded arch that bulges past the endpoint.
      const axisX = dx / len;                   // along main line toward secondPoint
      const axisY = dy / len;
      const latX = outwardX * sign;             // outward side (flipped by Up/Down)
      const latY = outwardY * sign;

      // Gap width follows the fold angle: 180° ≈ squashed flat (narrow gap),
      // smaller angles open the arch wider.
      const openness = Math.max(0.5, Math.min(1, (200 - foldAngle) / 100));
      const uLen = Math.max(38, foldMm * 1.2);
      const uGap = Math.max(16, foldMm * 0.9 * openness);

      // Leg 1 runs along the main line from its far end back to the endpoint.
      const leg1FarX = point.x + axisX * uLen;
      const leg1FarY = point.y + axisY * uLen;
      // Leg 2 is parallel, offset outward by uGap.
      const leg2StartX = point.x + latX * uGap;
      const leg2StartY = point.y + latY * uGap;
      const leg2FarX = leg2StartX + axisX * uLen;
      const leg2FarY = leg2StartY + axisY * uLen;

      // Arch bulges past the endpoint (−axis direction) to form the ∩ top.
      const ctrl = uGap * 0.9;
      foldPath =
        `M ${leg1FarX} ${leg1FarY} ` +
        `L ${point.x} ${point.y} ` +
        `C ${point.x - axisX * ctrl} ${point.y - axisY * ctrl} ` +
        `${leg2StartX - axisX * ctrl} ${leg2StartY - axisY * ctrl} ` +
        `${leg2StartX} ${leg2StartY} ` +
        `L ${leg2FarX} ${leg2FarY}`;

      labelX = point.x + axisX * (uLen + 12) + latX * (uGap * 0.5 + 4);
      labelY = point.y + axisY * (uLen + 12) + latY * (uGap * 0.5 + 4);
    }

    const strokeColor = foldType === 'Squash Fold' ? '#991b1b' : '#dc2626';
    const strokeW = foldType === 'Squash Fold' ? 2.5 : 2.5;

    return (
      <g key={`fold-${isStart ? 'start' : 'end'}`}>
        <path
          d={foldPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeW}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {squashRefPath && (
          <path
            d={squashRefPath}
            fill="none"
            stroke="#111111"
            strokeWidth="3"
            strokeLinecap="round"
          />
        )}
        {/* Fold label with mm and angle */}
        <text
          x={labelX}
          y={labelY}
          textAnchor="middle"
          className="text-[9px] font-bold fill-red-600 select-none pointer-events-none"
        >
          {foldLabel} {foldMm}mm
        </text>
        <text
          x={labelX}
          y={labelY + 11}
          textAnchor="middle"
          className="text-[8px] fill-red-500 select-none pointer-events-none"
        >
          {foldAngle}°
        </text>
      </g>
    );
  };

  // One read-only mini cross-section drawing — profile path, colour-side line,
  // per-segment length dimensions and fold-angle labels (a 90° bend is left
  // blank). Auto-fitted to its own viewBox. Used by the "2D" (Near+Far) view.
  const renderMiniProfile = (pts: Point[], lengthsMm: number[], stroke: string, label: string) => {
    if (pts.length < 2) return null;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const pad = 72;
    const minX = Math.min(...xs), minY = Math.min(...ys);
    const vbW = Math.max(...xs) - minX + pad * 2;
    const vbH = Math.max(...ys) - minY + pad * 2;
    // Bail on degenerate/non-finite geometry rather than emit a broken viewBox.
    if (![minX, minY, vbW, vbH].every(Number.isFinite) || vbW <= 0 || vbH <= 0) return null;
    const sign = colourSide === 'Inside' ? 1 : -1;
    const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
    const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
    return (
      <div className="flex-1 rounded-2xl border-2 border-dashed border-steel-300 bg-steel-50/50 overflow-hidden">
        <div className="px-3 pt-2 text-xs font-semibold" style={{ color: stroke }}>{label}</div>
        <svg viewBox={`${minX - pad} ${minY - pad} ${vbW} ${vbH}`} className="w-full h-[240px] sm:h-[300px]">
          <path d={pointsToSvgPath(pts)} fill="none" stroke={stroke} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

          {/* Colour-side line + per-segment length dimension */}
          {pts.map((p, i) => {
            if (i === pts.length - 1) return null;
            const next = pts[i + 1];
            const dx = next.x - p.x, dy = next.y - p.y;
            const len = Math.hypot(dx, dy) || 1;
            const perpX = -dy / len, perpY = dx / len, off = 6;
            const midX = (p.x + next.x) / 2, midY = (p.y + next.y) / 2;
            // Offset the length label to the OUTSIDE of the segment: pick whichever
            // perpendicular direction points further from the shape centroid, then
            // place the number at the segment midpoint along it (never on the line).
            const d1 = (midX + perpX - cx) ** 2 + (midY + perpY - cy) ** 2;
            const d2 = (midX - perpX - cx) ** 2 + (midY - perpY - cy) ** 2;
            const outX = d1 > d2 ? perpX : -perpX;
            const outY = d1 > d2 ? perpY : -perpY;
            const mm = lengthsMm[i] || 0;
            return (
              <g key={`seg-${i}`}>
                <line
                  x1={p.x + perpX * off * sign} y1={p.y + perpY * off * sign}
                  x2={next.x + perpX * off * sign} y2={next.y + perpY * off * sign}
                  stroke="#dc2626" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.8" />
                {mm > 0 && (
                  <text
                    x={midX + outX * 34} y={midY + outY * 34}
                    textAnchor="middle" dominantBaseline="middle"
                    fontSize="18" fontWeight="bold" fill="#1d4ed8"
                    stroke="#ffffff" strokeWidth="4" paintOrder="stroke"
                  >
                    {mm}
                  </text>
                )}
              </g>
            );
          })}

        </svg>
      </div>
    );
  };

  // Per-segment length editor (A/B/C rows; Near + Far columns when tapered).
  // Column-major DOM order so Tab runs DOWN Near then DOWN Far. Reused beside
  // the drawing canvas and inside the "2D" view.
  const renderLengthBoxes = () => {
    if (segments.length === 0) return null;
    return (
      <div className="mt-2 rounded-lg border border-steel-200 px-2 py-2">
        <div
          className={cn('grid gap-1', tapered ? 'grid-cols-[0.7rem_1fr_1fr]' : 'grid-cols-[0.7rem_1fr]')}
          style={{ gridTemplateRows: `auto repeat(${segments.length}, auto)` }}
        >
          {/* Header row */}
          <div style={{ gridColumn: 1, gridRow: 1 }} />
          <div style={{ gridColumn: 2, gridRow: 1 }} className="text-[9px] font-semibold text-steel-500">
            {tapered ? 'Near (mm)' : 'Length (mm)'}
          </div>
          {tapered && (
            <div style={{ gridColumn: 3, gridRow: 1 }} className="text-[9px] font-semibold text-steel-500">Far (mm)</div>
          )}

          {/* Row letters */}
          {segments.map((_, i) => (
            <span key={`lbl-${i}`} style={{ gridColumn: 1, gridRow: i + 2 }} className="self-center text-[9px] font-bold text-steel-700">
              {String.fromCharCode(65 + i)}
            </span>
          ))}

          {/* Near inputs — tabbed first, top→bottom */}
          {segments.map((s, i) => (
            <input
              key={`near-${i}`}
              type="number"
              min={0}
              value={s.lengthMm || ''}
              onChange={(e) => updateSegmentLength(i, parseInt(e.target.value) || 0)}
              onBlur={applyLengthLayout}
              style={{ gridColumn: 2, gridRow: i + 2 }}
              className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center text-steel-900 outline-none focus:border-brand-500"
            />
          ))}

          {/* Far inputs — tabbed after every Near, top→bottom */}
          {tapered && segments.map((_, i) => (
            <input
              key={`far-${i}`}
              type="number"
              min={0}
              value={backSegments[i]?.lengthMm || ''}
              onChange={(e) => updateBackSegmentLength(i, parseInt(e.target.value) || 0)}
              style={{ gridColumn: 3, gridRow: i + 2 }}
              className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center text-steel-900 outline-none focus:border-brand-500"
            />
          ))}
        </div>
      </div>
    );
  };

  // "2D" view — the near and far cross-sections side by side (same folds, their
  // own lengths), each with its blue length dimensions. Read-only; lengths are
  // set in the Near/Far boxes beside the drawing canvas.
  const renderBothView = () => (
    <div className="mt-1 flex flex-col md:flex-row gap-3">
      {renderMiniProfile(layoutPoints(points, segments), segments.map((s) => s.lengthMm || 0), '#111111', 'Near')}
      {renderMiniProfile(layoutPoints(points, backSegments), segments.map((_, i) => backSegments[i]?.lengthMm || 0), '#d97706', 'Far')}
    </div>
  );

  // Tapered BACK canvas — the SAME drawn shape laid out with the back-end
  // segment lengths. Shape/folds/colour side are read-only (shared with the
  // front); only the per-segment back lengths are editable, via the inline
  // labels. Returns null until there's a shape and back lengths to show.
  const renderBackCanvas = () => {
    const backPts = layoutPoints(points, backSegments);
    if (backPts.length < 2) return null;
    const cx = backPts.reduce((s, pt) => s + pt.x, 0) / backPts.length;
    const cy = backPts.reduce((s, pt) => s + pt.y, 0) / backPts.length;
    return (
      <div className="mt-4">
        <div className="text-xs font-semibold text-amber-600 mb-1">
          Far end — 2D profile (same folds/angles as the near end)
        </div>
        {backGirth === totalGirth && (
          <div className="text-[11px] text-steel-500 mb-2">
            The far end currently matches the near end, so this looks the same as the Near view.
            <b className="text-steel-700">Drag the amber points</b> to set the far lengths and taper the piece.
          </div>
        )}
        <div className="relative rounded-2xl border-2 border-dashed border-steel-300 bg-steel-50/50 overflow-hidden">
          {/* Zoom controls */}
          <div className="absolute right-3 top-3 z-10 flex flex-col overflow-hidden rounded-lg border border-steel-300 bg-white shadow-sm">
            <button type="button" aria-label="Zoom in" onClick={() => zoomBackAt(backZoom + 0.5, 0.5, 0.5)} className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-steel-600 transition-colors hover:bg-steel-50 hover:text-brand-600">+</button>
            <div className="h-px bg-steel-200" />
            <button type="button" aria-label="Zoom out" onClick={() => zoomBackAt(backZoom - 0.5, 0.5, 0.5)} className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-steel-600 transition-colors hover:bg-steel-50 hover:text-brand-600">−</button>
            <div className="h-px bg-steel-200" />
            <button type="button" aria-label="Reset zoom" onClick={resetBackView} className="flex h-7 w-8 items-center justify-center text-[10px] font-bold text-steel-500 transition-colors hover:bg-steel-50 hover:text-brand-600">{Math.round(backZoom * 100)}%</button>
          </div>
          <svg
            ref={backSvgRef}
            viewBox={`${backPan.x} ${backPan.y} ${backVbW} ${backVbH}`}
            className="w-full h-[300px] sm:h-[360px]"
          >
            {/* Reuses the front svg's #grid pattern (same document) */}
            <rect x="-500" y="-400" width="1700" height="1200" fill="url(#grid)" />

            {/* Profile path (read-only) — amber so the Far view reads as distinct
                from the black Near profile even when the shapes match. */}
            <path d={pointsToSvgPath(backPts)} fill="none" stroke="#d97706" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

            {/* Colour-side dashed line */}
            {backPts.map((p, i) => {
              if (i === backPts.length - 1) return null;
              const next = backPts[i + 1];
              const dx = next.x - p.x, dy = next.y - p.y;
              const len = Math.sqrt(dx * dx + dy * dy) || 1;
              const perpX = -dy / len, perpY = dx / len;
              const sign = colourSide === 'Inside' ? 1 : -1;
              const off = 6;
              return (
                <line key={`bcs-${i}`}
                  x1={p.x + perpX * off * sign} y1={p.y + perpY * off * sign}
                  x2={next.x + perpX * off * sign} y2={next.y + perpY * off * sign}
                  stroke="#dc2626" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.8" />
              );
            })}

            {/* Fold triangles at interior points (read-only) */}
            {backPts.map((p, i) => {
              if (i === 0 || i === backPts.length - 1 || backPts.length < 3) return null;
              const prev = backPts[i - 1];
              const dx1 = p.x - prev.x, dy1 = p.y - prev.y;
              const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1) || 1;
              const nx1 = dx1 / len1, ny1 = dy1 / len1;
              const perpX = -ny1, perpY = nx1;
              const triSize = 7;
              const sign = colourSide === 'Inside' ? 1 : -1;
              return (
                <polygon key={`bfold-${i}`}
                  points={`${p.x + perpX * triSize * sign},${p.y + perpY * triSize * sign} ${p.x + nx1 * 4},${p.y + ny1 * 4} ${p.x - nx1 * 4},${p.y - ny1 * 4}`}
                  fill="#000000" stroke="#000000" strokeWidth="0.5" />
              );
            })}

            {/* Editable BACK segment-length labels (positioned outside the shape) */}
            {backPts.map((p, i) => {
              if (i === backPts.length - 1) return null;
              const seg = backSegments[i];
              if (!seg) return null;
              const next = backPts[i + 1];
              const dx = next.x - p.x, dy = next.y - p.y;
              const len = Math.sqrt(dx * dx + dy * dy) || 1;
              const midX = (p.x + next.x) / 2, midY = (p.y + next.y) / 2;
              const perpX1 = -dy / len, perpY1 = dx / len;
              const perpX2 = dy / len, perpY2 = -dx / len;
              const d1 = (midX + perpX1 - cx) ** 2 + (midY + perpY1 - cy) ** 2;
              const d2 = (midX + perpX2 - cx) ** 2 + (midY + perpY2 - cy) ** 2;
              const perpX = d1 > d2 ? perpX1 : perpX2;
              const perpY = d1 > d2 ? perpY1 : perpY2;
              const off = backSegLabelOffsets[i] || { dx: 0, dy: 0 };
              const fX = midX + perpX * 45 + off.dx;
              const fY = midY + perpY * 45 + off.dy;
              const letter = String.fromCharCode(65 + i);
              return (
                <g key={`bseg-${i}`}>
                  <foreignObject x={fX - 60} y={fY - 16} width="120" height="32" style={{ cursor: 'move' }}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      if ((e.target as HTMLElement).tagName === 'INPUT') return;
                      backLabelDragRef.current = { idx: i, startX: e.clientX, startY: e.clientY, origDx: off.dx, origDy: off.dy };
                      const onMove = (ev: MouseEvent) => {
                        // Capture the drag record locally: the setState updater
                        // runs lazily and onUp may null the ref before then.
                        const drag = backLabelDragRef.current;
                        if (!drag) return;
                        const ddx = ev.clientX - drag.startX;
                        const ddy = ev.clientY - drag.startY;
                        setBackSegLabelOffsets((prev) => ({ ...prev, [i]: { dx: drag.origDx + ddx, dy: drag.origDy + ddy } }));
                      };
                      const onUp = () => { backLabelDragRef.current = null; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
                      window.addEventListener('mousemove', onMove);
                      window.addEventListener('mouseup', onUp);
                    }}
                  >
                    {/* Far labels are read-only: just the A/B/C letter, plus the
                        length once it's been set by dragging the point. No typed
                        "mm" box — the Far lengths are drag-only. */}
                    <div className="flex items-center justify-center h-full gap-1">
                      <div className="flex items-center bg-white border-2 border-blue-500 rounded-md px-2 py-0.5 shadow-md">
                        <span className="text-[12px] font-bold text-blue-600 select-none">{letter}</span>
                      </div>
                      {seg.lengthMm > 0 && (
                        <div className="flex items-center bg-white border-2 border-blue-500 rounded-md px-1.5 py-0.5 shadow-md">
                          <span className="text-[13px] font-bold text-blue-800 select-none">{seg.lengthMm}</span>
                        </div>
                      )}
                    </div>
                  </foreignObject>
                </g>
              );
            })}

            {/* Draggable Far-end handles — drag a point along its segment to set
                that segment's length (no typing). Point 0 is the fixed anchor,
                shown hollow. Amber to match the Far theme. */}
            {backPts.map((p, i) => {
              if (i === 0) {
                return (
                  <circle key={`bpt-${i}`} cx={p.x} cy={p.y} r="4"
                    fill="#fff" stroke="#d97706" strokeWidth="1.5" opacity="0.5" />
                );
              }
              return (
                <g key={`bpt-${i}`} style={{ cursor: backDraggingIdx === i ? 'grabbing' : 'grab' }}>
                  {/* fat transparent hit area */}
                  <circle cx={p.x} cy={p.y} r="14" fill="transparent"
                    onMouseDown={(e) => handleBackPointMouseDown(i, e)} />
                  <circle cx={p.x} cy={p.y} r="5" fill="#fff" stroke="#d97706" strokeWidth="2"
                    onMouseDown={(e) => handleBackPointMouseDown(i, e)} />
                </g>
              );
            })}

            {/* Read-only start/end fold indicators + colour-side label */}
            {renderFoldIndicator(backPts[0], startFold, true, backPts)}
            {renderFoldIndicator(backPts[backPts.length - 1], endFold, false, backPts)}
            <text x={680} y={20} textAnchor="end" className="text-[11px] font-bold select-none pointer-events-none" fill={colourSide === 'Inside' ? '#dc2626' : '#2563eb'}>
              Colour {colourSide}
            </text>
            <text x="350" y="390" textAnchor="middle" className="text-[10px] fill-steel-400 select-none pointer-events-none">
              Far end — drag a point to set its length. Shape matches the near end.
            </text>
          </svg>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* ── TAG NAME ── */}
      <div>
        <label className="mb-1.5 block text-sm font-bold text-steel-900">
          Tag Name <span className="text-red-500">*</span> <span className="text-steel-400 font-normal text-xs">(label for this flashing)</span>
        </label>
        <input
          type="text"
          value={tagName}
          onChange={(e) => setTagName(e.target.value)}
          placeholder="e.g. Front Fascia, Garage Barge, Ridge Cap..."
          className="w-full max-w-md rounded-lg border border-steel-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
      </div>

      {/* ── DIAGRAM AREA + RIGHT SIDEBAR ── */}
      <div>
        <div className="flex flex-row items-center justify-between gap-2 mb-3 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-steel-900 whitespace-nowrap">Draw Your Flashing Profile</h3>
            {/* Tapered toggle (replaces the old checkbox card) */}
            <button
              type="button"
              title={tapered ? 'Tapered flashing: on' : 'Tapered flashing'}
              aria-pressed={tapered}
              onClick={() => {
                const on = !tapered;
                setTapered(on);
                // Seed the back lengths from the drawn front so an unedited back
                // equals the front until the user changes the tapered values.
                if (on) setBackSegments(segments.map((s) => ({ lengthMm: s.lengthMm })));
                else setDiagramView('front');
              }}
              className={cn(
                'inline-flex items-center justify-center gap-1 h-7 px-2 text-[11px] font-semibold rounded-lg border transition-colors',
                tapered ? 'bg-brand-600 text-white border-brand-600' : 'text-steel-500 bg-white border-steel-200 hover:bg-steel-50'
              )}
            >
              <span
                className={cn(
                  'inline-flex items-center justify-center h-4 w-4 rounded-[4px] border',
                  tapered ? 'bg-white border-white' : 'border-steel-400 bg-white'
                )}
              >
                {tapered && <Check size={12} strokeWidth={3} className="text-brand-600" />}
              </span>
              Taper
            </button>
          </div>

          {/* Near / Far switcher — only meaningful for a tapered piece, where the
              back end has its own lengths. */}
          {tapered && segments.length > 0 && (
            <div className="inline-flex rounded-lg border border-steel-200 bg-steel-50 p-0.5">
              {([['front', 'Near'], ['back', 'Far'], ['both', '2D']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDiagramView(key)}
                  className={cn(
                    'px-3 h-7 text-[11px] font-semibold rounded-md transition-colors',
                    diagramView === key ? 'bg-brand-600 text-white shadow-sm' : 'text-steel-600 hover:bg-steel-100'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {(!tapered || diagramView === 'front') && (
            <div className="flex items-stretch gap-2 flex-shrink-0">
              <button
                onClick={() => { if (points.length > 2) { setPoints((prev) => prev.slice(0, -1)); setSegments((prev) => prev.slice(0, -1)); } }}
                disabled={points.length <= 2}
                className={cn(
                  "inline-flex items-center justify-center gap-1 h-7 px-2 text-[11px] font-medium rounded-lg transition-colors",
                  points.length <= 2 ? "text-steel-400 bg-steel-50 cursor-not-allowed" : "text-steel-600 bg-steel-100 hover:bg-steel-200"
                )}
              >
                <Undo size={12} /> Undo
              </button>
              <button
                onClick={resetDiagram}
                className="inline-flex items-center justify-center gap-1.5 h-7 px-3 text-xs font-medium text-steel-600 bg-steel-100 rounded-lg hover:bg-steel-200 transition-colors"
              >
                <RotateCcw size={14} /> Reset
              </button>
            </div>
          )}
        </div>

        {/* BACK tab — the back length editor */}
        {tapered && diagramView === 'back' && segments.length > 0 && renderBackCanvas()}

        {/* 2D tab — near and far cross-sections side by side */}
        {tapered && diagramView === 'both' && segments.length > 0 && renderBothView()}

        {/* Near-end header — mirrors the Far view's label so the tapered Near/Far
            tabs read as two distinct 2D profiles. */}
        {tapered && diagramView === 'front' && segments.length > 0 && (
          <div className="text-xs font-semibold text-steel-700 mb-1">
            Near end — 2D profile
          </div>
        )}

        {/* Front canvas stays mounted (just hidden) on the Far tab so its
            svgRef is always available for captureDiagramImage() — otherwise a
            tapered piece added from another tab gets no cart image. */}
        <div className={cn("flex flex-col md:flex-row gap-3 transition-all duration-300", drawerVisible && "mr-64", tapered && diagramView !== 'front' && "hidden")}>
          {/* LEFT: Diagram */}
          <div className="flex-1 relative rounded-2xl border-2 border-dashed border-steel-300 bg-steel-50/50 overflow-hidden">
            {/* Zoom controls */}
            <div className="absolute right-3 top-3 z-10 flex flex-col overflow-hidden rounded-lg border border-steel-300 bg-white shadow-sm">
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => zoomAt(zoom + 0.5, 0.5, 0.5)}
                className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-steel-600 transition-colors hover:bg-steel-50 hover:text-brand-600"
              >
                +
              </button>
              <div className="h-px bg-steel-200" />
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => zoomAt(zoom - 0.5, 0.5, 0.5)}
                className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-steel-600 transition-colors hover:bg-steel-50 hover:text-brand-600"
              >
                −
              </button>
              <div className="h-px bg-steel-200" />
              <button
                type="button"
                aria-label="Reset zoom"
                onClick={resetView}
                className="flex h-7 w-8 items-center justify-center text-[10px] font-bold text-steel-500 transition-colors hover:bg-steel-50 hover:text-brand-600"
              >
                {Math.round(zoom * 100)}%
              </button>
            </div>
            <svg
              ref={svgRef}
              viewBox={`${vbMinX} ${vbMinY} ${vbW} ${vbH}`}
              className="w-full h-[350px] sm:h-[400px] md:h-[450px] cursor-crosshair"
              onClick={handleSvgClick}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            >
              {/* Grid */}
              <defs>
                <pattern id="grid" width={gridUnits} height={gridUnits} patternUnits="userSpaceOnUse">
                  <path d={`M ${gridUnits} 0 L 0 0 0 ${gridUnits}`} fill="none" stroke="#e2e8f0" strokeWidth="0.5" />
                </pattern>
              </defs>
              <rect x="-500" y="-400" width="1700" height="1200" fill="url(#grid)" />

              {/* Profile path */}
              {points.length >= 2 && (
                <path
                  d={pointsToSvgPath(points)}
                  fill="none"
                  stroke="#111111"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {/* Colour side indicator — coloured offset line on the colour side */}
              {points.length >= 2 && points.map((p, i) => {
                if (i === points.length - 1) return null;
                const next = points[i + 1];
                const dx = next.x - p.x;
                const dy = next.y - p.y;
                const len = Math.sqrt(dx * dx + dy * dy) || 1;

                // Perpendicular offset direction
                const perpX = -dy / len;
                const perpY = dx / len;
                const sign = colourSide === 'Inside' ? 1 : -1;
                const offset = 6; // pixels offset from main line

                const x1 = p.x + perpX * offset * sign;
                const y1 = p.y + perpY * offset * sign;
                const x2 = next.x + perpX * offset * sign;
                const y2 = next.y + perpY * offset * sign;

                // Midpoint for label
                const mx = (x1 + x2) / 2 + perpX * 6 * sign;
                const my = (y1 + y2) / 2 + perpY * 6 * sign;

                return (
                  <g key={`colour-side-${i}`}>
                    {/* Coloured dashed line on the colour side */}
                    <line
                      x1={x1} y1={y1} x2={x2} y2={y2}
                      stroke="#dc2626"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                      opacity="0.8"
                    />
                  </g>
                );
              })}

              {/* Segment labels — positioned OUTSIDE the shape */}
              {points.length >= 2 && (() => {
                // Calculate centroid of all points (center of the shape)
                const cx = points.reduce((s, pt) => s + pt.x, 0) / points.length;
                const cy = points.reduce((s, pt) => s + pt.y, 0) / points.length;

                return points.map((p, i) => {
                  if (i === points.length - 1) return null;
                  const next = points[i + 1];
                  const dx = next.x - p.x;
                  const dy = next.y - p.y;
                  const len = Math.sqrt(dx * dx + dy * dy) || 1;
                  const midX = (p.x + next.x) / 2;
                  const midY = (p.y + next.y) / 2;

                  // Two perpendicular directions
                  const perpX1 = -dy / len;
                  const perpY1 = dx / len;
                  const perpX2 = dy / len;
                  const perpY2 = -dx / len;

                  // Pick the direction that points AWAY from the centroid (= outside)
                  const test1X = midX + perpX1;
                  const test1Y = midY + perpY1;
                  const test2X = midX + perpX2;
                  const test2Y = midY + perpY2;
                  const dist1 = (test1X - cx) * (test1X - cx) + (test1Y - cy) * (test1Y - cy);
                  const dist2 = (test2X - cx) * (test2X - cx) + (test2Y - cy) * (test2Y - cy);

                  const perpX = dist1 > dist2 ? perpX1 : perpX2;
                  const perpY = dist1 > dist2 ? perpY1 : perpY2;

                  const offsetDist = 45;
                  const labelX = midX + perpX * offsetDist;
                  const labelY = midY + perpY * offsetDist;
                  const seg = segments[i];
                  if (!seg) return null;

                  const letter = String.fromCharCode(65 + i);

                  const segOff = segLabelOffsets[i] || { dx: 0, dy: 0 };
                  const finalLabelX = labelX + segOff.dx;
                  const finalLabelY = labelY + segOff.dy;

                  const isEditingSeg = editingSegment === i;

                  return (
                    <g key={`seg-${i}`}>
                      <foreignObject x={finalLabelX - 60} y={finalLabelY - 16} width="120" height="32"
                        style={{ cursor: 'move' }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          if ((e.target as HTMLElement).tagName === 'INPUT') return;
                          labelDragRef.current = { type: 'seg', idx: i, startX: e.clientX, startY: e.clientY, origDx: segOff.dx, origDy: segOff.dy };
                          const onMove = (ev: MouseEvent) => {
                            // Capture the drag record locally: the setState updater
                            // runs lazily and onUp may null the ref before then.
                            const drag = labelDragRef.current;
                            if (!drag) return;
                            const ddx = ev.clientX - drag.startX;
                            const ddy = ev.clientY - drag.startY;
                            setSegLabelOffsets((prev) => ({ ...prev, [i]: { dx: drag.origDx + ddx, dy: drag.origDy + ddy } }));
                          };
                          const onUp = () => { labelDragRef.current = null; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
                          window.addEventListener('mousemove', onMove);
                          window.addEventListener('mouseup', onUp);
                        }}
                      >
                        <div className="flex items-center justify-center h-full gap-1">
                          {isEditingSeg ? (
                            /* Editing: show letter + input */
                            <>
                              <div className="flex items-center bg-white border-2 border-blue-500 rounded-md px-2 py-0.5 shadow-md">
                                <span className="text-[12px] font-bold text-blue-600 cursor-move select-none">{letter}</span>
                              </div>
                              <div className="flex items-center bg-white border-2 border-blue-500 rounded-md px-1.5 py-0.5 shadow-md">
                                <input
                                  type="number"
                                  min={0}
                                  autoFocus
                                  value={seg.lengthMm || ''}
                                  onChange={(e) => updateSegmentLength(i, parseInt(e.target.value) || 0)}
                                  onBlur={() => { setEditingSegment(null); applyLengthLayout(); }}
                                  onKeyDown={(e) => { if (e.key === 'Enter') { setEditingSegment(null); applyLengthLayout(); } }}
                                  onClick={(e) => e.stopPropagation()}
                                  className="w-[44px] text-[12px] font-bold text-blue-800 text-center bg-transparent outline-none border-none p-0 cursor-text"
                                  placeholder="mm"
                                />
                              </div>
                            </>
                          ) : seg.lengthMm > 0 ? (
                            /* Value entered: show only the value, no letter */
                            <span
                              className="text-[13px] font-bold text-blue-800 cursor-pointer select-none"
                              onClick={(e) => { e.stopPropagation(); setEditingSegment(i); }}
                            >
                              {seg.lengthMm}
                            </span>
                          ) : (
                            /* No value yet: show just the segment letter — lengths
                               are typed in the boxes beside the diagram, not here. */
                            <div className="flex items-center bg-white border-2 border-blue-500 rounded-md px-2 py-0.5 shadow-md">
                              <span className="text-[12px] font-bold text-blue-600 cursor-move select-none">{letter}</span>
                            </div>
                          )}
                        </div>
                      </foreignObject>
                    </g>
                  );
                });
              })()}

              {/* Fold indicators at interior points — black triangle showing colour side + angle */}
              {points.map((p, i) => {
                if (i === 0 || i === points.length - 1) return null;
                if (points.length < 3) return null;

                const prev = points[i - 1];
                const next = points[i + 1];

                // Direction vectors
                const dx1 = p.x - prev.x;
                const dy1 = p.y - prev.y;
                const dx2 = next.x - p.x;
                const dy2 = next.y - p.y;

                // Bisector direction (points inward)
                const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1) || 1;
                const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2) || 1;
                const nx1 = dx1 / len1;
                const ny1 = dy1 / len1;
                const nx2 = dx2 / len2;
                const ny2 = dy2 / len2;

                // Perpendicular of incoming segment (left side = inside)
                const perpX = -ny1;
                const perpY = nx1;

                // Triangle pointing to the colour side
                const triSize = 7;
                const sign = colourSide === 'Inside' ? 1 : -1;
                const triTipX = p.x + perpX * triSize * sign;
                const triTipY = p.y + perpY * triSize * sign;
                const triBaseX1 = p.x + nx1 * 4;
                const triBaseY1 = p.y + ny1 * 4;
                const triBaseX2 = p.x - nx1 * 4;
                const triBaseY2 = p.y - ny1 * 4;

                // Live angle from geometry — updates while dragging. The editor
                // input is driven by the `angleText` string instead, so typing
                // (incl. a leading "-") stays stable.
                const liveAngle = signedAngleAt(points, i);

                // Bisector direction — points away from both segments (into the corner)
                // Use the average of the two outward normals
                const bisX = -(nx1 + nx2);
                const bisY = -(ny1 + ny2);
                const bisLen = Math.sqrt(bisX * bisX + bisY * bisY) || 1;
                const nbisX = bisX / bisLen;
                const nbisY = bisY / bisLen;

                // Position angle label along the bisector, just outside the fold
                // point so the number sits right next to its corner (not far off).
                const angleLabelDist = 20;
                const angleLabelX = p.x + nbisX * angleLabelDist;
                const angleLabelY = p.y + nbisY * angleLabelDist;

                return (
                  <g key={`fold-${i}`}>
                    {/* Black filled triangle showing colour side */}
                    <polygon
                      points={`${triTipX},${triTipY} ${triBaseX1},${triBaseY1} ${triBaseX2},${triBaseY2}`}
                      fill="#000000"
                      stroke="#000000"
                      strokeWidth="0.5"
                    />
                    {/* Angle label — static by default, editable on click */}
                    {(() => {
                      const angOff = angleLabelOffsets[i] || { dx: 0, dy: 0 };
                      const finalAngleX = angleLabelX + angOff.dx;
                      const finalAngleY = angleLabelY + angOff.dy;
                      const isEditingAng = editingAngle === i;

                      const handleAngleChange = (val: number) => {
                        // Range −180..+180. |value| = the opening angle at the
                        // vertex (the number drawn on screen — 40 = a sharp 40° V);
                        // the sign bends the next segment LEFT (−) or RIGHT (+).
                        const clamped = Math.max(-180, Math.min(180, val));
                        setFoldAngles((prev) => { const n = [...prev]; n[i - 1] = clamped; return n; });
                        const foldPointIdx = i;
                        if (foldPointIdx < points.length - 1 && foldPointIdx > 0) {
                          const prevPt = points[foldPointIdx - 1];
                          const curr = points[foldPointIdx];
                          const nextPt = points[foldPointIdx + 1];
                          const ddx = curr.x - prevPt.x;
                          const ddy = curr.y - prevPt.y;
                          const inAngle = Math.atan2(ddy, ddx);
                          const outLen = Math.sqrt((nextPt.x - curr.x) ** 2 + (nextPt.y - curr.y) ** 2) || 60;
                          const mag = Math.abs(clamped);
                          const dir = clamped < 0 ? -1 : 1;     // − left, + right
                          // |value| is the BEND angle (turn from straight); the
                          // opening between segments is 180 − |value|. So 140 ⇒ a
                          // sharp 40° V.
                          const turnRad = (dir * mag * Math.PI) / 180;
                          // Subtract so + bends right; keep float coords (no rounding)
                          // so the measured angle reads back as the exact value entered.
                          const outAngle = inAngle - turnRad;
                          setPoints((p) => {
                            const np = [...p];
                            np[foldPointIdx + 1] = {
                              x: curr.x + Math.cos(outAngle) * outLen,
                              y: curr.y + Math.sin(outAngle) * outLen,
                            };
                            // Re-apply typed lengths so changing the angle only
                            // rotates the segment, never resizes it.
                            return layoutPoints(np, segments);
                          });
                        }
                      };

                      const dragHandlers = {
                        onMouseDown: (e: React.MouseEvent) => {
                          e.stopPropagation();
                          if ((e.target as HTMLElement).tagName === 'INPUT') return;
                          labelDragRef.current = { type: 'angle', idx: i, startX: e.clientX, startY: e.clientY, origDx: angOff.dx, origDy: angOff.dy };
                          const onMove = (ev: MouseEvent) => {
                            // Capture the drag record locally: the setState updater
                            // runs lazily and onUp may null the ref before then.
                            const drag = labelDragRef.current;
                            if (!drag) return;
                            const ddx = ev.clientX - drag.startX;
                            const ddy = ev.clientY - drag.startY;
                            setAngleLabelOffsets((prev) => ({ ...prev, [i]: { dx: drag.origDx + ddx, dy: drag.origDy + ddy } }));
                          };
                          const onUp = () => { labelDragRef.current = null; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
                          window.addEventListener('mousemove', onMove);
                          window.addEventListener('mouseup', onUp);
                        },
                      };

                      if (isEditingAng) {
                        return (
                          <foreignObject x={finalAngleX - 32} y={finalAngleY - 16} width="64" height="32"
                            style={{ cursor: 'move' }}
                            {...dragHandlers}
                          >
                            <div className="flex items-center justify-center h-full">
                              <div className="flex items-center bg-white border-2 border-red-500 rounded-md px-1.5 py-0.5 shadow-md gap-0.5">
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  autoFocus
                                  value={angleText}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    // Allow only an optional leading "-" and digits,
                                    // so a lone "-" survives long enough to type "-90".
                                    if (!/^-?\d*$/.test(raw)) return;
                                    setAngleText(raw);
                                    const n = parseInt(raw, 10);
                                    if (!Number.isNaN(n)) handleAngleChange(n);
                                  }}
                                  onBlur={() => setEditingAngle(null)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') setEditingAngle(null); }}
                                  onClick={(e) => e.stopPropagation()}
                                  className="w-[40px] text-[13px] font-bold text-red-600 text-center bg-transparent outline-none border-none p-0 cursor-text"
                                />
                                <span className="text-[12px] font-bold text-red-500">°</span>
                              </div>
                            </div>
                          </foreignObject>
                        );
                      }

                      return (
                        <g
                          style={{ cursor: 'move' }}
                          {...dragHandlers}
                          onClick={(e) => { e.stopPropagation(); openAngleEditor(i); }}
                        >
                          {/* Invisible hit area for dragging/clicking */}
                          <rect x={finalAngleX - 30} y={finalAngleY - 14} width="60" height="28" rx="5" fill="transparent" />
                          <text x={finalAngleX} y={finalAngleY + 5} textAnchor="middle" fontSize="16" fontWeight="bold" fill="#dc2626">{liveAngle}°</text>
                        </g>
                      );
                    })()}
                  </g>
                );
              })}

              {/* Draggable points — small open circles at all points like reference image.
                  Interior points (a fold) also open the angle editor on click: drag to
                  move, click to set the angle. wasDragging guards against a drag being
                  treated as a click. */}
              {points.map((p, i) => {
                const isInterior = i > 0 && i < points.length - 1;
                const openAngle = (e: React.MouseEvent) => {
                  e.stopPropagation();
                  if (isInterior && !wasDragging.current) openAngleEditor(i);
                };
                return (
                  <g key={`pt-${i}`} className="point-handle" style={{ cursor: isInterior ? 'pointer' : 'grab' }}>
                    <circle cx={p.x} cy={p.y} r="14" fill="transparent" onMouseDown={(e) => handlePointMouseDown(i, e)} onClick={openAngle} />
                    <circle cx={p.x} cy={p.y} r="5" fill="white" stroke="#6366f1" strokeWidth="1.5" onMouseDown={(e) => handlePointMouseDown(i, e)} onClick={openAngle} />
                  </g>
                );
              })}

              {/* Start/End fold type indicators — drawn on top of the endpoint handles
                  so the triangle apex sits flush with the main line (no visible gap) */}
              {points.length >= 2 && renderFoldIndicator(points[0], startFold, true)}
              {points.length >= 2 && renderFoldIndicator(points[points.length - 1], endFold, false)}

              {/* Colour side label — top right of diagram */}
              {points.length >= 2 && (
                <text x={680} y={20} textAnchor="end" className="text-[11px] font-bold select-none pointer-events-none" fill={colourSide === 'Inside' ? '#dc2626' : '#2563eb'}>
                  Colour {colourSide}
                </text>
              )}

              {/* Instructions */}
              <text x="350" y="390" textAnchor="middle" className="text-[10px] fill-steel-400 select-none pointer-events-none">
                Click to add points. Drag points to adjust shape.
              </text>
            </svg>
          </div>

          {/* Controls — below on mobile, right side on desktop */}
          <div className="md:w-[140px] flex-shrink-0 flex flex-wrap md:flex-col gap-1.5">
            <button
              onClick={() => setColourSide(colourSide === 'Inside' ? 'Outside' : 'Inside')}
              className="w-full py-2 text-[11px] font-semibold rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
            >
              Reverse Color
            </button>

            <button
              onClick={removeFirst}
              disabled={points.length <= 2}
              className={cn(
                'w-full flex items-center justify-center gap-1 px-2 py-2 text-[11px] font-semibold rounded-lg transition-colors',
                points.length <= 2 ? 'bg-brand-300 text-white cursor-not-allowed' : 'bg-brand-600 text-white hover:bg-brand-700'
              )}
            >
              Remove First
            </button>

            {/* Remove Last moved to undo button beside Reset */}

            <div className="relative">
              <button
                onClick={() => { setShowStartFoldMenu(!showStartFoldMenu); setShowEndFoldMenu(false); }}
                className="w-full flex items-center justify-center gap-1 px-2 py-2 text-[11px] font-semibold rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
              >
                Start Fold <ChevronDown className="h-3 w-3" />
              </button>
              {showStartFoldMenu && (
                <div className="absolute left-0 top-full z-50 mt-1 w-full min-w-[160px] rounded-lg bg-white border border-steel-200 shadow-xl py-1">
                  {FOLD_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      onClick={() => {
                        setStartFold(opt); setShowStartFoldMenu(false);
                        if (opt === 'Hook Fold') setStartFoldAngle(150);
                        else if (opt === 'Squash Fold') setStartFoldAngle(180);
                        else if (opt === 'Semi Squash Fold') setStartFoldAngle(160);
                      }}
                      className={cn('block w-full text-left px-3 py-1.5 text-xs hover:bg-steel-50', startFold === opt ? 'font-bold text-brand-600 bg-brand-50' : 'text-steel-700')}
                    >{opt}</button>
                  ))}
                </div>
              )}
              {startFold !== 'Nothing' && (
                <div className="mt-1 grid grid-cols-2 gap-1">
                  <div className="flex items-center gap-0.5">
                    <input type="number" min={0} value={startFoldMm} onChange={(e) => setStartFoldMm(Math.max(0, parseInt(e.target.value) || 0))} className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center" />
                    <span className="text-[9px] text-steel-500">mm</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <input type="number" min={0} max={360} value={startFoldAngle} onChange={(e) => setStartFoldAngle(Math.max(0, Math.min(360, parseInt(e.target.value) || 0)))} className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center" />
                    <span className="text-[9px] text-steel-500">°</span>
                  </div>
                  <select value={startFoldDir} onChange={(e) => setStartFoldDir(e.target.value as 'Up' | 'Down')} className="col-span-2 rounded border border-steel-300 px-1 py-1 text-[10px]">
                    <option value="Up">Up (Inside)</option>
                    <option value="Down">Down (Outside)</option>
                  </select>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                onClick={() => { setShowEndFoldMenu(!showEndFoldMenu); setShowStartFoldMenu(false); }}
                className="w-full flex items-center justify-center gap-1 px-2 py-2 text-[11px] font-semibold rounded-lg bg-brand-600 text-white hover:bg-brand-700 transition-colors"
              >
                End Fold <ChevronDown className="h-3 w-3" />
              </button>
              {showEndFoldMenu && (
                <div className="absolute left-0 top-full z-50 mt-1 w-full min-w-[160px] rounded-lg bg-white border border-steel-200 shadow-xl py-1">
                  {FOLD_OPTIONS.map((opt) => (
                    <button
                      key={opt}
                      onClick={() => {
                        setEndFold(opt); setShowEndFoldMenu(false);
                        if (opt === 'Hook Fold') setEndFoldAngle(150);
                        else if (opt === 'Squash Fold') setEndFoldAngle(180);
                        else if (opt === 'Semi Squash Fold') setEndFoldAngle(160);
                      }}
                      className={cn('block w-full text-left px-3 py-1.5 text-xs hover:bg-steel-50', endFold === opt ? 'font-bold text-brand-600 bg-brand-50' : 'text-steel-700')}
                    >{opt}</button>
                  ))}
                </div>
              )}
              {endFold !== 'Nothing' && (
                <div className="mt-1 grid grid-cols-2 gap-1">
                  <div className="flex items-center gap-0.5">
                    <input type="number" min={0} value={endFoldMm} onChange={(e) => setEndFoldMm(Math.max(0, parseInt(e.target.value) || 0))} className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center" />
                    <span className="text-[9px] text-steel-500">mm</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <input type="number" min={0} max={360} value={endFoldAngle} onChange={(e) => setEndFoldAngle(Math.max(0, Math.min(360, parseInt(e.target.value) || 0)))} className="w-full rounded border border-steel-300 px-1 py-1 text-[10px] text-center" />
                    <span className="text-[9px] text-steel-500">°</span>
                  </div>
                  <select value={endFoldDir} onChange={(e) => setEndFoldDir(e.target.value as 'Up' | 'Down')} className="col-span-2 rounded border border-steel-300 px-1 py-1 text-[10px]">
                    <option value="Up">Up (Inside)</option>
                    <option value="Down">Down (Outside)</option>
                  </select>
                </div>
              )}
            </div>

            {/* Segment lengths — always editable next to the diagram (users set
                lengths here, not by dragging in the diagram). The Far column only
                appears for a tapered piece. */}
            {renderLengthBoxes()}

            {/* Tapered girth summary — mirrors the panel below so the values are
                visible next to the diagram (stacked to fit the narrow column) */}
            {tapered && segments.length > 0 && (
              <div className="mt-2 rounded-lg border border-steel-200 bg-steel-50 px-2 py-2 text-[10px] leading-tight text-steel-600">
                <div>Near girth: <b className="text-steel-900">{totalGirth}mm</b></div>
                <div>Far girth: <b className="text-steel-900">{backGirth}mm</b></div>
                <div className="mt-1">Billed (highest): <b className="text-brand-600">{billedGirth}mm</b></div>
                <div>code <b className="text-brand-600">{lookupSku || `FC${roundedGirth}G${pricingFoldCount}F`}</b></div>
              </div>
            )}

          </div>
        </div>{/* end front view */}
      </div>

      {/* Segment lengths and fold angles are now editable inline in the diagram above.
          Tapered Near/Far lengths + girth summary render beside the diagram (see the
          controls column above). */}

      {/* ── MATERIAL & COLOUR ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Material */}
        <div>
          <label className="mb-2 block text-sm font-bold text-steel-900">
            Material <span className="text-red-500">*</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {sortMaterials(Object.keys(COLOUR_OPTIONS)).map((mat) => (
              <button
                key={mat}
                onClick={() => {
                  setMaterial(mat);
                  // Auto-select gauge: first option for the chosen material
                  const gauges = GAUGE_BY_MATERIAL[mat] || ['0.55mm'];
                  setGauge(gauges[0]);
                }}
                className={cn(
                  'px-3 py-2 rounded-lg text-sm font-medium border-2 transition-all',
                  material === mat
                    ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                    : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                )}
              >
                {formatMaterialName(mat)}
              </button>
            ))}
          </div>
        </div>

        {/* Gauge */}
        <div>
          <label className="mb-2 block text-sm font-bold text-steel-900">
            Gauge <span className="text-red-500">*</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {(GAUGE_BY_MATERIAL[material] || ['0.55mm']).map((g: string) => (
              <button
                key={g}
                onClick={() => setGauge(g)}
                className={cn(
                  'px-3 py-2 rounded-lg text-sm font-medium border-2 transition-all',
                  gauge === g
                    ? 'border-brand-600 bg-brand-600 text-white shadow-sm'
                    : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                )}
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Colour */}
      <div>
        <label className="mb-2 block text-sm font-bold text-steel-900">
          Colour <span className="text-red-500">*</span>
          {colour && <span className="ml-2 font-normal text-steel-500">— {colour}</span>}
        </label>
        <div className="flex flex-wrap gap-2">
          {availableColours.map((c) => (
            <button
              key={c}
              onClick={() => setColour(c)}
              title={c}
              className={cn(
                'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium border-2 transition-all',
                colour === c
                  ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                  : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
              )}
            >
              <span
                className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                style={{ backgroundColor: COLOUR_HEX[c] || '#B0B5B3' }}
              />
              {c}
            </button>
          ))}
        </div>
      </div>

      {/* ── QUANTITY & LENGTH ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Quantity */}
        <div>
          <label className="mb-2 block text-sm font-bold text-steel-900">Quantity</label>
          <div className="inline-flex h-11 items-stretch overflow-hidden rounded-xl border border-steel-300 bg-white shadow-sm">
            <button
              type="button"
              aria-label="Decrease quantity"
              onClick={() => setQuantity(Math.max(1, quantity - 1))}
              disabled={quantity <= 1}
              className="flex w-11 items-center justify-center text-xl font-medium text-steel-500 transition-colors hover:bg-steel-50 hover:text-brand-600 disabled:cursor-not-allowed disabled:text-steel-300 disabled:hover:bg-white"
            >
              −
            </button>
            <input
              type="number"
              min={1}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
              onFocus={(e) => e.target.select()}
              className="w-16 border-x border-steel-200 text-center text-sm font-semibold text-steel-900 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
            />
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() => setQuantity(quantity + 1)}
              className="flex w-11 items-center justify-center text-xl font-medium text-steel-500 transition-colors hover:bg-steel-50 hover:text-brand-600"
            >
              +
            </button>
          </div>
        </div>

        {/* Length (metres) */}
        <div>
          <label className="mb-2 block text-sm font-bold text-steel-900">Length (m) <span className="text-red-500">*</span></label>
          <div className="flex items-center gap-4">
            <div className="relative w-full max-w-[220px]">
              <input
                type="number"
                min={0}
                step={0.1}
                value={flashingLength || ''}
                onChange={(e) => setFlashingLength(Math.max(0, parseFloat(e.target.value) || 0))}
                onWheel={(e) => e.currentTarget.blur()}
                placeholder={`Max ${MAX_LENGTH_M}m`}
                className={cn(
                  'h-11 w-full rounded-xl border bg-white pl-3.5 pr-9 text-sm font-semibold text-steel-900 shadow-sm outline-none transition-colors placeholder:font-normal placeholder:text-steel-400',
                  lengthExceeded
                    ? 'border-red-400 bg-red-50 focus:border-red-500'
                    : 'border-steel-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20'
                )}
              />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-steel-400">
                m
              </span>
            </div>
            {/* Add another length piece of the same profile */}
            <button
              type="button"
              onClick={addLengthEntry}
              className="flex h-11 flex-shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-dashed border-brand-300 px-3.5 text-sm font-semibold text-brand-600 transition-colors hover:border-brand-500 hover:bg-brand-50"
            >
              <Plus className="h-4 w-4" /> Add more length
            </button>
          </div>
          {lengthExceeded && (
            <p className="mt-1.5 text-[11px] font-medium text-red-600 leading-tight">
              Exceeds {MAX_LENGTH_M}m max — split into multiple pieces
            </p>
          )}
        </div>
      </div>

      {/* List of added pieces (each with its own material/colour/length) */}
      {lengthEntries.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-steel-200 bg-steel-50/60 p-3 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-steel-500">Pieces to add</p>
          {lengthEntries.map((e, i) => (
            <div key={i} className="flex items-center justify-between gap-3 rounded-xl border border-steel-200 bg-white px-3 py-2 text-sm">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="h-4 w-4 flex-shrink-0 rounded-full border border-steel-300"
                  style={{ backgroundColor: COLOUR_HEX[e.colour] || '#B0B5B3' }}
                />
                <span className="truncate">
                  <span className="font-bold text-steel-900">{e.qty} × {e.length}m</span>
                  <span className="text-steel-500"> — {formatMaterialName(e.material)} · {e.colour} · {e.gauge}</span>
                </span>
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                {e.unitPrice > 0 && (
                  <span className="text-xs font-semibold text-steel-700">{formatCurrency(e.unitPrice * e.length * e.qty)}</span>
                )}
                <button
                  type="button"
                  aria-label="Remove piece"
                  onClick={() => removeLengthEntry(i)}
                  className="text-steel-400 transition-colors hover:text-red-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
          {pendingEntry && (
            <p className="text-[11px] text-steel-500">
              + {pendingEntry.qty} × {pendingEntry.length}m — {formatMaterialName(pendingEntry.material)} · {pendingEntry.colour} (in the field above)
            </p>
          )}
        </div>
      )}

      {/* ── SUMMARY & PRICE ── */}
      <div className="rounded-2xl bg-steel-50 border border-steel-200 p-4 sm:p-6 space-y-4">
        <h3 className="text-base font-bold text-steel-900">Order Summary</h3>

        {tagName && (
          <div className="text-sm text-brand-600 font-semibold">{tagName}</div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className={cn(
            "text-center rounded-xl bg-white p-3 border",
            girthExceeded ? "border-red-300 bg-red-50" : "border-steel-100"
          )}>
            <div className={cn(
              "text-xl font-bold",
              girthExceeded ? "text-red-600" : "text-brand-600"
            )}>{tapered ? billedGirth : totalGirth}<span className="text-xs font-normal text-steel-500">mm</span></div>
            <div className="text-xs text-steel-500 mt-1">{tapered ? 'Total Girth (max)' : 'Total Girth'}</div>
            {tapered && !girthExceeded && (
              <div className="text-[10px] text-steel-500 mt-1 leading-tight">
                front {totalGirth} · back {backGirth}
              </div>
            )}
            {girthExceeded && (
              <div className="text-[10px] font-medium text-red-600 mt-1 leading-tight">
                Max {MAX_GIRTH_MM}mm
              </div>
            )}
          </div>
          <div className={cn(
            "text-center rounded-xl bg-white p-3 border",
            foldsExceeded ? "border-red-300 bg-red-50" : "border-steel-100"
          )}>
            <div className={cn(
              "text-xl font-bold",
              foldsExceeded ? "text-red-600" : "text-amber-600"
            )}>{foldCount}</div>
            <div className="text-xs text-steel-500 mt-1">Folds</div>
            {foldsExceeded && (
              <div className="text-[10px] font-medium text-red-600 mt-1 leading-tight">
                Max {MAX_FOLDS}
              </div>
            )}
          </div>
          <div className="text-center rounded-xl bg-white p-3 border border-steel-100">
            <div className="text-sm font-bold text-steel-700 truncate">{material || '—'}</div>
            <div className="text-xs text-steel-500 mt-1">Material</div>
          </div>
          <div className="text-center rounded-xl bg-white p-3 border border-steel-100">
            <div className="text-sm font-bold text-steel-700 truncate">{colour || '—'}</div>
            <div className="text-xs text-steel-500 mt-1">Colour</div>
          </div>
          <div className={cn(
            "text-center rounded-xl bg-white p-3 border",
            lengthExceeded ? "border-red-300 bg-red-50" : "border-steel-100"
          )}>
            <div className={cn(
              "text-xl font-bold",
              lengthExceeded ? "text-red-600" : "text-brand-600"
            )}>{totalLengthMetres || 0}<span className="text-xs font-normal text-steel-500">m</span></div>
            <div className="text-xs text-steel-500 mt-1">
              {totalPieces > 1 ? `Length · ${totalPieces} pcs` : 'Length'}
            </div>
            {lengthExceeded && (
              <div className="text-[10px] font-medium text-red-600 mt-1 leading-tight">
                Max {MAX_LENGTH_M}m
              </div>
            )}
          </div>
        </div>

        {/* Aggregated press-limit banner — visible whenever a manufacturing
            limit is breached so the customer sees a single explanation rather
            than having to spot every tile. Add to Cart is also blocked. */}
        {hasLimitViolation && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-3 py-2.5 text-xs text-red-700">
            <p className="font-semibold mb-1">This profile can't be manufactured as drawn:</p>
            <ul className="list-disc list-inside space-y-0.5">
              {foldsExceeded && (
                <li>
                  {foldCount} folds drawn — limit is {MAX_FOLDS}. Remove a bend point.
                </li>
              )}
              {lengthExceeded && (
                <li>
                  Length {flashingLength}m exceeds {MAX_LENGTH_M}m max — split into multiple pieces.
                </li>
              )}
              {girthExceeded && (
                <li>
                  Total girth {totalGirth}mm exceeds {MAX_GIRTH_MM}mm coil width.
                </li>
              )}
            </ul>
          </div>
        )}

        {/* Fold types */}
        {(startFold !== 'Nothing' || endFold !== 'Nothing') && (
          <div className="flex flex-wrap gap-2">
            {startFold !== 'Nothing' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium bg-red-50 text-red-700 px-2.5 py-1 rounded-full border border-red-200">
                Start: {startFold} — {startFoldMm}mm, {startFoldAngle}°, {startFoldDir === 'Up' ? 'Inside' : 'Outside'}
              </span>
            )}
            {endFold !== 'Nothing' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium bg-red-50 text-red-700 px-2.5 py-1 rounded-full border border-red-200">
                End: {endFold} — {endFoldMm}mm, {endFoldAngle}°, {endFoldDir === 'Up' ? 'Inside' : 'Outside'}
              </span>
            )}
          </div>
        )}

        <div className="border-t border-steel-200 pt-4 space-y-2">
          {priceLoading && (
            <div className="flex justify-between text-sm">
              <span className="text-steel-600">Price:</span>
              <span className="font-semibold text-steel-900">Loading...</span>
            </div>
          )}
          {allLengthEntries.map((e, i) => {
            const lineDiscounted =
              typeof e.unitPriceBeforeDiscount === 'number' && e.unitPriceBeforeDiscount > e.unitPrice;
            return (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-steel-600 truncate pr-2">
                  {e.colour} {e.length}m{e.qty > 1 ? ` × ${e.qty}` : ''}
                  {e.unitPrice > 0 && (
                    <>
                      {' @ '}
                      {lineDiscounted && (
                        <span className="line-through text-steel-400 mr-1">
                          {formatCurrency(e.unitPriceBeforeDiscount!)}
                        </span>
                      )}
                      <span className={lineDiscounted ? 'font-semibold text-green-700' : ''}>
                        {formatCurrency(e.unitPrice)}
                      </span>
                      /m
                    </>
                  )}
                </span>
                <span className="font-medium whitespace-nowrap">
                  {e.unitPrice > 0 ? formatCurrency(e.unitPrice * e.length * e.qty) : 'On request'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="border-t border-steel-200 pt-4 space-y-1">
          {hasDiscount && lookupPrice !== null && totalLengthMetres > 0 && (
            <>
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-steel-500">Original:</span>
                <span className="text-steel-400 line-through">{formatCurrency(lineTotalBeforeDiscount)}</span>
              </div>
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium text-green-700">
                  Customer discount{effectiveDiscountPct > 0 ? ` (${effectiveDiscountPct}%)` : ''}:
                </span>
                <span className="font-medium text-green-700">− {formatCurrency(totalSavings)}</span>
              </div>
            </>
          )}
          <div className="flex items-baseline justify-between">
            <span className="text-base font-bold text-steel-900">Total:</span>
            <div className="text-right">
              <span className="text-2xl font-bold text-steel-900">
                {lookupPrice !== null && totalLengthMetres > 0 ? formatCurrency(lineTotal) : '$0.00'}
              </span>
              <p className="text-xs text-steel-500">Excl. GST</p>
            </div>
          </div>
        </div>
      </div>

      {/* ── ACTIONS ── */}
      <div className="flex gap-3">
        <Button
          size="lg"
          className="flex-1"
          leftIcon={<ShoppingCart className="h-5 w-5" />}
          onClick={handleAddToCart}
          disabled={hasLimitViolation}
        >
          {hasLimitViolation ? 'Fix errors to continue' : 'Add to Cart'}
        </Button>
        <Button
          variant="outline"
          size="lg"
          leftIcon={<Zap className="h-5 w-5" />}
          onClick={() => {
            handleAddToCart();
            if (colour && !hasLimitViolation) router.push('/cart');
          }}
          disabled={hasLimitViolation}
        >
          Buy Now
        </Button>
      </div>
    </div>
  );
}
