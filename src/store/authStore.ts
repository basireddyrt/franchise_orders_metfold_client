import { create } from 'zustand';
import { User } from '@/types/auth';
import api from '@/lib/axios';

// Normalize user data: role can come as string or populated object
function normalizeUser(userData: any): User {
  const role = typeof userData.role === 'object' && userData.role?.name
    ? userData.role.name
    : userData.role;
  const permissions = userData.permissions
    || (typeof userData.role === 'object' ? userData.role?.permissions : undefined);
  const branch = userData.branch != null ? String(userData.branch) : null;
  const franchise = userData.franchise != null ? String(userData.franchise) : null;
  const canAccessAdmin = !!userData.canAccessAdmin;
  return { ...userData, role, permissions, branch, franchise, canAccessAdmin };
}

interface AuthState {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  hasCheckedAuth: boolean;

  login: (email: string, password: string) => Promise<void>;
  register: (data: any) => Promise<void>;
  initiateRegistration: (data: any) => Promise<void>;
  verifyRegistrationOtp: (email: string, otp: string) => Promise<void>;
  resendOtp: (email: string) => Promise<void>;
  googleAuth: (idToken: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  verifyResetOtp: (email: string, otp: string) => Promise<string>;
  resetPassword: (token: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  fetchUser: () => Promise<void>;
  setUser: (user: User | null) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: false,
  isAuthenticated: false,
  hasCheckedAuth: false,

  login: async (email, password) => {
    set({ isLoading: true });
    try {
      const { data } = await api.post('/auth/login', { email, password });
      localStorage.setItem('accessToken', data.data.accessToken);
      set({ user: normalizeUser(data.data.user), isAuthenticated: true });
      // Merge guest cart (local) with the user's saved backend cart.
      const { useCartStore } = await import('./cartStore');
      const cart = useCartStore.getState();
      const guestItems = [...cart.items];
      await cart.loadFromBackend(); // pulls backend cart into local state
      if (guestItems.length > 0) {
        // Re-add guest items so duplicates get quantity-merged via addItem logic
        for (const g of guestItems) cart.addItem(g);
      }
    } finally {
      set({ isLoading: false });
    }
  },

  register: async (formData) => {
    set({ isLoading: true });
    try {
      const { data } = await api.post('/auth/register', formData);
      localStorage.setItem('accessToken', data.data.accessToken);
      set({ user: normalizeUser(data.data.user), isAuthenticated: true });
    } finally {
      set({ isLoading: false });
    }
  },

  initiateRegistration: async (formData) => {
    set({ isLoading: true });
    try {
      await api.post('/auth/initiate-registration', formData);
    } finally {
      set({ isLoading: false });
    }
  },

  verifyRegistrationOtp: async (email, otp) => {
    set({ isLoading: true });
    try {
      const { data } = await api.post('/auth/verify-otp', { email, otp });
      localStorage.setItem('accessToken', data.data.accessToken);
      set({ user: normalizeUser(data.data.user), isAuthenticated: true });
    } finally {
      set({ isLoading: false });
    }
  },

  resendOtp: async (email) => {
    await api.post('/auth/resend-otp', { email });
  },

  forgotPassword: async (email) => {
    set({ isLoading: true });
    try {
      await api.post('/auth/forgot-password', { email });
    } finally {
      set({ isLoading: false });
    }
  },

  verifyResetOtp: async (email, otp) => {
    set({ isLoading: true });
    try {
      const { data } = await api.post('/auth/verify-reset-otp', { email, otp });
      return data.data.resetToken as string;
    } finally {
      set({ isLoading: false });
    }
  },

  resetPassword: async (token, password) => {
    set({ isLoading: true });
    try {
      await api.post('/auth/reset-password', { token, password });
    } finally {
      set({ isLoading: false });
    }
  },

  googleAuth: async (idToken) => {
    set({ isLoading: true });
    try {
      const { data } = await api.post('/auth/google', { idToken });
      localStorage.setItem('accessToken', data.data.accessToken);
      set({ user: normalizeUser(data.data.user), isAuthenticated: true });
    } finally {
      set({ isLoading: false });
    }
  },

  logout: async () => {
    // Save cart to backend BEFORE removing token
    try {
      const { useCartStore } = await import('./cartStore');
      await useCartStore.getState().syncToBackend();
    } catch { /* ignore */ }
    // Now logout and remove token
    try {
      await api.post('/auth/logout');
    } catch { /* ignore */ }
    localStorage.removeItem('accessToken');
    localStorage.removeItem('flashingConfig');
    // Clear local cart only (backend already has the saved version)
    const { useCartStore } = await import('./cartStore');
    useCartStore.getState().clearCart();
    set({ user: null, isAuthenticated: false });
  },

  fetchUser: async () => {
    const token = localStorage.getItem('accessToken');
    if (!token) {
      set({ hasCheckedAuth: true });
      return;
    }
    set({ isLoading: true });
    try {
      const { data } = await api.get('/auth/me');
      set({ user: normalizeUser(data.data), isAuthenticated: true });
      // Load cart from backend (merge with local)
      const { useCartStore } = await import('./cartStore');
      useCartStore.getState().loadFromBackend();
    } catch {
      localStorage.removeItem('accessToken');
      set({ user: null, isAuthenticated: false });
    } finally {
      set({ isLoading: false, hasCheckedAuth: true });
    }
  },

  setUser: (user) => set({ user, isAuthenticated: !!user }),
}));
