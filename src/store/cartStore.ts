import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import toast from 'react-hot-toast';
import { CartItem } from '@/types/cart';
import { useCustomerStore } from '@/store/customerStore';
import { productApi } from '@/services/product.service';
import api from '@/lib/axios';

interface CartState {
  items: CartItem[];
  isOpen: boolean;
  _syncing: boolean;

  addItem: (item: CartItem) => void;
  removeItem: (itemId: string) => void;
  updateQuantity: (itemId: string, quantity: number) => void;
  clearCart: () => void;
  toggleCart: () => void;
  setCartOpen: (open: boolean) => void;

  // Sync with backend
  syncToBackend: () => Promise<void>;
  loadFromBackend: () => Promise<void>;
  // Re-price every line for the selected franchise customer's price class.
  repriceAll: () => Promise<void>;

  // Computed
  itemCount: number;
  subtotal: number;
}

// Sync cart items to backend (fire and forget). Runs for both logged-in users
// (cart keyed by user id) and guests (cart keyed by sessionId persisted in
// localStorage via axios — see lib/axios.ts). The previous accessToken gate
// silently dropped guest writes, so refresh + new sessionId lost the cart.
async function pushCartToBackend(items: CartItem[]) {
  try {
    await api.post('/cart/sync', {
      items: items.map((item) => ({
        productId: item.product._id,
        productName: item.product.name,
        productSlug: item.product.slug,
        productSku: item.product.sku,
        productImages: item.product.images,
        productScopeOrigin: item.product.scopeOrigin,
        selectedAttributes: item.selectedAttributes,
        pricingModel: item.pricingModel,
        unitPrice: item.unitPrice,
        length: item.length,
        quantity: item.quantity,
        lineTotal: item.lineTotal,
        addedInScope: item.addedInScope,
        myobInventoryId: item.myobInventoryId,
      })),
    });
  } catch {
    // Silently fail — local cart is the fallback
  }
}

// Re-priced variant price for a cart line, read straight from the product the
// storefront just re-fetched for the active customer. calculatePrice matches
// variants by an exact attribute-ID hash, so for variant-based products whose
// Colour is a canonical *palette* (not a hashed attribute) it can't resolve the
// variant and returns 0 — the PDP sidesteps this by reading variant.priceOverride
// (which getBySlug overlays with the customer's MYOB/scoped price). We mirror
// that here: match the line's stored attributes to a variant and use its price.
function matchVariantPrice(
  product: any,
  item: CartItem
): { unitPrice: number; sku?: string } | null {
  const variants: any[] = product?.variants || [];
  if (!variants.length) return null;
  const norm = (s: any) => String(s ?? '').trim().toLowerCase();
  const valueEq = (a: any, b: any) => {
    const na = parseFloat(a), nb = parseFloat(b);
    if (!isNaN(na) && !isNaN(nb)) return Math.abs(na - nb) < 1e-6;
    return norm(a) === norm(b);
  };
  const stored = item.selectedAttributes || [];
  const storedColour = stored.find((a) => norm(a.attributeName) === 'colour')?.value;
  const nonColour = stored.filter((a) => norm(a.attributeName) !== 'colour');
  const match = variants.find((v) => {
    const vAttrs: any[] = v.attributes || [];
    const nonColourOk = nonColour.every((sa) =>
      vAttrs.some((va) => norm(va.attributeName) === norm(sa.attributeName) && valueEq(va.value, sa.value))
    );
    if (!nonColourOk) return false;
    // A variant that carries its own Colour attribute (e.g. polycarbonate) must
    // match the stored colour; one without (palette products) ignores colour.
    const vColour = vAttrs.find((va) => norm(va.attributeName) === 'colour');
    if (vColour) return storedColour != null && norm(vColour.value) === norm(storedColour);
    return true;
  });
  if (match && typeof match.priceOverride === 'number' && match.priceOverride > 0) {
    return { unitPrice: match.priceOverride, sku: match.sku };
  }
  return null;
}

// Stamp every freshly-added cart row with the only scope this build has. Kept so
// the stamp stays present on new rows and the legacy-branch filter in cartScope
// can keep telling old rows apart from new ones.
function currentScopeSnapshot(): { mode: 'franchise'; id?: string | null } {
  return { mode: 'franchise', id: null };
}

// The storefront prices every line by the header-selected customer's MYOB price
// class, so a customer must be chosen before anything can be added. Call this at
// the top of each "Add to Cart" click handler: it surfaces the message and
// returns false to abort (so no success toast / drawer follows). `addItem` keeps
// its own SILENT copy of this check as a last-line safety net for any path that
// doesn't go through here.
export function franchiseNeedsCustomer(): boolean {
  return !useCustomerStore.getState().customer;
}

