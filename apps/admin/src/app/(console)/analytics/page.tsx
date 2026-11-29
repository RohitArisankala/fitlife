'use client';

import { useState } from 'react';
import { Loading, Stat } from '@/components/ui';
import { inr } from '@/lib/api';
import { useApi } from '@/lib/hooks';

const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((s, v) => s + v, 0);

/** Product and operations analytics (PRD §10). Aggregates only; no personal data. */
export default function Analytics() {
  const [days, setDays] = useState(30);
  const { data: a, error, loading } = useApi<any>(`/admin/analytics?days=${days}`);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p className="muted">Activation, conversion, retention, engagement, coaching, finance, trainer pipeline, support and safety.</p>
        </div>
        <div className="row">
          {[7, 30, 90].map((d) => <button key={d} className={`btn sm ${days === d ? 'primary' : ''}`} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>
      <Loading error={error} loading={loading && !a} />
      {a && (
        <>
          <h2>Growth</h2>
          <div className="grid cols-4">
            <Stat label="New members" value={a.growth.signups} hint={`${a.growth.onboarded} finished onboarding`} />
            <Stat label="Activation" value={pct(a.growth.activationRate)} hint={`${a.growth.activated} did a workout in week 1`} />
            <Stat label="Free → paid" value={pct(a.growth.freeToPaidRate)} hint={`${a.growth.payingMembers} of ${a.growth.totalMembers} members`} />
            <Stat label="Renewal rate" value={pct(a.retention.renewalRate)} hint={`${a.retention.renewals} renewed · ${a.retention.ended} ended (churn)`} />
          </div>

          <h2>Engagement</h2>
          <div className="grid cols-4">
            <Stat label="Workouts completed" value={a.engagement.workouts} hint={a.engagement.workoutsChange === null ? 'no earlier data' : `${a.engagement.workoutsChange > 0 ? '+' : ''}${a.engagement.workoutsChange}% vs previous`} />
            <Stat label="Workout views" value={a.engagement.workoutViews} />
            <Stat label="Community" value={a.engagement.posts} hint={`${a.engagement.postViews} post views · ${a.engagement.messages} messages`} />
            <Stat label="Challenge entries" value={sum(a.engagement.challenges)} hint={Object.entries(a.engagement.challenges).map(([k, v]) => `${v} ${k.toLowerCase().replace('_', ' ')}`).join(' · ') || 'none yet'} />
          </div>
          {a.engagement.topWorkouts.length > 0 && (
            <div className="card">
              <div className="label">Most completed workouts</div>
              <table><tbody>{a.engagement.topWorkouts.map((w: any) => <tr key={w.title}><td>{w.title}</td><td className="num">{w.completions}</td></tr>)}</tbody></table>
            </div>
          )}

          <h2>Coaching</h2>
          <div className="grid cols-4">
            <Stat label="Coach utilisation" value={pct(a.coaching.utilisation)} hint={`${a.coaching.activeClients} clients / ${a.coaching.capacity} capacity · ${a.coaching.trainers} trainers`} />
            <Stat label="Session attendance" value={pct(a.coaching.attendanceRate)} hint={`${a.coaching.sessions.COMPLETED ?? 0} completed · ${a.coaching.sessions.MEMBER_NO_SHOW ?? 0} missed`} />
            <Stat label="Trainer no-shows" value={a.coaching.trainerNoShows} />
            <Stat label="Trainer funnel" value={pct(a.trainerFunnel.applicationToInterview)} hint={`application → interview · ${pct(a.trainerFunnel.interviewToApproval)} interview → approval`} />
          </div>

          <h2>Revenue & finance</h2>
          <div className="grid cols-4">
            {a.revenue.map((r: any) => <Stat key={r.product} label={r.product} value={inr(r.amountPaise)} hint={`${r.orders} orders`} />)}
            <Stat label="Refunds" value={a.finance.refunds} hint={inr(a.finance.refundedPaise)} />
            <Stat label="Payout failures" value={a.finance.payoutFailures} hint={`${sum(a.finance.payouts)} payouts`} />
          </div>

          <h2>Support & safety</h2>
          <div className="grid cols-4">
            <Stat label="Support cases" value={a.support.opened} hint={`${a.support.resolved} resolved · avg ${a.support.avgResolutionHours ?? '—'} h`} />
            <Stat label="Reports" value={sum(a.safety.reports)} hint={Object.entries(a.safety.reports).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ') || 'none'} />
            <Stat label="AI safety escalations" value={a.safety.aiEscalations} />
            <Stat label="Contact details blocked" value={a.safety.contactDetailsBlocked} hint="phone numbers, payment IDs, outside links" />
          </div>
        </>
      )}
    </div>
  );
}
