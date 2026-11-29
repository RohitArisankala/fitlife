'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Loading, Notice, Stat, Status } from '@/components/ui';
import { api, date, inr } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

interface Payouts {
  summary: { eligible: { amountPaise: number; entries: number }; held: { amountPaise: number; entries: number }; pending: { amountPaise: number; entries: number }; openDisputes: number };
  canRefund: boolean;
  payouts: Array<{ id: string; trainer: string; account: string | null; amountPaise: number; status: string; entries: number; attempts: number; failureReason: string | null; preparedByMe: boolean; runId: string | null; paidAt: string | null; createdAt: string }>;
}

/**
 * Trainer payouts (PRD §08/§10). Prepare a run from eligible earnings, approve with a different
 * finance user, then send. Sending is simulated until a payout provider is connected; retries
 * reuse the same idempotency key so a trainer can never be paid twice.
 */
export default function PayoutsPage() {
  const [tab, setTab] = useState<'payouts' | 'ledger'>('payouts');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Payouts</h1>
          <p className="muted">Trainer earnings ledger and payout runs. The earning rule is provisional until the business decision is made.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(['payouts', 'ledger'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t === 'payouts' ? 'Payout runs' : 'Ledger'}</button>
        ))}
      </div>
      {tab === 'payouts' ? <Runs /> : <Ledger />}
    </div>
  );
}

function Runs() {
  const { data, error, reload } = useApi<Payouts>('/admin/payouts');
  const { busy, message, run } = useAction();
  const [simulate, setSimulate] = useState(false);
  if (!data) return <Loading error={error} loading />;
  const s = data.summary;
  return (
    <div className="stack">
      <div className="grid cols-4">
        <Stat label="Ready to pay" value={inr(s.eligible.amountPaise)} hint={`${s.eligible.entries} entries`} />
        <Stat label="In hold window" value={inr(s.pending.amountPaise)} hint="7 days after each session" />
        <Stat label="Held" value={inr(s.held.amountPaise)} hint={`${s.openDisputes} open disputes`} />
        <Stat label="Payouts" value={data.payouts.length} hint="last 100" />
      </div>
      {s.openDisputes > 0 && <div className="notice info">{s.openDisputes} open payout dispute(s). <Link href="/cases">Review in Support cases</Link></div>}
      <Notice message={message} />
      {data.canRefund ? (
        <div className="row">
          <button className="btn primary" disabled={busy || s.eligible.entries === 0}
            onClick={() => run(async () => {
              const r = await api<{ payouts: number; skipped: Array<{ reason: string }> }>('/admin/payouts/run', { body: {} });
              if (r.skipped.length) throw new Error(`Prepared ${r.payouts} payout(s). Skipped ${r.skipped.length}: ${[...new Set(r.skipped.map((x) => x.reason))].join('; ')}`);
            }, 'Payout run prepared. A different finance user must approve it.').then(reload)}>
            Prepare payout run
          </button>
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={simulate} onChange={(e) => setSimulate(e.target.checked)} /> Simulate a bank failure on send (testing)
          </label>
        </div>
      ) : (
        <div className="notice info">Only Finance can prepare, approve and send payouts.</div>
      )}
      <div className="table-wrap">
        <table>
          <thead><tr><th>Trainer</th><th>Account</th><th className="num">Amount</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>
            {data.payouts.length === 0 && <tr><td colSpan={6} className="empty">No payouts yet.</td></tr>}
            {data.payouts.map((p) => (
              <tr key={p.id}>
                <td><strong>{p.trainer}</strong><div className="muted small">{p.entries} entries{p.runId ? ` · ${p.runId}` : ''}</div></td>
                <td className="small">{p.account ?? <span className="muted">missing</span>}</td>
                <td className="num">{inr(p.amountPaise)}</td>
                <td><Status value={p.status} />{p.failureReason && <div className="muted small">{p.failureReason}</div>}{p.attempts > 0 && <div className="muted small">{p.attempts} attempt(s)</div>}</td>
                <td className="small">{date(p.paidAt ?? p.createdAt)}</td>
                <td>
                  {data.canRefund && (
                    <div className="row">
                      {p.status === 'DRAFT' && (
                        <>
                          <button className="btn sm primary" disabled={busy || p.preparedByMe} title={p.preparedByMe ? 'You prepared this run; another finance user must approve' : undefined}
                            onClick={() => run(() => api(`/admin/payouts/${p.id}/approve`, { body: {} }), 'Approved').then(reload)}>Approve</button>
                          <button className="btn sm" disabled={busy} onClick={() => run(() => api(`/admin/payouts/${p.id}/cancel`, { body: {} }), 'Draft cancelled').then(reload)}>Cancel</button>
                        </>
                      )}
                      {(p.status === 'APPROVED' || p.status === 'FAILED') && (
                        <button className="btn sm primary" disabled={busy} onClick={() => run(() => api(`/admin/payouts/${p.id}/send`, { body: { simulateFailure: simulate } }), p.status === 'FAILED' ? 'Retried' : 'Sent').then(reload)}>
                          {p.status === 'FAILED' ? 'Retry' : 'Send'}
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Ledger() {
  const [status, setStatus] = useState('');
  const { data, error } = useApi<{ entries: any[] }>(`/admin/ledger${status ? `?status=${status}` : ''}`);
  return (
    <div className="stack">
      <div className="tabs" role="tablist">
        {['', 'PENDING', 'ELIGIBLE', 'HELD', 'PAID', 'FAILED', 'REVERSED'].map((s) => (
          <button key={s || 'all'} role="tab" aria-selected={status === s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>{s ? s.toLowerCase() : 'All'}</button>
        ))}
      </div>
      <Loading error={error} loading={!data} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Trainer</th><th>Entry</th><th className="num">Gross</th><th className="num">Commission</th><th className="num">Adj.</th><th className="num">Net</th><th>Status</th><th>Payable</th></tr></thead>
            <tbody>
              {data.entries.length === 0 && <tr><td colSpan={8} className="empty">No entries.</td></tr>}
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td>{e.trainer}</td>
                  <td className="small">{e.description}{e.heldReason && <div className="muted">{e.heldReason}</div>}</td>
                  <td className="num">{inr(e.grossPaise)}</td>
                  <td className="num">{inr(e.commissionPaise)}</td>
                  <td className="num">{e.adjustmentPaise ? inr(e.adjustmentPaise) : '—'}</td>
                  <td className="num"><strong>{inr(e.netPaise)}</strong></td>
                  <td><Status value={e.status} /></td>
                  <td className="small">{e.eligibleAt ? date(e.eligibleAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
