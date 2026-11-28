'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date, inr } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function Finance() {
  const [status, setStatus] = useState('');
  const { data, error, loading, reload } = useApi<{ orders: any[] }>(`/admin/orders${status ? `?status=${status}` : ''}`);
  const canRefund = useCan('finance.refund');
  const { busy, message, run } = useAction();
  const [refunding, setRefunding] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  function exportCsv() {
    if (!data) return;
    const rows = [['order', 'date', 'customer', 'product', 'amount_inr', 'status', 'receipt']];
    for (const o of data.orders)
      rows.push([o.id, o.createdAt, o.customer ?? '', o.product, (o.amountPaise / 100).toFixed(2), o.status, o.payments.find((p: any) => p.receiptNumber)?.receiptNumber ?? '']);
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Finance</h1>
          <p className="muted">Orders, receipts and refunds. Refunds update member access immediately.</p>
        </div>
        <div className="row">
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">All orders</option>
            {['PAID', 'PENDING', 'FAILED', 'REFUNDED'].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
          </select>
          <button className="btn" onClick={exportCsv} disabled={!data}>Export CSV</button>
        </div>
      </div>
      {!canRefund && <div className="notice info">Refunds require the Finance role (separation of duties).</div>}
      <Notice message={message} />
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Customer</th><th>Product</th><th className="num">Amount</th><th>Status</th><th>Receipt</th><th /></tr></thead>
            <tbody>
              {data.orders.length === 0 && <tr><td colSpan={7} className="empty">No orders.</td></tr>}
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td className="small">{date(o.createdAt)}</td>
                  <td>{o.customer ?? '—'}</td>
                  <td>{o.product}</td>
                  <td className="num">{inr(o.amountPaise)}</td>
                  <td><Status value={o.status} /></td>
                  <td className="small">{o.payments.find((p: any) => p.receiptNumber)?.receiptNumber ?? '—'}</td>
                  <td className="num">
                    {canRefund && o.status === 'PAID' && (refunding === o.id ? (
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Refund reason" />
                        <button className="btn sm danger" disabled={busy || reason.length < 3}
                          onClick={() => run(() => api(`/admin/orders/${o.id}/refund`, { body: { reason } }), 'Refunded').then((ok) => { if (ok) { setRefunding(null); setReason(''); reload(); } })}>
                          Confirm refund
                        </button>
                        <button className="btn sm" onClick={() => setRefunding(null)}>Cancel</button>
                      </div>
                    ) : (
                      <button className="btn sm" onClick={() => setRefunding(o.id)}>Refund</button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
