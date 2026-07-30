'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Product, ProductFilters } from '@/types/product';
import { productApi } from '@/services/product.service';
import ProductCard from '@/components/product/ProductCard';
import Breadcrumb from '@/components/ui/Breadcrumb';
import Select from '@/components/ui/Select';
import Pagination from '@/components/ui/Pagination';
import LogoLoader from '@/components/ui/LogoLoader';
import { Search, Package } from 'lucide-react';
import { useScopeHydrated } from '@/store/scopeStore';

export default function ProductListingPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center min-h-[50vh]">
        <LogoLoader size="lg" text="Loading products..." />
      </div>
    }>
      <ProductListingContent />
    </Suspense>
  );
}

function ProductListingContent() {
  const searchParams = useSearchParams();
  // Franchise-only build: the scope is a constant, so this is always true. Kept
  // so the first-fetch gate below stays in one place.
  const scopeHydrated = useScopeHydrated();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [categoryInfo, setCategoryInfo] = useState<{ name: string; ancestors: { name: string; slug: string }[] } | null>(null);
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  // Flashing has its own dedicated /flashing configurator, so it's hidden from
  // the regular catalogue. Some uploads file flashing-style SKUs under other
  // matched categories rather than the `flashing` category, so we also exclude
  // anything whose name contains "flashing".
  const [filters, setFilters] = useState<ProductFilters>({
    search: searchParams.get('search') || '',
    category: searchParams.get('category') || '',
    excludeCategory: 'flashing',
    excludeName: 'flashing',
    sortBy: 'best_sellers',
    page: 1,
    limit: 50,
  });

  // Sync URL searchParams → filters when navigating via links
  useEffect(() => {
    const urlCategory = searchParams.get('category') || '';
    const urlSearch = searchParams.get('search') || '';
    setSearchInput(urlSearch);
    setFilters(prev => ({
      ...prev,
      category: urlCategory,
      search: urlSearch,
      page: 1,
    }));
  }, [searchParams]);

  // Debounce search input → filters.search (300ms)
  useEffect(() => {
    if (searchInput === (filters.search || '')) return;
    const t = setTimeout(() => {
      setFilters(prev => ({ ...prev, search: searchInput, page: 1 }));
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, filters.search]);

  const categorySlug = filters.category;

  // Fetch category info for breadcrumb when a category is selected
  useEffect(() => {
    if (!categorySlug) {
      setCategoryInfo(null);
      return;
    }
    productApi.getCategoryBySlug(categorySlug)
      .then((cat: any) => setCategoryInfo({ name: cat.name, ancestors: cat.ancestors || [] }))
      .catch(() => setCategoryInfo(null));
  }, [categorySlug]);

  useEffect(() => {
    // Hold the loader visible until persisted scope is available; otherwise
    // we'd fetch with the default mode='all' and overwrite the result a tick
    // later when zustand rehydrates.
    if (!scopeHydrated) return;
    let cancelled = false;
    const fetchProducts = async () => {
      setLoading(true);
      try {
        const response = await productApi.getProducts(filters);
        if (cancelled) return;
        setProducts(Array.isArray(response?.data) ? response.data : []);
        if (response?.meta) {
          setTotalPages(response.meta.totalPages || 1);
          setTotal(response.meta.total || 0);
        } else {
          setTotalPages(1);
          setTotal(0);
        }
      } catch {
        if (cancelled) return;
        setProducts([]);
        setTotalPages(1);
        setTotal(0);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchProducts();
    return () => { cancelled = true; };
  }, [filters, scopeHydrated]);

  // Build breadcrumb items
  const breadcrumbItems = categoryInfo
    ? [
        { label: 'All Products', href: '/products' },
        ...categoryInfo.ancestors.map((a) => ({
          label: a.name,
          href: `/products?category=${a.slug}`,
        })),
        { label: categoryInfo.name },
      ]
    : [{ label: 'All Products' }];

  const pageTitle = categoryInfo ? categoryInfo.name : 'All Products';

  return (
    <div className="bg-steel-50 min-h-screen animate-fade-in-up">
      {/* Page Header */}
      <div className="bg-white border-b border-steel-100">
        <div className="container-main py-5 sm:py-8">
          <Breadcrumb items={breadcrumbItems} />
          <h1 className="mt-2 sm:mt-3 text-2xl sm:text-3xl font-bold text-steel-900 tracking-tight">{pageTitle}</h1>
          <p className="mt-1 text-sm sm:text-base text-steel-500">{total} products available</p>
        </div>
      </div>

      <div className="container-main py-8">
        {/* Filters bar */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-6">
          {/* Search */}
          <div className="relative flex-1 sm:max-w-xs">
            <input
              type="text"
              placeholder="Search products..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full rounded-xl border border-steel-200 bg-white py-2.5 pl-10 pr-3 text-sm
                focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 transition-all"
            />
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
          </div>

          {/* Per page & Sort */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-sm text-steel-500 hidden sm:inline">Show:</span>
              <Select
                options={[
                  { value: '10', label: '10' },
                  { value: '25', label: '25' },
                  { value: '50', label: '50' },
                ]}
                value={String(filters.limit || 10)}
                onChange={(e) => setFilters({ ...filters, limit: Number(e.target.value), page: 1 })}
                className="w-20"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-steel-500 hidden sm:inline">Sort by:</span>
              <Select
                options={[
                  { value: 'best_sellers', label: 'Best Sellers' },
                  { value: 'newest', label: 'Newest First' },
                  { value: 'name', label: 'Name A-Z' },
                  { value: 'price_asc', label: 'Price: Low to High' },
                  { value: 'price_desc', label: 'Price: High to Low' },
                ]}
                value={filters.sortBy || 'best_sellers'}
                onChange={(e) => setFilters({ ...filters, sortBy: e.target.value as any, page: 1 })}
                className="w-48"
              />
            </div>
          </div>
        </div>

        {/* Products grid */}
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <LogoLoader text="Loading..." />
          </div>
        ) : products.length === 0 ? (
          <div className="py-20 text-center">
            <Package className="mx-auto h-12 w-12 text-steel-300" />
            <p className="mt-4 text-lg font-medium text-steel-700">No products found</p>
            <p className="mt-1 text-sm text-steel-500">Try adjusting your search or filters</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
            {products.map((product) => (
              <ProductCard key={product._id} product={product} />
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="mt-10 flex justify-center">
            <Pagination
              currentPage={filters.page || 1}
              totalPages={totalPages}
              onPageChange={(page) => setFilters({ ...filters, page })}
            />
          </div>
        )}
      </div>
    </div>
  );
}
