'use client';

import React, { useEffect, useState, useRef } from 'react';
import api from '@/lib/axios';
import Button from '@/components/ui/Button';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import {
  Upload, FileSpreadsheet, Plus, Trash2, ChevronDown, ChevronRight,
  Search, Users, UserPlus, X, Loader2,
} from 'lucide-react';

interface Customer {
  _id: string;
  customerName: string;
  businessAccount: string;
}

interface Contact {
  _id: string;
  name: string;
  phone: string;
}

export default function AdminCustomerContactsPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCustomer, setExpandedCustomer] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Record<string, Contact[]>>({});
  const [loadingContacts, setLoadingContacts] = useState<string | null>(null);

  // Add customer form
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newBusinessAccount, setNewBusinessAccount] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);

  // Add contact form
  const [addingContactFor, setAddingContactFor] = useState<string | null>(null);
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  // Excel upload
  const [uploading, setUploading] = useState(false);
  const [uploadingContacts, setUploadingContacts] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const contactFileInputRef = useRef<HTMLInputElement>(null);

  const fetchCustomers = async (search?: string) => {
    setLoading(true);
    try {
      const url = search
        ? `/admin/imported-customers?search=${encodeURIComponent(search)}`
        : '/admin/imported-customers';
      const { data } = await api.get(url);
      setCustomers(data.data || []);
    } catch {
      toast.error('Failed to load customers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchCustomers(); }, []);

  // Debounced search
  useEffect(() => {
    const timeout = setTimeout(() => fetchCustomers(searchQuery), 300);
    return () => clearTimeout(timeout);
  }, [searchQuery]);

  const fetchContacts = async (customerId: string) => {
    setLoadingContacts(customerId);
    try {
      const { data } = await api.get(`/admin/imported-customers/${customerId}/contacts`);
      setContacts((prev) => ({ ...prev, [customerId]: data.data || [] }));
    } catch {
      toast.error('Failed to load contacts');
    } finally {
      setLoadingContacts(null);
    }
  };

  const toggleCustomer = (customerId: string) => {
    if (expandedCustomer === customerId) {
      setExpandedCustomer(null);
    } else {
      setExpandedCustomer(customerId);
      if (!contacts[customerId]) {
        fetchContacts(customerId);
      }
    }
  };

  // Add customer manually
  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomerName.trim()) return;
    setAddingCustomer(true);
    try {
      await api.post('/admin/imported-customers', {
        customerName: newCustomerName.trim(),
        businessAccount: newBusinessAccount.trim(),
      });
      toast.success('Customer added');
      setNewCustomerName('');
      setNewBusinessAccount('');
      setShowAddCustomer(false);
      fetchCustomers(searchQuery);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to add customer');
    } finally {
      setAddingCustomer(false);
    }
  };

  // Delete customer
  const handleDeleteCustomer = async (customerId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Delete this customer and all their contacts?')) return;
    try {
      await api.delete(`/admin/imported-customers/${customerId}`);
      toast.success('Customer deleted');
      fetchCustomers(searchQuery);
    } catch {
      toast.error('Failed to delete customer');
    }
  };

  // Add contact manually
  const handleAddContact = async (e: React.FormEvent, customerId: string) => {
    e.preventDefault();
    if (!newContactName.trim()) return;
    setSavingContact(true);
    try {
      await api.post(`/admin/imported-customers/${customerId}/contacts`, {
        name: newContactName.trim(),
        phone: newContactPhone.trim(),
      });
      toast.success('Contact added');
      setNewContactName('');
      setNewContactPhone('');
      setAddingContactFor(null);
      fetchContacts(customerId);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to add contact');
    } finally {
      setSavingContact(false);
    }
  };

  // Delete contact
  const handleDeleteContact = async (contactId: string, customerId: string) => {
    try {
      await api.delete(`/admin/imported-customers/contacts/${contactId}`);
      toast.success('Contact deleted');
      fetchContacts(customerId);
    } catch {
      toast.error('Failed to delete contact');
    }
  };

  // Excel upload
  const handleFileUpload = async (file: File) => {
    if (!file) return;
    const allowedTypes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ];
    if (!allowedTypes.includes(file.type)) {
      toast.error('Only Excel files (.xlsx, .xls) are allowed');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data } = await api.post('/admin/imported-customers/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300000,
      });
      const msg = data.data;
      toast.success(`Import done: ${msg?.customersCreated || 0} customers, ${msg?.contactsCreated || 0} contacts`);
      fetchCustomers(searchQuery);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Import failed');
    } finally {
      setUploading(false);
    }
  };

  // Contact Excel upload
  const handleContactFileUpload = async (file: File) => {
    if (!file) return;
    const allowedTypes = [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ];
    if (!allowedTypes.includes(file.type)) {
      toast.error('Only Excel files (.xlsx, .xls) are allowed');
      return;
    }

    setUploadingContacts(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data } = await api.post('/admin/imported-customers/upload-contacts', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300000,
      });
      const msg = data.data;
      toast.success(`Import done: ${msg?.contactsCreated || 0} contacts created, ${msg?.contactsSkipped || 0} skipped`);
      // Refresh contacts for expanded customer
      if (expandedCustomer) fetchContacts(expandedCustomer);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Contact import failed');
    } finally {
      setUploadingContacts(false);
    }
  };

  // Delete all
  const handleDeleteAll = async () => {
    if (!confirm('Delete ALL customers and contacts? This cannot be undone.')) return;
    try {
      await api.delete('/admin/imported-customers/all');
      toast.success('All customers and contacts deleted');
      setCustomers([]);
      setContacts({});
    } catch {
      toast.error('Failed to delete');
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">Customer Contacts</h1>
          <p className="text-sm text-steel-500">
            Manage customers and their contacts for order placement
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAddCustomer(!showAddCustomer)}
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Add Customer
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            leftIcon={uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            disabled={uploading}
          >
            {uploading ? 'Uploading...' : 'Upload Excel'}
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFileUpload(file);
              e.target.value = '';
            }}
            className="hidden"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => contactFileInputRef.current?.click()}
            leftIcon={uploadingContacts ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            disabled={uploadingContacts}
          >
            {uploadingContacts ? 'Uploading...' : 'Upload Contacts'}
          </Button>
          <input
            ref={contactFileInputRef}
            type="file"
            accept=".xlsx,.xls"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleContactFileUpload(file);
              e.target.value = '';
            }}
            className="hidden"
          />
          {customers.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleDeleteAll}
              leftIcon={<Trash2 className="h-4 w-4" />}
              className="text-red-600 border-red-200 hover:bg-red-50"
            >
              Delete All
            </Button>
          )}
        </div>
      </div>

      {/* Add customer form */}
      {showAddCustomer && (
        <div className="mt-4 rounded-xl bg-white border border-steel-100 p-4">
          <form onSubmit={handleAddCustomer} className="flex items-end gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-steel-700 mb-1">Customer Name *</label>
              <input
                type="text"
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                placeholder="e.g. Lysaght"
                className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                required
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-medium text-steel-700 mb-1">Business Account</label>
              <input
                type="text"
                value={newBusinessAccount}
                onChange={(e) => setNewBusinessAccount(e.target.value)}
                placeholder="e.g. C0100"
                className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </div>
            <Button type="submit" size="sm" isLoading={addingCustomer}>
              Add
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAddCustomer(false)}>
              Cancel
            </Button>
          </form>
        </div>
      )}

      {/* Search */}
      <div className="mt-4 relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-steel-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search customers..."
          className="w-full rounded-lg border border-steel-200 bg-white py-2.5 pl-9 pr-4 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
        />
      </div>

      {/* Excel format guide */}
      <div className="mt-3 p-3 bg-steel-50 rounded-lg text-xs text-steel-600 space-y-1">
        <p><strong>Upload Excel</strong> (customers): Columns — <code>CUSTOMER NAME</code>, <code>Business Account</code> (optional)</p>
        <p><strong>Upload Contacts</strong> (contacts): Columns — <code>Contact</code> (name + phone, e.g. &quot;Kelly Morcomb- 035240 0200&quot;), <code>CUSTOMER NAME</code> (must match an existing customer)</p>
      </div>

      {/* Customer list */}
      <div className="mt-4 space-y-2">
        {loading ? (
          <div className="py-12 text-center">
            <LogoLoader size="sm" text="Loading customers..." />
          </div>
        ) : customers.length === 0 ? (
          <div className="rounded-xl bg-white border border-steel-100 p-8 text-center">
            <Users className="mx-auto h-12 w-12 text-steel-300" />
            <p className="mt-3 text-sm text-steel-500">No customers yet. Add manually or upload an Excel file.</p>
          </div>
        ) : (
          <>
            <p className="text-xs text-steel-500">{customers.length} customers</p>
            {customers.map((customer) => (
              <div key={customer._id} className="rounded-xl bg-white border border-steel-100 overflow-hidden">
                {/* Customer row */}
                <button
                  type="button"
                  onClick={() => toggleCustomer(customer._id)}
                  className="w-full flex items-center justify-between px-4 py-3 hover:bg-steel-50 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    {expandedCustomer === customer._id ? (
                      <ChevronDown className="h-4 w-4 text-steel-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-steel-400" />
                    )}
                    <div className="text-left">
                      <span className="text-sm font-semibold text-steel-900">{customer.customerName}</span>
                      {customer.businessAccount && (
                        <span className="ml-2 text-xs text-steel-500">({customer.businessAccount})</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => handleDeleteCustomer(customer._id, e)}
                      className="rounded-lg p-1.5 text-steel-400 hover:bg-red-50 hover:text-red-500 transition-colors"
                      title="Delete customer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </button>

                {/* Contacts panel */}
                {expandedCustomer === customer._id && (
                  <div className="border-t border-steel-100 bg-steel-50/50 px-4 py-3">
                    {loadingContacts === customer._id ? (
                      <div className="flex items-center gap-2 text-sm text-steel-500">
                        <Loader2 className="h-4 w-4 animate-spin" /> Loading contacts...
                      </div>
                    ) : (
                      <>
                        {/* Contact list */}
                        {(contacts[customer._id] || []).length > 0 ? (
                          <div className="space-y-1 mb-3">
                            {contacts[customer._id].map((contact) => (
                              <div
                                key={contact._id}
                                className="flex items-center justify-between rounded-lg bg-white px-3 py-2 border border-steel-100"
                              >
                                <div>
                                  <span className="text-sm font-medium text-steel-900">{contact.name}</span>
                                  {contact.phone && (
                                    <span className="ml-2 text-xs text-steel-500">{contact.phone}</span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteContact(contact._id, customer._id)}
                                  className="rounded p-1 text-steel-400 hover:text-red-500 transition-colors"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-steel-500 mb-3">No contacts yet</p>
                        )}

                        {/* Add contact form */}
                        {addingContactFor === customer._id ? (
                          <form
                            onSubmit={(e) => handleAddContact(e, customer._id)}
                            className="flex items-end gap-2"
                          >
                            <div className="flex-1">
                              <input
                                type="text"
                                value={newContactName}
                                onChange={(e) => setNewContactName(e.target.value)}
                                placeholder="Contact name"
                                className="w-full rounded-lg border border-steel-200 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                                required
                                autoFocus
                              />
                            </div>
                            <div className="flex-1">
                              <input
                                type="text"
                                value={newContactPhone}
                                onChange={(e) => setNewContactPhone(e.target.value)}
                                placeholder="Phone (optional)"
                                className="w-full rounded-lg border border-steel-200 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none"
                              />
                            </div>
                            <Button type="submit" size="sm" isLoading={savingContact}>
                              Add
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setAddingContactFor(null);
                                setNewContactName('');
                                setNewContactPhone('');
                              }}
                            >
                              Cancel
                            </Button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAddingContactFor(customer._id)}
                            className="flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700"
                          >
                            <UserPlus className="h-3.5 w-3.5" /> Add Contact
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
