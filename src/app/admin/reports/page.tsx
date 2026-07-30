'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import api from '@/lib/axios';
import { formatCurrency } from '@/lib/utils';
import toast from 'react-hot-toast';
import {
  DollarSign,
  ShoppingCart,
  TrendingUp,
  Download,
  RefreshCw,
  Building2,
  AlertTriangle,
} from 'lucide-react';

interface BranchSummary {
  branch: string;
  label: string;
  totalSales: number;
  orderCount: number;
  avgOrderValue: number;
  rows: Array<{
    orderNbr: string;
    orderType: string;
    status: string;
    date: string | null;
    customerId: string;
    customerName: string;
    customerOrderNbr: string;
    description: string;
    orderTotal: number;
  }>;
}

interface SalesReport {
  startDate: string;
  endDate: string;
  generatedAt: string;
  branches: BranchSummary[];
  combined: { totalSales: number; orderCount: number; avgOrderValue: number };
  excludedCount: number;
}

type Preset = 'this-month' | 'last-month' | 'this-year' | 'custom';

// Per-branch accent so each report reads as its own block.
const BRANCH_ACCENT: Record<string, { bar: string; chip: string; ring: string }> = {
  METFOLD: { bar: 'bg-blue-500', chip: 'bg-blue-50 text-blue-600', ring: 'border-blue-100' },
  MARCO: { bar: 'bg-purple-500', chip: 'bg-purple-50 text-purple-600', ring: 'border-purple-100' },
  METCLAD: { bar: 'bg-amber-500', chip: 'bg-amber-50 text-amber-600', ring: 'border-amber-100' },
  OTHER: { bar: 'bg-steel-400', chip: 'bg-steel-100 text-steel-600', ring: 'border-steel-200' },
};

function accentFor(code: string) {
  return BRANCH_ACCENT[code.toUpperCase()] || BRANCH_ACCENT.OTHER;
}

