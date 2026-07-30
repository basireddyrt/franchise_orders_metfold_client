'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/authStore';

const PUBLIC_ROUTES = ['/login', '/register', '/forgot-password'];

function isPublicRoute(pathname: string) {
  return PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, hasCheckedAuth } = useAuthStore();

  const publicRoute = isPublicRoute(pathname);

  useEffect(() => {
    if (!hasCheckedAuth) return;
    if (!isAuthenticated && !publicRoute) {
      router.replace('/login');
    }
  }, [hasCheckedAuth, isAuthenticated, publicRoute, router]);

  // Show a neutral loading screen until the auth check completes, so
  // protected content is never briefly visible to unauthenticated users.
  if (!hasCheckedAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-steel-50">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
      </div>
    );
  }

  // While the router is redirecting an unauthenticated user away from a
  // protected route, render nothing so no content flashes.
  if (!isAuthenticated && !publicRoute) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-steel-50">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
      </div>
    );
  }

  return <>{children}</>;
}
