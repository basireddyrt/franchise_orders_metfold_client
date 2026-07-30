import { useMemo } from 'react';
import { useAuthStore } from '@/store/authStore';
import { useCartStore } from '@/store/cartStore';
import { CartItem } from '@/types/cart';

// Franchise-only build: there is a single scope, so the cart no longer needs to
// hide lines that were added under a different one. The old two-layer filter
// (addedInScope stamp, falling back to product.scopeOrigin) existed purely to
// keep Branch and Franchise carts from bleeding into each other.
//
// Legacy rows carrying a branch stamp are still filtered out — a cart persisted
// by the previous combined build can hold branch products this storefront can't
// price or send to MYOB.
export function useScopedCartItems(): CartItem[] {
  const items = useCartStore((s) => s.items);
  return useMemo(
    () =>
      items.filter((item) => {
        if (item.addedInScope?.mode === 'branch') return false;
        return (item.product.scopeOrigin || 'all') !== 'branch';
      }),
    [items]
  );
}

// Which code a cart line shows. Franchise staff and global managers work
// against MYOB directly, so when a line was priced from the synced MYOB sales
// prices they see the MYOB stock item the price actually came from — that code
// is often NOT the catalogue SKU (rename remaps like M.425RIB → M.42METDECK,
// coil indirection like COILRC-BA → M.42COR). Everyone else, and any line not
// priced from MYOB, falls back to the catalogue SKU.
const MYOB_CODE_ROLES: string[] = ['franchise_global_manager', 'franchise_manager', 'franchise_employee'];

export function useCartLineCode(): (item: CartItem) => string {
  const user = useAuthStore((s) => s.user);
  const showMyobCode = !!user?.role && MYOB_CODE_ROLES.includes(user.role);
  return useMemo(
    () => (item: CartItem) => (showMyobCode && item.myobInventoryId) || item.product.sku,
    [showMyobCode]
  );
}

// The Cut Optimizer adds MYOB accessory lines (Type/Top/Bottom/Corner codes) to
// the cart so they flow through to the order, but they're auto-generated $0
// lines the user shouldn't see or hand-edit. Checkout still reads
// useScopedCartItems (so they reach MYOB); the cart UI uses these helpers to
// hide them from the visible item list.
export function isCladdingAccessory(item: CartItem): boolean {
  return item.product?._id === 'cladding-accessory';
}

export function useVisibleCartItems(): CartItem[] {
  const items = useScopedCartItems();
  return useMemo(() => items.filter((i) => !isCladdingAccessory(i)), [items]);
}
