import axios from 'axios';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5001/api/v1';

const api = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Get-or-create a stable guest sessionId. The cart controller keys guest carts
// by sessionId; without a persistent one, every page refresh generates a new
// (or empty) sessionId server-side, orphaning the previous cart. Persisting
// here in localStorage means a guest's cart survives F5 / browser restart.
function getOrCreateGuestSessionId(): string {
  const KEY = 'metfold-session-id';
  let id = localStorage.getItem(KEY);
  if (!id) {
    id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `guest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(KEY, id);
  }
  return id;
}

// Request interceptor — attach access token + selected customer pricing headers.
// Franchise-only build: no scope headers are sent. The server derives the
// franchise scope from authentication alone and ignores X-Scope-* entirely.
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('accessToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    // Always send a stable guest sessionId so the server can locate the
    // guest's cart across refreshes. Logged-in users have their cart keyed by
    // user id server-side, but harmless to send sessionId in both cases.
    try {
      config.headers['x-session-id'] = getOrCreateGuestSessionId();
    } catch { /* localStorage unavailable (SSR / privacy mode) */ }
    // Selected header customer → drives per-customer pricing.
    //   X-Price-Class: the customer's MYOB Customer Price Class (T01–T06),
    //     resolved against the franchise company's synced Sales Prices.
    //   X-Customer-Account: the MYOB customer code (e.g. C0037).
    // Guests send neither and stay on catalogue price.
    try {
      const raw = localStorage.getItem('metfold-franchise-customer');
      if (raw) {
        const parsed = JSON.parse(raw);
        const priceClass = parsed?.state?.customer?.priceClass;
        if (priceClass) config.headers['X-Price-Class'] = priceClass;
        const businessAccount = parsed?.state?.customer?.businessAccount;
        if (businessAccount) config.headers['X-Customer-Account'] = businessAccount;
      }
    } catch { /* ignore malformed customer selection */ }
  }
  return config;
});

// Response interceptor — handle 401 with token refresh
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value: any) => void;
  reject: (reason: any) => void;
}> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Don't retry auth endpoints (login, register, etc.) — 401 there means bad credentials
    const isAuthEndpoint = originalRequest.url?.includes('/auth/login') ||
      originalRequest.url?.includes('/auth/register') ||
      originalRequest.url?.includes('/auth/initiate-registration') ||
      originalRequest.url?.includes('/auth/google');

    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return api(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        const { data } = await axios.post(
          `${API_URL}/auth/refresh-token`,
          {},
          { withCredentials: true }
        );
        const newToken = data.data.accessToken;
        localStorage.setItem('accessToken', newToken);
        processQueue(null, newToken);
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError, null);
        // Don't auto-logout or redirect — only explicit Sign Out should clear the session
        // Just remove the expired token silently
        localStorage.removeItem('accessToken');
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);

export default api;
