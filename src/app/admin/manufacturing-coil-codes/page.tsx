'use client';

import React, { useEffect, useRef, useState } from 'react';
import api from '@/lib/axios';
import Button from '@/components/ui/Button';
import Badge from '@/components/ui/Badge';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import { Upload, Trash2, FileSpreadsheet, ArrowLeft, Eye } from 'lucide-react';

type CoilCode = {
  _id: string;
  profile: 'rtr' | 'valley';
  material: string;
  colour: string;
  code: string;
  inventoryId?: string;
  description?: string;
  itemClass?: string;
  coilType?: string;
  price?: number | null;
};

type ImportRecord = {
  _id: string;
  filename: string;
  size: number;
  profiles: string[];
  totalRows: number;
  inserted: number;
  updated: number;
  uploadedByName?: string;
  createdAt: string;
};

export default function ManufacturingCoilCodesPage() {
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [rows, setRows] = useState<CoilCode[]>([]);
  const [loadingImports, setLoadingImports] = useState(true);
  const [loadingCodes, setLoadingCodes] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [view, setView] = useState<'list' | 'codes'>('list');
  const [viewingProfile, setViewingProfile] = useState<'all' | 'rtr' | 'valley'>('all');
  const fileRef = useRef<HTMLInputElement>(null);

  const fetchImports = async () => {
    setLoadingImports(true);
    try {
      const { data } = await api.get('/admin/manufacturing-coil-codes/imports');
      setImports(data.data || []);
    } catch {
      toast.error('Failed to load imports');
    } finally {
      setLoadingImports(false);
    }
  };

  const fetchCodes = async (profile: 'all' | 'rtr' | 'valley' = 'all') => {
    setLoadingCodes(true);
    try {
      const { data } = await api.get('/admin/manufacturing-coil-codes', {
        params: profile !== 'all' ? { profile } : {},
      });
      setRows(data.data || []);
    } catch {
      toast.error('Failed to load codes');
    } finally {
      setLoadingCodes(false);
    }
  };

  useEffect(() => { fetchImports(); }, []);

  const handleUpload = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    setUploading(true);
    try {
      const { data } = await api.post('/admin/manufacturing-coil-codes/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const { inserted = 0, updated = 0, total = 0 } = data.data || {};
      toast.success(`Imported ${total} rows (${inserted} new, ${updated} updated)`);
      fetchImports();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleDeleteImport = async (id: string) => {
    if (!confirm('Delete this import? Coil codes and the matching manufacturing product will also be removed if no other import references this profile.')) return;
    try {
      const { data } = await api.delete(`/admin/manufacturing-coil-codes/imports/${id}`);
      const removed = data?.data?.productsRemoved || 0;
      toast.success(`Import deleted${removed ? ` (${removed} product${removed > 1 ? 's' : ''} removed)` : ''}`);
      fetchImports();
    } catch {
      toast.error('Failed to delete');
    }
  };

  const viewCodes = (profile: 'all' | 'rtr' | 'valley') => {
    setViewingProfile(profile);
    setView('codes');
    fetchCodes(profile);
  };

  const formatSize = (b: number) => {
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / 1024 / 1024).toFixed(2)} MB`;
  };

  const formatDate = (d: string) => {
    const dt = new Date(d);
    return dt.toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
  };

  if (view === 'codes') {
    return (
      <div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => setView('list')} className="rounded-lg p-2 text-steel-600 hover:bg-steel-100">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <h1 className="text-2xl font-bold text-steel-900">Coil Codes — {viewingProfile.toUpperCase()}</h1>
              <p className="text-sm text-steel-500">{rows.length} codes</p>
            </div>
          </div>
        </div>

        <div className="mt-6 rounded-xl bg-white border border-steel-100 overflow-hidden">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-brand-600 text-white text-left text-xs font-bold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 border border-brand-500">Profile</th>
                <th className="px-4 py-3 border border-brand-500">Material</th>
                <th className="px-4 py-3 border border-brand-500">Inventory ID</th>
                <th className="px-4 py-3 border border-brand-500">Colour</th>
                <th className="px-4 py-3 border border-brand-500">Description</th>
                <th className="px-4 py-3 border border-brand-500">Item Class</th>
                <th className="px-4 py-3 border border-brand-500">Coil Type</th>
                <th className="px-4 py-3 border border-brand-500">Price</th>
              </tr>
            </thead>
            <tbody>
              {loadingCodes ? (
                <tr><td colSpan={8} className="px-4 py-12 text-center"><LogoLoader size="sm" text="Loading..." /></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-12 text-center text-steel-500">No codes</td></tr>
              ) : (() => {
                const elements: React.ReactNode[] = [];
                let i = 0;
                while (i < rows.length) {
                  const profile = rows[i].profile;
                  const profileRows = [];
                  while (i < rows.length && rows[i].profile === profile) { profileRows.push(rows[i]); i++; }
                  let p = 0;
                  let firstOfProfile = true;
                  while (p < profileRows.length) {
                    const material = profileRows[p].material;
                    const matRows = [];
                    while (p < profileRows.length && profileRows[p].material === material) { matRows.push(profileRows[p]); p++; }
                    matRows.forEach((r, idx) => {
                      const firstOfMat = idx === 0;
                      const isFirstOfProfile = firstOfProfile && firstOfMat;
                      elements.push(
                        <tr key={r._id} className="hover:bg-steel-50/50">
                          {isFirstOfProfile && (
                            <td rowSpan={profileRows.length} className="px-4 py-3 border border-steel-200 align-top text-center font-semibold">
                              <Badge variant={r.profile === 'rtr' ? 'info' : 'success'}>{r.profile.toUpperCase()}</Badge>
                            </td>
                          )}
                          {firstOfMat && (
                            <td rowSpan={matRows.length} className="px-4 py-3 border border-steel-200 align-top font-medium text-steel-800 uppercase">{r.material}</td>
                          )}
                          {firstOfMat && (
                            <td rowSpan={matRows.length} className="px-4 py-3 border border-steel-200 align-top font-mono text-xs text-steel-900">{r.inventoryId || '—'}</td>
                          )}
                          <td className="px-4 py-3 border border-steel-200 text-steel-700 uppercase text-xs">{r.colour}</td>
                          <td className="px-4 py-3 border border-steel-200 text-steel-500 text-xs">{r.description || '—'}</td>
                          <td className="px-4 py-3 border border-steel-200 font-mono text-xs text-steel-900">{r.itemClass || '—'}</td>
                          <td className="px-4 py-3 border border-steel-200 font-mono text-xs text-brand-700 font-semibold">{r.coilType || r.code}</td>
                          <td className="px-4 py-3 border border-steel-200 text-xs font-semibold text-steel-900 whitespace-nowrap">
                            {typeof r.price === 'number' && !isNaN(r.price)
                              ? `$${r.price.toFixed(2)}`
                              : <span className="text-steel-400 font-normal italic">Price on request</span>}
                          </td>
                        </tr>
                      );
                    });
                    firstOfProfile = false;
                  }
                }
                return elements;
              })()}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">Manufacturing Coil Codes</h1>
          <p className="text-sm text-steel-500">Upload Excel with Valley / RTR coil codes. Click a row to view the imported data.</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); }}
          />
          <Button size="sm" onClick={() => fileRef.current?.click()} isLoading={uploading} leftIcon={<Upload className="h-4 w-4" />}>
            Upload Excel
          </Button>
        </div>
      </div>

      <div className="mt-6 rounded-xl bg-white border border-steel-100 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-steel-50 text-left text-xs font-medium text-steel-500 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3">File</th>
              <th className="px-4 py-3">Profile(s)</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Rows</th>
              <th className="px-4 py-3">Uploaded By</th>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-steel-50">
            {loadingImports ? (
              <tr><td colSpan={7} className="px-4 py-12 text-center"><LogoLoader size="sm" text="Loading..." /></td></tr>
            ) : imports.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-12 text-center text-steel-500">
                <FileSpreadsheet className="mx-auto mb-2 h-8 w-8 text-steel-300" />
                No uploads yet. Click "Upload Excel" to start.
              </td></tr>
            ) : imports.map((imp) => (
              <tr key={imp._id} className="hover:bg-steel-50/50 group">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-green-600 flex-shrink-0" />
                    <div>
                      <div className="font-medium text-steel-900">{imp.filename}</div>
                      <div className="text-xs text-steel-400">{formatSize(imp.size)}</div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-1 flex-wrap">
                    {imp.profiles.map((p) => (
                      <Badge key={p} variant={p === 'rtr' ? 'info' : 'success'}>{p.toUpperCase()}</Badge>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <Badge variant="success">Completed</Badge>
                </td>
                <td className="px-4 py-3 text-steel-700">
                  <span className="font-semibold">{imp.totalRows}</span>
                  <span className="text-xs text-steel-400 ml-2">{imp.inserted} new · {imp.updated} updated</span>
                </td>
                <td className="px-4 py-3 text-steel-600 text-xs">{imp.uploadedByName || '—'}</td>
                <td className="px-4 py-3 text-steel-500 text-xs">{formatDate(imp.createdAt)}</td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => viewCodes(imp.profiles[0] as any || 'all')}
                      className="rounded p-1.5 text-steel-400 hover:bg-brand-50 hover:text-brand-600"
                      title="View imported codes"
                    >
                      <Eye className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteImport(imp._id)}
                      className="rounded p-1.5 text-steel-400 hover:bg-red-50 hover:text-red-500"
                      title="Delete import record"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
