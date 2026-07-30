import { create } from 'zustand';

// Franchise-only build. There is a single scope, so this store no longer holds
// a choice — it is a constant. It is kept (rather than deleted) because a dozen
// components read `mode` to label franchise-specific UI, and keeping the hook
// means those reads stay honest instead of hard-coding the string everywhere.
//
// Deliberately NOT persisted. The previous branch+franchise build persisted
// this under 'metfold-active-scope' with a default of mode:'branch'; rehydrating
// that key here would silently put the app into a scope that no longer exists.
export type ScopeType = 'franchise';
export type ScopeMode = 'franchise';

export interface ActiveScope {
  type: ScopeType;
  id: string;
  name: string;
}

interface ScopeState {
  // Always null: there is one shared franchise pricing pool, never a pin to a
  // specific Franchise document.
  active: ActiveScope | null;
  mode: ScopeMode;
}

export const useScopeStore = create<ScopeState>()(() => ({
  active: null,
  mode: 'franchise',
}));

// Retained so the pages that gate their first fetch on scope hydration keep
// compiling and keep their fetch order. Nothing is persisted any more, so the
// scope is available on the very first render and this is always true.
export function useScopeHydrated(): boolean {
  return true;
}
