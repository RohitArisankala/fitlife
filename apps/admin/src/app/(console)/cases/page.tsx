'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

interface SupportCase { id: string; kind: string; subject: string; body: string; status: string; openedBy: string; openedByRole: string; sessionId: string | null; ledgerEntryId: string | null; resolution: string | null; createdAt: string }

const KIND_LABEL: Record<string, string> = { COMPLAINT: 'Complaint', SESSION_ISSUE: 'Session issue', TRAINER_CHANGE: 'Trainer change', PAYOUT_DISPUTE: 'Payout dispute', OTHER: 'Other' };

/** Support cases (PRD §06/§08): complaints, session issues, trainer changes and payout disputes. */
export default function Cases() {
  const [status, setStatus] = useState<'' | 'RESOLVED'>('');
  const { data, error, reload } = useApi<{ cases: SupportCase[] }>(`/admin/cases${status ? `?status=${status}` : ''}`);
  const { busy, message, run } = useAction();
  const [form, setForm] = useState<Record<string, { resolution: string; release: boolean; adjustment: string }>>({});
  const f = (id: string) => form[id] ?? { resolution: '', release: true, adjustment: '' };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Support cases</h1>
          <p className="muted">Complaints and session issues hold the trainer's earnings for that session until resolved. Payout disputes go to Finance.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={status === ''} className={status === '' ? 'active' : ''} onClick={() => setStatus('')}>Open</button>
        <button role="tab" aria-selected={status === 'RESOLVED'} className={status === 'RESOLVED' ? 'active' : ''} onClick={() => setStatus('RESOLVED')}>Resolved</button>
      </div>
      <Notice message={message} />
      <Loading error={error} loading={!data} />
      {data?.cases.length === 0 && <div className="empty">No cases.</div>}
      {data?.cases.map((c) => (
        <div key={c.id} className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row">
              <span className="badge warn">{KIND_LABEL[c.kind] ?? c.kind}</span>
              <Status value={c.status} />
              <strong>{c.subject}</strong>
            </div>
            <span className="muted small">{c.openedBy} ({c.openedByRole.toLowerCase()}) · {date(c.createdAt)}</span>
          </div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{c.body}</div>
          {c.resolution && <div className="muted small">Resolution: {c.resolution}</div>}
          {c.status !== 'RESOLVED' && (
            <div className="stack">
              <label className="field">Resolution (the person sees this)
                <textarea rows={2} value={f(c.id).resolution} onChange={(e) => setForm({ ...form, [c.id]: { ...f(c.id), resolution: e.target.value } })} />
              </label>
              <div className="row">
                {(c.sessionId || c.ledgerEntryId) && (
                  <label className="row small" style={{ gap: 6 }}>
                    <input type="checkbox" checked={f(c.id).release} onChange={(e) => setForm({ ...form, [c.id]: { ...f(c.id), release: e.target.checked } })} /> Release held earnings
                  </label>
                )}
                {c.kind === 'PAYOUT_DISPUTE' && (
                  <label className="field" style={{ maxWidth: 220 }}>Adjustment (₹, optional; negative to deduct)
                    <input type="number" value={f(c.id).adjustment} onChange={(e) => setForm({ ...form, [c.id]: { ...f(c.id), adjustment: e.target.value } })} />
                  </label>
                )}
              </div>
              <div className="row">
                {c.status === 'OPEN' && <button className="btn sm" disabled={busy} onClick={() => run(() => api(`/admin/cases/${c.id}`, { body: { status: 'IN_PROGRESS' } }), 'Marked in progress').then(reload)}>Start</button>}
                <button className="btn sm primary" disabled={busy || f(c.id).resolution.trim().length < 3}
                  onClick={() => run(() => api(`/admin/cases/${c.id}`, {
                    body: {
                      status: 'RESOLVED',
                      resolution: f(c.id).resolution.trim(),
                      releaseEarnings: f(c.id).release,
                      ...(f(c.id).adjustment ? { adjustmentPaise: Math.round(Number(f(c.id).adjustment) * 100) } : {}),
                    },
                  }), 'Resolved. The person has been notified.').then(reload)}>
                  Resolve
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
