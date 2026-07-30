'use client';

import React, { useEffect, useState } from 'react';
import api from '@/lib/axios';
import toast from 'react-hot-toast';
import LogoLoader from '@/components/ui/LogoLoader';
import { History, ChevronDown, ChevronRight, User } from 'lucide-react';

// One saved version of the Cut Optimizer Factor Table. The newest row is the
// table currently in use; the rest are history. `changes` is the per-cell diff
// against the previous version so the admin sees exactly what was edited.
type FactorChange = { label: string; from: string; to: string };
type FactorVersion = {
  _id: string;
  scopeOrigin: 'branch' | 'franchise' | 'all';
  cols: string[];
  rowLabels: string[];
  data: string[][];
  changedByName: string;
  changedByEmail: string;
  changedByRole: string;
  changeSummary: string;
  changes: FactorChange[];
  createdAt: string;
};

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-AU', {
      day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function FactorTableHistoryPage() {
  const [versions, setVersions] = useState<FactorVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get('/admin/cladding/factor-table/history');
        setVersions(Array.isArray(data.data) ? data.data : []);
      } catch {
        toast.error('Failed to load the factor table history');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const toggle = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }));

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <LogoLoader size="lg" text="Loading history..." />
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <History className="h-6 w-6 text-brand-500" />
        <h1 className="text-2xl font-bold text-steel-900">Factor Table History</h1>
      </div>
      <p className="mt-1 text-sm text-steel-500">
        Every save of the Cut Optimizer Factor Table, newest first — who changed it, when, and exactly what changed.
        The most recent entry is the table currently in use.
      </p>

      {versions.length === 0 ? (
        <div className="mt-8 rounded-xl border border-steel-200 bg-steel-50 p-10 text-center text-sm text-steel-500">
          No changes recorded yet. The first time someone saves the Factor Table in the Cut Optimizer, it appears here.
        </div>
      ) : (
        <div className="mt-6 space-y-3">
          {versions.map((v, idx) => {
            const isCurrent = idx === 0;
            const open = !!expanded[v._id];
            return (
              <div key={v._id} className="rounded-xl border border-steel-200 bg-white shadow-sm overflow-hidden">
                <button
                  onClick={() => toggle(v._id)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-steel-50"
                >
                  <span className="mt-0.5 text-steel-400">
                    {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </span>
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-700">
                    <User className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-steel-900">{v.changedByName || 'Unknown user'}</span>
                      <span className="text-sm text-steel-500">changed the factor table</span>
                      {isCurrent && (
                        <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-medium text-green-700">
                          Current
                        </span>
                      )}
                      <span className="rounded-full bg-steel-100 px-2 py-0.5 text-[11px] font-medium text-steel-600 capitalize">
                        {v.scopeOrigin}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-steel-400">
                      {fmtDate(v.createdAt)}
                      {v.changedByRole ? ` · ${String(v.changedByRole).replace(/_/g, ' ')}` : ''}
                    </div>
                    <div className="mt-1 text-sm text-steel-600">{v.changeSummary || 'Saved'}</div>
                  </div>
                </button>

                {open && (
                  <div className="border-t border-steel-100 px-4 py-3">
                    {v.changes && v.changes.length > 0 ? (
                      <div className="mb-4">
                        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-steel-400">
                          Cell changes
                        </p>
                        <ul className="space-y-1 text-sm">
                          {v.changes.map((c, i) => (
                            <li key={i} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-steel-700">{c.label}:</span>
                              <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-600 line-through">
                                {c.from || '—'}
                              </span>
                              <span className="text-steel-400">→</span>
                              <span className="rounded bg-green-50 px-1.5 py-0.5 text-green-700">
                                {c.to || '—'}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="mb-4 text-sm text-steel-400">No per-cell diff recorded for this version.</p>
                    )}

                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-steel-400">
                      Table at this version
                    </p>
                    <div className="overflow-x-auto">
                      <table className="min-w-full border-collapse text-sm">
                        <thead>
                          <tr>
                            <th className="border border-steel-200 bg-steel-50 px-2 py-1 text-left" />
                            {v.cols.map((c, ci) => (
                              <th key={ci} className="border border-steel-200 bg-steel-50 px-2 py-1 text-left font-semibold text-steel-700">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {v.rowLabels.map((rl, ri) => (
                            <tr key={ri}>
                              <td className="border border-steel-200 bg-steel-50 px-2 py-1 font-medium text-steel-700">
                                {rl}
                              </td>
                              {v.cols.map((_, ci) => (
                                <td key={ci} className="border border-steel-200 px-2 py-1 text-steel-600">
                                  {v.data?.[ri]?.[ci] || ''}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
