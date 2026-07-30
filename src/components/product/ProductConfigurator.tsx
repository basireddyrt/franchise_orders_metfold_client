'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { Product, ConfigurableAttribute } from '@/types/product';
import { useProductPrice } from '@/hooks/useProductPrice';
import { useCartStore, requireCustomerForFranchise } from '@/store/cartStore';
import { useAuthStore } from '@/store/authStore';
import type { CartItem } from '@/types/cart';
import { formatCurrency as formatCurrencyRaw, cn } from '@/lib/utils';
import { useHidePrices, PRICE_HIDDEN_LABEL } from '@/lib/pricingVisibility';
import Button from '@/components/ui/Button';
import Select from '@/components/ui/Select';
import Input from '@/components/ui/Input';
import { ShoppingCart, Zap, Loader2, AlertCircle, Check, Trash2, Minus, Plus, Package } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/axios';

interface ProductConfiguratorProps {
  product: Product;
}

// Universal length ceiling — every length-input on the storefront caps here
// regardless of category or role. Mirrors the MAX_LENGTH_M in
// FlashingConfigurator and the 8m physical coil-cut limit. Pieces longer than
// this must be split and sold as separate items.
const MAX_LENGTH_M = 8;

// Dimension attribute names that store codes (value × 100 = mm)
const DIMENSION_ATTRS = ['Length', 'Width', 'Depth'];

// Dimension letter labels (e.g. Width = A, Length = B, Depth = C) for sump/rainhead products
const DIMENSION_LETTERS: Record<string, string> = { Width: 'A', Length: 'B', Depth: 'C' };

// Preferred display order for variant attributes
const ATTR_ORDER = ['Material', 'Colour', 'Rib Size', 'Cover Width', 'Thickness', 'Width', 'Length', 'Depth'];

// Colour codes for SKU suffix
const COLOUR_CODES: Record<string, string> = {
  'Basalt': 'BA',
  'Classic Cream': 'CC',
  'Cottage Green': 'CG',
  'Cove': 'CO',
  'Deep Ocean': 'DO',
  'Dover White': 'DW',
  'Dune': 'DU',
  'Evening Haze': 'EH',
  'Gully': 'GU',
  'Ironstone': 'IR',
  'Jasper': 'JA',
  'Mangrove': 'MG',
  'Manor Red': 'MR',
  'Monument': 'MO',
  'Night Sky': 'NS',
  'Pale Eucalypt': 'PE',
  'Paperbark': 'PB',
  'Shale Grey': 'SG',
  'Southerly': 'SO',
  'Surfmist': 'SU',
  'Terrain': 'TE',
  'Wallaby': 'WB',
  'Windspray': 'WS',
  'Woodland Grey': 'WG',
  'Bluegum': 'BG',
  'Zincalume': 'ZIN',
  'Galvanised': 'GAL',
  'Zinc': 'ZIN',
  'Copper': 'CU',
  'Corten': 'CT',
  'VM ZINC': 'VZ',
};

function getColourCode(colour: string): string {
  return COLOUR_CODES[colour] || colour.substring(0, 2).toUpperCase();
}

// Build the suffix that should appear after the dimension/length portion of a
// variant SKU, based on the user's material + colour selections. Mirrors the
// import pipeline's convention: M-prefix for Matt, U-prefix for Ultra, fixed
// codes for bare metals.
function buildMaterialColourSuffix(material: string, colour: string): string {
  const m = (material || '').toLowerCase();
  if (m === 'galvanised' || m === 'galvanized') return 'GAL';
  if (m === 'zincalume' || m === 'zinc') return 'ZIN';
  const code = getColourCode(colour);
  if (m === 'matt colorbond') return `M${code}`;
  if (m === 'ultra colorbond' || m === 'ultra') return `U${code}`;
  // Default: plain Colorbond (or unknown material) → bare colour code.
  return code;
}

// Strip a trailing colour-code suffix from a stored variant SKU so the
// dimension/length portion can be re-suffixed with the correct material+colour
// code. Handles 1–4 letter codes and an optional "M"/"U" matt/ultra prefix.
function stripVariantColourSuffix(sku: string): string {
  return (sku || '').replace(/-[A-Z]{1,4}$/i, '');
}

// Rebuild a variant SKU so its trailing code matches the user's material +
// colour pick. Used when the catalogue only enumerates ONE colour variant for a
// product (e.g. downpipes stored as `-BA`) but the storefront offers the full
// palette: shipping a Galvanised order with a `-BA` SKU would ship as Basalt.
//
// Short-circuits when the stored SKU already encodes the target material so we
// don't double-tag (e.g. ".425RIBZIN" + Zincalume must NOT become
// ".425RIBZIN-ZIN"). Two checks:
//   1. Suffix match — SKU ends in the target code or "-<target>".
//   2. Embedded material name — SKU contains the full material word (ZINC /
//      GALV) anywhere. Required for Corodek-style SKUs like ".42CORZINC"
//      that carry the material in the middle and don't end in ZIN.
function rebuildVariantSku(variantSku: string, material: string, colour: string): string {
  const target = buildMaterialColourSuffix(material, colour);
  const skuU = (variantSku || '').toUpperCase();
  const targetU = target.toUpperCase();
  if (!targetU) return variantSku;
  if (skuU.endsWith(`-${targetU}`) || skuU.endsWith(targetU)) {
    return variantSku;
  }
  // Bare-metal materials (Zincalume, Galvanised) only contribute a material
  // code to the SKU, no colour code. If the SKU already carries the full
  // material word, it's already a variant of that material — don't append.
  const m = (material || '').toLowerCase();
  if ((m === 'zincalume' || m === 'zinc') && /ZINC/.test(skuU)) return variantSku;
  if ((m === 'galvanised' || m === 'galvanized') && /GALV/.test(skuU)) return variantSku;
  const base = stripVariantColourSuffix(variantSku);
  return `${base}-${target}`;
}

// Coverage width (metres) for the manufacturing profiles that are priced per m²
// but ordered by sheet length — the length is converted to an m² figure using
// the profile's cover width. 5-Rib, Corrugated and Metdeck cover 0.762m per
// sheet; Cliplock covers 0.700m.
function getCoverageFactor(product: Product): number | null {
  const haystack = `${product.name || ''} ${product.slug || ''} ${product.sku || ''}`.toLowerCase();
  // Accept all common Cliplock spellings — "cliplock", "clip lock", "clip-lock",
  // "cliplok", and the MYOB-style "CLIPL-" SKU prefix. Metklip is the renamed
  // Cliplock (same 0.700 cover).
  if (/clip[-\s]*lo|clipl|met[-\s]*klip/.test(haystack)) return 0.7;
  if (/5[-\s]*rib/.test(haystack)) return 0.762;
  if (/corrugated/.test(haystack)) return 0.762;
  // Metdeck is the renamed 5-Rib (762 cover); e.g. SKU M.42METDECK.
  if (/met[-\s]*deck/.test(haystack)) return 0.762;
  return null;
}

// Material labels that refer to the same underlying finish — the canonical form is kept
// in the UI and the alias is hidden / matched transparently against variants.
const MATERIAL_ALIASES: Record<string, string> = {
  'Zinc': 'Zincalume',
};
const canonicalMaterial = (m: string): string => MATERIAL_ALIASES[m] || m;
const materialEquals = (a: string, b: string): boolean =>
  canonicalMaterial(a) === canonicalMaterial(b);
// Map abbreviated / aliased variant strings to a canonical lower-case key.
// Variants in the wild use forms like "Matt", "Ultra", "Galvanized" — collapse
// these to the canonical full names so ordering and labels stay consistent.
const canonicalMaterialKey = (m: string): string => {
  const s = (m || '').toLowerCase().trim();
  if (s === 'matt') return 'matt colorbond';
  if (s === 'ultra') return 'ultra colorbond';
  // Branch sheets store material values in the Excel order ("Colorbond Matt",
  // "Colorbond Ultra") rather than the canonical "Matt Colorbond" / "Ultra
  // Colorbond". Without this collapse the MATERIAL_COLOURS lookup misses and
  // the swatch palette never renders for these materials.
  if (s === 'colorbond matt' || s === 'colourbond matt') return 'matt colorbond';
  if (s === 'colorbond ultra' || s === 'colourbond ultra') return 'ultra colorbond';
  if (s === 'galvanized') return 'galvanised';
  if (s === 'zinc') return 'zincalume';
  if (s === 'colourbond') return 'colorbond';
  return s;
};

// Normalise display: sentence case on the canonical name.
// "MATT" → "Matt colorbond", "ULTRA" → "Ultra colorbond", "Galvanized" → "Galvanised".
const formatMaterialName = (m: string): string => {
  const key = canonicalMaterialKey(m);
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : '';
};

// Preferred display order for material pickers across the storefront. Anything
// not listed here falls to the end and is sorted alphabetically.
const MATERIAL_DISPLAY_ORDER = [
  'colorbond',
  'zincalume',
  'matt colorbond',
  'ultra colorbond',
  'galvanised',
];
const materialOrderIndex = (m: string): number => {
  const idx = MATERIAL_DISPLAY_ORDER.indexOf(canonicalMaterialKey(m));
  return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
};
const sortMaterials = (mats: string[]): string[] =>
  [...mats].sort((a, b) => {
    const ai = materialOrderIndex(a);
    const bi = materialOrderIndex(b);
    if (ai !== bi) return ai - bi;
    return a.localeCompare(b);
  });

// Colours available per material
const MATERIAL_COLOURS: Record<string, { name: string; hex: string }[]> = {
  'Colorbond': [
    { name: 'Basalt', hex: '#646560' },
    { name: 'Bluegum', hex: '#4A6670' },
    { name: 'Classic Cream', hex: '#E8D8A8' },
    { name: 'Cottage Green', hex: '#3A5243' },
    { name: 'Deep Ocean', hex: '#1B3A4B' },
    { name: 'Dover White', hex: '#E8E4D8' },
    { name: 'Dune', hex: '#B5A78C' },
    { name: 'Evening Haze', hex: '#C5BAA8' },
    { name: 'Gully', hex: '#5B6B52' },
    { name: 'Ironstone', hex: '#4A3C30' },
    { name: 'Jasper', hex: '#5C3A2E' },
    { name: 'Manor Red', hex: '#7B2D26' },
    { name: 'Monument', hex: '#35393B' },
    { name: 'Night Sky', hex: '#1E2326' },
    { name: 'Pale Eucalypt', hex: '#8DA07E' },
    { name: 'Paperbark', hex: '#C5B9A0' },
    { name: 'Shale Grey', hex: '#A8A49C' },
    { name: 'Southerly', hex: '#969E98' },
    { name: 'Surfmist', hex: '#DDD9CE' },
    { name: 'Wallaby', hex: '#817B6F' },
    { name: 'Windspray', hex: '#7E8580' },
    { name: 'Woodland Grey', hex: '#4B4D46' },
  ],
  'Matt Colorbond': [
    { name: 'Basalt', hex: '#5E5F5B' },
    { name: 'Dune', hex: '#ADA080' },
    { name: 'Monument', hex: '#2F3335' },
    { name: 'Shale Grey', hex: '#9E9A92' },
    { name: 'Surfmist', hex: '#D5D1C6' },
    { name: 'Wallaby', hex: '#797369' },
  ],
  'Ultra Colorbond': [
    { name: 'Dune', hex: '#A99A80' },
    { name: 'Monument', hex: '#2A2E30' },
    { name: 'Shale Grey', hex: '#959189' },
    { name: 'Surfmist', hex: '#CCC8BD' },
    { name: 'Wallaby', hex: '#797369' },
    { name: 'Windspray', hex: '#7E8580' },
    { name: 'Woodland Grey', hex: '#4B4D46' },
  ],
  'Zincalume': [
    { name: 'Zincalume', hex: '#B0B5B3' },
  ],
  'Galvanised': [
    { name: 'Galvanised', hex: '#B0B5B3' },
  ],
  'Zinc': [
    { name: 'Zincalume', hex: '#B0B5B3' },
  ],
  // Cladding-only bare metals — the "colour" is the material itself, so the
  // palette is a single swatch matching the material name.
  'Copper': [
    { name: 'Copper', hex: '#B87333' },
  ],
  'Corten': [
    { name: 'Corten', hex: '#8B4513' },
  ],
  'VM ZINC': [
    { name: 'VM ZINC', hex: '#7B8084' },
  ],
};

// Bare metal materials — the "colour" is the material itself, not a coating.
// On the product page we ignore any colour value that variants happen to have
// for these materials and show a single swatch matching the material name.
const NON_PAINTABLE_MATERIALS = new Set([
  'zincalume', 'galvanised', 'galvanized', 'zinc',
  // Cladding bare metals — same single-swatch treatment as the above.
  'copper', 'corten', 'vm zinc',
]);

