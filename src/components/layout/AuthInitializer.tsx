'use client';

import { useEffect } from 'react';
import { useAuthStore } from '@/store/authStore';
import { useCartStore } from '@/store/cartStore';

export default function AuthInitializer() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (localStorage.getItem('accessToken')) {
      useAuthStore.getState().fetchUser();
    } else {
      useAuthStore.setState({ hasCheckedAuth: true });
      // Guests: hydrate the cart from the backend using the persistent
      // sessionId in axios so refresh doesn't lose items. fetchUser already
      // calls loadFromBackend for logged-in users.
      useCartStore.getState().loadFromBackend();
    }
  }, []);
  return null;
}
