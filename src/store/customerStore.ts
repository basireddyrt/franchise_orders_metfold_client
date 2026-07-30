import { create } from 'zustand';
import { persist } from 'zustand/middleware';

// The customer selected in the storefront header (franchise AND branch scope).
// Drives per-customer pricing, differently per scope:
//   FRANCHISE — the customer's MYOB price class (priceClass, e.g. "T02"), sent
//     as X-Price-Class, selects the class price from the synced MYOB Sales Prices.
//   BRANCH — most items price off the class-agnostic Base; the customer's MYOB
//     code (businessAccount), sent as X-Customer-Account, then applies any
//     per-product percentage discount configured for them (Customer Discounts
//     admin page). ROOF SHEETS instead take the customer's tier price from
//     X-Price-Class (and no discount), so branch needs priceClass too — a
//     selection persisted without one prices roof sheets at plain Base.
// In both scopes, a set customer locks the checkout Customer field.
// Holds at most one customer — ScopeSwitcher clears it on every scope change,
// since customer lists and MYOB tenants are per-scope.
export interface SelectedCustomer {
  businessAccount: string;
  name: string;
  priceClass: string;
}

interface CustomerState {
  customer: SelectedCustomer | null;
  setCustomer: (customer: SelectedCustomer | null) => void;
  clear: () => void;
}

// Persisted (localStorage key `metfold-franchise-customer` — kept under the
// original name so existing selections survive the branch rollout) so the
// selection survives reloads. axios reads this key directly to attach
// X-Price-Class.
export const useCustomerStore = create<CustomerState>()(
  persist(
    (set) => ({
      customer: null,
      setCustomer: (customer) => set({ customer }),
      clear: () => set({ customer: null }),
    }),
    { name: 'metfold-franchise-customer' }
  )
);
