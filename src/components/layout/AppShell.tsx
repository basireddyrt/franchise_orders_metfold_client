'use client';

import { usePathname } from 'next/navigation';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import AuthGuard from '@/components/layout/AuthGuard';

const AUTH_ROUTES = ['/login', '/register', '/forgot-password'];

function isAuthRoute(pathname: string) {
  return AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const authRoute = isAuthRoute(pathname);

  if (authRoute) {
    // Auth pages render full-screen without the site header/footer.
    return <AuthGuard>{children}</AuthGuard>;
  }

  return (
    <AuthGuard>
      <Header />
      <main className="flex-1">{children}</main>
      <Footer />
    </AuthGuard>
  );
}
