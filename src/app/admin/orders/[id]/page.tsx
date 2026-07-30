'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import api from '@/lib/axios';
import { formatCurrency, formatDate } from '@/lib/utils';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import LogoLoader from '@/components/ui/LogoLoader';
import { ArrowLeft, Package, Truck, CheckCircle, XCircle, Clock, MessageSquare } from 'lucide-react';
import toast from 'react-hot-toast';

const STATUS_CONFIG: Record<string, { label: string; variant: string; icon: any }> = {
  pending: { label: 'Pending', variant: 'warning', icon: Clock },
  confirmed: { label: 'Approved', variant: 'success', icon: CheckCircle },
  processing: { label: 'Processing', variant: 'info', icon: Package },
  packed: { label: 'Packed', variant: 'info', icon: Package },
  shipped: { label: 'Shipped', variant: 'info', icon: Truck },
  delivered: { label: 'Delivered', variant: 'success', icon: CheckCircle },
  completed: { label: 'Completed', variant: 'success', icon: CheckCircle },
  cancelled: { label: 'Rejected', variant: 'danger', icon: XCircle },
  refunded: { label: 'Refunded', variant: 'danger', icon: XCircle },
};

export default function AdminOrderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const orderId = params.id as string;

  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [comment, setComment] = useState('');
  const [updating, setUpdating] = useState('');

  const fetchOrder = async () => {
    try {
      const { data } = await api.get(`/admin/orders/${orderId}`);
      setOrder(data.data);
    } catch {
      toast.error('Failed to load order');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchOrder(); }, [orderId]);

  const handleStatusUpdate = async (newStatus: string) => {
    if (['confirmed', 'cancelled'].includes(newStatus) && !comment.trim()) {
      toast.error('Comment is mandatory when approving or rejecting');
      return;
    }

    setUpdating(newStatus);
    try {
      await api.patch(`/admin/orders/${orderId}/status`, {
        status: newStatus,
        note: comment.trim(),
      });
      toast.success(`Order ${newStatus === 'confirmed' ? 'approved' : newStatus === 'cancelled' ? 'rejected' : 'updated'}!`);
      setComment('');
      fetchOrder();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update');
    } finally {
      setUpdating('');
    }
  };

  if (loading) return <div className="flex justify-center py-20"><LogoLoader text="Loading order..." /></div>;
  if (!order) return <div className="text-center py-20 text-steel-500">Order not found</div>;

  const statusCfg = STATUS_CONFIG[order.status] || STATUS_CONFIG.pending;
  const StatusIcon = statusCfg.icon;

  return (
    <div className="max-w-5xl mx-auto">
      {/* Back + Header */}
      <button onClick={() => router.push('/admin/orders')} className="flex items-center gap-1 text-sm text-steel-500 hover:text-brand-600 mb-4">
        <ArrowLeft className="h-4 w-4" /> Back to Orders
      </button>

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-steel-900 font-mono">{order.orderNumber}</h1>
          <p className="text-sm text-steel-500 mt-1">Placed on {formatDate(order.createdAt)}</p>
        </div>
        <div className="flex items-center gap-2">
          <StatusIcon className="h-5 w-5" style={{ color: statusCfg.variant === 'success' ? '#22c55e' : statusCfg.variant === 'danger' ? '#ef4444' : statusCfg.variant === 'warning' ? '#f59e0b' : '#3b82f6' }} />
          <Badge variant={statusCfg.variant as any} className="text-sm px-3 py-1">{statusCfg.label}</Badge>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Order details */}
        <div className="lg:col-span-2 space-y-6">
          {/* Customer Info */}
          <div className="rounded-xl bg-white border border-steel-100 p-5">
            <h3 className="text-sm font-bold text-steel-900 mb-3">Customer Details</h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><span className="text-steel-500">Name:</span> <span className="font-medium">{order.customerName}</span></div>
              <div><span className="text-steel-500">Email:</span> <span className="font-medium">{order.customerEmail}</span></div>
              <div><span className="text-steel-500">Delivery:</span> <span className="font-medium capitalize">{order.deliveryMethod}</span></div>
              {order.shippingAddress && (
                <div className="col-span-2"><span className="text-steel-500">Address:</span> <span className="font-medium">{order.shippingAddress.street}, {order.shippingAddress.city} {order.shippingAddress.state} {order.shippingAddress.postcode}</span></div>
              )}
              {order.notes && (
                <div className="col-span-2"><span className="text-steel-500">Notes:</span> <span className="font-medium">{order.notes}</span></div>
              )}
            </div>
          </div>

          {/* Order Items */}
          <div className="rounded-xl bg-white border border-steel-100 p-5">
            <h3 className="text-sm font-bold text-steel-900 mb-3">Order Items ({order.items?.length})</h3>
            <div className="space-y-3">
              {order.items?.map((item: any, idx: number) => (
                <div key={idx} className="flex items-start gap-3 p-3 rounded-lg border border-steel-50 bg-steel-50/50">
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-steel-900">{item.productName}</p>
                    <p className="text-xs text-steel-500 font-mono">{item.productSku}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {item.selectedAttributes?.map((a: any, i: number) => (
                        <span key={i} className="text-[10px] bg-white text-steel-600 px-1.5 py-0.5 rounded border border-steel-200">
                          {a.attributeName}: {a.value}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-bold text-steel-900">{formatCurrency(item.lineTotal)}</p>
                    <p className="text-xs text-steel-500">Qty: {item.quantity}</p>
                    {item.unitPrice > 0 && <p className="text-xs text-steel-400">{formatCurrency(item.unitPrice)} each</p>}
                  </div>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="mt-4 pt-4 border-t border-steel-100 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-steel-500">Subtotal</span><span className="font-medium">{formatCurrency(order.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-steel-500">GST (10%)</span><span className="font-medium">{formatCurrency(order.taxAmount)}</span></div>
              <div className="flex justify-between text-base font-bold pt-2 border-t"><span>Total</span><span>{formatCurrency(order.total)}</span></div>
            </div>
          </div>

          {/* Status History */}
          <div className="rounded-xl bg-white border border-steel-100 p-5">
            <h3 className="text-sm font-bold text-steel-900 mb-3">Status History</h3>
            <div className="space-y-3">
              {order.statusHistory?.slice().reverse().map((entry: any, idx: number) => (
                <div key={idx} className="flex gap-3 text-sm">
                  <div className="flex-shrink-0 w-2 h-2 rounded-full bg-brand-500 mt-1.5" />
                  <div>
                    <p className="font-medium text-steel-900 capitalize">{entry.status}</p>
                    {entry.note && <p className="text-steel-600 mt-0.5">{entry.note}</p>}
                    <p className="text-xs text-steel-400 mt-0.5">
                      {formatDate(entry.changedAt)}
                      {entry.changedBy?.firstName && ` by ${entry.changedBy.firstName} ${entry.changedBy.lastName}`}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Actions */}
        <div className="space-y-6">
          {/* Approve / Reject */}
          <div className="rounded-xl bg-white border border-steel-100 p-5">
            <h3 className="text-sm font-bold text-steel-900 mb-3">Update Order Status</h3>

            {/* Comment (mandatory for approve/reject) */}
            <div className="mb-4">
              <label className="block text-xs font-semibold text-steel-700 mb-1">
                <MessageSquare className="h-3.5 w-3.5 inline mr-1" />
                Comment <span className="text-red-500">*</span>
              </label>
              <textarea
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Add a comment (required for approve/reject)..."
                rows={3}
                className="w-full rounded-lg border border-steel-200 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 resize-none"
              />
            </div>

            {/* Action Buttons */}
            {order.status === 'pending' && (
              <div className="space-y-2">
                <Button
                  size="md"
                  className="w-full bg-green-600 hover:bg-green-700 text-white"
                  onClick={() => handleStatusUpdate('confirmed')}
                  disabled={!!updating}
                >
                  {updating === 'confirmed' ? 'Approving...' : 'Approve Order'}
                </Button>
                <Button
                  size="md"
                  variant="outline"
                  className="w-full border-red-300 text-red-600 hover:bg-red-50"
                  onClick={() => handleStatusUpdate('cancelled')}
                  disabled={!!updating}
                >
                  {updating === 'cancelled' ? 'Rejecting...' : 'Reject Order'}
                </Button>
              </div>
            )}

            {order.status === 'confirmed' && (
              <div className="space-y-2">
                <Button size="md" className="w-full" onClick={() => handleStatusUpdate('processing')} disabled={!!updating}>
                  {updating === 'processing' ? 'Updating...' : 'Mark as Processing'}
                </Button>
              </div>
            )}

            {order.status === 'processing' && (
              <Button size="md" className="w-full" onClick={() => handleStatusUpdate('packed')} disabled={!!updating}>
                {updating === 'packed' ? 'Updating...' : 'Mark as Packed'}
              </Button>
            )}

            {order.status === 'packed' && (
              <Button size="md" className="w-full" onClick={() => handleStatusUpdate('shipped')} disabled={!!updating}>
                {updating === 'shipped' ? 'Updating...' : 'Mark as Shipped'}
              </Button>
            )}

            {order.status === 'shipped' && (
              <Button size="md" className="w-full" onClick={() => handleStatusUpdate('delivered')} disabled={!!updating}>
                {updating === 'delivered' ? 'Updating...' : 'Mark as Delivered'}
              </Button>
            )}

            {order.status === 'delivered' && (
              <Button size="md" className="w-full bg-green-600 hover:bg-green-700 text-white" onClick={() => handleStatusUpdate('completed')} disabled={!!updating}>
                {updating === 'completed' ? 'Updating...' : 'Mark as Completed'}
              </Button>
            )}

            {/* Cancel option for non-final statuses */}
            {['confirmed', 'processing', 'packed'].includes(order.status) && (
              <Button
                size="md"
                variant="outline"
                className="w-full mt-2 border-red-300 text-red-600 hover:bg-red-50"
                onClick={() => handleStatusUpdate('cancelled')}
                disabled={!!updating}
              >
                Cancel Order
              </Button>
            )}
          </div>

          {/* Order Summary Card */}
          <div className="rounded-xl bg-steel-50 border border-steel-100 p-5">
            <h3 className="text-sm font-bold text-steel-900 mb-3">Summary</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-steel-500">Items</span><span className="font-medium">{order.items?.length}</span></div>
              <div className="flex justify-between"><span className="text-steel-500">Total Qty</span><span className="font-medium">{order.items?.reduce((s: number, i: any) => s + i.quantity, 0)}</span></div>
              <div className="flex justify-between"><span className="text-steel-500">Payment</span><Badge variant={order.payment?.status === 'paid' ? 'success' : 'warning'}>{order.payment?.status || 'pending'}</Badge></div>
              <div className="flex justify-between font-bold text-base pt-2 border-t border-steel-200"><span>Total</span><span>{formatCurrency(order.total)}</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
