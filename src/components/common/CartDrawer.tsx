'use client';

import React from 'react';
import Link from 'next/link';
import { useCartStore } from '@/store/cartStore';
import { formatCurrency } from '@/lib/utils';
import { Minus, Plus, Trash2, ShoppingBag, ArrowRight, Package, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useVisibleCartItems, useCartLineCode } from '@/lib/cartScope';

export default function CartDrawer() {
  const { isOpen, setCartOpen, removeItem, updateQuantity } = useCartStore();
  // Visible items only — hides the auto-generated cladding accessory lines
  // (they still go to MYOB via checkout's useScopedCartItems).
  const items = useVisibleCartItems();
  const lineCode = useCartLineCode();

  const subtotal = items.reduce((sum, item) => sum + (Number.isFinite(item.lineTotal) ? item.lineTotal : 0), 0);
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <>
      {/* Drawer — starts below header, no backdrop */}
      <div
        className={cn(
          'fixed top-[64px] right-0 bottom-0 w-72 md:w-80 bg-white shadow-2xl z-[60] transform transition-transform duration-300 ease-in-out flex flex-col',
          isOpen ? 'translate-x-0' : 'translate-x-full'
        )}
      >
        {/* Arrow toggle on the drawer's left edge — always visible when there are items */}
        {items.length > 0 && (
          <>
            <button
              onClick={() => setCartOpen(!isOpen)}
              className="absolute -left-8 top-4 w-8 h-12 bg-brand-600 text-white rounded-l-lg shadow-md hover:bg-brand-700 transition-colors flex items-center justify-center"
              title={isOpen ? 'Hide cart' : 'Show cart'}
            >
              <svg className={cn('h-5 w-5 transition-transform', isOpen ? 'rotate-0' : 'rotate-180')} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </button>
            {!isOpen && (
              <span className="absolute -left-8 top-[60px] w-8 text-center text-[10px] font-bold text-brand-600 bg-brand-50 border border-brand-200 rounded-l-lg py-1">
                {itemCount}
              </span>
            )}
          </>
        )}
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-steel-100">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-5 w-5 text-brand-600" />
            <h2 className="text-lg font-bold text-steel-900">Cart</h2>
            <span className="text-sm text-steel-500">({itemCount} {itemCount === 1 ? 'item' : 'items'})</span>
          </div>
          <button
            onClick={() => setCartOpen(false)}
            className="p-2 rounded-lg text-steel-400 hover:bg-steel-50 hover:text-steel-600 transition-colors"
            title="Close cart"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        {/* Items */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <ShoppingBag className="h-12 w-12 text-steel-200 mb-3" />
              <p className="text-steel-500 text-sm">Your cart is empty</p>
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => (
                <div key={item._id} className="rounded-lg border border-steel-100 p-3">
                  <div className="flex gap-3">
                    {/* Image */}
                    <div className="h-16 w-16 flex-shrink-0 rounded-md bg-steel-50 flex items-center justify-center overflow-hidden">
                      {item.product.images?.[0]?.url ? (
                        <img
                          src={item.product.images[0].url}
                          alt={item.product.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Package className="h-6 w-6 text-steel-300" />
                      )}
                    </div>

                    {/* Details */}
                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-semibold text-steel-900 truncate">{item.product.name}</h4>
                      <p className="text-xs text-brand-600 font-medium">{lineCode(item)}</p>

                      {/* Attributes */}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {item.selectedAttributes
                          .filter((a) => !a.attributeName.startsWith('Segment '))
                          .map((attr, i) => (
                            <span
                              key={i}
                              className="text-[10px] bg-steel-50 text-steel-500 px-1.5 py-0.5 rounded border border-steel-100"
                            >
                              {attr.attributeName}: {attr.value}
                            </span>
                          ))}
                        {item.length && (
                          <span className="text-[10px] bg-steel-50 text-steel-500 px-1.5 py-0.5 rounded border border-steel-100">
                            Length: {item.length}m
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bottom row: quantity + price */}
                  <div className="mt-2 flex items-center justify-between">
                    <div className="flex items-center rounded border border-steel-200">
                      <button
                        onClick={() => updateQuantity(item._id, item.quantity - 1)}
                        disabled={item.quantity <= 1}
                        className="p-1 text-steel-400 hover:text-steel-600 disabled:opacity-30"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-7 text-center text-xs font-medium border-x border-steel-200">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => updateQuantity(item._id, item.quantity + 1)}
                        className="p-1 text-steel-400 hover:text-steel-600"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-steel-900">
                        {Number.isFinite(item.lineTotal) && item.lineTotal > 0 ? formatCurrency(item.lineTotal) : 'Price on request'}
                      </span>
                      <button
                        onClick={() => removeItem(item._id)}
                        className="p-1 text-steel-300 hover:text-red-500 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="border-t border-steel-100 px-5 py-4 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-steel-600">Subtotal (excl. GST)</span>
              <span className="font-bold text-steel-900">{formatCurrency(subtotal)}</span>
            </div>
            <Link
              href="/cart"
              onClick={() => setCartOpen(false)}
              className="flex items-center justify-center gap-2 w-full py-3 rounded-lg bg-brand-600 text-white font-semibold text-sm hover:bg-brand-700 transition-colors"
            >
              View Cart & Checkout
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}
      </div>
    </>
  );
}