export function requireCustomerForFranchise(): boolean {
  if (franchiseNeedsCustomer()) {
    toast.error('Please select a customer first');
    return false;
  }
  return true;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      isOpen: false,
      _syncing: false,

      addItem: (item) => {
        const { items } = get();
        // Stamp the row with the scope at add-time. One scope in this build, but
        // the stamp is what lets cartScope drop rows left over from a cart the
        // previous branch+franchise build persisted.
        const addedInScope = item.addedInScope ?? currentScopeSnapshot();
        // Silent last-line safety net: never create a line without a selected
        // customer (pricing depends on their price class). The visible "Please
        // select a customer first" message is raised by
        // requireCustomerForFranchise() in the click handlers.
        if (!useCustomerStore.getState().customer) {
          return;
        }
        const existingIndex = items.findIndex(
          (i) =>
            i.product._id === item.product._id &&
            JSON.stringify(i.selectedAttributes) === JSON.stringify(item.selectedAttributes) &&
            i.length === item.length &&
            (i.addedInScope?.mode || 'all') === addedInScope.mode &&
            (i.addedInScope?.id || null) === (addedInScope.id || null)
        );

        if (existingIndex >= 0) {
          const updatedItems = [...items];
          const existing = updatedItems[existingIndex];
          existing.quantity += item.quantity;
          existing.lineTotal = existing.unitPrice * existing.quantity;
          set({ items: updatedItems });
        } else {
          set({ items: [...items, { ...item, _id: crypto.randomUUID(), addedInScope }] });
        }
        // Sync to backend
        setTimeout(() => pushCartToBackend(get().items), 100);
      },

      removeItem: (itemId) => {
        set({ items: get().items.filter((i) => i._id !== itemId) });
        setTimeout(() => pushCartToBackend(get().items), 100);
      },

      updateQuantity: (itemId, quantity) => {
        if (quantity < 1) return;
        const items = get().items.map((item) => {
          if (item._id !== itemId) return item;
          return { ...item, quantity, lineTotal: item.unitPrice * quantity };
        });
        set({ items });
        setTimeout(() => pushCartToBackend(get().items), 100);
      },

      clearCart: () => {
        set({ items: [] });
        // Persist the empty state so logging back in doesn't restore a stale cart
        setTimeout(() => pushCartToBackend([]), 100);
      },

      toggleCart: () => set({ isOpen: !get().isOpen }),
      setCartOpen: (open) => set({ isOpen: open }),

      // Sync full cart to backend (returns Promise so caller can await)
      syncToBackend: () => {
        return pushCartToBackend(get().items);
      },

      // Load cart from backend — replaces local cart with user's (or guest's
      // sessionId-keyed) saved cart. Runs unconditionally so guests can
      // recover their cart across refresh; the persistent sessionId in axios
      // is what makes the lookup work.
      loadFromBackend: async () => {
        try {
          const { data } = await api.get('/cart/sync');
          const backendItems: CartItem[] = (data.data?.items || []).map((item: any) => ({
            _id: item._id || crypto.randomUUID(),
            product: {
              _id: item.productId || item.product?._id || '',
              name: item.productName || item.product?.name || 'Product',
              slug: item.productSlug || item.product?.slug || '',
              sku: item.productSku || item.product?.sku || '',
              images: item.productImages || item.product?.images || [],
              scopeOrigin: item.productScopeOrigin || item.product?.scopeOrigin,
            },
            selectedAttributes: item.selectedAttributes || [],
            pricingModel: item.pricingModel || 'per_piece',
            unitPrice: item.unitPrice || 0,
            length: item.length || undefined,
            quantity: item.quantity || 1,
            lineTotal: item.lineTotal || 0,
            addedInScope: item.addedInScope || undefined,
            myobInventoryId: item.myobInventoryId || undefined,
          }));

          // Replace local cart with backend cart (user's saved cart)
          if (backendItems.length > 0) {
            set({ items: backendItems });
          }
        } catch {
          // Silently fail — keep local cart as fallback
        }
      },

      // Re-price every line against the currently-selected franchise customer's
      // price class (sent via the X-Price-Class header by axios). Called on
      // franchise customer switch. Two price sources, in order:
      //   1) /calculate-price — authoritative for simple, pricing-rule and
      //      coil-priced (flashing/valley/gutter) lines. The stored line only
      //      keeps attribute NAMES, so we map them back to attribute IDs first.
      //   2) variant.priceOverride from the re-fetched product — for variant-
      //      based lines whose palette Colour isn't a hashed attribute, which
      //      /calculate-price can't resolve (it would return 0). See
      //      matchVariantPrice. This is the exact value the PDP renders.
      // A line neither source can price keeps its existing price (MYOB re-prices
      // the order to the customer's list at create time anyway).
      repriceAll: async () => {
        const { items } = get();
        if (!items.length) return;
        // Fetch each product once. getProductBySlug re-prices for the active
        // customer (X-Price-Class header), so its variant.priceOverride values
        // are the same ones the PDP shows — our fallback for variant lines below.
        const productBySlug = new Map<string, any>();
        const getProduct = async (slug?: string) => {
          if (!slug) return null;
          if (productBySlug.has(slug)) return productBySlug.get(slug);
          let p: any = null;
          try { p = await productApi.getProductBySlug(slug); } catch { p = null; }
          productBySlug.set(slug, p);
          return p;
        };
        const updated = await Promise.all(
          items.map(async (item) => {
            try {
              // Flashing lines carry a synthetic product id ('flashing-custom')
              // that /calculate-price can't resolve, so they'd otherwise keep the
              // price captured when they were added — the branch discount would
              // not follow a customer switch. Re-price them by SKU through the
              // flashing endpoint (the same source the configurator uses), which
              // returns the per-metre rate already discounted for the now-current
              // customer; multiply by the stored length.
              const isFlashing =
                item.product?._id === 'flashing-custom' || item.product?.slug === 'custom-flashing';
              if (isFlashing) {
                const sku = item.product?.sku;
                const len = item.length || 0;
                if (sku && len > 0) {
                  const { data } = await api.get('/products/flashing-price', { params: { sku } });
                  const rate = data?.data?.price;
                  if (typeof rate === 'number' && rate > 0) {
                    const unitPrice = rate * len;
                    return { ...item, unitPrice, lineTotal: unitPrice * item.quantity };
                  }
                }
                return item; // couldn't reprice — keep existing price
              }

              const product = await getProduct(item.product.slug);
              const nameToId: Record<string, string> = {};
              for (const ca of product?.configurableAttributes || []) {
                const at: any = ca.attribute;
                if (at?._id && at?.name) nameToId[at.name] = at._id;
              }
              const selectedAttributes: Record<string, string> = {};
              for (const a of item.selectedAttributes) {
                const id = nameToId[a.attributeName];
                if (id) selectedAttributes[id] = a.value;
              }
              const priceData = await productApi.calculatePrice(item.product._id, {
                selectedAttributes,
                length: item.length,
                quantity: item.quantity,
              });
              if (typeof priceData?.unitPrice === 'number' && priceData.unitPrice > 0) {
                const unitPrice = priceData.unitPrice;
                return {
                  ...item,
                  unitPrice,
                  lineTotal: unitPrice * item.quantity,
                  myobInventoryId: priceData.myobInventoryId || undefined,
                };
              }
              // calculatePrice returned 0 — for variant-based products with a
              // palette Colour it can't resolve the variant. Fall back to the
              // freshly re-priced variant.priceOverride (what the PDP renders).
              const vp = matchVariantPrice(product, item);
              if (vp) {
                return {
                  ...item,
                  unitPrice: vp.unitPrice,
                  lineTotal: vp.unitPrice * item.quantity,
                  myobInventoryId: vp.sku || item.myobInventoryId,
                };
              }
              // Genuinely not priced for this customer (no MYOB row, no Base row,
              // no catalogue fallback). Keep the existing price rather than
              // zeroing the line — MYOB re-prices the order at create time.
              return item;
            } catch {
              return item;
            }
          })
        );
        set({ items: updated });
        // AWAIT the backend write (don't fire-and-forget): the caller
        // (CustomerSelector) hard-reloads immediately after this resolves, and
        // on reload loadFromBackend() replaces the local cart with the backend
        // copy. If the re-priced lines aren't persisted first, the reload
        // restores the PREVIOUS customer's prices and the switch appears to do
        // nothing.
        await pushCartToBackend(get().items);
      },

      get itemCount() {
        return get().items.reduce((sum, item) => sum + item.quantity, 0);
      },

      get subtotal() {
        return get().items.reduce((sum, item) => sum + item.lineTotal, 0);
      },
    }),
    {
      name: 'metfold-cart',
      partialize: (state) => ({ items: state.items }),
    }
  )
);
