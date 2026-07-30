'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { Category, Product } from '@/types/product';
import { productApi } from '@/services/product.service';
import ProductCard from '@/components/product/ProductCard';
import Breadcrumb from '@/components/ui/Breadcrumb';
import Skeleton from '@/components/ui/Skeleton';
import LogoLoader from '@/components/ui/LogoLoader';
import { ArrowRight, Grid3X3 } from 'lucide-react';
import { useAuthStore } from '@/store/authStore';

// Categories with custom pages — redirect instead of showing product listing
const CUSTOM_PAGES: Record<string, string> = {
};

// Categories restricted to specific roles. Anyone outside the allow-list is bounced home.
const RESTRICTED_CATEGORIES: Record<string, string[]> = {
  manufacturing: ['franchise_global_manager', 'franchise_manager', 'franchise_employee'],
};

export default function CategoryPage() {
  const params = useParams();
  const slug = params.slug as string;
  const router = useRouter();
  const authUser = useAuthStore((s) => s.user);

  // Redirect to custom page if this category has one
  useEffect(() => {
    if (CUSTOM_PAGES[slug]) {
      router.replace(CUSTOM_PAGES[slug]);
    }
  }, [slug, router]);

  // Block restricted categories
  useEffect(() => {
    const allowed = RESTRICTED_CATEGORIES[slug];
    if (allowed && (!authUser?.role || !allowed.includes(authUser.role))) {
      router.replace('/');
    }
  }, [slug, authUser?.role, router]);

  const [category, setCategory] = useState<Category | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  const restrictedBlocked = !!RESTRICTED_CATEGORIES[slug] && (!authUser?.role || !RESTRICTED_CATEGORIES[slug].includes(authUser.role));
  const customRedirect = !!CUSTOM_PAGES[slug];

  useEffect(() => {
    if (customRedirect || restrictedBlocked) return;
    const fetchData = async () => {
      setLoading(true);
      try {
        const [catData, prodResponse] = await Promise.all([
          productApi.getCategoryBySlug(slug),
          productApi.getProducts({ category: slug, limit: 24, sortBy: 'name' }),
        ]);
        setCategory(catData);
        setProducts(prodResponse.data);
      } catch {
        // Handle error
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [slug, customRedirect, restrictedBlocked]);

  if (customRedirect) return null;
  if (restrictedBlocked) return null;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <LogoLoader size="lg" text="Loading..." />
      </div>
    );
  }

  if (!category) {
    return (
      <div className="container-main py-20 text-center animate-fade-in-up">
        <h1 className="text-2xl font-bold text-steel-900">Category not found</h1>
        <p className="mt-2 text-steel-500">The category you&apos;re looking for doesn&apos;t exist.</p>
        <Link href="/products" className="mt-4 inline-flex items-center gap-2 text-brand-600 font-medium hover:text-brand-700">
          Browse all products <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="bg-steel-50 min-h-screen animate-fade-in-up">
      {/* Category Header */}
      <div className="bg-white border-b border-steel-100">
        <div className="container-main py-5 sm:py-8">
          <Breadcrumb
            items={[
              ...(category.ancestors || []).map((a) => ({
                label: a.name,
                href: `/categories/${a.slug}`,
              })),
              { label: category.name },
            ]}
          />
          <h1 className="mt-2 sm:mt-3 text-2xl sm:text-3xl font-bold text-steel-900 tracking-tight uppercase">{category.name}</h1>
          {category.description && (
            <p className="mt-1.5 sm:mt-2 text-sm sm:text-base text-steel-500 max-w-2xl leading-relaxed">{category.description}</p>
          )}
        </div>
      </div>

      <div className="container-main py-5 sm:py-8">
        {/* Subcategories */}
        {category.children && category.children.length > 0 && (
          <div className="mb-6 sm:mb-10">
            <h2 className="text-sm font-semibold text-steel-900 mb-2">Browse Subcategories</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {category.children.map((sub) => (
                <Link
                  key={sub._id}
                  href={`/categories/${sub.slug}`}
                  className="group flex items-center gap-1 px-2 py-1.5 rounded-md
                    hover:bg-brand-50 transition-all duration-200"
                >
                  <div>
                    <span className="text-sm font-medium text-brand-600 group-hover:text-brand-700 transition-colors">
                      {sub.name}
                    </span>
                    {sub.productCount !== undefined && sub.productCount > 0 && (
                      <span className="block text-[11px] text-steel-400">{sub.productCount} products</span>
                    )}
                  </div>
                  <ArrowRight className="h-3 w-3 text-steel-300 group-hover:text-brand-400 transition-colors" />
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Products */}
        {products.length > 0 ? (
          <>
            <div className="flex items-center justify-between mb-4 sm:mb-6">
              <h2 className="text-base sm:text-lg font-semibold text-steel-900">
                Products <span className="text-steel-400 font-normal">({products.length})</span>
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => (
                <ProductCard key={product._id} product={product} />
              ))}
            </div>
          </>
        ) : (
          !category.children?.length && (
            <div className="py-16 text-center">
              <Grid3X3 className="mx-auto h-12 w-12 text-steel-300" />
              <p className="mt-4 text-lg font-medium text-steel-700">No products yet</p>
              <p className="mt-1 text-sm text-steel-500">Products will be added to this category soon.</p>
            </div>
          )
        )}
      </div>
    </div>
  );
}
