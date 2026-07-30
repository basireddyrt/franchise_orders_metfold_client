export interface CartItem {
  _id: string;
  product: {
    _id: string;
    name: string;
    slug: string;
    sku: string;
    images: Array<{ url: string; alt: string }>;
    scopeOrigin?: 'all' | 'branch' | 'franchise';
    // Real product category captured at add-time so the PDF can group items
    // under their actual storefront category instead of guessing from the
    // product name. Optional so older cart rows still work.
    category?: { name: string; slug: string };
  };
  selectedAttributes: Array<{
    attributeName: string;
    value: string;
  }>;
  pricingModel: string;
  unitPrice: number;
  length?: number;
  quantity: number;
  lineTotal: number;
  // The MYOB InventoryID this line's price was read from, when it came from the
  // synced MYOB Sales Prices. Often differs from `product.sku` (rename remaps
  // like M.425RIB → M.42METDECK, and coil indirection like COILVA-BA → MVALLEY),
  // which is why the cart shows it alongside the SKU. Absent on lines priced
  // any other way, and on rows added before this field existed.
  myobInventoryId?: string;
  // Stamped at add-time with the global manager's active scope (mode + the
  // specific Branch / Franchise _id, when one is selected). Lets the cart
  // filter hide items added under a different scope when the user switches.
  // Optional so older cart rows from before this feature still work.
  addedInScope?: {
    mode: 'all' | 'branch' | 'franchise';
    id?: string | null;
  };
}

export interface Cart {
  _id: string;
  items: CartItem[];
  subtotal: number;
  taxAmount: number;
  total: number;
  coupon?: {
    code: string;
    discount: number;
  };
  itemCount: number;
}