function toInputValue(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function presetRange(preset: Preset): { start: string; end: string } {
  const now = new Date();
  if (preset === 'last-month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { start: toInputValue(start), end: toInputValue(end) };
  }
  if (preset === 'this-year') {
    const start = new Date(now.getFullYear(), 0, 1);
    const end = new Date(now.getFullYear(), 11, 31);
    return { start: toInputValue(start), end: toInputValue(end) };
  }
  // this-month (default)
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return { start: toInputValue(start), end: toInputValue(end) };
}

export default function SalesReportsPage() {
  const [preset, setPreset] = useState<Preset>('this-month');
  const initial = presetRange('this-month');
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(initial.end);
  const [report, setReport] = useState<SalesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ISO range sent to the API (cover the full end day).
  const queryParams = useMemo(
    () => ({
      startDate: new Date(`${startDate}T00:00:00`).toISOString(),
      endDate: new Date(`${endDate}T23:59:59`).toISOString(),
    }),
    [startDate, endDate]
  );

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get('/admin/reports/myob-sales', { params: queryParams });
      setReport(data.data);
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load report from MYOB.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [queryParams]);

  useEffect(() => {
    fetchReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p !== 'custom') {
      const r = presetRange(p);
      setStartDate(r.start);
      setEndDate(r.end);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await api.get('/admin/reports/myob-sales/export', {
        params: queryParams,
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `myob-sales-report-${startDate}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error('Excel export failed.');
    } finally {
      setExporting(false);
    }
  };

  const maxBranchSales = useMemo(
    () => Math.max(1, ...(report?.branches.map((b) => b.totalSales) || [1])),
    [report]
  );

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-steel-900">Sales Reports</h1>
          <p className="text-sm text-steel-500 mt-1">
            Live MYOB Sales Orders by branch — excludes Canceled and Back Order.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={fetchReport}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm font-medium text-steel-700 hover:bg-steel-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            onClick={handleExport}
            disabled={exporting || loading || !report}
            className="flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Exporting…' : 'Export to Excel'}
          </button>
        </div>
      </div>

      {/* Date controls */}
      <div className="mt-5 rounded-xl bg-white p-4 border border-steel-100 shadow-sm">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-wrap gap-2">
            {([
              ['this-month', 'This Month'],
              ['last-month', 'Last Month'],
              ['this-year', 'This Year'],
              ['custom', 'Custom'],
            ] as [Preset, string][]).map(([key, label]) => (
              <button
                key={key}
                onClick={() => applyPreset(key)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  preset === key
                    ? 'bg-brand-600 text-white'
                    : 'bg-steel-100 text-steel-600 hover:bg-steel-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-end gap-3">
            <div>
              <label className="block text-xs text-steel-500 mb-1">From</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPreset('custom');
                }}
                className="rounded-lg border border-steel-200 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-steel-500 mb-1">To</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPreset('custom');
                }}
                className="rounded-lg border border-steel-200 px-3 py-1.5 text-sm"
              />
            </div>
            <button
              onClick={fetchReport}
              disabled={loading}
              className="rounded-lg bg-steel-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-steel-800 disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-red-50 border border-red-100 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4" />
          {error}
        </div>
      )}

      {/* Combined summary cards */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          {
            label: 'Total Sales',
            value: report ? formatCurrency(report.combined.totalSales) : '–',
            icon: DollarSign,
            color: 'bg-green-50 text-green-600',
          },
          {
            label: 'Orders',
            value: report ? report.combined.orderCount.toLocaleString() : '–',
            icon: ShoppingCart,
            color: 'bg-blue-50 text-blue-600',
          },
          {
            label: 'Avg Order Value',
            value: report ? formatCurrency(report.combined.avgOrderValue) : '–',
            icon: TrendingUp,
            color: 'bg-purple-50 text-purple-600',
          },
        ].map((card) => (
          <div key={card.label} className="rounded-xl bg-white p-5 border border-steel-100 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-steel-500">{card.label}</p>
                <p className="mt-1 text-2xl font-bold text-steel-900">
                  {loading ? '…' : card.value}
                </p>
              </div>
              <div className={`rounded-lg p-2.5 ${card.color}`}>
                <card.icon className="h-5 w-5" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Sales by branch comparison */}
      {report && report.branches.length > 0 && (
        <div className="mt-6 rounded-xl bg-white p-6 border border-steel-100 shadow-sm">
          <h2 className="text-lg font-semibold text-steel-900">Sales by Branch</h2>
          <div className="mt-4 space-y-3">
            {report.branches.map((b) => {
              const pct = report.combined.totalSales > 0
                ? (b.totalSales / report.combined.totalSales) * 100
                : 0;
              const width = (b.totalSales / maxBranchSales) * 100;
              return (
                <div key={b.branch}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-steel-700">{b.label}</span>
                    <span className="text-steel-500">
                      {formatCurrency(b.totalSales)} · {pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1 h-2.5 w-full rounded-full bg-steel-100">
                    <div
                      className={`h-2.5 rounded-full ${accentFor(b.branch).bar}`}
                      style={{ width: `${Math.max(width, b.totalSales > 0 ? 2 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-branch reports */}
      <h2 className="mt-8 text-lg font-semibold text-steel-900">Branch Reports</h2>
      <div className="mt-3 grid grid-cols-1 gap-5 lg:grid-cols-3">
        {(report?.branches || []).map((b) => {
          const accent = accentFor(b.branch);
          return (
            <div key={b.branch} className={`rounded-xl bg-white border ${accent.ring} shadow-sm overflow-hidden`}>
              <div className="flex items-center gap-3 border-b border-steel-100 px-5 py-4">
                <div className={`rounded-lg p-2 ${accent.chip}`}>
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-base font-semibold text-steel-900">{b.label}</p>
                  <p className="text-xs text-steel-500">{b.branch}</p>
                </div>
              </div>
              <div className="grid grid-cols-3 divide-x divide-steel-100 px-2 py-4 text-center">
                <div className="px-2">
                  <p className="text-[11px] uppercase tracking-wide text-steel-400">Sales</p>
                  <p className="mt-1 text-sm font-bold text-steel-900">{formatCurrency(b.totalSales)}</p>
                </div>
                <div className="px-2">
                  <p className="text-[11px] uppercase tracking-wide text-steel-400">Orders</p>
                  <p className="mt-1 text-sm font-bold text-steel-900">{b.orderCount}</p>
                </div>
                <div className="px-2">
                  <p className="text-[11px] uppercase tracking-wide text-steel-400">Avg</p>
                  <p className="mt-1 text-sm font-bold text-steel-900">{formatCurrency(b.avgOrderValue)}</p>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto border-t border-steel-100">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-steel-50 text-steel-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Order</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-steel-50">
                    {b.rows.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-3 py-4 text-center text-steel-400">
                          No orders in this period
                        </td>
                      </tr>
                    ) : (
                      b.rows.map((r) => (
                        <tr key={r.orderNbr} className="hover:bg-steel-50">
                          <td className="px-3 py-2">
                            <div className="font-medium text-steel-800">{r.orderNbr}</div>
                            <div className="text-steel-400 truncate max-w-[120px]">{r.customerName}</div>
                          </td>
                          <td className="px-3 py-2 text-steel-500">{r.status}</td>
                          <td className="px-3 py-2 text-right font-medium text-steel-800">
                            {formatCurrency(r.orderTotal)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      {report && (
        <p className="mt-6 text-xs text-steel-400">
          Generated {new Date(report.generatedAt).toLocaleString('en-AU')} · {report.excludedCount} order(s)
          excluded (Canceled / Back Order).
        </p>
      )}
    </div>
  );
}
