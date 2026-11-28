'use client';

import { Loading } from '@/components/ui';
import { date } from '@/lib/api';
import { useApi } from '@/lib/hooks';

export default function Audit() {
  const { data, error, loading } = useApi<{ events: any[] }>('/admin/audit?take=200');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="muted">Approvals, refunds, entitlement overrides, role changes and sensitive access.</p>
        </div>
      </div>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.id}>
                  <td className="small">{date(e.createdAt)}</td>
                  <td>{e.actor}</td>
                  <td><code>{e.action}</code></td>
                  <td className="small">{e.targetKind} <span className="muted">{e.targetId.slice(-8)}</span></td>
                  <td className="small muted">{Object.keys(e.meta).length ? JSON.stringify(e.meta) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
