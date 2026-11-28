'use client';

import { APPLICATION_STATUS_LABEL, type ApplicationStatus } from '@gym/shared';
import { Loading, Stat } from '@/components/ui';
import { inr } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useCan } from '@/lib/session';

const pct = (n: number) => `${Math.round(n * 100)}%`;

export default function Overview() {
  const { data, error, loading } = useApi('/admin/metrics');
  const canFinance = useCan('finance.read');
  if (!data) return <Loading error={error} loading={loading} />;
  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p className="muted">Activation, conversion, coaching and trainer pipeline.</p>
        </div>
      </div>
      <div className="grid cols-4">
        <Stat label="Active members" value={data.members.toLocaleString('en-IN')} />
        <Stat label="Premium (₹199)" value={data.premiumActive} />
        <Stat label="Active coaching" value={data.coachingActive} hint="PT and group" />
        <Stat label="Free → paid" value={pct(data.freeToPaidRate)} />
        <Stat label="Workouts (30 days)" value={data.workoutsCompleted30d} />
        <Stat label="Approved trainers" value={data.approvedTrainers} />
        {canFinance && <Stat label="Paid revenue" value={inr(data.paidRevenuePaise)} hint={`${data.paidOrders} orders · ${data.refunds} refunds`} />}
        <Stat label="Open safety reports" value={data.openReports} />
      </div>
      <div className="grid cols-2">
        <div className="card dark">
          <h2>Trainer pipeline</h2>
          <div className="row" style={{ gap: 24, marginBottom: 12 }}>
            <div><div className="muted small">Application → interview</div><div style={{ fontSize: 30, letterSpacing: -0.6 }}>{pct(data.applicationToInterviewRate)}</div></div>
            <div><div className="muted small">Interview → approval</div><div style={{ fontSize: 30, letterSpacing: -0.6 }}>{pct(data.interviewToApprovalRate)}</div></div>
          </div>
          <table className="on-dark">
            <tbody>
              {Object.entries(data.applicationsByStatus as Record<string, number>).map(([s, n]) => (
                <tr key={s}>
                  <td>{APPLICATION_STATUS_LABEL[s as ApplicationStatus] ?? s}</td>
                  <td className="num">{n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card accent">
          <h2>Phase 1 scope</h2>
          <p className="muted">
            Identity, entitlements, content catalogue, billing and trainer approval are live. Chat, in-app video,
            communities, AI coach and payouts arrive in later phases. Their data model is already in place.
          </p>
        </div>
      </div>
    </div>
  );
}