export default function ProductConfigurator({ product: rawProduct }: ProductConfiguratorProps) {
  // Older imports stored the colour variant attribute under American
  // spelling ("Color"); the canonical-palette renderer below only triggers
  // when the attribute name is exactly "Colour", so without this coercion
  // those variants fall through to the plain-button renderer (no swatches,
  // Galvanised/Zincalume mixed in with the colour list). Normalise the
  // entire product once here so every downstream comparison sees "Colour".
  const product = useMemo<Product>(() => {
    if (!rawProduct) return rawProduct;
    const fixName = (n: string): string => {
      const lc = (n || '').toString().trim().toLowerCase();
      if (lc === 'color' || lc === 'colors' || lc === 'colours' || lc === 'colour') return 'Colour';
      return n;
    };
    if (!rawProduct.variants) return rawProduct;
    return {
      ...rawProduct,
      variants: rawProduct.variants.map((v) => ({
        ...v,
        attributes: (v.attributes || []).map((a) => ({
          ...a,
          attributeName: fixName(a.attributeName),
        })),
      })),
    };
  }, [rawProduct]);
  const hidePrices = useHidePrices();
  const formatCurrency = (n: number | null | undefined) =>
    hidePrices ? PRICE_HIDDEN_LABEL : formatCurrencyRaw(n as number);
  const [selectedAttributes, setSelectedAttributes] = useState<Record<string, string>>({});
  const [length, setLength] = useState<number | undefined>(undefined);
  const [quantity, setQuantity] = useState(1);
  const [selectedColour, setSelectedColour] = useState<string>('');
  // Static material selection for categories (downpipe/fascia/gutter) that
  // don't carry a Material variant attribute but still need Colorbond /
  // Galvanised / Zincalume to drive the colour swatches and cart payload.
  const [staticMaterial, setStaticMaterial] = useState<string>('');
  // Raw typed values for dimension inputs — separate from the snapped/resolved code
  const [dimRawInputs, setDimRawInputs] = useState<Record<string, string>>({});
  const { addItem, items, removeItem, updateQuantity } = useCartStore();
  const { isAuthenticated } = useAuthStore();
  const router = useRouter();

  // Franchise-only build: this storefront is always in franchise mode.
  const isFranchiseMode = true;
  // Multi-length entry (several length+qty rows added in one go for sheet-style
  // products) was a BRANCH-only affordance — franchise staff never had it, so it
  // stays off here. The JSX it gates is left in place, unreachable, rather than
  // being surgically unpicked from five separate render blocks.
  const isMultiLengthEligible = false;
  type PendingEntry = CartItem & { _localId: string; _displayLabel: string };
  const [pendingLengths, setPendingLengths] = useState<PendingEntry[]>([]);
  const buildPendingLabel = (item: CartItem): string => {
    const attrs = item.selectedAttributes
      .filter((a) => a.attributeName !== 'Length' && !a.attributeName.startsWith('_'))
      .map((a) => a.value)
      .join(' · ');
    const lenPart = item.length ? `${item.length}m` : '';
    // Per-metre items store unitPrice as rate × length (cost of one sheet),
    // so divide back out to surface the per-metre rate that drove this
    // snapshot. Per-piece items just show the per-piece unit price.
    const ratePart = (() => {
      if (item.pricingModel === 'per_metre' && item.length && item.length > 0) {
        return `${formatCurrencyRaw(item.unitPrice / item.length)}/m`;
      }
      if (item.unitPrice > 0) {
        return formatCurrencyRaw(item.unitPrice);
      }
      return '';
    })();
    const qtyPart = `× ${item.quantity}`;
    return [attrs, lenPart, ratePart, qtyPart].filter(Boolean).join(' · ');
  };
  const pushPending = (payload: CartItem) => {
    setPendingLengths((prev) => [
      ...prev,
      { ...(payload as CartItem), _id: '', _localId: crypto.randomUUID(), _displayLabel: buildPendingLabel(payload) },
    ]);
    setLength(undefined);
    setQuantity(1);
    setSelectedAttributes((prev) => {
      const next = { ...prev };
      delete next['_userLength'];
      // Clear the variant Length selection so the user can pick another length
      // without it looking like the previous one is still active.
      delete next['Length'];
      return next;
    });
    toast.success('Length added — pick another or click Add to Cart');
  };
  const flushPendingToCart = () => {
    if (pendingLengths.length === 0) return;
    pendingLengths.forEach((p) => {
      const { _localId, _displayLabel, ...rest } = p;
      addItem(rest);
    });
    setPendingLengths([]);
  };
  // Wrapper used as the dispatch callback when committing a current line that
  // has pending entries waiting alongside it: flush pending first so the cart
  // order mirrors the user's input order, then add the current line, then
  // surface the standard toast / drawer the inner handlers would have.
  const commitAndOpenCart = (p: CartItem) => {
    flushPendingToCart();
    addItem(p as CartItem);
    toast.success('Added to cart');
    useCartStore.getState().setCartOpen(true);
  };
  // Click handler shared by both render paths' Add to Cart buttons. Handles
  // the three states: no pending → run handler normally; pending + blank
  // current row → flush pending only (no inner handler call); pending +
  // filled current row → handler validates current and our wrapper dispatches
  // pending+current together.
  const onAddToCartClick = (
    handler: (commit?: (item: CartItem) => void) => void
  ) => {
    // Franchise: block the commit (and its success toast/drawer) until a
    // customer is selected, since pricing depends on their price class.
    if (!requireCustomerForFranchise()) return;
    const hasCurrentLineInput = !!((length && length > 0) || selectedAttributes['Length']);
    if (pendingLengths.length > 0 && !hasCurrentLineInput) {
      flushPendingToCart();
      toast.success('Added to cart');
      useCartStore.getState().setCartOpen(true);
      return;
    }
    if (pendingLengths.length === 0) {
      handler();
      return;
    }
    handler(commitAndOpenCart);
  };
  const onAddMoreLengthClick = (
    handler: (commit?: (item: CartItem) => void) => void
  ) => {
    handler(pushPending);
  };

  const isQuoteOnly = product.pricingModel === 'quote_only';
  const hasVariants = product.variants && product.variants.length > 0;

  // For variant-based products, we match selections to a variant
  // For pricing-rule-based products, we call the pricing API
  // Branch uploads deliberately leave variant.priceOverride = null because
  // the per-branch price lives in ScopedPrice (resolved via the pricing API).
  // A variant with attributes is still variant-based even when its
  // priceOverride is null — without this the Branch view falls into the
  // pricing-rule render path below, which renders Colour as a grey-fallback
  // attribute list (no MATERIAL_COLOURS hex, Galvanised/Zincalume mixed in).
  const isVariantBased = !!hasVariants && product.variants!.some(
    (v) => v.priceOverride !== null || (v.attributes && v.attributes.length > 0)
  );

  // Build unique values per attribute from variants
  const variantAttributeOptions = useMemo(() => {
    if (!isVariantBased || !product.variants) return {};

    const options: Record<string, { attrName: string; values: Set<string> }> = {};
    for (const variant of product.variants) {
      for (const attr of variant.attributes) {
        if (!options[attr.attributeName]) {
          options[attr.attributeName] = { attrName: attr.attributeName, values: new Set() };
        }
        options[attr.attributeName].values.add(attr.value);
      }
    }
    return options;
  }, [isVariantBased, product.variants]);

  // Find matching variant based on current selections
  const matchedVariant = useMemo(() => {
    if (!isVariantBased || !product.variants) return null;

    // Get all user-selectable attributes — exclude Finish Category when Material is used as the selector
    // Also exclude Colour from the "all selected" check — colour is tracked via selectedColour state
    const selectableAttrNames = Object.keys(variantAttributeOptions).filter(
      (name) =>
        !(name === 'Finish Category' && variantAttributeOptions['Material']?.values.size >= 1) &&
        name !== 'Colour'
    );
    const allSelected = selectableAttrNames.every((name) => selectedAttributes[name]);
    if (!allSelected) return null;

    const isMaterialAttr = (name: string) => name === 'Material' || name === 'Finish Category';
    const attrValueEquals = (name: string, varVal: string, selVal: string) =>
      isMaterialAttr(name) ? materialEquals(varVal, selVal) : varVal === selVal;

    // Build the effective colour value (from selectedColour state or selectedAttributes)
    const effectiveColour = selectedColour || selectedAttributes['Colour'] || '';

    // Find variants where all selected attributes match
    const exactMatches = product.variants.filter((v) => {
      const nonColourMatch = selectableAttrNames.every((name) => {
        const varAttr = v.attributes.find((a) => a.attributeName === name);
        return !!varAttr && attrValueEquals(name, varAttr.value, selectedAttributes[name]);
      });
      if (!nonColourMatch) return false;

      // If variant has Colour attribute, match against effectiveColour (case-insensitive)
      const varColour = v.attributes.find((a) => a.attributeName === 'Colour');
      if (varColour) {
        if (!effectiveColour) return false;
        return varColour.value.toLowerCase() === effectiveColour.toLowerCase();
      }
      // Variant has no Colour attribute — matches regardless of colour selection
      return true;
    });
    if (exactMatches.length === 1 || (exactMatches.length > 0 && !effectiveColour)) {
      return exactMatches[0];
    }
    if (exactMatches.length > 1) {
      // Multiple variants share the same non-colour attribute set but differ
      // by the colour code baked into the SKU. Branch cladding panels are
      // imported per (material, colour, rib, cover) — e.g. CB25RIL300C-BA,
      // CB25RIL300C-BG, CB25RIL300C-IR — and the sync produces one variant
      // per panel without a Colour variant attribute (the storefront paints
      // the canonical palette from MATERIAL_COLOURS instead). Without this
      // disambiguation the first row always wins, so the displayed SKU and
      // the per-colour priceOverride never track the user's colour pick.
      const matVal = selectedAttributes['Material']
        || selectedAttributes['Finish Category']
        || '';
      const target = buildMaterialColourSuffix(matVal, effectiveColour).toUpperCase();
      const suffixMatch = target ? exactMatches.find((v) => {
        const skuU = (v.sku || '').toUpperCase();
        return skuU.endsWith(`-${target}`) || skuU.endsWith(target);
      }) : null;
      return suffixMatch || exactMatches[0];
    }

    // Fallback: match by non-colour attributes only (colour often doesn't affect price,
    // e.g. screws/fasteners where not every colour × pack-size combination has its own variant).
    // Only safe when Colour is NOT a real variant attribute — otherwise this would silently
    // swap a missing combo (e.g. polycarbonate BRONZE + 6.3m) onto a different colour's SKU.
    const colourIsVariantAttribute = !!variantAttributeOptions['Colour'];
    if (effectiveColour && !colourIsVariantAttribute) {
      const nonColourMatch = product.variants.find((v) =>
        selectableAttrNames.every((name) => {
          const varAttr = v.attributes.find((a) => a.attributeName === name);
          return !!varAttr && attrValueEquals(name, varAttr.value, selectedAttributes[name]);
        })
      );
      if (nonColourMatch) return nonColourMatch;
    }

    return null;
  }, [isVariantBased, product.variants, selectedAttributes, selectedColour, variantAttributeOptions]);

  // Filter available values based on current selections (cascading top-down only)
  // An attribute is only filtered by attributes that come BEFORE it in the hierarchy,
  // so selecting Cover Width won't grey out Rib Size options
  const getAvailableValues = (attrName: string): string[] => {
    if (!product.variants) return [];

    // Determine the position of this attribute in the hierarchy
    const attrIndex = ATTR_ORDER.indexOf(attrName);

    // Only filter by attributes that come BEFORE this one in the order (parent → child).
    // Colour participates as a parent only when it's a real variant attribute (e.g.
    // polycarbonate has per-colour SKUs). For products where Colour is a visual
    // palette outside the variant set (screws/fasteners), it stays excluded via
    // the variantAttrNames check below.
    const variantAttrNames = new Set(Object.keys(variantAttributeOptions));
    const otherSelections = Object.entries(selectedAttributes).filter(([k]) => {
      if (k === attrName || k.startsWith('_') || !variantAttrNames.has(k)) return false;
      const kIndex = ATTR_ORDER.indexOf(k);
      // Only include if this attribute comes before the current one in order
      // If either is not in ATTR_ORDER (-1), include Material/Finish Category always
      if (kIndex === -1 && attrIndex === -1) return true;
      if (kIndex === -1) return false;
      if (attrIndex === -1) return true;
      return kIndex < attrIndex;
    });

    // Filter variants that match the parent selections
    const matchingVariants = product.variants.filter((v) =>
      otherSelections.every(([name, value]) =>
        v.attributes.some((a) => {
          if (a.attributeName !== name) return false;
          if (name === 'Material' || name === 'Finish Category') return materialEquals(a.value, value);
          if (name === 'Colour') return a.value.toLowerCase() === value.toLowerCase();
          return a.value === value;
        })
      )
    );

    // Fallback: if filtering left no variants, use ALL variants (so dimension buttons always show)
    const variantsToUse = matchingVariants.length > 0 ? matchingVariants : product.variants;

    // Extract unique values for this attribute from matching variants
    const values = new Set<string>();
    for (const v of variantsToUse) {
      const attr = v.attributes.find((a) => a.attributeName === attrName);
      if (attr) values.add(attr.value);
    }

    return Array.from(values).sort((a, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a.localeCompare(b);
    });
  };

  // Determine if all required attributes are selected.
  // - Pricing-rule products: keyed by attribute._id in selectedAttributes
  // - Variant-based products (incl. Branch): keyed by attribute *name*; the
  //   simplest signal that everything required is picked is matchedVariant
  //   being non-null (it requires every selectableAttrName to have a value).
  //   Without this branch, the _id-keyed check always returns false for
  //   variant-based products and isConfigComplete stays false → the price API
  //   never fires and Branch prices render as $0.
  const requiredAttrs = product.configurableAttributes?.filter(
    (ca) => ca.isRequired || ca.attribute.slug === 'colour'
  ) || [];
  const allRequiredSelected = isVariantBased
    ? !!matchedVariant
    : requiredAttrs.every((ca) => selectedAttributes[ca.attribute._id]);
  // Accessory categories and clip products are sold per piece — they should
  // never gate Add to Cart on a length value.
  const catSlugForNeeds = (product.category?.slug || '').toLowerCase();
  const catNameForNeeds = (product.category?.name || '').toLowerCase();
  const isAccessoryForNeeds = catSlugForNeeds.includes('accessor') || catNameForNeeds.includes('accessor');
  const isDownpipeForNeeds = catSlugForNeeds.includes('downpipe') || catNameForNeeds.includes('downpipe');
  const isClipForNeeds = /\bclip(s|)?\b/.test((product.name || '').toLowerCase());
  // Fascia Cover / Fascia Board are sold per metre regardless of the stored
  // pricingModel — extend the per-metre gates so the Length input renders and
  // pricing/cart logic computes rate × length × qty.
  const productNameNormalized = (product.name || '').trim().toUpperCase();
  const isFasciaCoverOrBoard = productNameNormalized === 'FASCIA COVER' || productNameNormalized === 'FASCIA BOARD';
  const needsLength = (product.pricingModel === 'per_metre' || isFasciaCoverOrBoard)
    && !isAccessoryForNeeds && !isDownpipeForNeeds && !isClipForNeeds;
  const isConfigComplete = allRequiredSelected && (!needsLength || (length && length > 0));

  // Calculate price via the pricing API. Used for:
  //   - pricing-rule-based products (roof sheets etc., !isVariantBased)
  //   - Branch-uploaded variant-based products where variant.priceOverride is
  //     null because the per-branch price lives in ScopedPrice (resolved
  //     server-side by /calculate-price). Without this second case, Branch
  //     downpipe/offset/etc. variants render as $0.
  const branchVariantNeedsApi = !!(isVariantBased && matchedVariant && matchedVariant.priceOverride == null);
  // The pricing API hashes attributes by attribute._id (see findMatchingVariant
  // on the server). The variant-based UI selects with attribute *name* keys
  // (e.g. "Material", "Colour"), so for the Branch path we have to rebuild
  // the payload from the matched variant's stored attribute IDs — otherwise
  // the server's hash never matches and ScopedPrice lookup fails.
  const apiSelectedAttributes = useMemo(() => {
    if (branchVariantNeedsApi && matchedVariant) {
      return Object.fromEntries(
        matchedVariant.attributes.map((a) => [String(a.attribute), a.value])
      );
    }
    return selectedAttributes;
  }, [branchVariantNeedsApi, matchedVariant, selectedAttributes]);
  const { priceData, isCalculating, error: priceError } = useProductPrice({
    productId: product._id,
    selectedAttributes: apiSelectedAttributes,
    length,
    quantity,
    enabled: !!(isConfigComplete && !isQuoteOnly && (!isVariantBased || branchVariantNeedsApi)),
  });

  // Filter colours based on selected finish category (for pricing-rule-based)
  const getFilteredValues = (ca: ConfigurableAttribute) => {
    const attr = ca.attribute;
    const allAllowed = !ca.allowedValues || ca.allowedValues.length === 0;
    const disabled = new Set(ca.disabledValues || []);
    const isAllowed = (v: any) => (allAllowed || ca.allowedValues.includes(v.value)) && !disabled.has(v.value);

    // Material / Finish Category — sort by the canonical storefront order so
    // manufacturing products (RTR, Valley, etc.) and any other configurable
    // products surface Colorbond → Zincalume → Matt → Ultra → Galvanised.
    if (attr.slug === 'finish-category' || attr.slug === 'color-category' || attr.slug === 'material') {
      return attr.values
        .filter(isAllowed)
        .slice()
        .sort((a, b) => {
          const ai = materialOrderIndex(a.value);
          const bi = materialOrderIndex(b.value);
          if (ai !== bi) return ai - bi;
          return String(a.label || a.value).localeCompare(String(b.label || b.value));
        });
    }

    if (attr.slug === 'colour') {
      const finishAttr = product.configurableAttributes.find(
        (a) => a.attribute.slug === 'finish-category' || a.attribute.slug === 'color-category'
      );
      const selectedFinish = finishAttr ? selectedAttributes[finishAttr.attribute._id] : null;
      if (selectedFinish) {
        const norm = (s: string) => (s || '').toLowerCase().replace(/[\s-]+/g, '_');
        const target = norm(selectedFinish);

        // First, try to filter by metadata (finishCategories)
        const filtered = attr.values.filter((v) => {
          const finishCategories = v.metadata?.finishCategories as string[] | undefined;
          if (!finishCategories || finishCategories.length === 0) return false;
          return isAllowed(v) && finishCategories.some((fc) => norm(fc) === target);
        });

        // If metadata filtering found colors, use them
        if (filtered.length > 0) {
          return filtered;
        }

        // Bare metals (Zincalume / Galvanised / Zinc) only have a single swatch —
        // synthesise it if the upload didn't provide a matching colour value.
        const finishCanon = canonicalMaterialKey(selectedFinish);
        if (NON_PAINTABLE_MATERIALS.has(finishCanon)) {
          const matKeyNp = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === finishCanon);
          const staticNp = matKeyNp ? MATERIAL_COLOURS[matKeyNp] : [{ name: selectedFinish, hex: '#B0B5B3' }];
          const tight = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
          const npAllowed = new Set(staticNp.map((c) => tight(c.name)));
          const matched = attr.values.filter((v) => isAllowed(v) && npAllowed.has(tight(v.value)));
          if (matched.length > 0) return matched;
          // Fabricate a value when nothing in the upload matches the bare-metal label.
          return staticNp.map((c) => ({
            value: c.name,
            label: c.name,
            sortOrder: 0,
            metadata: { hex: c.hex },
          }));
        }

        // Otherwise, render the full canonical MATERIAL_COLOURS palette for the
        // selected material (Colorbond=22, Matt Colorbond=6, Ultra Colorbond=7).
        // Lookup by canonical key so abbreviated finishes like "MATT" or "ULTRA"
        // resolve to "Matt Colorbond" / "Ultra Colorbond". Re-use upload metadata
        // for any colour that already exists in attr.values, otherwise fabricate
        // a minimal value entry from the static palette so the swatch still
        // renders the right name + hex.
        const matKey = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === finishCanon);
        if (matKey) {
          const tight = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
          const standard = MATERIAL_COLOURS[matKey];
          const allowedByTight = new Map<string, any>();
          for (const v of attr.values) {
            if (!isAllowed(v)) continue;
            allowedByTight.set(tight(v.value), v);
          }
          return standard.map((c) => {
            const existing = allowedByTight.get(tight(c.name));
            if (existing) {
              return { ...existing, metadata: { ...(existing.metadata || {}), hex: c.hex } };
            }
            return { value: c.name, label: c.name, sortOrder: 0, metadata: { hex: c.hex } };
          });
        }

        // Last resort: return all allowed colors
        return attr.values.filter(isAllowed);
      }
    }

    if (attr.slug === 'cover-width') {
      const ribAttr = product.configurableAttributes.find(
        (a) => a.attribute.slug === 'rib-size'
      );
      const selectedRib = ribAttr ? selectedAttributes[ribAttr.attribute._id] : null;
      if (selectedRib) {
        return attr.values.filter((v) => {
          const ribSizes = v.metadata?.ribSizes as string[] | undefined;
          return isAllowed(v) && (!ribSizes || ribSizes.includes(selectedRib));
        });
      }
    }

    return allAllowed ? attr.values : attr.values.filter((v) => isAllowed(v));
  };

  const handleAttributeChange = (key: string, value: string) => {
    const newAttrs = { ...selectedAttributes, [key]: value };

    // For pricing-rule-based: handle cascading resets
    if (!isVariantBased) {
      const attr = product.configurableAttributes.find((ca) => ca.attribute._id === key);
      if (
        attr?.attribute.slug === 'finish-category' ||
        attr?.attribute.slug === 'color-category' ||
        attr?.attribute.slug === 'material'
      ) {
        const colourAttr = product.configurableAttributes.find(
          (ca) => ca.attribute.slug === 'colour'
        );
        if (colourAttr) delete newAttrs[colourAttr.attribute._id];
      }
      if (attr?.attribute.slug === 'rib-size') {
        const coverAttr = product.configurableAttributes.find(
          (ca) => ca.attribute.slug === 'cover-width'
        );
        if (coverAttr) delete newAttrs[coverAttr.attribute._id];
      }
    }

    // For variant-based: clear other selections that are no longer valid with the new value
    if (isVariantBased && product.variants) {
      const variantAttrNames = new Set(Object.keys(variantAttributeOptions));
      const matchAttr = (name: string, varVal: string, selVal: string) =>
        (name === 'Material' || name === 'Finish Category')
          ? materialEquals(varVal, selVal)
          : varVal === selVal;
      for (const otherKey of Object.keys(newAttrs)) {
        if (otherKey === key || otherKey === 'Colour' || otherKey.startsWith('_') || !variantAttrNames.has(otherKey)) continue;
        if (!newAttrs[otherKey]) continue;
        // Check if this value still exists in any variant that matches the new selection
        const stillValid = product.variants.some((v) =>
          v.attributes.some((a) => a.attributeName === key && matchAttr(key, a.value, value)) &&
          v.attributes.some((a) => a.attributeName === otherKey && matchAttr(otherKey, a.value, newAttrs[otherKey]))
        );
        if (!stillValid) {
          delete newAttrs[otherKey];
        }
      }
    }

    setSelectedAttributes(newAttrs);
  };

  const handleAddToCart = (commit?: (item: CartItem) => void) => {
    const dispatch = commit ?? ((p: CartItem) => addItem(p as CartItem));
    if (quantity < 1) {
      toast.error('Please select a quantity');
      return;
    }

    let unitPrice: number;
    let lineTotal: number;
    let pricingModel: string;
    let attrEntries: { attributeName: string; value: string }[];
    // Only carries a value when the price we actually used came out of the
    // synced MYOB Sales Prices — a local priceOverride shadows that price, and
    // then there is no MYOB code behind the number.
    let myobInventoryId: string | undefined;

    if (isVariantBased && matchedVariant) {
      // Branch products leave priceOverride null because the price lives in
      // ScopedPrice (resolved by the /calculate-price API → priceData).
      unitPrice = matchedVariant.priceOverride ?? priceData?.unitPrice ?? 0;
      lineTotal = unitPrice * quantity;
      pricingModel = 'per_piece';
      attrEntries = matchedVariant.attributes.map((a) => ({
        attributeName: a.attributeName,
        value: a.value,
      }));
      if (matchedVariant.priceOverride == null && priceData?.pricingModel === 'price_class') {
        myobInventoryId = priceData.myobInventoryId;
      }
    } else if (priceData) {
      // These profiles are ordered by sheet length and priced per LINEAR METRE
      // in MYOB — the line total is LM rate × length (× qty). The m² price is a
      // display-only view (see the price breakdown). Do NOT divide by the cover
      // width here: that treated the length as an area and over-charged the line
      // by 1/coverWidth (e.g. $11.78 became $15.46 for a 0.762m-wide sheet).
      unitPrice = priceData.unitPrice;
      lineTotal = priceData.lineTotal;
      pricingModel = priceData.pricingModel;
      attrEntries = Object.entries(selectedAttributes).map(([attrId, value]) => {
        const ca = product.configurableAttributes.find(
          (a) => a.attribute._id === attrId
        );
        return { attributeName: ca?.attribute.name || attrId, value };
      });
      if (priceData.pricingModel === 'price_class') {
        myobInventoryId = priceData.myobInventoryId;
      }
    } else {
      return;
    }

    dispatch({
      _id: '',
      product: {
        _id: product._id,
        name: product.name,
        slug: product.slug,
        sku: isVariantBased && matchedVariant ? matchedVariant.sku : product.sku,
        images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
        scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
      },
      selectedAttributes: attrEntries,
      pricingModel,
      unitPrice,
      length: length || undefined,
      quantity,
      lineTotal,
      myobInventoryId,
    });

    if (!commit) {
      toast.success('Added to cart');
      useCartStore.getState().setCartOpen(true);
    }
  };

  // ═══════════ SIMPLE PRODUCT ═══════════
  if (product.type === 'simple') {
    return (
      <div className="space-y-4">
        <div className="text-3xl font-bold text-steel-900">
          {product.price ? formatCurrency(product.price) : 'Price unavailable'}
          {product.compareAtPrice && product.price && product.compareAtPrice > product.price && (
            <span className="ml-2 text-lg text-steel-400 line-through">
              {formatCurrency(product.compareAtPrice)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <label className="text-sm font-medium text-steel-700">Qty:</label>
          <div className="flex items-center rounded-lg border border-steel-300">
            <button onClick={() => setQuantity(Math.max(1, quantity - 1))} className="px-3 py-2 text-steel-600 hover:bg-steel-50">-</button>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))} onFocus={(e) => e.target.select()} className="w-16 border-x border-steel-300 text-center py-2 text-sm" />
            <button onClick={() => setQuantity(quantity + 1)} className="px-3 py-2 text-steel-600 hover:bg-steel-50">+</button>
          </div>
        </div>

        {product.price && (
          <div className="text-lg font-semibold text-steel-700">
            Total: {formatCurrency(product.price * quantity)}
          </div>
        )}

        <div className="flex gap-3">
          <Button
            size="lg"
            className="flex-1"
            leftIcon={<ShoppingCart className="h-5 w-5" />}
            disabled={!product.price}
            onClick={() => {
              if (!product.price) {
                toast.error('This product is not available for purchase at the moment');
                return;
              }
              addItem({
                _id: '',
                product: {
                  _id: product._id, name: product.name, slug: product.slug, sku: product.sku,
                  images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
                  scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
                },
                selectedAttributes: [],
                pricingModel: 'fixed',
                unitPrice: product.price!,
                quantity,
                lineTotal: product.price! * quantity,
              });
              toast.success('Added to cart');
            }}
          >
            Add to Cart
          </Button>
          <Button variant="outline" size="lg" leftIcon={<Zap className="h-5 w-5" />} disabled={!product.price} onClick={() => {
            if (!product.price) {
              toast.error('This product is not available for purchase at the moment');
              return;
            }
            addItem({
              _id: '',
              product: {
                _id: product._id, name: product.name, slug: product.slug, sku: product.sku,
                images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
                scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
              },
              selectedAttributes: [],
              pricingModel: 'fixed',
              unitPrice: product.price!,
              quantity,
              lineTotal: product.price! * quantity,
            });
            router.push('/cart');
          }}>
            Buy Now
          </Button>
        </div>
      </div>
    );
  }

  /* cladding now uses the variant system below */
  if (false as boolean) {
    const claddingMaterial = '', claddingRib = '', claddingCover = 0, claddingLength = 0, claddingColour = '';
    const setCladdingMaterial = (_: any) => { }, setCladdingRib = (_: any) => { }, setCladdingCover = (_: any) => { }, setCladdingLength = (_: any) => { }, setCladdingColour = (_: any) => { };
    const claddingPanels: any[] = [], claddingLoaded = true;
    const COLOUR_CODES: Record<string, string> = {};
    const getColourCode = (c: string) => COLOUR_CODES[c] || c.substring(0, 2); // eslint-disable-line @typescript-eslint/no-unused-vars
    const cMaterials: string[] = [], cRibs: string[] = [], cCovers: number[] = [];
    const cMatchedPanel: any = null, needsColour = false, cColours: any[] = [], effectiveColour = '';
    const cSkuWithColour = '';
    const cUnitPrice = 0, cLineTotal = 0, cAllSelected = false;

    const handleCladdingAddToCart = () => {
      if (quantity < 1) {
        toast.error('Please select a quantity');
        return;
      }
      if (!cMatchedPanel) {
        toast.error('Please select material, rib size, and cover width');
        return;
      }
      if (needsColour && !claddingColour) {
        toast.error('Please select a colour');
        return;
      }
      if (!claddingLength || (claddingLength as number) <= 0 || (claddingLength as number) > 8) {
        toast.error('Please enter a valid length (0.1 – 8m)');
        return;
      }
      addItem({
        _id: '',
        product: {
          _id: product._id,
          name: product.name,
          slug: product.slug,
          sku: cSkuWithColour,
          images: product.images.map((i: any) => ({ url: i.url, alt: i.alt })),
        },
        selectedAttributes: [
          { attributeName: 'Material', value: cMatchedPanel.material },
          { attributeName: 'Colour', value: effectiveColour },
          { attributeName: 'Rib', value: cMatchedPanel.rib },
          { attributeName: 'Cover', value: `${cMatchedPanel.cover}mm` },
          ...(cMatchedPanel.gauge ? [{ attributeName: 'Gauge', value: cMatchedPanel.gauge }] : []),
        ],
        pricingModel: 'per_metre',
        unitPrice: cMatchedPanel.basePrice,
        length: claddingLength as number,
        quantity,
        lineTotal: cLineTotal,
      });
      toast.success('Added to cart');
      useCartStore.getState().setCartOpen(true);
    };

    if (!claddingLoaded) {
      return <div className="py-8 text-center text-steel-400"><Loader2 className="h-6 w-6 animate-spin mx-auto" /></div>;
    }

    if (claddingPanels.length === 0) {
      return <div className="py-8 text-center text-steel-500">No pricing data available for this product yet.</div>;
    }

    return (
      <div className="space-y-5">
        {/* 1. Material */}
        <div>
          <label className="mb-2 block text-sm font-semibold text-steel-700">
            Material <span className="text-red-500">*</span>
            {claddingMaterial && <span className="ml-2 font-normal text-steel-500">— {claddingMaterial}</span>}
          </label>
          <div className="flex flex-wrap gap-2">
            {cMaterials.map((mat: string) => (
              <button
                key={mat}
                onClick={() => { setCladdingMaterial(mat); setCladdingRib(''); setCladdingCover(''); setCladdingColour(''); }}
                className={cn(
                  'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                  claddingMaterial === mat
                    ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                    : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                )}
              >
                {mat}
              </button>
            ))}
          </div>
        </div>

        {/* 2. Colour — only for Colorbond, Matt Colorbond, Ultra */}
        {needsColour && (
          <div className={cn(!claddingMaterial && 'opacity-50 pointer-events-none')}>
            <label className="mb-2 block text-sm font-semibold text-steel-700">
              Colour <span className="text-red-500">*</span>
              {claddingColour && <span className="ml-2 font-normal text-steel-500">— {claddingColour}</span>}
              <span className="ml-2 font-normal text-steel-400 text-xs">({cColours.length} colours)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {cColours.map((colour) => (
                <button
                  key={colour.name}
                  onClick={() => setCladdingColour(colour.name)}
                  className={cn(
                    'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border-2 transition-all',
                    claddingColour === colour.name
                      ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                      : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                  )}
                  title={colour.name}
                >
                  <span
                    className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                    style={{ backgroundColor: colour.hex }}
                  />
                  {colour.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 3. Rib Size */}
        <div className={cn(!claddingMaterial && 'opacity-50 pointer-events-none')}>
          <label className="mb-2 block text-sm font-semibold text-steel-700">
            Rib Size <span className="text-red-500">*</span>
            {claddingRib && <span className="ml-2 font-normal text-steel-500">— {claddingRib}</span>}
          </label>
          <div className="flex flex-wrap gap-2">
            {cRibs.map((rib: string) => (
              <button
                key={rib}
                onClick={() => { setCladdingRib(rib); setCladdingCover(''); }}
                className={cn(
                  'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                  claddingRib === rib
                    ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                    : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                )}
              >
                {rib}
              </button>
            ))}
          </div>
        </div>

        {/* 4. Cover Width */}
        <div className={cn(!claddingRib && 'opacity-50 pointer-events-none')}>
          <label className="mb-2 block text-sm font-semibold text-steel-700">
            Cover Width <span className="text-red-500">*</span>
            {claddingCover && <span className="ml-2 font-normal text-steel-500">— {claddingCover}mm</span>}
          </label>
          <div className="flex flex-wrap gap-2">
            {cCovers.map((cover: number) => (
              <button
                key={cover}
                onClick={() => setCladdingCover(cover)}
                className={cn(
                  'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                  claddingCover === cover
                    ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                    : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                )}
              >
                {cover}mm
              </button>
            ))}
          </div>
        </div>

        {/* 5. Length */}
        <div className={cn(!cMatchedPanel && 'opacity-50 pointer-events-none')}>
          <label className="mb-2 block text-sm font-semibold text-steel-700">
            Length (metres) <span className="text-red-500">*</span>
            <span className="ml-2 font-normal text-steel-400 text-xs">Max 8m</span>
          </label>
          <input
            type="number"
            min="0.1"
            max="8"
            step="0.1"
            value={claddingLength}
            onChange={(e) => setCladdingLength(e.target.value ? parseFloat(e.target.value) : '')}
            placeholder="Enter length (0.1 – 8m)"
            disabled={!cMatchedPanel}
            className="w-full rounded-lg border border-steel-300 px-4 py-3 text-sm text-steel-900 placeholder:text-steel-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-steel-50 disabled:text-steel-400"
          />
          {claddingLength && (claddingLength as number) > 8 && (
            <p className="mt-1 text-xs text-red-500 flex items-center gap-1">
              <AlertCircle className="h-3 w-3" /> Maximum length is 8 metres
            </p>
          )}
        </div>

        {/* 6. Quantity */}
        <div>
          <label className="mb-2 block text-sm font-semibold text-steel-700">
            Quantity <span className="text-red-500">*</span>
          </label>
          <div className="flex items-center rounded-lg border border-steel-300 w-fit">
            <button onClick={() => setQuantity(Math.max(1, quantity - 1))} className="px-3 py-2 text-steel-600 hover:bg-steel-50">-</button>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))} onFocus={(e) => e.target.select()} className="w-16 border-x border-steel-300 text-center py-2 text-sm" />
            <button onClick={() => setQuantity(quantity + 1)} className="px-3 py-2 text-steel-600 hover:bg-steel-50">+</button>
          </div>
        </div>

        {/* Price box */}
        {cMatchedPanel && (
          <div className="rounded-lg border border-brand-200 bg-brand-50/50 p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm text-brand-700">
              <Check className="h-4 w-4" />
              <span className="font-medium">SKU: {cSkuWithColour}</span>
            </div>
            <div className="flex justify-between text-sm text-steel-600">
              <span>Unit price:</span>
              <span className="font-bold text-steel-900">{formatCurrency(cMatchedPanel.basePrice)}/LM</span>
            </div>
            {cAllSelected && (
              <>
                <div className="flex justify-between text-sm text-steel-600">
                  <span>Per sheet ({formatCurrency(cMatchedPanel.basePrice)} x {claddingLength}m):</span>
                  <span className="font-bold text-steel-900">{formatCurrency(cUnitPrice)}</span>
                </div>
                <div className="border-t border-brand-200 pt-2 flex justify-between items-baseline">
                  <span className="text-sm font-semibold text-steel-700">Total:</span>
                  <div className="text-right">
                    <span className="text-2xl font-bold text-steel-900">{formatCurrency(cLineTotal)}</span>
                    <span className="block text-xs text-steel-400">Excl. GST</span>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-3">
          <Button
            size="lg"
            className="flex-1"
            leftIcon={<ShoppingCart className="h-5 w-5" />}
            onClick={handleCladdingAddToCart}
            disabled={!cAllSelected}
          >
            Add to Cart
          </Button>
          <Button
            variant="outline"
            size="lg"
            leftIcon={<Zap className="h-5 w-5" />}
            onClick={() => { handleCladdingAddToCart(); if (cAllSelected) router.push('/cart'); }}
            disabled={!cAllSelected}
          >
            Buy Now
          </Button>
        </div>
      </div>
    );
  }

  // ═══════════ CONFIGURABLE: VARIANT-BASED (sumps, rainheads, etc.) ═══════════
  if (isVariantBased) {
    const attrNames = Object.keys(variantAttributeOptions);

    // Helper: is this a dimension attribute that needs mm conversion?
    const isDimensionAttr = (name: string) => DIMENSION_ATTRS.includes(name);
    // Convert stored code to mm display (e.g., "10" → "1000")
    const codeToMm = (code: string) => String(Math.round(parseFloat(code) * 100));
    // Convert mm input to stored code (e.g., "1000" → "10")
    const mmToCode = (mm: string) => String(parseFloat(mm) / 100);

    // Sort attributes: Material first, then Colour (hidden), then dimensions in order
    const sortedAttrNames = [...attrNames].sort((a, b) => {
      const orderA = ATTR_ORDER.indexOf(a);
      const orderB = ATTR_ORDER.indexOf(b);
      return (orderA === -1 ? 99 : orderA) - (orderB === -1 ? 99 : orderB);
    });

    // Determine the "material" key — could be 'Material' or 'Finish Category' in variant attributes
    const materialAttrKey = variantAttributeOptions['Material']?.values.size >= 1
      ? 'Material'
      : variantAttributeOptions['Finish Category']?.values.size >= 1
        ? 'Finish Category'
        : '';
    const selectedMaterial = materialAttrKey ? (selectedAttributes[materialAttrKey] || '') : '';
    const hasMaterialVariation = !!materialAttrKey;

    // Filter material colours — use variant data if Colour attribute exists, otherwise show all from MATERIAL_COLOURS
    const hasColourInVariants = !!variantAttributeOptions['Colour'];

    // Detect manufacturing products (have profile: tag) — fetch colours from API
    const profileTag = (product.tags || []).find((t) => t.startsWith('profile:'));
    const coilProfile = profileTag ? profileTag.slice('profile:'.length) : null;

    const [apiColours, setApiColours] = useState<string[]>([]);
    useEffect(() => {
      if (!coilProfile || !selectedMaterial) { setApiColours([]); return; }
      let cancelled = false;
      api.get('/manufacturing-coil-codes/colours', { params: { profile: coilProfile, material: selectedMaterial } })
        .then((res) => { if (!cancelled) setApiColours(res.data.data || []); })
        .catch(() => { if (!cancelled) setApiColours([]); });
      return () => { cancelled = true; };
    }, [coilProfile, selectedMaterial]);

    const materialColours = useMemo(() => {
      if (!selectedMaterial || !materialAttrKey) return [];

      // Look up the canonical palette regardless of how the variant stored the
      // material name ("Matt" / "Ultra" / "Galvanized" all map to their full key).
      const canonKey = canonicalMaterialKey(selectedMaterial);
      const matKey = Object.keys(MATERIAL_COLOURS).find(
        (k) => canonicalMaterialKey(k) === canonKey
      );
      const staticColours = matKey ? MATERIAL_COLOURS[matKey] : [];

      // Bare metals (Zincalume / Galvanised / Zinc) only ever show a single
      // swatch matching the material — the variant's stored colour value is
      // irrelevant (and often wrong from imports that defaulted to "Basalt").
      if (NON_PAINTABLE_MATERIALS.has(canonKey)) {
        if (staticColours.length > 0) return staticColours;
        return [{ name: selectedMaterial, hex: '#B0B5B3' }];
      }

      // Manufacturing products still intersect the canonical palette with the
      // API-reported coil colours, so we don't offer combos that have no coil data.
      if (coilProfile && apiColours.length > 0 && staticColours.length > 0) {
        const tight = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
        const apiTight = new Set(apiColours.map(tight));
        const intersected = staticColours.filter((c) => apiTight.has(tight(c.name)));
        if (intersected.length > 0) return intersected;
      }

      // (The Branch-scope override that replaced this palette with the narrower
      // set of colours a branch had actually uploaded lived here. The franchise
      // storefront always shows the full canonical palette, so it's gone.)

      // Fallback for real-but-unrecognised materials (e.g. "Mill Finish") that
      // have no entry in the canonical MATERIAL_COLOURS palette. Build the swatch
      // list from the variant colours for this material so it stays SELECTABLE
      // and PURCHASABLE. Because colour is required whenever any variant carries
      // a Colour attribute, an empty swatch list would leave Add to Cart
      // permanently blocked.
      if (staticColours.length === 0 && product.variants && hasColourInVariants) {
        const tight = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
        const hexByTight = new Map<string, string>();
        for (const c of Object.values(MATERIAL_COLOURS).flat()) hexByTight.set(tight(c.name), c.hex);
        const seenTight = new Set<string>();
        const out: { name: string; hex: string }[] = [];
        for (const v of product.variants) {
          const matAttr = v.attributes.find(
            (a) => a.attributeName === 'Material' || a.attributeName === 'Finish Category'
          );
          if (!matAttr || canonicalMaterialKey(matAttr.value) !== canonKey) continue;
          const colVal = v.attributes.find((a) => a.attributeName === 'Colour')?.value;
          if (!colVal) continue;
          const key = tight(colVal);
          if (seenTight.has(key)) continue;
          seenTight.add(key);
          out.push({ name: colVal, hex: hexByTight.get(key) || '#B0B5B3' });
        }
        if (out.length > 0) return out;
      }

      // Default: show the full canonical palette for the selected material
      // (Colorbond → 22, Matt Colorbond → 6, Ultra Colorbond → 7) regardless of
      // which colours the product variants happen to enumerate.
      return staticColours;
    }, [selectedMaterial, materialAttrKey, coilProfile, apiColours, product.variants, hasColourInVariants]);

    // For products without Material/Finish Category variation, build colour list from variants
    const standaloneColours = useMemo(() => {
      if (hasMaterialVariation || !variantAttributeOptions['Colour']) return [];
      const colourValues = Array.from(variantAttributeOptions['Colour'].values);
      const allKnownColours = Object.values(MATERIAL_COLOURS).flat();
      return colourValues.map((name) => {
        const known = allKnownColours.find((c) => c.name.toLowerCase() === name.toLowerCase());
        return { name, hex: known?.hex || '#808080' };
      }).sort((a, b) => a.name.localeCompare(b.name));
    }, [hasMaterialVariation, variantAttributeOptions]);

    // Mirrors the static-material colour palette the renderer at section 2c
    // builds inline. Lifted up here so the Add-to-Cart validation can tell
    // whether a colour swatch is on screen for downpipe/fascia/gutter products
    // that use the static material picker (no Material variant attribute).
    const staticMaterialColours = useMemo(() => {
      if (hasMaterialVariation || !staticMaterial) return [];
      const matCanon = canonicalMaterialKey(staticMaterial);
      const mKey = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === matCanon);
      return mKey ? MATERIAL_COLOURS[mKey] : [];
    }, [hasMaterialVariation, staticMaterial]);

    // Auto-select attributes that have only one TOTAL value (across all variants, not filtered)
    useEffect(() => {
      if (!isVariantBased) return;
      const newAttrs = { ...selectedAttributes };
      let changed = false;
      for (const attrName of attrNames) {
        const totalValues = variantAttributeOptions[attrName]?.values;
        if (totalValues && totalValues.size === 1) {
          const onlyVal = Array.from(totalValues)[0];
          if (selectedAttributes[attrName] !== onlyVal) {
            newAttrs[attrName] = onlyVal;
            changed = true;
          }
        }
      }
      if (changed) setSelectedAttributes(newAttrs);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isVariantBased]);

    // When material/finish changes, preserve all previously selected attribute values
    // (Rib, Cover Width, dimensions, etc.) — only reset Colour since it depends on material
    const handleMaterialSelect = (material: string) => {
      const newAttrs: Record<string, string> = { ...selectedAttributes, [materialAttrKey]: material };
      // Remove Colour — it depends on the selected material
      delete newAttrs['Colour'];
      setSelectedAttributes(newAttrs);
      // Auto-select colour if this material only has one colour option
      const matCanon = canonicalMaterialKey(material);
      const mKey = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === matCanon);
      const mColours = mKey ? MATERIAL_COLOURS[mKey] : [];
      if (mColours.length === 1) {
        setSelectedColour(mColours[0].name);
        // Only add to selectedAttributes if Colour is an actual variant attribute
        if (hasColourInVariants) {
          setSelectedAttributes({ ...newAttrs, Colour: mColours[0].name });
        }
      } else {
        setSelectedColour('');
      }
    };

    // Override handleAddToCart to include selectedColour.
    // `commit` lets the caller decide whether each built payload is pushed
    // straight to the cart (default) or snapshotted into pendingLengths for
    // the multi-length entry flow. When a custom commit is supplied we also
    // skip the trailing "Added to cart" toast / drawer open so the snapshot
    // path can give its own feedback.
    const handleVariantAddToCart = (commit?: (item: CartItem) => void) => {
      const dispatch = commit ?? ((p: CartItem) => addItem(p as CartItem));
      if (quantity < 1) {
        toast.error('Please select a quantity');
        return;
      }
      const hasColour = !!(selectedAttributes['Colour'] || selectedColour);
      // Require colour whenever a colour swatch is visible to the user.
      // Covers all three render paths: standalone (variants carry Colour),
      // material-based (selectedMaterial + canonical palette), and the
      // static-material picker (downpipe/fascia/gutter without a Material
      // variant). Single-colour materials auto-select on material click, so
      // this never adds friction for Galvanised/Zincalume.
      const colourSwatchVisible =
        (!hasMaterialVariation && standaloneColours.length > 0) ||
        (!!selectedMaterial && materialColours.length > 0) ||
        (!hasMaterialVariation && !!staticMaterial && staticMaterialColours.length > 0);
      const colourRequired = !!variantAttributeOptions['Colour'] || colourSwatchVisible;

      // Build list of missing fields for a helpful message
      const missingFields: string[] = [];
      for (const attrName of sortedAttrNames) {
        if (attrName === 'Colour') continue; // handled separately
        // Defensive: also skip legacy spellings ("Color"/"Colors"/"Colours")
        // that may have leaked through unfixed variant data.
        const attrLcMissing = attrName.toString().trim().toLowerCase();
        if (attrLcMissing === 'color' || attrLcMissing === 'colors' || attrLcMissing === 'colours') continue;
        // Skip Finish Category when Material is the active selector (Finish Category is hidden in UI)
        if (attrName === 'Finish Category' && materialAttrKey === 'Material') continue;
        if (!selectedAttributes[attrName]) {
          missingFields.push(attrName);
        }
      }
      if (!hasColour && colourRequired) {
        missingFields.push('Colour');
      }

      if (missingFields.length > 0) {
        toast.error(`Please select: ${missingFields.join(', ')}`);
        return;
      }
      if (!matchedVariant) {
        toast.error('Please select all required options');
        return;
      }

      const attrEntries = matchedVariant.attributes
        .filter((a) => a.attributeName !== 'Colour')
        .map((a) => ({ attributeName: a.attributeName, value: a.value }));
      const colourVal = selectedColour || selectedAttributes['Colour'] || '';
      if (colourVal) {
        attrEntries.push({ attributeName: 'Colour', value: colourVal });
      }

      const isRoofSheet = !!(product.category?.slug === 'roof-sheets' || product.category?.name?.toLowerCase().includes('roof sheet'));
      const hasLengthAttr = 'Length' in variantAttributeOptions;
      // Accessory categories and clip products are sold per piece even if a
      // stale pricingModel says per_metre. Force per_piece so the length
      // validation doesn't block the Add to Cart click.
      const catSlugForPricing = (product.category?.slug || '').toLowerCase();
      const catNameForPricing = (product.category?.name || '').toLowerCase();
      const isAccessoryForPricing = catSlugForPricing.includes('accessor') || catNameForPricing.includes('accessor');
      const isDownpipeForPricing = catSlugForPricing.includes('downpipe') || catNameForPricing.includes('downpipe');
      const isClipForPricing = /\bclip(s|)?\b/.test((product.name || '').toLowerCase());
      const isPolycarbonateForPricing = catSlugForPricing.includes('polycarbonate') || catNameForPricing.includes('polycarbonate');
      const forcePerPiece = isAccessoryForPricing || isDownpipeForPricing || isClipForPricing || isPolycarbonateForPricing;
      const isPerMetre = !forcePerPiece && !!(isRoofSheet || product.pricingModel === 'per_metre' || isFasciaCoverOrBoard);
      // Branch variants leave priceOverride null — fall back to the API price.
      const unitPriceVal = matchedVariant.priceOverride ?? priceData?.unitPrice ?? 0;
      // Cladding SKUs come from CladdingPanel and ARE the MYOB inventory IDs —
      // appending -<colour> breaks MYOB lookup. Colour is visual only for cladding.
      const isCladdingCat = catSlugForPricing.includes('cladding') || catNameForPricing.includes('cladding');
      // Strip the variant's stored colour suffix and rebuild it from the user's
      // material+colour pick. The storefront shows the full canonical palette
      // while a product's variants may only enumerate one colour (e.g. downpipes
      // with -BA only) — without this rebuild a Galvanised order would ship as
      // Basalt because matchedVariant falls back to the only available colour
      // variant and its SKU stays "100RDP1.8-BA". Mirrors the displaySku logic
      // at the page level so the cart line and the page show the same SKU.
      const matForSku = staticMaterial || selectedMaterial || selectedAttributes['Material'] || '';
      // Branch catalogues import every variant with its own MYOB Inventory ID
      // already encoded (cladding, roofing, screws, polycarbonate, fascia,
      // downpipes — every category). Rebuilding the suffix would corrupt
      // those codes (e.g. SDN4M6025-MF-PBS → SDN4M6025-MF-BA) and the line
      // would land on MISC in MYOB. Trust the stored SKU verbatim for branch
      // products; franchise still uses the rebuild because some franchise
      // products store only one colour variant and re-encode at order time.
      const isBranchProduct = product.scopeOrigin === 'branch';
      const cartSku = (() => {
        if (isCladdingCat) return matchedVariant.sku;
        if (isBranchProduct) return matchedVariant.sku;
        if (matForSku && colourVal && !hasColourInVariants) {
          return rebuildVariantSku(matchedVariant.sku, matForSku, colourVal);
        }
        if (colourVal && !hasColourInVariants) {
          return `${matchedVariant.sku}-${getColourCode(colourVal)}`;
        }
        return matchedVariant.sku;
      })();

      if (isPerMetre && hasLengthAttr) {
        const userLen = parseFloat(selectedAttributes['_userLength'] || '') || 0;
        // Resolve the variant's baked-in Length first. If the variant carries
        // one (e.g. downpipes with 1800mm / 2400mm options), skip the free-
        // length range check — the user never typed a length, they picked one.
        const matchedLenAttr = matchedVariant.attributes.find((a) => a.attributeName === 'Length');
        const matchedLenCode = matchedLenAttr?.value || '';
        const variantLenMetres = matchedLenCode ? (() => {
          const raw = parseFloat(matchedLenCode);
          const mm = raw > 100 ? raw : raw * 100;
          return mm / 1000;
        })() : userLen;

        if (!variantLenMetres && (userLen < 0.4 || userLen > MAX_LENGTH_M)) {
          toast.error(`Length must be between 0.4m and ${MAX_LENGTH_M}m`);
          return;
        }
        // Don't gate variant-baked lengths against MAX_LENGTH_M — variants
        // are pre-defined fixed-length sheets (polycarbonate 8.1m, etc.) that
        // the catalog explicitly stocks. The universal coil cap is only for
        // the free-text length input upstream.

        const lineTotal = unitPriceVal * variantLenMetres * quantity;

        dispatch({
          _id: '',
          product: {
            _id: product._id, name: product.name, slug: product.slug,
            sku: cartSku,
            images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
            scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
          },
          selectedAttributes: attrEntries.filter(a => !a.attributeName.startsWith('_') && a.attributeName !== 'Length'),
          pricingModel: 'per_metre',
          unitPrice: unitPriceVal * variantLenMetres,
          length: variantLenMetres,
          quantity,
          lineTotal,
        });
      } else if (isPerMetre && !hasLengthAttr && length && length >= 0.4 && length <= MAX_LENGTH_M) {
        // Per-metre roof sheets without Length variant attribute — use separate length input
        const lineTotal = unitPriceVal * length * quantity;

        dispatch({
          _id: '',
          product: {
            _id: product._id, name: product.name, slug: product.slug,
            sku: cartSku,
            images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
            scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
          },
          selectedAttributes: attrEntries.filter(a => !a.attributeName.startsWith('_') && a.attributeName !== 'Length'),
          pricingModel: 'per_metre',
          unitPrice: unitPriceVal * length,
          length,
          quantity,
          lineTotal,
        });
      } else if (isPerMetre && !hasLengthAttr && (!length || length < 0.4 || length > MAX_LENGTH_M)) {
        toast.error(`Length must be between 0.4m and ${MAX_LENGTH_M}m`);
        return;
      } else {
        // Check if this is a cladding product with a user-entered length
        const isCladding = !!(
          product.category?.slug?.includes('cladding') ||
          product.category?.name?.toLowerCase().includes('cladding')
        );
        const hasCoverWidth = !!variantAttributeOptions['Cover Width'];
        if (isCladding && hasCoverWidth) {
          if (!length || length < 0.1 || length > 8) {
            toast.error('Length must be between 0.1m and 8m');
            return;
          }
          const lineTotal = unitPriceVal * length * quantity;
          dispatch({
            _id: '',
            product: {
              _id: product._id, name: product.name, slug: product.slug,
              sku: cartSku,
              images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
              scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
            },
            selectedAttributes: attrEntries.filter(a => !a.attributeName.startsWith('_')),
            pricingModel: 'per_metre',
            unitPrice: unitPriceVal * length,
            length,
            quantity,
            lineTotal,
          });
        } else {
          // Per-piece products (rainheads, sumps, downpipes, polycarbonate, etc.)
          const lineTotal = unitPriceVal * quantity;

          // For products with large Length values (polycarbonate), show user's custom length in metres
          const userLen = parseFloat(selectedAttributes['_userLength'] || '') || 0;
          const cartAttrs = attrEntries
            .filter(a => !a.attributeName.startsWith('_'))
            .map(a => {
              if (a.attributeName === 'Length' && userLen > 0) {
                return { attributeName: 'Length', value: `${userLen}m` };
              }
              return a;
            });

          dispatch({
            _id: '',
            product: {
              _id: product._id, name: product.name, slug: product.slug,
              sku: cartSku,
              images: product.images.map((i) => ({ url: i.url, alt: i.alt })),
              scopeOrigin: product.scopeOrigin,
            category: product.category ? { name: product.category.name, slug: product.category.slug } : undefined,
            },
            selectedAttributes: cartAttrs,
            pricingModel: 'per_piece',
            unitPrice: unitPriceVal,
            length: userLen > 0 ? userLen : undefined,
            quantity,
            lineTotal,
          });
        }
      }
      // The snapshot path (commit override) supplies its own toast.
      if (!commit) {
        toast.success('Added to cart');
        useCartStore.getState().setCartOpen(true);
      }
    };

    // The floating cart drawer is provided globally by <CartDrawer /> (rendered
    // in the Header) — no per-configurator duplicate here.
    return (
      <>
        <div className="space-y-5">
          {/* Material picker for fascia/gutter/downpipe when no Material variant exists.
              Lets the user pick Colorbond / Galvanised / Zincalume so the colour
              swatches below can be driven off that choice. */}
          {!hasMaterialVariation && (() => {
            const catSlugM = (product.category?.slug || '').toLowerCase();
            const catNameM = (product.category?.name || '').toLowerCase();
            const isStaticMaterialCat = catSlugM.includes('fascia') || catSlugM.includes('gutter')
              || catSlugM.includes('downpipe')
              || catNameM.includes('fascia') || catNameM.includes('gutter')
              || catNameM.includes('downpipe');
            if (!isStaticMaterialCat) return null;
            const STATIC_MATERIALS = sortMaterials(['Colorbond', 'Galvanised', 'Zincalume']);
            return (
              <div>
                <label className="mb-2 block text-sm font-semibold text-steel-700">
                  Material
                  {staticMaterial && (
                    <span className="ml-2 font-normal text-steel-500">— {formatMaterialName(staticMaterial)}</span>
                  )}
                </label>
                <div className="flex flex-wrap gap-2">
                  {STATIC_MATERIALS.map((mat) => (
                    <button
                      key={mat}
                      onClick={() => {
                        setStaticMaterial(mat);
                        // Auto-pick the sole colour for bare metals so the
                        // Colour step doesn't require an extra click.
                        const matCanon = canonicalMaterialKey(mat);
                        const mKey = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === matCanon);
                        const mColours = mKey ? MATERIAL_COLOURS[mKey] : [];
                        if (mColours.length === 1) {
                          setSelectedColour(mColours[0].name);
                          setSelectedAttributes((prev) => ({ ...prev, Material: mat, Colour: mColours[0].name }));
                        } else {
                          setSelectedColour('');
                          setSelectedAttributes((prev) => ({ ...prev, Material: mat, Colour: '' }));
                        }
                      }}
                      className={cn(
                        'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                        staticMaterial === mat
                          ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                          : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                      )}
                    >
                      {formatMaterialName(mat)}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* 1. MATERIAL / FINISH CATEGORY selector */}
          {hasMaterialVariation && (
            <div>
              <label className="mb-2 block text-sm font-semibold text-steel-700">
                Material
                {selectedMaterial && (
                  <span className="ml-2 font-normal text-steel-500">— {formatMaterialName(selectedMaterial)}</span>
                )}
              </label>
              <div className="flex flex-wrap gap-2">
                {(() => {
                  const ca = product.configurableAttributes.find(
                    (a) => a.attribute.name === materialAttrKey || a.attribute.slug === 'finish-category' || a.attribute.slug === 'material'
                  );
                  const disabled = new Set(ca?.disabledValues || []);
                  const norm = (s: string) => (s || '').toLowerCase().trim();
                  const disabledNorm = new Set(Array.from(disabled).map(norm));
                  // Junk placeholder values that are not real materials — hide them from the
                  // chip list (e.g. a variant imported with MATERIAL = "Unknown"/blank/"—").
                  const JUNK_MATERIALS = new Set(['unknown', '', '—', '-', 'n/a', 'na', 'none']);
                  const rawValues = Array.from(variantAttributeOptions[materialAttrKey].values)
                    .filter((mat) => !disabled.has(mat) && !disabledNorm.has(norm(mat)));
                  const nonJunk = rawValues.filter((mat) => !JUNK_MATERIALS.has(norm(mat)));
                  // Fall back to the unfiltered list if a product's only value is junk,
                  // so the Material selector never renders empty.
                  const all = nonJunk.length > 0 ? nonJunk : rawValues;
                  // Two-stage dedup:
                  //   1) Exact case-insensitive duplicates ("Galvanised" + "GALVANISED" → keep one).
                  //   2) Alias collapse ("Zinc" hidden when "Zincalume" exists).
                  // Both lookups are case-insensitive.
                  const aliasMap = new Map(
                    Object.entries(MATERIAL_ALIASES).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()])
                  );
                  const presentLower = new Set(all.map((m) => m.toLowerCase()));
                  const seen = new Set<string>();
                  const deduped = all.filter((mat) => {
                    const lower = mat.toLowerCase();
                    if (seen.has(lower)) return false;
                    seen.add(lower);
                    const canonLower = aliasMap.get(lower);
                    return !canonLower || !presentLower.has(canonLower);
                  });
                  return sortMaterials(deduped);
                })().map((mat) => (
                  <button
                    key={mat}
                    onClick={() => handleMaterialSelect(mat)}
                    className={cn(
                      'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                      selectedMaterial === mat
                        ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                        : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                    )}
                  >
                    {formatMaterialName(mat)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. COLOUR selector — standalone for products without Material/Finish Category variation.
              Skipped for fascia/gutter/downpipe, which drive colours off the static Material picker. */}
          {!hasMaterialVariation && standaloneColours.length > 1 && (() => {
            const catSlugX = (product.category?.slug || '').toLowerCase();
            const catNameX = (product.category?.name || '').toLowerCase();
            const isStaticMatCat = catSlugX.includes('fascia') || catSlugX.includes('gutter')
              || catSlugX.includes('downpipe')
              || catNameX.includes('fascia') || catNameX.includes('gutter')
              || catNameX.includes('downpipe');
            return !isStaticMatCat;
          })() && (
              <div>
                <label className="mb-2 block text-sm font-semibold text-steel-700">
                  Colour <span className="text-red-500">*</span>
                  {selectedAttributes['Colour'] && (
                    <span className="ml-2 font-normal text-steel-500">— {selectedAttributes['Colour']}</span>
                  )}
                  <span className="ml-2 font-normal text-steel-400 text-xs">({standaloneColours.length} colours)</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {standaloneColours.map((colour) => (
                    <button
                      key={colour.name}
                      onClick={() => setSelectedAttributes((prev) => ({ ...prev, Colour: colour.name }))}
                      className={cn(
                        'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border-2 transition-all',
                        selectedAttributes['Colour'] === colour.name
                          ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                          : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                      )}
                      title={colour.name}
                    >
                      <span
                        className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                        style={{ backgroundColor: colour.hex }}
                      />
                      {colour.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

          {/* 2b. COLOUR selector — shows sub-colours based on selected material */}
          {selectedMaterial && materialColours.length > 0 && (
            <div>
              <label className="mb-2 block text-sm font-semibold text-steel-700">
                Colour <span className="text-red-500">*</span>
                {selectedColour && (
                  <span className="ml-2 font-normal text-steel-500">— {selectedColour}</span>
                )}
                <span className="ml-2 font-normal text-steel-400 text-xs">({materialColours.length} colours)</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {materialColours.map((colour) => (
                  <button
                    key={colour.name}
                    onClick={() => {
                      setSelectedColour(colour.name);
                      const colourAttr = product.configurableAttributes.find((a) => a.attribute.slug === 'colour');
                      if (colourAttr) {
                        setSelectedAttributes((prev) => ({ ...prev, [colourAttr.attribute._id]: colour.name, Colour: colour.name }));
                      } else {
                        setSelectedAttributes((prev) => ({ ...prev, Colour: colour.name }));
                      }
                    }}
                    className={cn(
                      'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border-2 transition-all',
                      selectedColour === colour.name
                        ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                        : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                    )}
                    title={colour.name}
                  >
                    <span
                      className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                      style={{ backgroundColor: colour.hex }}
                    />
                    {colour.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2c. COLOUR selector — driven by the static Material picker for
              downpipe/fascia/gutter products without a Material variant. */}
          {!hasMaterialVariation && staticMaterial && (() => {
            const matCanon = canonicalMaterialKey(staticMaterial);
            const mKey = Object.keys(MATERIAL_COLOURS).find((k) => canonicalMaterialKey(k) === matCanon);
            const colours = mKey ? MATERIAL_COLOURS[mKey] : [];
            if (colours.length === 0) return null;
            return (
              <div>
                <label className="mb-2 block text-sm font-semibold text-steel-700">
                  Colour <span className="text-red-500">*</span>
                  {selectedColour && (
                    <span className="ml-2 font-normal text-steel-500">— {selectedColour}</span>
                  )}
                  <span className="ml-2 font-normal text-steel-400 text-xs">({colours.length} colour{colours.length === 1 ? '' : 's'})</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {colours.map((colour) => (
                    <button
                      key={colour.name}
                      onClick={() => {
                        setSelectedColour(colour.name);
                        setSelectedAttributes((prev) => ({ ...prev, Colour: colour.name }));
                      }}
                      className={cn(
                        'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border-2 transition-all',
                        selectedColour === colour.name
                          ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                          : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                      )}
                      title={colour.name}
                    >
                      <span
                        className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                        style={{ backgroundColor: colour.hex }}
                      />
                      {colour.name}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* 3. DIMENSION selectors (Rib, Cover Width, Width, Length, Depth, etc.) */}
          {sortedAttrNames.map((attrName) => {
            // Skip Material (rendered above) and Colour (rendered above as swatches)
            if (attrName === 'Material') return null;
            if (attrName === 'Colour') return null;
            if (attrName === 'Finish Category') return null;
            // Defensive: legacy imports stored the colour attribute as
            // "Color"/"Colors"/"Colours". Skip those too so they don't
            // leak through as a plain-button row alongside the swatch
            // palette rendered above.
            const attrLc = attrName.toString().trim().toLowerCase();
            if (attrLc === 'color' || attrLc === 'colors' || attrLc === 'colours' || attrLc === 'colour') {
              return null;
            }
            if (attrLc === 'material' || attrLc === 'finish category') return null;

            const availableValues = getAvailableValues(attrName);
            const availableSet = new Set(availableValues);
            const selectedVal = selectedAttributes[attrName] || '';
            const totalValues = variantAttributeOptions[attrName]?.values;
            // All possible values for this attribute (always show all, disable unavailable)
            const allValues = totalValues ? Array.from(totalValues).sort((a, b) => {
              const na = parseFloat(a), nb = parseFloat(b);
              if (!isNaN(na) && !isNaN(nb)) return na - nb;
              return a.localeCompare(b);
            }) : availableValues;
            const isDim = isDimensionAttr(attrName);

            // Show single-value attributes as pre-selected (non-interactive)
            if (totalValues && totalValues.size === 1) {
              const onlyVal = Array.from(totalValues)[0];
              const displayVal = isDim ? `${codeToMm(onlyVal)}mm` : onlyVal;
              return (
                <div key={attrName}>
                  <label className="mb-2 block text-sm font-semibold text-steel-700">
                    {attrName}
                    <span className="ml-2 font-normal text-steel-500">— {displayVal}</span>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <span className="px-4 py-2.5 rounded-lg text-sm font-medium border-2 border-brand-600 bg-brand-50 text-brand-700 shadow-sm">
                      {displayVal}
                    </span>
                  </div>
                </div>
              );
            }

            // Length attribute — free input in metres for sheet products (roof sheets, polycarbonate, etc.)
            // Detect by: explicit per_metre pricing, roof-sheet category, or Length values > 1000 (i.e. stored in mm representing metres)
            const lengthValsNumeric = attrName === 'Length' ? availableValues.map((v) => parseFloat(v)).filter(Boolean) : [];
            const hasLargeLength = lengthValsNumeric.length > 0 && Math.min(...lengthValsNumeric) > 1000;
            const catSlugAccCheck = (product.category?.slug || '').toLowerCase();
            const catNameAccCheck = (product.category?.name || '').toLowerCase();
            const isAccessoryCat = catSlugAccCheck.includes('accessor') || catNameAccCheck.includes('accessor');
            const isDownpipeCat = catSlugAccCheck.includes('downpipe') || catNameAccCheck.includes('downpipe');
            // Clips (downpipe clips, snaplock clips, standing seam clips) are
            // sold per piece — detect by product name since they can live
            // under several categories.
            const prodNameLc = (product.name || '').toLowerCase();
            const isClipProduct = /\bclip(s|)?\b/.test(prodNameLc);
            // Polycarbonate sheets are sold by metre length like roof sheets, but
            // their variants store Length in the normalised code form (e.g. "18",
            // "81"), so hasLargeLength misses them — detect by category/name.
            const isPolySheet = /polycarbonate|poly.?sheet/.test(
              `${catSlugAccCheck} ${catNameAccCheck} ${prodNameLc}`
            );
            const isLengthInMetres = attrName === 'Length' && !isAccessoryCat && !isDownpipeCat && !isClipProduct && (
              product.pricingModel === 'per_metre' ||
              product.category?.slug === 'roof-sheets' ||
              product.category?.name?.toLowerCase().includes('roof sheet') ||
              isPolySheet ||
              hasLargeLength
            );
            if (isLengthInMetres) {
              // Effective max is computed below after the variant value set
              // is converted to metres — products whose variants top out at
              // 6m (polycarbonate) cap at 6m even though the universal limit
              // is 8m. See `effectiveMaxLen` calc just after `metreValuesRaw`.

              // Convert stored values to metres for quick buttons
              // Dedupe by metres: legacy variants may store the same physical
              // length under two codes (e.g. "3000" from a pre-normalisation
              // upload AND "30" from the current normalised upload both → 3.0m).
              // Without this collapse the user sees the same length button
              // twice. Prefer the smaller-numeric code (the legacy mm/100 form
              // produced by normalizeLengthCellForStorage) so clicks resolve
              // to the variant the importer is currently writing prices to.
              //
              // Polysheet override: some polycarbonate uploads stamped 3m/6m
              // as bare integers ('3', '6') rather than the mm/100 form
              // ('30', '60'), so the default conversion renders them as 0.3m
              // and 0.6m. For polysheet only, treat single-digit/teen integer
              // codes as whole metres. Safe because polycarbonate pricing is
              // forced to per_piece (forcePerPieceDisp), so the displayed
              // length doesn't drive a price calc here.
              const codeToMmForLength = (raw: number) => {
                if (isPolySheet && raw > 0 && raw < 14) return raw * 1000;
                return raw > 100 ? raw : raw * 100;
              };
              const metreValuesRaw = availableValues.map((v) => {
                const raw = parseFloat(v);
                const mm = codeToMmForLength(raw);
                return { code: v, metres: (mm / 1000).toFixed(1) };
              });
              const dedupedByMetres = new Map<string, { code: string; metres: string }>();
              for (const entry of metreValuesRaw) {
                const existing = dedupedByMetres.get(entry.metres);
                if (!existing) {
                  dedupedByMetres.set(entry.metres, entry);
                  continue;
                }
                const existingNum = parseFloat(existing.code);
                const newNum = parseFloat(entry.code);
                if (!Number.isNaN(newNum) && (Number.isNaN(existingNum) || newNum < existingNum)) {
                  dedupedByMetres.set(entry.metres, entry);
                }
              }

              // Effective cap for VARIANT-based Length inputs = the highest
              // length actually defined as a variant. Polycarbonate ships as
              // pre-cut sheets up to 8.1m, downpipes up to 2.4m, etc. — those
              // discrete lengths are authoritative because the catalog
              // controls them. The universal 8m coil-cut cap (MAX_LENGTH_M)
              // only applies to free-text length inputs where a coil is cut
              // to size (handled in the other render branches).
              const variantMaxLen = (() => {
                const nums = Array.from(dedupedByMetres.values())
                  .map((e) => parseFloat(e.metres))
                  .filter((n) => !isNaN(n) && n > 0);
                return nums.length > 0 ? Math.max(...nums) : MAX_LENGTH_M;
              })();
              const maxLenM = variantMaxLen;

              // Filter the quick-pick buttons to lengths within the effective
              // cap — legacy variants stored above maxLenM can't be picked.
              const metreValues = Array.from(dedupedByMetres.values())
                .filter((entry) => parseFloat(entry.metres) <= maxLenM)
                .sort((a, b) => parseFloat(a.metres) - parseFloat(b.metres));

              // User's typed value (stored as custom key)
              const userTyped = selectedAttributes['_userLength'] || '';
              const userTypedNum = parseFloat(userTyped);
              const userTypedOver = !isNaN(userTypedNum) && userTypedNum > maxLenM;

              // Find the nearest HIGHER or equal available length (round up)
              const findClosest = (mInput: string) => {
                if (availableValues.length === 0) return '';
                const mmVal = parseFloat(mInput) * 1000;
                // Sort values in mm ascending. Must use the same polysheet-
                // aware conversion as the quick-button labels above so typing
                // "3" maps to code '3' (3m), not code '36' (3.6m).
                const sorted = availableValues
                  .map((v) => ({ code: v, mm: codeToMmForLength(parseFloat(v)) }))
                  .sort((a, b) => a.mm - b.mm);
                // Find first value >= user input
                const higher = sorted.find((v) => v.mm >= mmVal - 1);
                if (higher) return higher.code;
                // If none higher, use the largest available
                return sorted[sorted.length - 1].code;
              };

              return (
                <div key={attrName}>
                  <label className="mb-2 block text-sm font-semibold text-steel-700">
                    Length (metres)                  {userTyped && (
                      <span className="ml-2 font-normal text-steel-500">— {userTyped}m</span>
                    )}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.4}
                    max={maxLenM}
                    value={userTyped}
                    placeholder={`Enter any length (0.4m – ${maxLenM}m)`}
                    onChange={(e) => {
                      const mInput = e.target.value;
                      if (!mInput) {
                        setSelectedAttributes((prev) => ({ ...prev, '_userLength': '', [attrName]: '' }));
                        return;
                      }
                      const parsed = parseFloat(mInput);
                      // Allow over-cap values to be reflected in the input so
                      // the warning can render — but clear the attribute code
                      // so no variant gets selected, blocking Add to Cart.
                      if (parsed > maxLenM) {
                        setSelectedAttributes((prev) => ({ ...prev, '_userLength': mInput, [attrName]: '' }));
                        return;
                      }
                      const closest = findClosest(mInput);
                      const lengthCode = closest || String(parsed * 1000);
                      setSelectedAttributes((prev) => ({ ...prev, '_userLength': mInput, [attrName]: lengthCode }));
                    }}
                    onWheel={(e) => e.currentTarget.blur()}
                    className={cn(
                      'w-full rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-all focus:outline-none focus:ring-2',
                      userTypedOver
                        ? 'border-red-500 bg-red-50 focus:border-red-500 focus:ring-red-200'
                        : 'border-steel-200 focus:border-brand-500 focus:ring-brand-500'
                    )}
                  />
                  {userTypedOver && (
                    <p className="mt-1 text-xs text-red-600 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Maximum length is {maxLenM} metres — split into multiple pieces
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {metreValues.map(({ code, metres }) => (
                      <button
                        key={code}
                        onClick={() => {
                          setSelectedAttributes((prev) => ({ ...prev, [attrName]: code, '_userLength': metres }));
                        }}
                        className={cn(
                          'px-2 py-1 rounded text-xs font-medium transition-all',
                          selectedVal === code
                            ? 'bg-brand-600 text-white'
                            : 'text-steel-500 hover:text-steel-700 hover:bg-steel-100'
                        )}
                      >
                        {metres}m
                      </button>
                    ))}
                  </div>
                </div>
              );
            }

            // Other dimension with mm display + quick buttons
            if (isDim) {
              const mmValues = allValues.map((v) => ({ code: v, mm: codeToMm(v) }));
              const mmNums = mmValues.map((v) => parseInt(v.mm)).sort((a, b) => a - b);
              const displayMm = selectedVal ? codeToMm(selectedVal) : '';
              const isInvalid = displayMm && !mmValues.some((v) => v.mm === displayMm);
              const isDownpipeLength = !!(product.category?.slug?.includes('downpipe') && attrName === 'Length');
              const isDambuster = !!(product.category?.slug?.includes('dambuster') || product.category?.name?.toLowerCase().includes('dambuster'));
              const dimLabel = isDambuster && attrName === 'Length' ? 'Size' : attrName;

              // For dambuster products, extract size numbers from variant SKUs
              // e.g., "R3-350Z" → "3-350", "CSO200L" → "200", "XSO300" → "300", "CR400" → "400"
              const dambusterSizeMap = useMemo(() => {
                if (!isDambuster || attrName !== 'Length' || !product.variants) return {};
                const map: Record<string, string> = {};
                for (const v of product.variants) {
                  const lenAttr = v.attributes.find((a) => a.attributeName === 'Length');
                  if (!lenAttr) continue;
                  if (map[lenAttr.value]) continue; // already mapped
                  const sku = v.sku.toUpperCase();
                  // Extract only the numeric portion (with dashes between numbers, e.g. "3-350")
                  const match = sku.match(/(\d+(?:-\d+)*)/);
                  if (match) map[lenAttr.value] = match[1];
                }
                return map;
              }, [isDambuster, attrName, product.variants]);

              const getDambusterDisplay = (code: string, mm: string) => {
                if (!isDambuster || attrName !== 'Length') return `${mm}mm`;
                return dambusterSizeMap[code] || `${mm}mm`;
              };

              // Is this a sump/rainhead product? Show letter labels A/B/C
              const isSump = !!(
                product.category?.slug?.includes('sump') ||
                product.category?.name?.toLowerCase().includes('sump') ||
                product.category?.slug?.includes('rainhead') ||
                product.category?.name?.toLowerCase().includes('rainhead') ||
                product.category?.slug?.includes('rainheads') ||
                product.category?.name?.toLowerCase().includes('rainheads')
              );
              const letterLabel = isSump && DIMENSION_LETTERS[attrName] ? ` (${DIMENSION_LETTERS[attrName]})` : '';

              const selectedDisplay = selectedVal ? getDambusterDisplay(selectedVal, displayMm) : '';

              // Round UP to next standard size (ceiling) — e.g. 250 → 300
              const findNextHigher = (mmInput: string) => {
                if (!mmInput) return '';
                const val = parseInt(mmInput);
                if (isNaN(val)) return '';
                const sorted = [...mmValues].sort((a, b) => parseInt(a.mm) - parseInt(b.mm));
                // Find first standard value >= input
                const higher = sorted.find((v) => parseInt(v.mm) >= val);
                if (higher) return higher.code;
                // If input exceeds all standards, use max
                return sorted[sorted.length - 1].code;
              };

              return (
                <div key={attrName}>
                  <label className="mb-2 block text-sm font-semibold text-steel-700">
                    {dimLabel}{letterLabel}
                    {selectedDisplay && !isInvalid && (
                      <span className="ml-2 font-normal text-steel-500">— {selectedDisplay}</span>
                    )}
                  </label>
                  {/* Hide manual input for downpipe Length and dambuster Size — buttons only */}
                  {!isDownpipeLength && !isDambuster && (
                    <>
                      <input
                        type="number"
                        min={mmNums[0]}
                        step={1}
                        value={dimRawInputs[attrName] ?? displayMm}
                        placeholder={`Enter ${dimLabel.toLowerCase()} (${mmNums[0]}mm – ${mmNums[mmNums.length - 1]}mm)`}
                        onChange={(e) => {
                          const mmInput = e.target.value;
                          // Always store the raw typed value so user can type freely
                          setDimRawInputs((prev) => ({ ...prev, [attrName]: mmInput }));
                          if (!mmInput) { handleAttributeChange(attrName, ''); return; }
                          // Round UP to next standard size for pricing
                          const nextCode = findNextHigher(mmInput);
                          const code = nextCode || mmToCode(mmInput);
                          handleAttributeChange(attrName, code);
                        }}
                        className={cn(
                          'w-full rounded-lg border-2 px-4 py-2.5 text-sm font-medium transition-all focus:outline-none focus:ring-2 focus:ring-brand-500',
                          'border-steel-200 text-steel-600 focus:border-brand-500'
                        )}
                      />
                    </>
                  )}
                  <div className={cn('flex flex-wrap', isDownpipeLength ? 'mt-0 gap-2' : 'mt-2 gap-1.5')}>
                    {mmValues.sort((a, b) => parseInt(a.mm) - parseInt(b.mm)).map(({ code, mm }) => {
                      const isAvailable = availableSet.has(code);
                      return (
                        <button
                          key={code}
                          onClick={() => {
                            if (!isAvailable) return;
                            handleAttributeChange(attrName, code);
                            setDimRawInputs((prev) => ({ ...prev, [attrName]: mm }));
                          }}
                          disabled={!isAvailable}
                          className={cn(
                            'rounded-lg font-medium transition-all',
                            isDownpipeLength
                              ? 'px-4 py-2.5 text-sm border-2'
                              : 'px-2 py-1 text-xs',
                            isDownpipeLength
                              ? selectedVal === code
                                ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                                : isAvailable
                                  ? 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                                  : 'border-steel-100 text-steel-300 bg-steel-50 cursor-not-allowed line-through'
                              : selectedVal === code
                                ? 'bg-brand-600 text-white'
                                : isAvailable
                                  ? 'text-steel-500 hover:text-steel-700 hover:bg-steel-100'
                                  : 'text-steel-300 cursor-not-allowed line-through'
                          )}
                        >
                          {getDambusterDisplay(code, mm)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            // Other non-dimension, non-material/colour attributes — button selector
            return (
              <div key={attrName}>
                <label className="mb-2 block text-sm font-semibold text-steel-700">
                  {attrName}                {selectedVal && (
                    <span className="ml-2 font-normal text-steel-500">— {selectedVal}</span>
                  )}
                </label>
                <div className="flex flex-wrap gap-2">
                  {allValues.map((val) => {
                    const isAvailable = availableSet.has(val);
                    return (
                      <button
                        key={val}
                        onClick={() => { if (isAvailable) handleAttributeChange(attrName, val); }}
                        disabled={!isAvailable}
                        className={cn(
                          'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                          selectedVal === val
                            ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                            : isAvailable
                              ? 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                              : 'border-steel-100 text-steel-300 bg-steel-50 cursor-not-allowed'
                        )}
                      >
                        {val}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Length + Quantity row — sit side by side when both render */}
          <div className="flex flex-wrap items-start gap-6">
          {/* Length input for cladding panels (variant-based, has Cover Width but no Length variant) */}
          {(() => {
            const isCladding = !!(
              product.category?.slug?.includes('cladding') ||
              product.category?.name?.toLowerCase().includes('cladding')
            );
            const hasCoverWidth = !!variantAttributeOptions['Cover Width'];
            const hasLengthVariant = !!variantAttributeOptions['Length'];
            if (!isCladding || !hasCoverWidth || hasLengthVariant) return null;
            const claddingLenOver = !!(length && length > MAX_LENGTH_M);
            return (
              <div className="flex-1 min-w-[200px]">
                <label className="mb-1.5 block text-sm font-semibold text-steel-700">
                  Length (metres) <span className="text-red-500">*</span>
                  <span className="ml-2 text-xs font-normal text-steel-400">Max {MAX_LENGTH_M}m</span>
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={MAX_LENGTH_M}
                  value={length || ''}
                  onChange={(e) => {
                    const raw = parseFloat(e.target.value);
                    const val = !isNaN(raw) ? raw : undefined;
                    setLength(val);
                  }}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder={`Enter length (0.1 – ${MAX_LENGTH_M}m)`}
                  className={cn(
                    'w-full rounded-lg border px-3 py-2.5 text-sm focus:outline-none focus:ring-2',
                    claddingLenOver
                      ? 'border-red-500 bg-red-50 focus:border-red-500 focus:ring-red-200'
                      : 'border-steel-300 focus:border-brand-500 focus:ring-brand-500/20'
                  )}
                />
                {claddingLenOver && (
                  <p className="mt-1 text-xs text-red-600 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> Maximum length is {MAX_LENGTH_M} metres — split into multiple pieces
                  </p>
                )}
              </div>
            );
          })()}

          {/* Length input for roof sheets and per-metre products */}
          {(() => {
            const isRoofSheet = !!(product.category?.slug === 'roof-sheets' || product.category?.name?.toLowerCase().includes('roof sheet'));
            const isPerMetre = product.pricingModel === 'per_metre';
            if (!isRoofSheet && !isPerMetre && !isFasciaCoverOrBoard) return null;
            const catSlug = (product.category?.slug || '').toLowerCase();
            const catName = (product.category?.name || '').toLowerCase();
            // Cladding with a Cover Width already renders its own Length input
            // above — skip this per-metre fallback so the form doesn't show
            // two Length fields.
            const isCladdingCat = catSlug.includes('cladding') || catName.includes('cladding');
            const hasCoverWidthVariantLen = !!variantAttributeOptions['Cover Width'];
            const hasLengthVariantLen = !!variantAttributeOptions['Length'];
            if (isCladdingCat && hasCoverWidthVariantLen && !hasLengthVariantLen) return null;
            // Accessory products (gutter accessories, downpipe accessories) are
            // sold per piece even if a stale pricingModel says per_metre.
            // Known per-metre roofing accessories that need a custom length
            // input: ROLL TOP RIDGE, VALLEY. Add new ones to this regex as the
            // catalogue grows.
            const isPerMetreRoofingAccessory = /\b(roll\s*top\s*ridge|valley)\b/i.test(product.name || '');
            if (!isPerMetreRoofingAccessory && (catSlug.includes('accessor') || catName.includes('accessor'))) return null;
            // Downpipes ship in fixed lengths — no custom length input.
            if (catSlug.includes('downpipe') || catName.includes('downpipe')) return null;
            // Polycarbonate sheets ship in fixed lengths via variants — no custom length input.
            if (catSlug.includes('polycarbonate') || catName.includes('polycarbonate')) return null;
            // Clips are sold per piece even if a stale pricingModel says per_metre.
            if (/\bclip(s|)?\b/.test((product.name || '').toLowerCase())) return null;
            const maxLen = MAX_LENGTH_M;
            const lengthOver = !!(length && length > maxLen);
            return (
              <div className="flex-1 min-w-[200px]">
                <label className="mb-1.5 block text-sm font-semibold text-steel-700">
                  Length (metres)              </label>
                <input
                  type="number"
                  step="0.1"
                  min={0.4}
                  max={maxLen}
                  value={length || ''}
                  onChange={(e) => {
                    const raw = parseFloat(e.target.value);
                    const val = !isNaN(raw) ? raw : undefined;
                    setLength(val);
                    setSelectedAttributes((prev) => ({ ...prev, '_userLength': val ? String(val) : '' }));
                  }}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder={`Min 0.4m — Max ${maxLen}m`}
                  className={cn(
                    'w-full max-w-xs rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2',
                    lengthOver
                      ? 'border-red-500 bg-red-50 focus:border-red-500 focus:ring-red-200'
                      : 'border-steel-300 focus:border-brand-500 focus:ring-brand-500/20'
                  )}
                />
                {lengthOver ? (
                  <p className="mt-1 text-xs text-red-600 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> Maximum length is {maxLen} metres — split into multiple pieces
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-steel-400">Range: 0.4m — {maxLen}m</p>
                )}
              </div>
            );
          })()}

          {/* Quantity */}
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-steel-700">Quantity</label>
            <div className="flex items-center rounded-lg border border-steel-300 w-fit">
              <button onClick={() => setQuantity(Math.max(1, quantity - 1))} className="px-3 py-2 text-steel-600 hover:bg-steel-50">-</button>
              <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))} onFocus={(e) => e.target.select()} className="w-16 border-x border-steel-300 text-center py-2 text-sm" />
              <button onClick={() => setQuantity(quantity + 1)} className="px-3 py-2 text-steel-600 hover:bg-steel-50">+</button>
            </div>
          </div>
          </div>

          {/* Pending length entries — Branch-only multi-length flow. Each row
              is a frozen snapshot built by clicking "+ Add more length"; they
              all join the cart together when Add to Cart is pressed. */}
          {isMultiLengthEligible && pendingLengths.length > 0 && (
            <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3 space-y-2">
              <p className="text-xs font-semibold text-brand-700 uppercase tracking-wide">
                Pending lengths ({pendingLengths.length})
              </p>
              {pendingLengths.map((p) => (
                <div
                  key={p._localId}
                  className="flex items-center justify-between rounded-lg bg-white border border-steel-200 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-steel-800 truncate">{p._displayLabel}</p>
                    {p.product.sku && (
                      <p className="text-[10px] text-steel-500 truncate">SKU: {p.product.sku}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 ml-3">
                    <span className="text-sm font-semibold text-steel-900">
                      {formatCurrency(p.lineTotal)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingLengths((prev) => prev.filter((x) => x._localId !== p._localId))
                      }
                      className="p-1 text-steel-400 hover:text-red-500 transition-colors"
                      aria-label="Remove pending length"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-brand-200 pt-2 mt-1">
                <span className="text-xs font-semibold text-brand-700">Pending total:</span>
                <span className="text-sm font-bold text-brand-700">
                  {formatCurrency(pendingLengths.reduce((s, p) => s + p.lineTotal, 0))}
                </span>
              </div>
            </div>
          )}

          {/* Price display */}
          {(() => {
            const isRoofSheet = !!(product.category?.slug === 'roof-sheets' || product.category?.name?.toLowerCase().includes('roof sheet'));
            const isCladdingProduct = !!(
              product.category?.slug?.includes('cladding') ||
              product.category?.name?.toLowerCase().includes('cladding')
            );
            const hasCoverWidthVariant = !!variantAttributeOptions['Cover Width'];
            const isCladdingPerMetre = isCladdingProduct && hasCoverWidthVariant;
            // Accessory categories, downpipes and clip products are sold per
            // piece even when a stale pricingModel says per_metre. Keep the
            // display in sync with the cart logic so the Total reflects
            // pricePerUnit × qty (not rate × length × qty).
            const catSlugDisp = (product.category?.slug || '').toLowerCase();
            const catNameDisp = (product.category?.name || '').toLowerCase();
            const isAccessoryDisp = catSlugDisp.includes('accessor') || catNameDisp.includes('accessor');
            const isDownpipeDisp = catSlugDisp.includes('downpipe') || catNameDisp.includes('downpipe');
            const isClipDisp = /\bclip(s|)?\b/.test((product.name || '').toLowerCase());
            const isPolycarbonateDisp = catSlugDisp.includes('polycarbonate') || catNameDisp.includes('polycarbonate');
            const forcePerPieceDisp = isAccessoryDisp || isDownpipeDisp || isClipDisp || isPolycarbonateDisp;
            const isPerMetre = !forcePerPieceDisp && !!(isRoofSheet || product.pricingModel === 'per_metre' || isFasciaCoverOrBoard);
            // Branch variants leave priceOverride null — fall back to the
            // API-resolved unit price (ScopedPrice via /calculate-price).
            const pricePerUnit = matchedVariant?.priceOverride ?? priceData?.unitPrice ?? 0;
            // When the selected customer's discount was applied, the server also
            // sends the pre-discount Base rate — shown struck through so the
            // customer sees the price they're saving off.
            const basePerUnit =
              matchedVariant?.priceBeforeDiscount ?? priceData?.baseRateBeforeDiscount ?? null;
            const showBaseStrike = basePerUnit != null && basePerUnit > pricePerUnit + 0.005;
            const userLen = parseFloat(selectedAttributes['_userLength'] || '') || 0;

            // Determine matched variant's length in metres
            const matchedLenAttr = matchedVariant?.attributes.find((a: any) => a.attributeName === 'Length');
            const matchedLenCode = matchedLenAttr?.value || '';
            const matchedLenMetres = matchedLenCode ? (() => {
              const raw = parseFloat(matchedLenCode);
              const mm = raw > 100 ? raw : raw * 100;
              return (mm / 1000);
            })() : 0;

            // For cladding: price = unit × length × qty
            const claddingLen = length || 0;
            const linePrice = isCladdingPerMetre
              ? pricePerUnit * claddingLen
              : isPerMetre
                ? pricePerUnit * (matchedLenMetres || userLen || (length || 0))
                : pricePerUnit;
            const totalPrice = linePrice * quantity;
            // Base (undiscounted) total, mirrored for the strike-through display.
            const baseTotalPrice = showBaseStrike
              ? (isCladdingPerMetre
                  ? basePerUnit! * claddingLen
                  : isPerMetre
                    ? basePerUnit! * (matchedLenMetres || userLen || (length || 0))
                    : basePerUnit!) * quantity
              : null;

            const colVal = selectedColour || selectedAttributes['Colour'] || '';
            // Compute the SKU shown to the user. When the user has chosen both a
            // material and a colour, regenerate the trailing colour code from
            // those selections — a stored variant SKU like `100X50DP1.8-MSG`
            // (Matt-prefixed) shouldn't surface when the user picked plain
            // Colorbond. Cladding SKUs are pre-formed by the cladding flow, so
            // skip the rewrite there.
            const matForSku = staticMaterial || selectedMaterial || selectedAttributes['Material'] || '';
            // See cartSku above — branch catalogues import full per-variant
            // codes, so the stored SKU is the authoritative MYOB Inventory ID
            // and must not be re-suffixed.
            const isBranchProductForSku = product.scopeOrigin === 'branch';
            const displaySku = matchedVariant
              ? (() => {
                if (isCladdingProduct) {
                  // Franchise display-only override: cladding panels store a
                  // single MYOB-shaped SKU per (rib, cover) — colour is visual.
                  // For Colorbond / Matt Colorbond / Ultra Colorbond, surface
                  // the colour code as a SKU suffix on the PDP so the user can
                  // see which colour they're ordering. Always plain colour code
                  // (no M/U material prefix), per request. Cart SKU below stays
                  // bare so MYOB CladdingPanel lookup still resolves.
                  if (isFranchiseMode && colVal && matForSku) {
                    const matCanon = canonicalMaterialKey(matForSku);
                    const eligible =
                      matCanon === 'colorbond' ||
                      matCanon === 'matt colorbond' ||
                      matCanon === 'ultra colorbond';
                    if (eligible) {
                      const code = getColourCode(colVal).toUpperCase();
                      const skuU = matchedVariant.sku.toUpperCase();
                      if (code && !skuU.endsWith(`-${code}`)) {
                        return `${matchedVariant.sku}-${code}`;
                      }
                    }
                  }
                  return matchedVariant.sku;
                }
                if (isBranchProductForSku) return matchedVariant.sku;
                if (matForSku && colVal && !hasColourInVariants) {
                  return rebuildVariantSku(matchedVariant.sku, matForSku, colVal);
                }
                if (colVal && !hasColourInVariants) return `${matchedVariant.sku}-${getColourCode(colVal)}`;
                return matchedVariant.sku;
              })()
              : '';

            const productNameLc = (product.name || '').toLowerCase();
            const isManufacturingCat = (product.category?.slug || '').toLowerCase() === 'manufacturing'
              || (product.category?.name || '').toLowerCase() === 'manufacturing';
            const hideSku = isManufacturingCat && (productNameLc.includes('flashing') || productNameLc.includes('cladding'));

            // For cladding, all required: matchedVariant + length > 0
            const claddingReady = isCladdingPerMetre ? (!!matchedVariant && claddingLen > 0) : true;

            return (
              <div className="rounded-xl bg-steel-50 p-5 border border-steel-100">
                {matchedVariant ? (
                  <div className="space-y-3">
                    {!hideSku && (
                      <div className="flex items-center gap-2 text-sm text-green-600">
                        <Check className="h-4 w-4" />
                        <span className="font-medium">SKU: {displaySku}</span>
                      </div>
                    )}

                    {isCladdingPerMetre ? (
                      <>
                        <div className="flex items-baseline justify-between">
                          <span className="text-sm text-steel-600">Unit price:</span>
                          <span className="text-sm font-medium text-steel-700">
                            {showBaseStrike && (
                              <span className="mr-1.5 font-normal text-steel-400 line-through">
                                {formatCurrency(basePerUnit!)}/m
                              </span>
                            )}
                            {formatCurrency(pricePerUnit)}/m
                          </span>
                        </div>
                        {claddingLen > 0 && (
                          <div className="flex items-baseline justify-between">
                            <span className="text-sm text-steel-600">{formatCurrency(pricePerUnit)} × {claddingLen}m:</span>
                            <span className="text-sm font-medium text-steel-700">{formatCurrency(linePrice)}</span>
                          </div>
                        )}
                        {claddingLen > 0 && quantity > 1 && (
                          <div className="flex items-baseline justify-between">
                            <span className="text-sm text-steel-600">{formatCurrency(linePrice)} × {quantity} sheets:</span>
                            <span className="text-sm font-medium text-steel-700">{formatCurrency(totalPrice)}</span>
                          </div>
                        )}
                      </>
                    ) : isPerMetre ? (
                      <>
                        <div className="flex items-baseline justify-between">
                          <span className="text-sm text-steel-600">Rate per metre:</span>
                          <span className="text-sm font-medium text-steel-700">
                            {showBaseStrike && (
                              <span className="mr-1.5 font-normal text-steel-400 line-through">
                                {formatCurrency(basePerUnit!)}/m
                              </span>
                            )}
                            {formatCurrency(pricePerUnit)}/m
                          </span>
                        </div>
                        {(() => {
                          // Downpipes already surface the rate and roll up into the
                          // Total — the intermediate "$rate × length" line is noise.
                          const catSlugPd = (product.category?.slug || '').toLowerCase();
                          const catNamePd = (product.category?.name || '').toLowerCase();
                          const isDownpipePd = catSlugPd.includes('downpipe') || catNamePd.includes('downpipe');
                          if (isDownpipePd) return null;
                          return (userLen || matchedLenMetres || length) ? (
                            <div className="flex items-baseline justify-between">
                              <span className="text-sm text-steel-600">{formatCurrency(pricePerUnit)} × {userLen || matchedLenMetres || length}m:</span>
                              <span className="text-lg font-bold text-steel-900">{formatCurrency(linePrice)}</span>
                            </div>
                          ) : null;
                        })()}
                      </>
                    ) : (
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm text-steel-600">
                          {(product.category?.slug?.includes('dambuster') || product.category?.name?.toLowerCase().includes('dambuster'))
                            ? 'Unit price:'
                            : (userLen || matchedLenMetres) > 0 ? `Per ${userLen || matchedLenMetres}m sheet:` : 'Unit price:'}
                        </span>
                        <span className="text-lg font-bold text-steel-900">
                          {showBaseStrike && (
                            <span className="mr-2 text-base font-medium text-steel-400 line-through">
                              {formatCurrency(basePerUnit!)}
                            </span>
                          )}
                          {formatCurrency(pricePerUnit)}
                        </span>
                      </div>
                    )}

                    {!isCladdingPerMetre && quantity > 1 && (
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm text-steel-600">Qty × {quantity}:</span>
                        <span className="font-medium text-steel-700">{formatCurrency(totalPrice)}</span>
                      </div>
                    )}

                    <div className="border-t border-steel-200 pt-3">
                      <div className="flex items-baseline justify-between">
                        <span className="text-base font-semibold text-steel-900">Total:</span>
                        <span className={cn('text-2xl font-bold', claddingReady ? 'text-steel-900' : 'text-steel-300')}>
                          {claddingReady && baseTotalPrice != null && (
                            <span className="mr-2 text-lg font-medium text-steel-400 line-through">
                              {formatCurrency(baseTotalPrice)}
                            </span>
                          )}
                          {claddingReady ? formatCurrency(totalPrice) : '—'}
                        </span>
                      </div>
                      <p className="text-xs text-steel-500 text-right mt-0.5">Excl. GST</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-steel-500 text-center py-2">
                    {hasMaterialVariation && !selectedMaterial
                      ? 'Select material and dimensions to see pricing'
                      : 'Select all options to see the price'}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Actions */}
          {(() => {
            const isCladdingProduct = !!(
              product.category?.slug?.includes('cladding') ||
              product.category?.name?.toLowerCase().includes('cladding')
            );
            const hasCoverWidthVariant = !!variantAttributeOptions['Cover Width'];
            const isCladdingPerMetre = isCladdingProduct && hasCoverWidthVariant;
            const claddingReady = isCladdingPerMetre ? (!!matchedVariant && !!length && length > 0) : !!matchedVariant;
            // Accept either variant.priceOverride OR the API-resolved branch
            // price (priceData.unitPrice) as a valid price for purchase gating.
            const hasVariantPrice = !!matchedVariant && (
              (matchedVariant.priceOverride ?? 0) > 0 ||
              ((priceData?.unitPrice ?? 0) > 0)
            );
            const purchaseDisabled = (!claddingReady || !hasVariantPrice) && pendingLengths.length === 0;
            return (
              <div className="space-y-3">
                <div className="flex gap-3">
                  <Button
                    size="lg"
                    className="flex-1"
                    leftIcon={<ShoppingCart className="h-5 w-5" />}
                    disabled={purchaseDisabled}
                    onClick={() => onAddToCartClick(handleVariantAddToCart)}
                  >
                    {pendingLengths.length > 0
                      ? `Add ${pendingLengths.length + ((length && length > 0) || selectedAttributes['Length'] ? 1 : 0)} to Cart`
                      : 'Add to Cart'}
                  </Button>
                  {isMultiLengthEligible && (
                    <Button
                      variant="outline"
                      size="lg"
                      leftIcon={<Plus className="h-5 w-5" />}
                      disabled={!claddingReady || !hasVariantPrice}
                      onClick={() => onAddMoreLengthClick(handleVariantAddToCart)}
                    >
                      Add more length
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="lg"
                    leftIcon={<Zap className="h-5 w-5" />}
                    disabled={purchaseDisabled}
                    onClick={() => {
                      onAddToCartClick(handleVariantAddToCart);
                      if (claddingReady || pendingLengths.length > 0) router.push('/cart');
                    }}
                  >
                    Buy Now
                  </Button>
                </div>
              </div>
            );
          })()}

        </div>
      </>
    );
  }

  // ═══════════ CONFIGURABLE: PRICING-RULE-BASED (roofing sheets, etc.) ═══════════
  return (
    <div className="space-y-5">
      {/* Attribute selectors */}
      {product.configurableAttributes
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((ca) => {
          const attr = ca.attribute;
          const filteredValues = getFilteredValues(ca);

          if (attr.type === 'color-swatch') {
            const finishAttr = product.configurableAttributes.find(
              (a) => a.attribute.slug === 'finish-category' || a.attribute.slug === 'color-category'
            );
            const finishSelected = finishAttr ? !!selectedAttributes[finishAttr.attribute._id] : true;
            if (attr.slug === 'colour' && !finishSelected) {
              return (
                <div key={attr._id}>
                  <label className="mb-2 block text-sm font-medium text-steel-700">{attr.name}</label>
                  <p className="text-sm text-steel-400 italic">Select a material first to see available colours.</p>
                </div>
              );
            }
            return (
              <div key={attr._id}>
                <label className="mb-2 block text-sm font-medium text-steel-700">
                  {attr.name}
                  {selectedAttributes[attr._id] && (
                    <span className="ml-2 font-normal text-steel-500">
                      — {filteredValues.find((v) => v.value === selectedAttributes[attr._id])?.label}
                    </span>
                  )}
                  <span className="ml-2 font-normal text-steel-400 text-xs">({filteredValues.length} colours)</span>
                </label>
                <div className="flex flex-wrap gap-2">
                  {filteredValues.map((v) => (
                    <button
                      key={v.value}
                      onClick={() => handleAttributeChange(attr._id, v.value)}
                      className={cn(
                        'flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border-2 transition-all',
                        selectedAttributes[attr._id] === v.value
                          ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                          : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                      )}
                      title={v.label}
                    >
                      <span
                        className="h-5 w-5 rounded-full border border-steel-300 flex-shrink-0"
                        style={{ backgroundColor: v.metadata?.hex || '#ccc' }}
                      />
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          }

          if (attr.slug === 'finish-category' || attr.slug === 'color-category' || attr.slug === 'material') {
            return (
              <div key={attr._id}>
                <label className="mb-2 block text-sm font-semibold text-steel-700">
                  {attr.name}{ca.isRequired ? ' *' : ''}
                </label>
                <div className="flex flex-wrap gap-2">
                  {filteredValues.map((v) => (
                    <button
                      key={v.value}
                      type="button"
                      onClick={() => handleAttributeChange(attr._id, v.value)}
                      className={cn(
                        'px-4 py-2 rounded-lg text-sm font-medium border-2 transition-all',
                        selectedAttributes[attr._id] === v.value
                          ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                          : 'border-steel-200 text-steel-700 hover:border-steel-300 hover:bg-steel-50'
                      )}
                    >
                      {formatMaterialName(v.label || v.value)}
                    </button>
                  ))}
                </div>
              </div>
            );
          }

          return (
            <div key={attr._id}>
              <label className="mb-2 block text-sm font-semibold text-steel-700">
                {attr.name}{ca.isRequired && <span className="text-red-500"> *</span>}
                {selectedAttributes[attr._id] && (
                  <span className="ml-2 font-normal text-steel-500">
                    — {filteredValues.find((v) => v.value === selectedAttributes[attr._id])?.label}
                  </span>
                )}
              </label>
              <div className="flex flex-wrap gap-2">
                {filteredValues.map((v) => (
                  <button
                    key={v.value}
                    type="button"
                    onClick={() => handleAttributeChange(attr._id, v.value)}
                    className={cn(
                      'px-4 py-2.5 rounded-lg text-sm font-medium border-2 transition-all',
                      selectedAttributes[attr._id] === v.value
                        ? 'border-brand-600 bg-brand-50 text-brand-700 shadow-sm'
                        : 'border-steel-200 text-steel-600 hover:border-steel-300 hover:bg-steel-50'
                    )}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          );
        })}

      {/* Length input for per_metre. Effective max is always clamped to the
          global MAX_LENGTH_M (8m) — products that declare a larger maxLength
          in admin still can't exceed the physical coil-cut limit. */}
      {needsLength && (() => {
        const effectiveMax = Math.min(product.maxLength || MAX_LENGTH_M, MAX_LENGTH_M);
        const lenOver = !!(length && length > effectiveMax);
        return (
          <div>
            <Input
              label="Length (metres) *"
              type="number"
              step="0.1"
              min={product.minLength || 0.1}
              max={effectiveMax}
              placeholder={`Enter length${product.minLength ? ` (min ${product.minLength}m)` : ''} (max ${effectiveMax}m)`}
              value={length || ''}
              onChange={(e) => {
                const raw = parseFloat(e.target.value);
                if (isNaN(raw)) { setLength(undefined); return; }
                setLength(raw);
              }}
              helperText={!lenOver ? `Range: ${product.minLength || 0}m - ${effectiveMax}m` : undefined}
              error={lenOver ? `Maximum length is ${effectiveMax} metres — split into multiple pieces` : undefined}
            />
          </div>
        );
      })()}

      {/* Quantity */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-steel-700">Quantity</label>
        <div className="flex items-center rounded-lg border border-steel-300 w-fit">
          <button onClick={() => setQuantity(Math.max(product.minimumOrderQty || 1, quantity - 1))} className="px-3 py-2 text-steel-600 hover:bg-steel-50">-</button>
          <input type="number" min={product.minimumOrderQty || 1} value={quantity} onChange={(e) => setQuantity(Math.max(product.minimumOrderQty || 1, parseInt(e.target.value) || 1))} className="w-16 border-x border-steel-300 text-center py-2 text-sm" />
          <button onClick={() => setQuantity(quantity + 1)} className="px-3 py-2 text-steel-600 hover:bg-steel-50">+</button>
        </div>
        {product.minimumOrderQty && product.minimumOrderQty > 1 && (
          <p className="mt-1 text-xs text-steel-500">Min order: {product.minimumOrderQty}</p>
        )}
      </div>

      {/* Pending length entries — Branch-only multi-length flow. */}
      {isMultiLengthEligible && pendingLengths.length > 0 && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3 space-y-2">
          <p className="text-xs font-semibold text-brand-700 uppercase tracking-wide">
            Pending lengths ({pendingLengths.length})
          </p>
          {pendingLengths.map((p) => (
            <div
              key={p._localId}
              className="flex items-center justify-between rounded-lg bg-white border border-steel-200 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-steel-800 truncate">{p._displayLabel}</p>
                {p.product.sku && (
                  <p className="text-[10px] text-steel-500 truncate">SKU: {p.product.sku}</p>
                )}
              </div>
              <div className="flex items-center gap-3 ml-3">
                <span className="text-sm font-semibold text-steel-900">
                  {formatCurrency(p.lineTotal)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPendingLengths((prev) => prev.filter((x) => x._localId !== p._localId))
                  }
                  className="p-1 text-steel-400 hover:text-red-500 transition-colors"
                  aria-label="Remove pending length"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between border-t border-brand-200 pt-2 mt-1">
            <span className="text-xs font-semibold text-brand-700">Pending total:</span>
            <span className="text-sm font-bold text-brand-700">
              {formatCurrency(pendingLengths.reduce((s, p) => s + p.lineTotal, 0))}
            </span>
          </div>
        </div>
      )}

      {/* Price display */}
      <div className="rounded-lg bg-steel-50 p-4 border border-steel-100">
        {isQuoteOnly ? (
          <div className="text-center">
            <p className="text-sm text-steel-600 mb-2">This product requires a quote</p>
            <Button variant="primary" size="lg" className="w-full">Request Quote</Button>
          </div>
        ) : isCalculating ? (
          <div className="flex items-center justify-center gap-2 py-2 text-steel-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span className="text-sm">Calculating price...</span>
          </div>
        ) : priceError ? (
          <div className="flex items-center gap-2 text-red-600">
            <AlertCircle className="h-4 w-4" />
            <span className="text-sm">{priceError}</span>
          </div>
        ) : priceData && (priceData.calculatedRate > 0 || priceData.unitPrice > 0) ? (
          (() => {
            const coverFactor = getCoverageFactor(product);
            const useM2 = !!(coverFactor && priceData.length);
            // Total is always the real money owed: LM rate × length × qty, which
            // the server already returns as priceData.lineTotal. The m² price and
            // area are a display-only view of the same per-metre pricing.
            const displayLineTotal = priceData.lineTotal;
            const m2Price = useM2 ? priceData.calculatedRate / coverFactor! : null;
            const m2Area = useM2 ? priceData.length! * coverFactor! : null;
            return (
              <div className="space-y-2">
                {useM2 ? (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">LM price (per m):</span>
                      <span className="font-medium">{formatCurrency(priceData.calculatedRate)}</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">Sheet width:</span>
                      <span className="font-medium">{coverFactor!.toFixed(3)}m</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">m² price (per m²):</span>
                      <span className="font-medium">{formatCurrency(m2Price!)}</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">Length:</span>
                      <span className="font-medium">{priceData.length}m</span>
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">Area (m²):</span>
                      <span className="font-medium">{m2Area!.toFixed(3)}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-steel-600">Rate{product.pricingModel === 'per_metre' ? ' per metre' : ''}:</span>
                      <span className="font-medium">{formatCurrency(priceData.calculatedRate)}</span>
                    </div>
                    {priceData.length && (
                      <div className="flex items-baseline justify-between">
                        <span className="text-sm text-steel-600">Length:</span>
                        <span className="font-medium">{priceData.length}m</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-steel-600">Quantity:</span>
                  <span className="font-medium">x {priceData.quantity}</span>
                </div>
                {(priceData.quantityDiscount ?? 0) > 0 && (
                  <div className="flex items-baseline justify-between text-green-600">
                    <span className="text-sm">Volume discount:</span>
                    <span className="font-medium">-{formatCurrency(priceData.quantityDiscount!)}/ea</span>
                  </div>
                )}
                {(priceData.tradeDiscount ?? 0) > 0 && (
                  <div className="flex items-baseline justify-between text-green-600">
                    <span className="text-sm">Trade discount:</span>
                    <span className="font-medium">-{formatCurrency(priceData.tradeDiscount!)}/ea</span>
                  </div>
                )}
                <div className="border-t border-steel-200 pt-2 mt-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-base font-semibold text-steel-900">Total:</span>
                    <span className="text-2xl font-bold text-steel-900">{formatCurrency(displayLineTotal)}</span>
                  </div>
                  <p className="text-xs text-steel-500 text-right mt-0.5">Excl. GST</p>
                </div>
              </div>
            );
          })()
        ) : !isConfigComplete ? (
          <p className="text-sm text-steel-500 text-center py-2">Select all options to see the price</p>
        ) : null}
      </div>

      {/* Actions */}
      {!isQuoteOnly && (() => {
        const hasVisiblePrice = !!priceData && ((priceData.calculatedRate ?? 0) > 0 || (priceData.unitPrice ?? 0) > 0);
        const baseDisabled = isCalculating || !hasVisiblePrice;
        const purchaseDisabled = baseDisabled && pendingLengths.length === 0;
        const validateBeforeAdd = () => {
          if (!priceData && !isCalculating) {
            const missing: string[] = [];
            requiredAttrs.forEach((ca) => {
              if (!selectedAttributes[ca.attribute._id]) missing.push(ca.attribute.name);
            });
            if (needsLength && (!length || length <= 0)) missing.push('Length');
            toast.error(missing.length > 0 ? `Please select: ${missing.join(', ')}` : 'Please select all required options');
            return false;
          }
          if (isCalculating) {
            toast.error('Please wait, calculating price...');
            return false;
          }
          return true;
        };
        return (
          <div className="flex gap-3 flex-wrap">
            <Button size="lg" className="flex-1" leftIcon={<ShoppingCart className="h-5 w-5" />} disabled={purchaseDisabled} onClick={() => {
              // When pending entries exist and the current row is blank, skip
              // the validation gate — onAddToCartClick will just flush pending.
              const hasCurrentLineInput = !!((length && length > 0) || selectedAttributes['Length']);
              if (pendingLengths.length > 0 && !hasCurrentLineInput) {
                onAddToCartClick(handleAddToCart);
                return;
              }
              if (!validateBeforeAdd()) return;
              onAddToCartClick(handleAddToCart);
            }}>
              {pendingLengths.length > 0
                ? `Add ${pendingLengths.length + ((length && length > 0) || selectedAttributes['Length'] ? 1 : 0)} to Cart`
                : 'Add to Cart'}
            </Button>
            {isMultiLengthEligible && (
              <Button variant="outline" size="lg" leftIcon={<Plus className="h-5 w-5" />} disabled={baseDisabled} onClick={() => {
                if (!validateBeforeAdd()) return;
                onAddMoreLengthClick(handleAddToCart);
              }}>
                Add more length
              </Button>
            )}
            <Button variant="outline" size="lg" leftIcon={<Zap className="h-5 w-5" />} disabled={purchaseDisabled} onClick={() => {
              // Franchise: stop before adding OR navigating to the cart.
              if (!requireCustomerForFranchise()) return;
              const hasCurrentLineInput = !!((length && length > 0) || selectedAttributes['Length']);
              if (pendingLengths.length > 0 && !hasCurrentLineInput) {
                onAddToCartClick(handleAddToCart);
                if (isAuthenticated) router.push('/cart');
                return;
              }
              if (!validateBeforeAdd()) return;
              onAddToCartClick(handleAddToCart);
              if (isAuthenticated) router.push('/cart');
            }}>
              Buy Now
            </Button>
          </div>
        );
      })()}
    </div>
  );
}
