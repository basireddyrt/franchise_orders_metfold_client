'use client';

import React, { useCallback, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCartStore } from '@/store/cartStore';
import { useScopedCartItems } from '@/lib/cartScope';
import { useAuthStore } from '@/store/authStore';
import { useCustomerStore } from '@/store/customerStore';
import { formatCurrency as formatCurrencyRaw } from '@/lib/utils';
import { useHidePrices, PRICE_HIDDEN_LABEL } from '@/lib/pricingVisibility';
import Button from '@/components/ui/Button';
import Breadcrumb from '@/components/ui/Breadcrumb';
import { ShoppingBag, ArrowRight, ShieldCheck, Truck, MapPin, Search, X, ChevronDown, Pencil, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import jsPDF from 'jspdf';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import api from '@/lib/axios';
import { uploadOrderPdfsAndSendEmail } from '@/lib/orderPdfUpload';

// Australian state default postcodes (capital cities)
const STATE_DEFAULT_POSTCODES: Record<string, string> = {
  VIC: '3000', NSW: '2000', QLD: '4000', SA: '5000',
  WA: '6000', TAS: '7000', NT: '0800', ACT: '2600',
};

const BRANCHES = [
  { id: 'sunbury', name: 'METFOLD - SUNBURY', address: '51 McDougall Road, Sunbury, Victoria 3429', phone: '(03) 9732 0148' },
  { id: 'melton', name: 'METFOLD - MELTON', address: '16 Collins Road, Melton, Victoria 3339', phone: '(03) 9747 9044' },
  { id: 'pakenham', name: 'METFOLD - PAKENHAM', address: '47 Sette CCT, Pakenham, Victoria 3810', phone: '(03) 5910 6099' },
];

const WAREHOUSES = [
  { id: 'MELTON', name: 'MELTON' },
  { id: 'PAKENHAM', name: 'PAKENHAM' },
  { id: 'SUNBURY', name: 'SUNBURY' },
];

const BRANCH_OPTIONS = [
  { id: 'MARCO', name: 'MARCO', label: 'METFOLD - MELTON' },
  { id: 'METCLAD', name: 'METCLAD', label: 'METFOLD - PAKENHAM' },
  { id: 'METFOLD', name: 'METFOLD', label: 'Metfold Sheet Metal' },
];

const BRANCH_TO_WAREHOUSE: Record<string, string> = {
  MARCO: 'MELTON',
  METCLAD: 'PAKENHAM',
  METFOLD: 'SUNBURY',
};

const BRANCH_DROPDOWN_OPTIONS = [
  { value: 'sunbury', label: 'Sunbury' },
  { value: 'pakenham', label: 'Pakenham' },
  { value: 'melton', label: 'Melton' },
];

// Map the customer-facing branch choice to MYOB's branch code + warehouse code.
const BRANCH_DROPDOWN_TO_MYOB: Record<string, { myobBranch: string; warehouse: string }> = {
  sunbury: { myobBranch: 'METFOLD', warehouse: 'SUNBURY' },
  melton: { myobBranch: 'MARCO', warehouse: 'MELTON' },
  pakenham: { myobBranch: 'METCLAD', warehouse: 'PAKENHAM' },
};

// The pickup-only customer Location override (MYOB's per-branch "PICKUP"
// customer Locations — SPICKUP / MPICKUP / PPICKUP) was applied for branch staff
// in Branch scope only. It's gone with the branch roles; franchise orders let
// MYOB use the customer's own default Location.
// NOTE: the BRANCHES / BRANCH_DROPDOWN_* constants above are PHYSICAL locations
// (Sunbury / Melton / Pakenham) driving pickup + warehouse selection. They are
// unrelated to the retired branch *scope* and stay exactly as they were.
const BRANCH_DROPDOWN_ROLES = ['franchise_global_manager'];

export default function CheckoutPage() {
  const { clearCart } = useCartStore();
  // Matches what the cart page / drawer / header badge display.
  const items = useScopedCartItems();
  const { isAuthenticated, user } = useAuthStore();
  const hidePrices = useHidePrices();
  const formatCurrency = (n: number | null | undefined) =>
    hidePrices ? PRICE_HIDDEN_LABEL : formatCurrencyRaw(n as number);
  const router = useRouter();
  const isAdmin = !!(user && ['franchise_global_manager', 'franchise_manager'].includes((user as any).role));
  const canEditContacts = !!(user && ['franchise_global_manager', 'franchise_manager'].includes((user as any).role));
  const showBranchSelect = !!(user && BRANCH_DROPDOWN_ROLES.includes((user as any).role));

  const [poNumber, setPoNumber] = useState('');
  const [poNumberError, setPoNumberError] = useState<string | null>(null);
  const [poNumberChecking, setPoNumberChecking] = useState(false);
  const [isQuote, setIsQuote] = useState(false);
  const [branch, setBranch] = useState('');
  const [preferredWarehouse, setPreferredWarehouse] = useState('');
  const [deliveryMethod, setDeliveryMethod] = useState<'delivery' | 'pickup'>('delivery');
  const [selectedBranch, setSelectedBranch] = useState('');
  const [address, setAddress] = useState({ name: '', phone: '', unit: '', street: '', city: '', state: 'VIC', postcode: '' });
  const [scheduledDate, setScheduledDate] = useState('');
  const [deliveryTime, setDeliveryTime] = useState('');
  const [comment, setComment] = useState('');
  const [hasSavedAddress] = useState(false);
  const [savedAddress] = useState<any>(null);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);

  const [importedCustomers, setImportedCustomers] = useState<Array<{ _id: string; customerName: string; businessAccount: string }>>([]);
  const [hasCustomers, setHasCustomers] = useState(false);
  const [syncingCustomers, setSyncingCustomers] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<{ _id: string; customerName: string; businessAccount: string } | null>(null);
  const customerDropdownRef = React.useRef<HTMLDivElement>(null);
  // Customer chosen in the storefront header (drives price-class pricing). Used
  // to pre-select the checkout Customer so the Contact dropdown loads for it.
  const headerCustomer = useCustomerStore((s) => s.customer);
  const appliedHeaderCustomerRef = React.useRef(false);
  // When a header customer is set (the header picker, rendered in both franchise
  // and branch scope), the checkout Customer is LOCKED to it — the header is the
  // single source of truth, so the field is read-only here (no clear button, no
  // search). Staff change the customer via the header selector. When no header
  // customer is set (All scope, or "no customer" picked), the field stays an
  // editable dropdown so checkout isn't blocked.
  const customerLockedToHeader = !!headerCustomer?.businessAccount;
  const [contacts, setContacts] = useState<Array<{ _id: string; name: string; phone: string; email?: string; myobContactId?: string; _localOnly?: boolean }>>([]);
  // True while the contact list is being fetched — drives the dropdown loader so
  // a slow (live MYOB) load shows a spinner instead of a premature "No contact
  // found". Cached loads resolve fast enough that the spinner barely flashes.
  const [loadingContacts, setLoadingContacts] = useState(false);
  const [selectedContact, setSelectedContact] = useState<{ _id: string; name: string; phone: string; email?: string; myobContactId?: string } | null>(null);
  const [showContactDropdown, setShowContactDropdown] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [showNewContactForm, setShowNewContactForm] = useState(false);
  const [newContact, setNewContact] = useState({ name: '', email: '', phone: '' });
  const [savingContact, setSavingContact] = useState(false);
  const contactDropdownRef = React.useRef<HTMLDivElement>(null);
  const [showContactModal, setShowContactModal] = useState(false);
  const [contactModal, setContactModal] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [savingContactModal, setSavingContactModal] = useState(false);

  // Hydrate persisted form (runs once on mount)
  useEffect(() => {
    try {
      const raw = localStorage.getItem('checkoutForm');
      if (!raw) return;
      const s = JSON.parse(raw);
      if (s.poNumber) setPoNumber(s.poNumber);
      if (typeof s.isQuote === 'boolean') setIsQuote(s.isQuote);
      if (s.branch && BRANCH_DROPDOWN_TO_MYOB[s.branch]) setBranch(s.branch);
      if (s.preferredWarehouse) setPreferredWarehouse(s.preferredWarehouse);
      if (s.deliveryMethod) setDeliveryMethod(s.deliveryMethod);
      if (s.selectedBranch) setSelectedBranch(s.selectedBranch);
      if (s.address) setAddress(s.address);
      if (s.scheduledDate) setScheduledDate(s.scheduledDate);
      if (s.deliveryTime) setDeliveryTime(s.deliveryTime);
      if (s.comment) setComment(s.comment);
      if (s.selectedCustomer) setSelectedCustomer(s.selectedCustomer);
      if (s.selectedContact) setSelectedContact(s.selectedContact);
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist form on change
  useEffect(() => {
    try {
      localStorage.setItem('checkoutForm', JSON.stringify({
        poNumber, isQuote, branch, preferredWarehouse, deliveryMethod, selectedBranch,
        address, scheduledDate, deliveryTime, comment, selectedCustomer, selectedContact,
      }));
    } catch { /* ignore */ }
  }, [poNumber, isQuote, branch, preferredWarehouse, deliveryMethod, selectedBranch, address, scheduledDate, deliveryTime, comment, selectedCustomer, selectedContact]);

  // Debounced duplicate-PO lookup. Server scopes the check to the current user
  // (or guest email), so reusing a PO across customers is fine; reusing one of
  // your own previous PO numbers shows an inline error and blocks submit.
  useEffect(() => {
    if (!isAuthenticated) { setPoNumberError(null); return; }
    const trimmed = poNumber.trim();
    if (!trimmed) { setPoNumberError(null); setPoNumberChecking(false); return; }
    setPoNumberChecking(true);
    const handle = setTimeout(async () => {
      try {
        const { data } = await api.get('/orders/check-po', { params: { poNumber: trimmed } });
        if (data?.data?.taken) {
          setPoNumberError('PO Number already used in a previous order');
        } else {
          setPoNumberError(null);
        }
      } catch {
        setPoNumberError(null);
      } finally {
        setPoNumberChecking(false);
      }
    }, 400);
    return () => clearTimeout(handle);
  }, [poNumber, isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    api.get('/imported-customers')
      .then(({ data }) => {
        const list = data.data || [];
        setImportedCustomers(list);
        if (list.length > 0) setHasCustomers(true);
      })
      .catch(() => {});
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const timeout = setTimeout(() => {
      const url = customerSearch
        ? `/imported-customers?search=${encodeURIComponent(customerSearch)}`
        : '/imported-customers';
      api.get(url)
        .then(({ data }) => setImportedCustomers(data.data || []))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timeout);
  }, [customerSearch, isAuthenticated]);

  // Bind the checkout customer to the header selection, so the Contact dropdown
  // loads for the customer chosen up top. Runs once the customer list is
  // available. While a header customer is set the field is locked to it (see
  // customerLockedToHeader) — the header selector is the only way to change it.
  useEffect(() => {
    if (appliedHeaderCustomerRef.current) return;
    if (!headerCustomer?.businessAccount || importedCustomers.length === 0) return;
    const match =
      importedCustomers.find((c) => c.businessAccount === headerCustomer.businessAccount) ||
      importedCustomers.find(
        (c) => c.customerName?.toLowerCase() === headerCustomer.name?.toLowerCase()
      );
    if (!match) return;
    appliedHeaderCustomerRef.current = true;
    if (selectedCustomer?.businessAccount !== match.businessAccount) {
      setSelectedCustomer(match);
      setSelectedContact(null);
      setContactSearch('');
    }
  }, [headerCustomer, importedCustomers, selectedCustomer]);

  const refreshContacts = React.useCallback(async (searchTerm?: string) => {
    if (!selectedCustomer) return;
    setLoadingContacts(true);
    try {
      const q = (searchTerm ?? '').trim();
      const url = q
        ? `/imported-customers/${selectedCustomer._id}/contacts?search=${encodeURIComponent(q)}`
        : `/imported-customers/${selectedCustomer._id}/contacts`;
      const { data } = await api.get(url);
      const serverContacts = (data.data || []) as Array<{ _id: string; name: string; phone: string; email?: string; myobContactId?: string; _localOnly?: boolean }>;
      // Preserve contacts the user just created in this session. The MYOB live
      // list can lag behind a fresh PUT /Contact by several seconds (or longer
      // if Acumatica stored the new contact under a different BusinessAccount),
      // and the window-focus refetch would otherwise wipe the freshly-added
      // contact before the user can pick it from the dropdown. Local-only
      // entries are dropped automatically once MYOB returns the same _id.
      setContacts((prev) => {
        const serverIds = new Set(serverContacts.map((c) => c._id));
        const localOnly = prev.filter((c) => c._localOnly && !serverIds.has(c._id));
        return [...serverContacts, ...localOnly];
      });
    } catch {
      // Keep any local-only additions if the network call fails so the user
      // doesn't lose what they just typed.
      setContacts((prev) => prev.filter((c) => c._localOnly));
    } finally {
      setLoadingContacts(false);
    }
  }, [selectedCustomer]);

  // Manual cache refresh: pulls the full customer + contact list from MYOB into
  // the per-scope local cache, then reloads the dropdown. Checkout otherwise
  // reads the (fast) cache, so this is how staff pull in newly-added MYOB
  // customers/contacts on demand instead of every page load hitting MYOB live.
  const handleSyncCustomers = React.useCallback(async () => {
    if (syncingCustomers) return;
    setSyncingCustomers(true);
    const tid = toast.loading('Syncing customers & contacts from MYOB…');
    try {
      const { data } = await api.post('/imported-customers/sync');
      const result = data?.data || {};
      const url = customerSearch
        ? `/imported-customers?search=${encodeURIComponent(customerSearch)}`
        : '/imported-customers';
      const listRes = await api.get(url);
      const list = listRes.data.data || [];
      setImportedCustomers(list);
      if (list.length > 0) setHasCustomers(true);
      if (selectedCustomer) refreshContacts();
      toast.success(`Synced ${result.customers ?? 0} customers, ${result.contacts ?? 0} contacts`, { id: tid });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || 'Sync failed — please try again', { id: tid });
    } finally {
      setSyncingCustomers(false);
    }
  }, [syncingCustomers, customerSearch, selectedCustomer, refreshContacts]);

  // Load contacts for the selected customer, searched server-side and capped, so
  // a customer with thousands of contacts (e.g. CASH SALE) never ships the whole
  // list. Debounced while typing; fires immediately when a customer is picked.
  useEffect(() => {
    if (!selectedCustomer) {
      setContacts([]);
      setSelectedContact(null);
      return;
    }
    const term = contactSearch;
    const handle = setTimeout(() => { refreshContacts(term); }, term ? 300 : 0);
    return () => clearTimeout(handle);
  }, [selectedCustomer, contactSearch, refreshContacts]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(e.target as Node)) {
        setShowCustomerDropdown(false);
      }
      if (contactDropdownRef.current && !contactDropdownRef.current.contains(e.target as Node)) {
        setShowContactDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectCustomer = (customer: { _id: string; customerName: string; businessAccount: string }) => {
    setSelectedCustomer(customer);
    setShowCustomerDropdown(false);
    setCustomerSearch('');
    setSelectedContact(null);
    setContactSearch('');
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    setCustomerSearch('');
    setSelectedContact(null);
    setContacts([]);
    setContactSearch('');
  };

  const handleSelectContact = (contact: { _id: string; name: string; phone: string; email?: string; myobContactId?: string }) => {
    setSelectedContact(contact);
    setShowContactDropdown(false);
    const normalizePhone = (raw: string) => {
      let digits = (raw || '').replace(/[^0-9]/g, '');
      if (digits.startsWith('61')) digits = digits.slice(2);
      if (digits.startsWith('0')) digits = digits.slice(1);
      return digits.slice(0, 10);
    };
    setAddress((prev) => ({
      ...prev,
      name: contact.name,
      phone: contact.phone ? normalizePhone(contact.phone) : prev.phone,
    }));
  };

  const handleClearContact = () => {
    setSelectedContact(null);
  };

  const subtotal = items.reduce((sum, item) => sum + (Number.isFinite(item.lineTotal) ? item.lineTotal : 0), 0);
  const gst = subtotal * 0.1;
  const total = subtotal + gst;

  // Helper: load image to base64
  // Cladding products carry no stored image (they're synced from CladdingPanel
  // rows, which have no images), so their PDF thumbnail cell would otherwise be
  // blank. Fall back to the profile picture shipped in /public/images, keyed by
  // profile FAMILY — same mapping the cut-optimizer uses (interlock / nail /
  // snap / standing), so a 25mm and 38mm piece of a family share one image.
  const cladProfileImageUrl = (product: { name?: string; slug?: string; sku?: string; category?: { name?: string; slug?: string } }): string => {
    const cat = (product.category?.name || product.category?.slug || '').toLowerCase();
    const hay = `${product.name || ''} ${product.slug || ''} ${product.sku || ''}`.toLowerCase();
    const looksCladding = cat.includes('cladding')
      || /interlock|nail\s*strip|snap\s*lock|standing\s*seam|cladding/.test(hay);
    if (!looksCladding) return '';
    const file = hay.includes('interlock') ? 'clad-interlocking.png'
      : hay.includes('nail') ? 'clad-nail-strip.png'
      : hay.includes('snap') ? 'clad-snap-lock.png'
      : hay.includes('standing') ? 'clad-standing-seam.png'
      : '';
    if (!file) return '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/images/${file}`;
  };

  const loadImageAsDataUrl = (url: string, w: number, h: number): Promise<string> => {
    return new Promise((resolve) => {
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve(''); return; }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h); resolve(canvas.toDataURL('image/png')); };
      img.onerror = () => resolve('');
      img.src = url;
    });
  };

  // Get effective contact name and phone (from address, saved address, or user profile)
  const getContactName = () => selectedContact?.name || address.name || savedAddress?.fullName || (user ? `${user.firstName} ${user.lastName}` : '');
  const getContactPhone = () => selectedContact?.phone || address.phone || savedAddress?.phone || '';

  // Generate PDF in Metfold work order format
  // showPrices=false for company (work order), showPrices=true for customer
  const generatePdf = useCallback(async (orderNum: string, showPrices: boolean) => {
    const doc = new jsPDF('p', 'mm', 'a4');
    const pw = 210, ph = 297, m = 10;
    const cw = pw - m * 2;
    let y = m;
    const navy = [20, 40, 65] as const;
    const dateFormatted = new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    const getAttr = (item: typeof items[0], name: string) =>
      item.selectedAttributes.find((a) => a.attributeName === name)?.value || '';

    const checkPage = (needed: number) => {
      if (y + needed > ph - 12) { doc.addPage(); y = m; }
    };

    // ═══ HEADER BAR (dark navy) with logo ═══
    doc.setFillColor(...navy);
    doc.rect(m, y, cw, 22, 'F');
    // Try loading logo (use full URL, no white background fill so it sits on navy)
    let logoLoaded = false;
    try {
      const logoUrl = `${window.location.origin}/images/logo.png`;
      const logoData = await new Promise<string>((resolve) => {
        const canvas = document.createElement('canvas');
        canvas.width = 800; canvas.height = 200;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(''); return; }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          ctx.drawImage(img, 0, 0, 800, 200);
          resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve('');
        img.src = logoUrl;
      });
      if (logoData && logoData.startsWith('data:image')) {
        // White background behind logo so it's visible on navy
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(m + 2, y + 2, 52, 18, 2, 2, 'F');
        doc.addImage(logoData, 'PNG', m + 3, y + 3, 50, 16);
        logoLoaded = true;
      }
    } catch { /* skip */ }
    if (!logoLoaded) {
      doc.setFontSize(18); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
      doc.text('METFOLD', m + 5, y + 10);
      doc.setFontSize(8); doc.setFont('helvetica', 'normal');
      doc.text('SHEET METAL', m + 5, y + 16);
    }
    doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(220, 160, 40);
    doc.text(showPrices ? 'ORDER CONFIRMATION' : 'WORK ORDER', pw - m - 5, y + 6, { align: 'right' });
    doc.setFontSize(12); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    doc.text(orderNum, pw - m - 5, y + 13, { align: 'right' });
    doc.setFontSize(8); doc.setFont('helvetica', 'normal');
    doc.text(dateFormatted, pw - m - 5, y + 18, { align: 'right' });
    y += 26;

    // ═══ CUSTOMER INFO TABLE ═══
    const contactName = getContactName();
    const customerDisplayName = selectedCustomer?.customerName || contactName;
    const schedFormatted = scheduledDate
      ? new Date(scheduledDate + 'T00:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })
      : '';
    const timeFormatted = (() => {
      if (!deliveryTime) return '';
      const [hh, mm] = deliveryTime.split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mm)) return deliveryTime;
      return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')}${hh < 12 ? 'AM' : 'PM'}`;
    })();
    const addrLine = deliveryMethod === 'delivery'
      ? [address.unit, address.street, address.city, address.state, address.postcode].filter(Boolean).join(', ')
      : (() => { const branch = BRANCHES.find(b => b.id === selectedBranch); return branch ? `${branch.name}, ${branch.address}` : ''; })();

    const leftW = cw * 0.55, rightW = cw * 0.45;
    const lbl = 28, rLbl = 32, rh = 7, pad = 3;
    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.2);

    const drawInfoRow = (l1: string, v1: string, l2: string, v2: string) => {
      doc.rect(m, y, leftW, rh); doc.rect(m + leftW, y, rightW, rh);
      doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
      doc.text(l1, m + pad, y + 5);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
      doc.text(v1.substring(0, 45), m + lbl, y + 5);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
      doc.text(l2, m + leftW + pad, y + 5);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
      doc.text(v2.substring(0, 35), m + leftW + rLbl, y + 5);
      y += rh;
    };

    drawInfoRow('CUSTOMER:', customerDisplayName, 'PO NUMBER', poNumber || '');
    drawInfoRow('CONTACT:', contactName, 'DELIVERY DATE', schedFormatted);
    drawInfoRow('ADDRESS:', addrLine.substring(0, 50), 'DELIVERY TIME', timeFormatted);
    drawInfoRow('EMAIL:', user?.email || '', 'DISPATCH', deliveryMethod === 'delivery' ? 'Delivery' : 'Pickup');
    y += 1;

    // Comments row
    if (comment) {
      doc.setFillColor(255, 248, 220);
      doc.rect(m, y, cw, 8, 'F');
      doc.setDrawColor(180, 180, 180); doc.rect(m, y, cw, 8);
      doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(80, 80, 80);
      doc.text('COMMENTS:', m + pad, y + 5.5);
      doc.setFont('helvetica', 'italic'); doc.setTextColor(0, 0, 0);
      doc.text(comment.substring(0, 100), m + 28, y + 5.5);
      y += 10;
    }
    y += 2;

    // ═══ Column layout for category headers and item rows ═══
    // Right-side columns: UOM, LENGTH, PIECES (+ PRICE if showPrices).
    // PIECES doubles as the quantity — a separate QTY column would just repeat it.
    const colW = { uom: 16, length: 18, pieces: 16, price: 22 };
    const rightColsW = colW.uom + colW.length + colW.pieces + (showPrices ? colW.price : 0);
    const detailsW = cw - rightColsW; // remaining width for image + details

    // Draw right-side column headers on a category bar
    const drawColHeaders = (barY: number, barH: number) => {
      let cx = m + detailsW;
      const cols = ['UOM', 'LENGTH', 'PIECES'];
      const widths = [colW.uom, colW.length, colW.pieces];
      if (showPrices) { cols.push('PRICE'); widths.push(colW.price); }
      doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
      for (let i = 0; i < cols.length; i++) {
        // Vertical divider
        doc.setDrawColor(80, 100, 120); doc.setLineWidth(0.2);
        doc.line(cx, barY, cx, barY + barH);
        doc.text(cols[i], cx + widths[i] / 2, barY + barH / 2 + 1.5, { align: 'center' });
        cx += widths[i];
      }
    };

    // Determine UOM for an item
    const getUom = (item: typeof items[0]) => {
      const pm = item.pricingModel;
      if (pm === 'per_metre') return 'LM';
      return 'EA';
    };

    const drawCategoryLabel = (label: string) => {
      checkPage(12);
      const barH = 7;
      doc.setFillColor(...navy);
      doc.rect(m, y, cw, barH, 'F');
      doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
      doc.text(label.toUpperCase(), m + 4, y + 5);
      drawColHeaders(y, barH);
      y += barH + 1;
    };

    // Draw one item row
    const drawItemRow = async (item: typeof items[0]) => {
      const rowH2 = 38;
      checkPage(rowH2 + 4);
      doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
      doc.rect(m, y, cw, rowH2);

      // Image area (left). Cut-optimizer cladding lines store a root-relative
      // profile URL ("/images/clad-*.png"); storefront cladding has no image at
      // all, so fall back to the profile picture keyed off the product family.
      // Root-relative paths are normalised to absolute (as the logo load does)
      // and every non-raster URL is drawn through the canvas — jsPDF can't take
      // a bare URL string, so an un-rasterised path silently drew nothing before.
      const imgW = 40;
      let imageSrc = item.product.images?.[0]?.url || cladProfileImageUrl(item.product);
      if (imageSrc.startsWith('/')) imageSrc = `${window.location.origin}${imageSrc}`;
      let drewImage = false;
      if (imageSrc) {
        try {
          let imgData = imageSrc;
          if (!imageSrc.startsWith('data:image') || imageSrc.startsWith('data:image/svg+xml')) {
            imgData = await loadImageAsDataUrl(imageSrc, 400, 300);
          }
          if (imgData && imgData.startsWith('data:image')) {
            doc.addImage(imgData, 'PNG', m + 2, y + 2, imgW - 4, rowH2 - 4);
            drewImage = true;
          }
        } catch { /* skip */ }
      }
      if (!drewImage) {
        doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(180, 180, 180);
        doc.text('No image', m + imgW / 2, y + rowH2 / 2, { align: 'center' });
      }
      doc.setDrawColor(200, 200, 200);
      doc.line(m + imgW, y, m + imgW, y + rowH2);

      // Info section (between image and right columns)
      const ix = m + imgW + 3;
      let iy = y + 6;
      const isFlashing = item.product.slug === 'custom-flashing';
      const girthVal = getAttr(item, 'Total Girth').replace('mm', '');
      const tagVal = getAttr(item, 'Tag Name');
      const displayName = isFlashing ? 'Flashing' : item.product.name;
      const title = girthVal ? `${displayName} | Girth: ${girthVal}` : displayName;

      doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text(title, ix, iy);
      if (tagVal) {
        const titleW = doc.getTextWidth(title);
        const bx = ix + titleW + 3;
        doc.setFillColor(30, 50, 80);
        const bw = doc.getTextWidth(tagVal.toUpperCase()) + 4;
        doc.roundedRect(bx, iy - 3.5, bw, 5, 1, 1, 'F');
        doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
        doc.text(tagVal.toUpperCase(), bx + 2, iy - 0.5);
      }
      iy += 6;

      // Attribute details in two columns — fit within detail area
      const col1X = ix;
      const availW = (m + detailsW) - ix - 2; // available width for details
      const halfW = availW / 2;
      const col2X = col1X + halfW;
      const lblW = 14; // label width
      const sp = 4;
      // Helper: truncate value so rendered width fits in (halfW - lblW - 2)
      const fitText = (s: string) => {
        const max = halfW - lblW - 2;
        let t = s || '';
        while (t.length > 0 && doc.getTextWidth(t) > max) t = t.slice(0, -1);
        return t === s ? t : t.slice(0, -1) + '…';
      };
      doc.setFontSize(6.5);

      // Build list of label/value cells. Flashing keeps the fixed legacy layout
      // (Material/Colour/Gauge·Len/Folds); every other product mirrors what's
      // in the cart so user-selected attributes (e.g. M Battens "Size") show up.
      type Cell = { label: string; value: string; isSku?: boolean };
      let cells: Cell[];

      if (isFlashing) {
        const materialVal = getAttr(item, 'Material') || getAttr(item, 'Finish Category') || '';
        const colourVal = getAttr(item, 'Colour') || '';
        const gaugeVal = getAttr(item, 'Gauge') || '';
        const lengthVal = item.length ? `${item.length}m` : getAttr(item, 'Length');
        const foldsVal = getAttr(item, 'Folds');
        const gaugeLenStr = [gaugeVal, lengthVal].filter(Boolean).join(', ') || '—';
        cells = [
          { label: 'SKU', value: item.product.sku, isSku: true },
          { label: 'COLOUR', value: colourVal.toUpperCase() },
          { label: 'MATERIAL', value: materialVal.toUpperCase() },
          { label: 'GAUGE/LEN', value: gaugeLenStr },
          { label: 'FOLDS', value: foldsVal || '—' },
        ];
      } else {
        // Downpipes are sold per piece — PDF shows LENGTH as "1" regardless of item.length.
        const isDownpipe = item.product.name.toLowerCase().includes('downpipe')
          || item.product.slug.toLowerCase().includes('downpipe');
        cells = [{ label: 'SKU', value: item.product.sku, isSku: true }];
        for (const attr of item.selectedAttributes) {
          if (attr.attributeName.startsWith('Segment ')) continue;
          // Skip Length attr if item.length is set — avoids duplicate row.
          if (item.length && attr.attributeName === 'Length') continue;
          // Downpipes: drop Length attribute, we render a fixed "1" below.
          if (isDownpipe && attr.attributeName === 'Length') continue;
          const rawVal = String(attr.value ?? '').trim();
          if (!rawVal) continue;
          cells.push({
            label: attr.attributeName.toUpperCase().slice(0, 11),
            value: rawVal.toUpperCase(),
          });
        }
        if (isDownpipe) {
          cells.push({ label: 'LENGTH', value: '1' });
        } else if (item.length) {
          cells.push({ label: 'LENGTH', value: `${item.length}M` });
        }
      }

      // Render cells into a 2-column grid (left, right, left, right…). Cap rows
      // so we never overflow the 38mm row height — extras get dropped silently.
      const maxCells = 8;
      for (let i = 0; i < cells.length && i < maxCells; i++) {
        const isLeftCol = i % 2 === 0;
        const cellX = isLeftCol ? col1X : col2X;
        const cell = cells[i];
        doc.setFont('helvetica', 'bold'); doc.setTextColor(100, 100, 100);
        doc.text(cell.label, cellX, iy);
        if (cell.isSku) {
          doc.setFont('helvetica', 'bold'); doc.setTextColor(30, 80, 160);
        } else {
          doc.setFont('helvetica', 'normal'); doc.setTextColor(0, 0, 0);
        }
        doc.text(fitText(cell.value), cellX + lblW, iy);
        if (!isLeftCol) iy += sp;
      }

      // ═══ Right-side data columns: UOM, LENGTH, PIECES (, PRICE) ═══
      const uomVal = getUom(item);
      // Length column: prefer item.length; fall back to Length / Size selected attribute
      // so products that store length under a "Size" attribute (e.g. M Battens) still display.
      // Downpipes are sold per piece — force LENGTH to "1" regardless of item.length.
      const isDownpipeRow = item.product.name.toLowerCase().includes('downpipe')
        || item.product.slug.toLowerCase().includes('downpipe');
      const lengthAttrFallback = getAttr(item, 'Length') || getAttr(item, 'Size') || '';
      const itemLengthVal = isDownpipeRow
        ? '1'
        : (item.length ? `${item.length}m` : (lengthAttrFallback || '—'));
      const piecesVal = `${item.quantity}`;
      const rowMidY = y + rowH2 / 2;

      let cx = m + detailsW;
      const colVals = [uomVal, itemLengthVal, piecesVal];
      const colWidths = [colW.uom, colW.length, colW.pieces];

      for (let i = 0; i < colVals.length; i++) {
        doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2);
        doc.line(cx, y, cx, y + rowH2);
        // PIECES (last data column) gets the bold large quantity styling.
        if (i === colVals.length - 1) {
          doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
        } else {
          doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 60, 60);
        }
        doc.text(colVals[i], cx + colWidths[i] / 2, rowMidY, { align: 'center', baseline: 'middle' });
        cx += colWidths[i];
      }

      // Price column (customer PDF only)
      if (showPrices) {
        doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.2);
        doc.line(cx, y, cx, y + rowH2);
        doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
        doc.text(formatCurrency(item.lineTotal), cx + colW.price / 2, rowMidY, { align: 'center', baseline: 'middle' });
      }

      y += rowH2 + 1;
    };

    // Group items by category. Order of precedence:
    //   1. POLY- SKU always wins → POLYCARBONATE. Polycarbonate items are
    //      sometimes mis-tagged with the Cladding category in the DB, and
    //      categorising them as cladding misroutes them in the PDF.
    //   2. Real storefront category stamped on the cart line at add-time.
    //   3. Name/slug/SKU heuristic for legacy cart rows that pre-date the
    //      category stamp.
    const categorize = (item: typeof items[0]) => {
      const sku = (item.product.sku || '').toUpperCase();
      if (sku.startsWith('POLY-') || sku.startsWith('POLY ')) return 'POLYCARBONATE';
      const cat = item.product.category;
      if (cat?.name) return cat.name.toUpperCase();
      if (item.product.slug === 'custom-flashing') return 'FLASHING';
      // Cut-optimizer panels are always cladding; classify by slug before the
      // name heuristics below, else "… NAIL STRIP" trips the generic 'nail'
      // (accessory) rule and a cladding panel lands under ACCESSORIES. Accessory
      // lines use slug 'cladding-accessory' and correctly fall through.
      if (item.product.slug === 'cladding-cut') return 'CLADDING';
      const n = item.product.name.toLowerCase();
      const s = item.product.slug.toLowerCase();
      if (n.includes('polycarbonate') || s.includes('polycarbonate')) return 'POLYCARBONATE';
      if (n.includes('gutter') || n.includes('quad') || n.includes('stop end')) return 'GUTTER';
      if (n.includes('fascia') || n.includes('barge') || n.includes('ridge') || n.includes('valley') || n.includes('mitre')) return 'FASCIA & GUTTER';
      if (n.includes('downpipe') || s.includes('downpipe')) return 'DOWNPIPE';
      if (n.includes('clip') || n.includes('offset')) return 'DOWNPIPE ACCESSORIES';
      if (n.includes('screw') || n.includes('rivet')) return 'SCREWS';
      if (n.includes('batten') || n.includes('nail')) return 'ACCESSORIES';
      if (n.includes('corodek') || n.includes('cliplock') || n.includes('nailstrip') || n.includes('trimdek') || n.includes('rib') || n.includes('cladding') || s.includes('cladding') || s.includes('roof-sheet')) return 'CLADDING';
      if (n.includes('rainhead') || n.includes('sump') || n.includes('outlet') || n.includes('rainwater')) return 'RAINWATER GOODS';
      return 'PRODUCTS';
    };

    const grouped: Record<string, typeof items> = {};
    for (const item of items) {
      const cat = categorize(item);
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(item);
    }

    // Render known headings first in logical order, then any unrecognised
    // category buckets (e.g. new storefront categories) alphabetically so they
    // still get their own heading instead of being lumped under PRODUCTS.
    const catOrder = ['FLASHING', 'CLADDING', 'GUTTER', 'FASCIA & GUTTER', 'DOWNPIPE', 'DOWNPIPE ACCESSORIES', 'RAINWATER GOODS', 'SCREWS', 'ACCESSORIES', 'POLYCARBONATE', 'PRODUCTS'];
    const extras = Object.keys(grouped).filter((k) => !catOrder.includes(k)).sort();
    for (const cat of [...catOrder, ...extras]) {
      if (!grouped[cat] || grouped[cat].length === 0) continue;
      drawCategoryLabel(cat);
      for (const item of grouped[cat]) await drawItemRow(item);
    }

    // ═══ SUMMARY FOOTER BAR ═══
    const totalLineItems = items.length;
    const totalQty = items.reduce((s, i) => s + i.quantity, 0);
    checkPage(20);
    y += 4;
    doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.3);
    doc.rect(m, y, cw, 10);
    doc.setFontSize(8);
    // TOTAL LINE ITEMS
    doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
    doc.text('TOTAL LINE ITEMS', m + 4, y + 4);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(`${totalLineItems}`, m + 4, y + 8.5);
    // TOTAL QTY
    doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
    doc.text('TOTAL QTY', m + 40, y + 4);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
    doc.text(`${totalQty}`, m + 40, y + 8.5);
    // PRICE (customer only)
    if (showPrices) {
      doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
      doc.text('TOTAL', m + 70, y + 4);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text(formatCurrency(total), m + 70, y + 8.5);
    }
    // STATUS badge
    doc.setFont('helvetica', 'normal'); doc.setTextColor(100, 100, 100);
    doc.text('STATUS', m + cw - 50, y + 4);
    doc.setFillColor(220, 160, 40);
    doc.roundedRect(m + cw - 50, y + 5.5, 42, 4, 1, 1, 'F');
    doc.setFontSize(6); doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255);
    doc.text('PENDING PRODUCTION', m + cw - 49, y + 8.5);
    y += 14;

    // ═══ PRICE SUMMARY (customer PDF only) ═══
    if (showPrices) {
      checkPage(25);
      const sumX = m + cw - 60;
      doc.setDrawColor(180, 180, 180); doc.line(sumX, y, m + cw, y); y += 5;
      doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 80, 80);
      doc.text('Subtotal (excl. GST):', sumX, y);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text(formatCurrency(subtotal), m + cw, y, { align: 'right' }); y += 5;
      doc.setFont('helvetica', 'normal'); doc.setTextColor(80, 80, 80);
      doc.text('GST (10%):', sumX, y);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(0, 0, 0);
      doc.text(formatCurrency(gst), m + cw, y, { align: 'right' }); y += 6;
      doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(sumX, y - 2, m + cw, y - 2);
      doc.setFontSize(11); doc.setFont('helvetica', 'bold');
      doc.text('Total (inc. GST):', sumX, y + 3);
      doc.text(formatCurrency(total), m + cw, y + 3, { align: 'right' });
    }

    // ═══ FOOTER ═══
    doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(150, 150, 150);
    doc.text('Metfold Sheet Metal — www.metfoldsm.com.au', m, ph - 4);
    doc.text(orderNum, pw - m, ph - 4, { align: 'right' });

    return doc;
  }, [items, user, deliveryMethod, address, selectedBranch, scheduledDate, deliveryTime, comment, subtotal, gst, total, selectedCustomer, selectedContact, poNumber]);

  const dateStr = new Date().toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');

  // Place-order download: the original itemised ORDER CONFIRMATION (with prices)
  // for the customer copy + the WORK ORDER (no prices) for the company/email
  // copy. The SO label sheet is produced separately by the success / My Orders
  // pages and is intentionally left unchanged.
  const downloadCartPdf = useCallback(async (orderNum: string = '') => {
    const customerDoc = await generatePdf(orderNum, true);
    const fileName = `${orderNum}_${dateStr}.pdf`;
    customerDoc.save(fileName);
    const customerBase64 = customerDoc.output('datauristring').split(',')[1];

    const companyDoc = await generatePdf(orderNum, false);
    const companyBase64 = companyDoc.output('datauristring').split(',')[1];

    return { customerBase64, companyBase64 };
  }, [generatePdf, dateStr]);

  // Validate all details before download/order
  const validateOrder = (): boolean => {
    if (!isAuthenticated) {
      toast.error('Please sign in to continue');
      router.push('/login');
      return false;
    }
    if (!selectedCustomer) { toast.error('Please select a customer'); return false; }
    if (!selectedContact) { toast.error('Please select a contact'); return false; }
    // In pickup mode the Pickup Branch radio already identifies the branch, so
    // we skip the Branch dropdown check there and derive the MYOB branch from
    // selectedBranch at submit time.
    if (showBranchSelect && deliveryMethod !== 'pickup' && !BRANCH_DROPDOWN_TO_MYOB[branch]) {
      toast.error('Please select a branch');
      return false;
    }
    if (!poNumber.trim()) { toast.error('Please enter PO Number'); return false; }
    if (poNumberError) { toast.error(poNumberError); return false; }
    if (poNumberChecking) { toast.error('Checking PO Number…'); return false; }
    if (deliveryMethod === 'delivery') {
      if (!address.unit.trim()) { toast.error('Please enter unit / lot'); return false; }
      if (!address.street.trim()) { toast.error('Please enter street address'); return false; }
      if (!address.city.trim()) { toast.error('Please enter city'); return false; }
      if (!address.state.trim()) { toast.error('Please select state'); return false; }
      if (!address.postcode.trim()) { toast.error('Please enter postcode'); return false; }
      if (address.postcode.trim().length !== 4) { toast.error('Postcode must be 4 digits'); return false; }
    }
    if (deliveryMethod === 'pickup') {
      if (!selectedBranch) { toast.error('Please select a pickup branch'); return false; }
    }
    if (!scheduledDate) { toast.error('Please select a preferred delivery date'); return false; }
    return true;
  };

  // Handle Place Order — create in DB, clear cart, download PDF
  const handlePlaceOrder = async () => {
    if (!validateOrder()) return;
    setIsPlacingOrder(true);

    try {
      const shippingAddr = deliveryMethod === 'delivery'
        ? {
          fullName: getContactName(),
          company: '',
          phone: getContactPhone(),
          street: (address.unit ? `${address.unit}, ` : '') + (address.street || savedAddress?.street || ''),
          city: address.city || savedAddress?.city || '',
          state: address.state || savedAddress?.state || 'VIC',
          postcode: address.postcode || savedAddress?.postcode || '',
          country: 'Australia',
        }
        : {
          fullName: user ? `${user.firstName} ${user.lastName}` : '',
          company: '',
          phone: '',
          street: `Pickup: ${BRANCHES.find(b => b.id === selectedBranch)?.name || ''}`,
          city: BRANCHES.find(b => b.id === selectedBranch)?.address || '',
          state: 'VIC',
          postcode: '',
          country: 'Australia',
        };

      const { data } = await api.post('/orders', {
        // Prefer the selected customer-contact's email so each MYOB customer's
        // orders are distinguishable in the DB. Falls back to the logged-in
        // user's email when no contact is selected (typical retail flow).
        customerEmail: (selectedContact?.email || '').trim() || user?.email || '',
        customerName: getContactName(),
        businessAccount: selectedCustomer?.businessAccount || '',
        selectedCustomerName: selectedCustomer?.customerName || '',
        contactName: selectedContact?.name || getContactName(),
        myobContactId: selectedContact?.myobContactId || '',
        shippingAddress: shippingAddr,
        billingAddress: shippingAddr,
        deliveryMethod,
        poNumber: poNumber.trim() || undefined,
        // Pickup mode: derive MYOB branch + warehouse from the Pickup Branch
        // radio (selectedBranch) since it already names a real branch and the
        // separate Branch dropdown is hidden in pickup. Delivery mode uses the
        // explicit Branch dropdown.
        branch: BRANCH_DROPDOWN_TO_MYOB[deliveryMethod === 'pickup' ? selectedBranch : branch]?.myobBranch || undefined,
        preferredWarehouse: BRANCH_DROPDOWN_TO_MYOB[deliveryMethod === 'pickup' ? selectedBranch : branch]?.warehouse || undefined,
        // The per-branch PICKUP customer Location override (SPICKUP / MPICKUP /
        // PPICKUP) applied to branch staff only. Franchise orders leave LocationID
        // to MYOB's default customer Location ("MAIN" etc.).
        isQuote,
        notes: comment + (scheduledDate ? ` | Scheduled: ${scheduledDate}${deliveryTime ? ` ${deliveryTime}` : ''}` : ''),
        preferredDeliveryDate: scheduledDate,
        items: items.map((item) => ({
          productId: item.product._id,
          productName: item.product.name,
          productSku: item.product.sku,
          // The MYOB Stock Item the price was read from, when the line was
          // priced from the synced MYOB sales prices. MYOB sync prefers this
          // over productSku — the catalogue SKU can be a code MYOB retired.
          myobInventoryId: item.myobInventoryId,
          // Snapshots so the work-order / flashing-label PDFs can be rebuilt
          // from the order alone (e.g. re-downloaded with the SO number).
          slug: item.product.slug,
          imageUrl: item.product.images?.[0]?.url || '',
          selectedAttributes: item.selectedAttributes,
          pricingModel: item.pricingModel,
          unitPrice: Number.isFinite(item.unitPrice) ? item.unitPrice : 0,
          length: item.length,
          quantity: item.quantity,
          lineTotal: Number.isFinite(item.lineTotal) ? item.lineTotal : 0,
        })),
        subtotal,
        taxAmount: gst,
        total,
      });

      // Generate PDFs BEFORE clearing cart (needs items data)
      const orderNumber = data.data.orderNumber;
      const pdfResult = await downloadCartPdf(orderNumber);

      // Now clear cart and redirect. The order persists slug + imageUrl per line,
      // so the success page and My Orders can rebuild the PDF with the SO number
      // straight from the server — no sessionStorage hand-off needed.
      clearCart();
      try { localStorage.removeItem('checkoutForm'); } catch { /* ignore */ }
      toast.success(isQuote ? 'Quote created successfully!' : 'Order placed successfully!');
      router.push(`/checkout/success?order=${orderNumber}`);

      // Send email in background (non-blocking).
      //
      // The PDFs go to S3 via presigned PUT when the API supports it, and fall
      // back to the old inline-base64 POST when it doesn't. Behind Lambda the
      // inline route can't work — a synchronous invocation payload is capped at
      // 6 MB and these image-bearing PDFs exceed it once base64-inflated.
      // See src/lib/orderPdfUpload.ts.
      void uploadOrderPdfsAndSendEmail(orderNumber, pdfResult);
    } catch (err: any) {
      console.error('Order failed:', err.response?.data || err.message);
      const serverMsg: string = err.response?.data?.message || '';
      if (/po\s*number/i.test(serverMsg) && /already/i.test(serverMsg)) {
        setPoNumberError(serverMsg);
      }
      toast.error(serverMsg || 'Failed to place order');
    } finally {
      setIsPlacingOrder(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="container-main py-20 text-center animate-fade-in-up">
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-steel-100">
          <ShoppingBag className="h-10 w-10 text-steel-400" />
        </div>
        <h1 className="mt-6 text-2xl font-bold text-steel-900">Your cart is empty</h1>
        <p className="mt-2 text-steel-500 max-w-md mx-auto">
          Looks like you haven&apos;t added any products yet. Browse our catalogue to find what you need.
        </p>
        <Link href="/products">
          <Button className="mt-8 btn-shine" size="lg" leftIcon={<ArrowRight className="h-4 w-4" />}>
            Browse Products
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="bg-steel-50 min-h-screen">
      <div className="container-main py-6 animate-fade-in-up">
        <Breadcrumb items={[{ label: 'Shopping Cart', href: '/cart' }, { label: 'Checkout' }]} />

        <div className="mt-4">
          <h1 className="text-2xl font-bold text-steel-900">Checkout</h1>
          <p className="text-sm text-steel-500 mt-1">Complete your order details below</p>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Form */}
          <div className="lg:col-span-2">
            <div className="rounded-xl bg-white p-5 border border-steel-100 shadow-sm space-y-5">
              {/* Delivery Method */}
              <div>
                <h2 className="text-base font-bold text-steel-900 mb-3">Delivery Method</h2>
                <div className="flex rounded-lg border border-steel-200 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setDeliveryMethod('delivery')}
                    className={`flex-1 py-2.5 text-sm font-semibold text-center transition-colors ${deliveryMethod === 'delivery'
                      ? 'bg-brand-600 text-white'
                      : 'bg-white text-steel-600 hover:bg-steel-50'
                      }`}
                  >
                    <Truck className="h-4 w-4 inline mr-1.5" />
                    Delivery
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeliveryMethod('pickup')}
                    className={`flex-1 py-2.5 text-sm font-semibold text-center transition-colors ${deliveryMethod === 'pickup'
                      ? 'bg-brand-600 text-white'
                      : 'bg-white text-steel-600 hover:bg-steel-50'
                      }`}
                  >
                    <MapPin className="h-4 w-4 inline mr-1.5" />
                    Pickup
                  </button>
                </div>
              </div>

              {/* Customer Dropdown */}
              {/* Checkout is staff-only and validateOrder always requires a
                  customer, so show this for every signed-in user regardless of
                  cache state. Gating on cache contents used to hide the whole
                  block — including the Sync button inside it — whenever the
                  cache was empty, which trapped users with no way to populate
                  it. The search box + Sync button are always available now. */}
              {isAuthenticated && (
                <div ref={customerDropdownRef}>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-steel-700">Customer <span className="text-red-500">*</span></label>
                    <button
                      type="button"
                      onClick={handleSyncCustomers}
                      disabled={syncingCustomers}
                      title="Sync customers & contacts from MYOB"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-brand-600 hover:bg-brand-50 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${syncingCustomers ? 'animate-spin' : ''}`} />
                      {syncingCustomers ? 'Syncing…' : 'Sync'}
                    </button>
                  </div>
                  <div className="relative">
                    {customerLockedToHeader ? (
                      // Locked to the header customer — read-only, no clear/search.
                      <div className="flex items-center justify-between rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-sm">
                        <span className="font-medium text-steel-900">
                          {selectedCustomer
                            ? (selectedCustomer.businessAccount ? `${selectedCustomer.businessAccount} - ${selectedCustomer.customerName}` : selectedCustomer.customerName)
                            : (headerCustomer!.businessAccount ? `${headerCustomer!.businessAccount} - ${headerCustomer!.name}` : headerCustomer!.name)}
                        </span>
                        <span className="ml-2 whitespace-nowrap text-[11px] font-medium text-steel-400">From header</span>
                      </div>
                    ) : selectedCustomer ? (
                      <div className="flex items-center justify-between rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-sm">
                        <span className="font-medium text-steel-900">
                          {selectedCustomer.businessAccount ? `${selectedCustomer.businessAccount} - ${selectedCustomer.customerName}` : selectedCustomer.customerName}
                        </span>
                        <button
                          type="button"
                          onClick={handleClearCustomer}
                          className="ml-2 rounded p-0.5 text-steel-400 hover:bg-steel-100 hover:text-steel-600"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
                        <input
                          type="text"
                          placeholder="Search by customer name or contact name..."
                          value={customerSearch}
                          onChange={(e) => {
                            setCustomerSearch(e.target.value);
                            setShowCustomerDropdown(true);
                          }}
                          onFocus={() => setShowCustomerDropdown(true)}
                          className="w-full rounded-lg border border-steel-200 bg-white py-2 pl-9 pr-8 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                        />
                        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
                      </div>
                    )}

                    {showCustomerDropdown && !selectedCustomer && !customerLockedToHeader && (
                      <div className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-steel-200 bg-white shadow-lg">
                        {importedCustomers.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-steel-500">No customers found</div>
                        ) : (
                          importedCustomers.map((customer) => (
                            <button
                              key={customer._id}
                              type="button"
                              onClick={() => handleSelectCustomer(customer)}
                              className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-brand-50 transition-colors"
                            >
                              {customer.businessAccount && (
                                <span className="font-mono text-xs text-brand-600 mr-2 flex-shrink-0">{customer.businessAccount}</span>
                              )}
                              <span className="font-medium text-steel-900">{customer.customerName}</span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Contact Dropdown */}
              {/* Always rendered for signed-in staff (a fixed field, like Customer)
                  so it's visible before a customer is picked — it just shows a
                  disabled "Select a customer first" state until one is. Once a
                  customer is selected it becomes an active dropdown with its own
                  empty state (search + "Create & add to MYOB"), so a customer
                  whose contacts aren't cached yet (e.g. CASH SALE) can be searched. */}
              {isAuthenticated && (
                <div ref={contactDropdownRef}>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-steel-700">Contact <span className="text-red-500">*</span></label>
                    {canEditContacts && selectedCustomer && (
                      <button
                        type="button"
                        title="Add new contact"
                        onClick={() => {
                          setContactModal({ firstName: '', lastName: '', email: '', phone: '' });
                          setShowContactModal(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-md p-1 text-brand-600 hover:bg-brand-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="text-[11px] font-semibold">Add</span>
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    {selectedContact ? (
                      <div className="flex items-center justify-between rounded-lg border border-brand-300 bg-brand-50 px-3 py-2 text-sm">
                        <span className="font-medium text-steel-900">
                          {selectedContact.name}{selectedContact.phone && selectedContact.phone !== selectedContact.name ? ` ${selectedContact.phone}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={handleClearContact}
                          className="ml-2 rounded p-0.5 text-steel-400 hover:bg-steel-100 hover:text-steel-600"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : !selectedCustomer ? (
                      <button
                        type="button"
                        disabled
                        className="flex w-full cursor-not-allowed items-center justify-between rounded-lg border border-steel-200 bg-steel-50 px-3 py-2 text-sm text-steel-400"
                      >
                        <span>Select a customer first</span>
                        <ChevronDown className="h-4 w-4 text-steel-300" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowContactDropdown(!showContactDropdown)}
                        className="flex w-full items-center justify-between rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm text-steel-500 hover:border-steel-300"
                      >
                        <span>Select a contact...</span>
                        <ChevronDown className="h-4 w-4 text-steel-400" />
                      </button>
                    )}

                    {showContactDropdown && !selectedContact && selectedCustomer && (
                      <div className="absolute z-20 mt-1 w-full rounded-lg border border-steel-200 bg-white shadow-lg">
                        {!showNewContactForm && (
                          <div className="border-b border-steel-100 p-2">
                            <input
                              type="text"
                              autoFocus
                              value={contactSearch}
                              onChange={(e) => setContactSearch(e.target.value)}
                              placeholder="Search contact by name or phone..."
                              className="w-full rounded-md border border-steel-200 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/30"
                            />
                          </div>
                        )}
                        {showNewContactForm ? (
                          <div className="p-3 space-y-2">
                            <div className="text-xs font-semibold text-steel-700">New Contact</div>
                            <input
                              type="text"
                              autoFocus
                              value={newContact.name}
                              onChange={(e) => setNewContact({ ...newContact, name: e.target.value })}
                              placeholder="Name *"
                              className="w-full rounded-md border border-steel-200 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/30"
                            />
                            <input
                              type="email"
                              value={newContact.email}
                              onChange={(e) => setNewContact({ ...newContact, email: e.target.value })}
                              placeholder="Email"
                              className="w-full rounded-md border border-steel-200 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/30"
                            />
                            <input
                              type="tel"
                              value={newContact.phone}
                              onChange={(e) => setNewContact({ ...newContact, phone: e.target.value.replace(/[^0-9]/g, '').slice(0, 15) })}
                              placeholder="Cell number"
                              className="w-full rounded-md border border-steel-200 px-2 py-1.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500/30"
                            />
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                disabled={savingContact || !newContact.name.trim() || !selectedCustomer}
                                onClick={async () => {
                                  if (!selectedCustomer) return;
                                  setSavingContact(true);
                                  try {
                                    const { data } = await api.post(`/imported-customers/${selectedCustomer._id}/contacts`, {
                                      name: newContact.name.trim(),
                                      email: newContact.email.trim(),
                                      phone: newContact.phone.trim(),
                                    });
                                    const created = { ...data.data, _localOnly: true };
                                    setContacts((prev) => [...prev, created]);
                                    handleSelectContact(created);
                                    setNewContact({ name: '', email: '', phone: '' });
                                    setShowNewContactForm(false);
                                    setContactSearch('');
                                    toast.success('Contact created');
                                  } catch (err: any) {
                                    toast.error(err?.response?.data?.message || 'Failed to create contact');
                                  } finally {
                                    setSavingContact(false);
                                  }
                                }}
                                className="flex-1 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
                              >
                                {savingContact ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                onClick={() => { setShowNewContactForm(false); setNewContact({ name: '', email: '', phone: '' }); }}
                                className="flex-1 rounded-md border border-steel-200 px-3 py-1.5 text-xs font-semibold text-steel-700 hover:bg-steel-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                        <div className="max-h-48 overflow-y-auto">
                          {(() => {
                            const q = contactSearch.trim().toLowerCase();
                            // Server already searches name/phone/email and caps
                            // the result; this re-filter just keeps the list
                            // responsive during the debounce before the refetch.
                            const filtered = q
                              ? contacts.filter(
                                  (c) =>
                                    c.name?.toLowerCase().includes(q) ||
                                    c.phone?.toLowerCase().includes(q) ||
                                    c.email?.toLowerCase().includes(q)
                                )
                              : contacts;
                            // While the list is loading and nothing's shown yet,
                            // show a spinner instead of "No contact found" — the
                            // live-MYOB path can take a couple of seconds. Once
                            // contacts exist we keep showing them (even mid-refetch)
                            // so typing doesn't flash the loader over results.
                            if (loadingContacts && contacts.length === 0) {
                              return (
                                <div className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-steel-500">
                                  <RefreshCw className="h-4 w-4 animate-spin" />
                                  Loading contacts…
                                </div>
                              );
                            }
                            if (filtered.length === 0) {
                              return (
                                <div className="px-3 py-3 text-sm">
                                  <div className="text-steel-500 mb-2">No contact found{q ? ` for "${contactSearch}"` : ''}.</div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowNewContactForm(true);
                                      setNewContact({ name: contactSearch, email: user?.email || '', phone: address.phone || '' });
                                    }}
                                    className="w-full rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                                  >
                                    Create &amp; add to MYOB
                                  </button>
                                </div>
                              );
                            }
                            return filtered.map((contact) => (
                              <button
                                key={contact._id}
                                type="button"
                                onClick={() => { handleSelectContact(contact); setContactSearch(''); }}
                                className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-brand-50 transition-colors"
                              >
                                <span className="font-medium text-steel-900">
                                  {contact.name}{contact.phone && contact.phone !== contact.name ? ` ${contact.phone}` : ''}
                                </span>
                              </button>
                            ));
                          })()}
                        </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {deliveryMethod !== 'delivery' && (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="w-48">
                    <label className="block text-xs font-semibold text-steel-700 mb-1">PO Number <span className="text-red-500">*</span></label>
                    <input
                      type="text"
                      value={poNumber}
                      onChange={(e) => setPoNumber(e.target.value)}
                      placeholder="PO Number"
                      className={`h-10 w-full rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 ${poNumberError ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : 'border-steel-200 focus:border-brand-500 focus:ring-brand-500/20'}`}
                    />
                    {poNumberChecking && !poNumberError && (
                      <p className="mt-1 text-[11px] text-steel-400">Checking…</p>
                    )}
                    {poNumberError && (
                      <p className="mt-1 text-[11px] font-medium text-red-600">{poNumberError}</p>
                    )}
                  </div>
                  <label className="inline-flex items-center gap-1.5 pb-2 text-xs font-semibold text-steel-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isQuote}
                      onChange={(e) => setIsQuote(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-steel-300 text-brand-600 focus:ring-brand-500"
                    />
                    Quote
                  </label>
                </div>
              )}

              {deliveryMethod === 'delivery' && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-steel-700">PO Number <span className="text-red-500">*</span></label>
                        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-steel-700 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isQuote}
                            onChange={(e) => setIsQuote(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-steel-300 text-brand-600 focus:ring-brand-500"
                          />
                          Quote
                        </label>
                      </div>
                      <input
                        type="text"
                        value={poNumber}
                        onChange={(e) => setPoNumber(e.target.value)}
                        placeholder="PO Number"
                        className={`h-10 w-full rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 ${poNumberError ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : 'border-steel-200 focus:border-brand-500 focus:ring-brand-500/20'}`}
                      />
                      {poNumberChecking && !poNumberError && (
                        <p className="mt-1 text-[11px] text-steel-400">Checking…</p>
                      )}
                      {poNumberError && (
                        <p className="mt-1 text-[11px] font-medium text-red-600">{poNumberError}</p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">Preferred Delivery Date <span className="text-red-500">*</span></label>
                      <DatePicker
                        selected={scheduledDate ? new Date(scheduledDate + 'T00:00:00') : null}
                        onChange={(date: Date | null) => {
                          if (date) {
                            const yyyy = date.getFullYear();
                            const mm = String(date.getMonth() + 1).padStart(2, '0');
                            const dd = String(date.getDate()).padStart(2, '0');
                            setScheduledDate(`${yyyy}-${mm}-${dd}`);
                          } else {
                            setScheduledDate('');
                          }
                        }}
                        filterDate={(date: Date) => { const day = date.getDay(); return day !== 0 && day !== 6; }}
                        minDate={new Date()}
                        dateFormat="dd-MM-yyyy"
                        placeholderText="dd-mm-yyyy"
                        isClearable
                        wrapperClassName="w-full block"
                        className={`h-10 w-full rounded-lg border px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${!scheduledDate ? 'border-red-300 bg-red-50' : 'border-steel-200'}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">Delivery Time</label>
                      <select
                        value={deliveryTime}
                        onChange={(e) => setDeliveryTime(e.target.value)}
                        className="h-10 w-full rounded-lg border border-steel-200 bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                      >
                        <option value="">Select time</option>
                        {(() => {
                          const slots: { value: string; label: string }[] = [];
                          for (let h = 0; h < 24; h++) {
                            for (const m of [0, 30]) {
                              const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                              const period = h < 12 ? 'AM' : 'PM';
                              const h12 = h % 12 === 0 ? 12 : h % 12;
                              const label = `${h12}:${String(m).padStart(2, '0')}${period}`;
                              slots.push({ value, label });
                            }
                          }
                          return slots.map((s) => <option key={s.value} value={s.value}>{s.label}</option>);
                        })()}
                      </select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">Unit / Lot <span className="text-red-500">*</span></label>
                      <input type="text" value={address.unit} onChange={(e) => setAddress({ ...address, unit: e.target.value })} placeholder="Unit, lot, suite" className="h-10 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">Street Address <span className="text-red-500">*</span></label>
                      <input type="text" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} placeholder="Street address" className="h-10 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
                    </div>
                  </div>
                  <div className={`grid gap-2 ${showBranchSelect ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">City *</label>
                      <input type="text" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} placeholder="City" className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">State <span className="text-red-500">*</span></label>
                      <select
                        value={address.state}
                        onChange={(e) => {
                          const newState = e.target.value;
                          const newPostcode = STATE_DEFAULT_POSTCODES[newState] || '';
                          setAddress({ ...address, state: newState, postcode: newPostcode });
                        }}
                        className="w-full rounded-lg border border-steel-200 px-2 py-2 text-sm focus:border-brand-500 focus:outline-none"
                      >
                        <option>VIC</option><option>NSW</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-steel-700 mb-1">Postcode *</label>
                      <input type="text" value={address.postcode} onChange={(e) => setAddress({ ...address, postcode: e.target.value.replace(/[^0-9]/g, '').slice(0, 4) })} placeholder="3000" maxLength={4} className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
                    </div>
                    {showBranchSelect && (
                      <div>
                        <label className="block text-xs font-semibold text-steel-700 mb-1">Branch <span className="text-red-500">*</span></label>
                        <select
                          value={branch}
                          onChange={(e) => setBranch(e.target.value)}
                          className={`w-full rounded-lg border bg-white px-2 py-2 text-sm focus:outline-none focus:ring-2 ${!branch ? 'border-red-300 bg-red-50 focus:border-red-500 focus:ring-red-500/20' : 'border-steel-200 focus:border-brand-500 focus:ring-brand-500/20'}`}
                        >
                          <option value="">Select</option>
                          {BRANCH_DROPDOWN_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </>
              )}

              {deliveryMethod === 'pickup' && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-steel-700 mb-2">Select Pickup Branch *</label>
                  {BRANCHES.map((branch) => (
                    <label
                      key={branch.id}
                      className={`flex items-start gap-3 p-3 rounded-lg border-2 cursor-pointer transition-all ${selectedBranch === branch.id
                        ? 'border-brand-600 bg-brand-50'
                        : 'border-steel-200 hover:border-steel-300'
                        }`}
                    >
                      <input
                        type="radio"
                        name="branch"
                        value={branch.id}
                        checked={selectedBranch === branch.id}
                        onChange={() => setSelectedBranch(branch.id)}
                        className="mt-0.5 accent-brand-600"
                      />
                      <div>
                        <div className="text-sm font-bold text-steel-900">{branch.name}</div>
                        <div className="text-xs text-steel-500 mt-0.5">{branch.address}</div>
                        {branch.phone && (
                          <div className="text-xs text-brand-600 mt-0.5">{branch.phone}</div>
                        )}
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {deliveryMethod === 'pickup' && (
              <div>
                <label className="block text-xs font-semibold text-steel-700 mb-1">
                  Preferred Pickup Date <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <DatePicker
                    selected={scheduledDate ? new Date(scheduledDate + 'T00:00:00') : null}
                    onChange={(date: Date | null) => {
                      if (date) {
                        const yyyy = date.getFullYear();
                        const mm = String(date.getMonth() + 1).padStart(2, '0');
                        const dd = String(date.getDate()).padStart(2, '0');
                        setScheduledDate(`${yyyy}-${mm}-${dd}`);
                      } else {
                        setScheduledDate('');
                      }
                    }}
                    filterDate={(date: Date) => {
                      const day = date.getDay();
                      return day !== 0 && day !== 6;
                    }}
                    minDate={new Date()}
                    dateFormat="dd-MM-yyyy"
                    placeholderText="dd-mm-yyyy"
                    showIcon
                    toggleCalendarOnIconClick
                    isClearable
                    wrapperClassName="w-full"
                    className={`w-full rounded-lg border px-3 py-3 text-base focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 ${!scheduledDate ? 'border-red-300 bg-red-50' : 'border-steel-200'}`}
                  />
                </div>
              </div>
              )}

              {deliveryMethod === 'pickup' && (
              <div>
                <label className="block text-xs font-semibold text-steel-700 mb-1">Pickup Time</label>
                <select
                  value={deliveryTime}
                  onChange={(e) => setDeliveryTime(e.target.value)}
                  className="w-full rounded-lg border border-steel-200 bg-white px-3 py-2.5 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                >
                  <option value="">Select time</option>
                  {(() => {
                    const slots: { value: string; label: string }[] = [];
                    for (let h = 0; h < 24; h++) {
                      for (const m of [0, 30]) {
                        const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                        const period = h < 12 ? 'AM' : 'PM';
                        const h12 = h % 12 === 0 ? 12 : h % 12;
                        const label = `${h12}:${String(m).padStart(2, '0')} ${period}`;
                        slots.push({ value, label });
                      }
                    }
                    return slots.map((s) => <option key={s.value} value={s.value}>{s.label}</option>);
                  })()}
                </select>
              </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-steel-700 mb-1">Comment / Notes</label>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Any special instructions..."
                  rows={3}
                  className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 resize-none"
                />
              </div>
            </div>
          </div>

          {/* Order Summary */}
          <div className="lg:col-span-1">
            <div className="sticky top-28 space-y-4">
              <div className="rounded-xl bg-white p-5 border border-steel-100 shadow-sm">
                <h2 className="text-base font-bold text-steel-900">Order Summary</h2>
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex justify-between text-steel-600">
                    <span>Subtotal ({items.length} items)</span>
                    <span className="font-medium">{formatCurrency(subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-steel-600">
                    <span>GST (10%)</span>
                    <span className="font-medium">{formatCurrency(gst)}</span>
                  </div>
                  <div className="flex justify-between text-steel-600">
                    <span>Shipping</span>
                    <span className="text-steel-400 italic">{deliveryMethod === 'pickup' ? 'Free (Pickup)' : 'Calculated'}</span>
                  </div>
                  <div className="border-t border-steel-100 pt-3 mt-1">
                    <div className="flex justify-between text-lg font-bold text-steel-900">
                      <span>Total</span>
                      <span>{formatCurrency(total)}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-steel-400 text-right">Inc. GST</p>
                  </div>
                </div>

                <Button
                  className="mt-5 w-full btn-shine"
                  size="lg"
                  onClick={() => { if (validateOrder()) handlePlaceOrder(); }}
                  isLoading={isPlacingOrder}
                  disabled={isPlacingOrder}
                >
                  {isQuote ? 'Create Quote' : 'Place Order'}
                </Button>

                <Link
                  href="/products"
                  className="mt-3 flex items-center justify-center gap-1 text-sm text-brand-600 hover:text-brand-700 font-medium transition-colors"
                >
                  Continue Shopping
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="rounded-xl bg-white p-4 border border-steel-100 space-y-3">
                <div className="flex items-center gap-3 text-sm">
                  <ShieldCheck className="h-5 w-5 text-green-600 flex-shrink-0" />
                  <span className="text-steel-600">Secure SSL encrypted checkout</span>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <Truck className="h-5 w-5 text-brand-600 flex-shrink-0" />
                  <span className="text-steel-600">Australia-wide delivery</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showContactModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !savingContactModal && setShowContactModal(false)}>
          <div className="w-full max-w-md rounded-xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-steel-100 px-5 py-3">
              <h3 className="text-sm font-semibold text-steel-900">Add Contact{selectedCustomer ? ` — ${selectedCustomer.customerName}` : ''}</h3>
              <button
                type="button"
                onClick={() => !savingContactModal && setShowContactModal(false)}
                className="rounded p-1 text-steel-400 hover:bg-steel-100 hover:text-steel-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-steel-700 mb-1">First Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    autoFocus
                    value={contactModal.firstName}
                    onChange={(e) => setContactModal({ ...contactModal, firstName: e.target.value })}
                    placeholder="First name"
                    className="h-9 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-steel-700 mb-1">Last Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={contactModal.lastName}
                    onChange={(e) => setContactModal({ ...contactModal, lastName: e.target.value })}
                    placeholder="Last name"
                    className="h-9 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-steel-700 mb-1">Email</label>
                <input
                  type="email"
                  value={contactModal.email}
                  onChange={(e) => setContactModal({ ...contactModal, email: e.target.value })}
                  placeholder="name@example.com"
                  className="h-9 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-steel-700 mb-1">Phone (Cell)</label>
                <input
                  type="tel"
                  value={contactModal.phone}
                  onChange={(e) => setContactModal({ ...contactModal, phone: e.target.value.replace(/[^0-9+\s-]/g, '').slice(0, 20) })}
                  placeholder="Cell number"
                  className="h-9 w-full rounded-lg border border-steel-200 px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </div>
              <p className="text-[11px] text-steel-500">This contact will also be created in MYOB under the selected customer.</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-steel-100 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowContactModal(false)}
                disabled={savingContactModal}
                className="rounded-md border border-steel-200 px-3 py-1.5 text-xs font-semibold text-steel-700 hover:bg-steel-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  savingContactModal ||
                  !selectedCustomer ||
                  !contactModal.firstName.trim() ||
                  !contactModal.lastName.trim()
                }
                onClick={async () => {
                  if (!selectedCustomer) return;
                  setSavingContactModal(true);
                  try {
                    const { data } = await api.post(`/imported-customers/${selectedCustomer._id}/contacts`, {
                      firstName: contactModal.firstName.trim(),
                      lastName: contactModal.lastName.trim(),
                      email: contactModal.email.trim(),
                      phone: contactModal.phone.trim(),
                    });
                    const created = { ...data.data, _localOnly: true };
                    setContacts((prev) => [...prev, created]);
                    handleSelectContact(created);
                    setShowContactModal(false);
                    toast.success('Contact created');
                  } catch (err: any) {
                    toast.error(err?.response?.data?.message || 'Failed to create contact');
                  } finally {
                    setSavingContactModal(false);
                  }
                }}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {savingContactModal ? 'Saving...' : 'Save & Add to MYOB'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
