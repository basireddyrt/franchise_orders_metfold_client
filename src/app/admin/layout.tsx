'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/authStore';
import { cn } from '@/lib/utils';
import {
  LayoutDashboard,
  Package,
  FolderTree,
  Sliders,
  ShoppingCart,
  Users,
  Upload,
  Settings,
  LogOut,
  ChevronLeft,
  UserCog,
  Contact,
  Factory,
  BarChart3,
  History,
  Boxes,
  DollarSign,
} from 'lucide-react';

// Franchise-only build: there is a single scope, so the per-mode tagging that
// used to split this sidebar into Branch / Franchise / All views is gone. Every
// item below is a franchise item. The two branch-only pages that used to live
// here — Branch Prices (/admin/scope-prices) and Customer Discounts
// (/admin/customer-discounts, a mirror of MYOB's branch AR discount tiers) —
// have been removed along with their API routes.
// Items marked globalOnly are restricted to the Franchise Global Manager; the
// rest need the matching role permission.
interface SidebarItem {
  label: string;
  href: string;
  icon: any;
  requires?: { resource: string; action: string };
  globalOnly?: boolean;
}

const sidebarItems: SidebarItem[] = [
  { label: 'Dashboard', href: '/admin', icon: LayoutDashboard },
  { label: 'Attributes', href: '/admin/attributes', icon: Sliders, requires: { resource: 'attributes', action: 'read' } },
  { label: 'Orders', href: '/admin/orders', icon: ShoppingCart, requires: { resource: 'orders', action: 'read' } },
  { label: 'Sales Reports', href: '/admin/reports', icon: BarChart3, requires: { resource: 'reports', action: 'read' } },
  { label: 'Customers', href: '/admin/customers', icon: Users, requires: { resource: 'customers', action: 'read' } },
  { label: 'Customer Contacts', href: '/admin/customer-contacts', icon: Contact, requires: { resource: 'customers', action: 'read' } },
  { label: 'Manufacturing Coils', href: '/admin/manufacturing-coil-codes', icon: Factory, requires: { resource: 'products', action: 'read' } },
  { label: 'Users & Roles', href: '/admin/users', icon: UserCog, globalOnly: true },
  { label: 'Settings', href: '/admin/settings', icon: Settings, globalOnly: true },
  // Catalogue.
  { label: 'Products', href: '/admin/products', icon: Package, requires: { resource: 'products', action: 'read' } },
  { label: 'Categories', href: '/admin/categories', icon: FolderTree, requires: { resource: 'categories', action: 'read' } },
  { label: 'Imports', href: '/admin/imports', icon: Upload, requires: { resource: 'imports', action: 'read' } },
  // MYOB mirrors — all against the single franchise company.
  { label: 'MYOB Sync Products', href: '/admin/myob-sync-products', icon: Boxes, requires: { resource: 'products', action: 'read' } },
  { label: 'MYOB Sync Prices', href: '/admin/myob-sync-prices', icon: DollarSign, requires: { resource: 'products', action: 'read' } },
  { label: 'MYOB Sync Customers', href: '/admin/myob-sync-customers', icon: Contact, requires: { resource: 'customers', action: 'read' } },
  // Factor tables drive flashing/cladding pricing on the Bulk Import path, so
  // this stays. ("Cladding Accessories" is gone with the branch-only Cut
  // Optimizer that was its only consumer.)
  { label: 'Factor Table History', href: '/admin/factor-table-history', icon: History, requires: { resource: 'products', action: 'read' } },
];

function hasPermission(
  permissions: Array<{ resource: string; actions: string[] }> | undefined,
  resource: string,
  action: string
): boolean {
  if (!permissions) return false;
  return permissions.some((p) => p.resource === resource && p.actions.includes(action));
}

function canAccessAdmin(
  user:
    | { role: string; canAccessAdmin?: boolean; permissions?: Array<{ resource: string; actions: string[] }> }
    | null
): boolean {
  if (!user) return false;
  if (user.role === 'franchise_global_manager') return true;
  if (user.canAccessAdmin) return true;
  return !!(user.permissions && user.permissions.length > 0);
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, fetchUser, logout } = useAuthStore();

  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    const checkAuth = async () => {
      if (!isAuthenticated) {
        await fetchUser();
      }
      setAuthChecked(true);
    };
    checkAuth();
  }, []);

  useEffect(() => {
    if (!authChecked) return;
    if (!isAuthenticated || !user) {
      router.push('/login');
      return;
    }
    if (!canAccessAdmin(user as any)) {
      router.push('/');
      return;
    }
  }, [user, isAuthenticated, authChecked, pathname]);

  if (!authChecked || !user || !canAccessAdmin(user as any)) {
    return (
      <div className="flex h-screen items-center justify-center">
        <p className="text-steel-500">Loading admin...</p>
      </div>
    );
  }

  const isGlobal = user.role === 'franchise_global_manager';
  // Single auth gate — the Franchise Global Manager sees everything; other roles
  // need the matching permission. There is no scope-mode filter any more.
  const visibleItems = sidebarItems.filter((item) => {
    if (isGlobal) return true;
    if (item.globalOnly) return false;
    return !item.requires || hasPermission((user as any).permissions, item.requires.resource, item.requires.action);
  });

  return (
    <div className="flex h-screen bg-steel-50">
      {/* Sidebar */}
      <aside className="flex w-64 flex-col bg-steel-900 text-white">
        {/* Header */}
        <div className="px-5 py-4 border-b border-steel-800">
          <div className="flex items-center gap-2">
            <LayoutDashboard className="h-5 w-5 text-brand-400" />
            <span className="text-base font-bold tracking-wide">Admin Panel</span>
          </div>
          <div className="mt-1 text-[11px] text-steel-400">Franchise</div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-0.5">
          {visibleItems.map((item) => {
            const isActive = item.href === '/admin'
              ? pathname === '/admin'
              : pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors',
                  isActive
                    ? 'bg-brand-600 text-white'
                    : 'text-steel-300 hover:bg-steel-800 hover:text-white'
                )}
              >
                <item.icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* User section */}
        <div className="border-t border-steel-800 p-3">
          <div className="flex items-center gap-3 px-3 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-500 text-xs font-bold">
              {user.firstName[0]}{user.lastName[0]}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{user.firstName} {user.lastName}</p>
              <p className="text-xs text-steel-400 capitalize">{user.role.replace(/_/g, ' ')}</p>
            </div>
          </div>
          <div className="mt-1 flex gap-1">
            <Link
              href="/"
              className="flex-1 flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs text-steel-400 hover:bg-steel-800 hover:text-white"
            >
              <ChevronLeft className="h-3 w-3" />
              Store
            </Link>
            <button
              onClick={logout}
              className="flex-1 flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-xs text-steel-400 hover:bg-steel-800 hover:text-white"
            >
              <LogOut className="h-3 w-3" />
              Logout
            </button>
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        <div className="p-6">{children}</div>
      </main>
    </div>
  );
}
