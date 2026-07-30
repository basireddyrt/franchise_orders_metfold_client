import { useAuthStore } from '@/store/authStore';

/**
 * Hook: should we hide all money values for the current user?
 * Staff roles are price-blind accounts — orders can still be placed.
 */
const PRICE_HIDDEN_ROLES = ['franchise_employee'];

export function useHidePrices(): boolean {
  const user = useAuthStore((s) => s.user);
  return !!user?.role && PRICE_HIDDEN_ROLES.includes(user.role);
}

export const PRICE_HIDDEN_LABEL = 'Price on request';
