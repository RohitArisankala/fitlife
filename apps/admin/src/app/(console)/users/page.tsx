'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date, inr } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';
import { useCan } from '@/lib/session';

export default function Users() {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, loading, reload } = useApi<{ users: any[] }>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Users</h1>
          <p className="muted">Health data is never shown here. Every profile view is audited.</p>
        </div>
        <input placeholder="Search name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" style={{ width: 280 }} />
      </div>
      <div className="grid" style={{ gridTemplateColumns: selected ? '1fr 1fr' : '1fr' }}>
        <div>
          <Loading error={error} loading={loading && !data} />
          {data && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>User</th><th>Roles</th><th>Status</th><th>Joined</th></tr></thead>
                <tbody>
                  {data.users.map((u) => (
                    <tr key={u.id} onClick={() => setSelected(u.id)} style={{ cursor: 'pointer', background: selected === u.id ? 'var(--brand-soft)' : undefined }}>
                      <td><strong>{u.displayName ?? '—'}</strong><div className="muted small">{u.email ?? u.phone}</div></td>
                      <td className="small">{u.roles.join(', ')}</td>
                      <td><Status value={u.status} /></td>
                      <td className="small">{date(u.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {selected && <UserDetail id={selected} onChanged={reload} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

function UserDetail({ id, onChanged, onClose }: { id: string; onChanged: () => void; onClose: () => void }) {
  const { data, error, loading, reload } = useApi<any>(`/admin/users/${id}`);
  const { busy, message, run } = useAction();
  const canManage = useCan('users.manage');
  const canOverride = useCan('entitlements.override');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(30);
  if (!data) return <Loading error={error} loading={loading} />;
  const u = data.user;
  const e = data.entitlement;
  const refresh = () => { reload(); onChanged(); };

  return (
    <div className="card stack">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>{u.displayName ?? u.email ?? u.phone}</h2>
        <button className="btn sm" onClick={onClose}>Close</button>
      </div>
      <Notice message={message} />
      <dl className="kv">
        <dt>Contact</dt><dd>{u.email ?? u.phone}</dd>
        <dt>Status</dt><dd><Status value={u.status} /></dd>
        <dt>Access</dt><dd><Status value={e.tier} /> {e.sources.length > 0 && <span className="muted small">via {e.sources.join(', ').toLowerCase()}</span>}</dd>
        <dt>Access until</dt><dd>{date(e.premiumUntil)}</dd>
      </dl>
      <div>
        <h2>Orders</h2>
        {data.orders.length === 0 && <p className="muted">No orders.</p>}
        {data.orders.map((o: any) => (
          <div key={o.id} className="row small" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
            <span>{o.package.name} · {inr(o.amountPaise)}</span>
            <Status value={o.status} />
          </div>
        ))}
      </div>
      {(canManage || canOverride) && (
        <div className="stack">
          <label className="field">Reason (required, audited)<input value={reason} onChange={(ev) => setReason(ev.target.value)} /></label>
          <div className="row">
            {canManage && (u.status === 'ACTIVE' ? (
              <button className="btn danger" disabled={busy || reason.length < 3}
                onClick={() => run(() => api(`/admin/users/${id}/status`, { body: { status: 'SUSPENDED', reason } }), 'User suspended').then(refresh)}>Suspend</button>
            ) : (
              <button className="btn" disabled={busy || reason.length < 3}
                onClick={() => run(() => api(`/admin/users/${id}/status`, { body: { status: 'ACTIVE', reason } }), 'User reactivated').then(refresh)}>Reactivate</button>
            ))}
            {canOverride && (
              <>
                <input type="number" min={1} max={365} value={days} onChange={(ev) => setDays(Number(ev.target.value))} aria-label="Override days" style={{ width: 80 }} />
                <button className="btn" disabled={busy || reason.length < 3}
                  onClick={() => run(() => api(`/admin/users/${id}/override`, { body: { reason, days } }), `Premium granted for ${days} days`).then(refresh)}>
                  Grant Premium
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
