'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date, inr } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

export default function Coaching() {
  const [tab, setTab] = useState<'assignments' | 'cohorts' | 'packages'>('assignments');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Coaching</h1>
          <p className="muted">Admin-assisted trainer matching, group cohorts and package rules.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(['assignments', 'cohorts', 'packages'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === 'assignments' && <Assignments />}
      {tab === 'cohorts' && <Cohorts />}
      {tab === 'packages' && <Packages />}
    </div>
  );
}

function Assignments() {
  const list = useApi<{ assignments: any[] }>('/admin/assignments');
  const trainers = useApi<{ trainers: any[] }>('/admin/trainers');
  const { busy, message, run } = useAction();
  const [pick, setPick] = useState<Record<string, string>>({});

  if (!list.data || !trainers.data) return <Loading error={list.error ?? trainers.error} loading />;
  return (
    <div className="stack">
      <Notice message={message} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>Member</th><th>Preferences</th><th>Status</th><th>Trainer</th><th>Assign</th></tr></thead>
          <tbody>
            {list.data.assignments.length === 0 && <tr><td colSpan={5} className="empty">No personal training members waiting.</td></tr>}
            {list.data.assignments.map((a) => (
              <tr key={a.id}>
                <td><strong>{a.member}</strong><div className="muted small">since {date(a.createdAt)}</div></td>
                <td className="small">
                  {Object.entries(a.preferences as Record<string, unknown>).map(([k, v]) => (
                    <div key={k}><span className="muted">{k}:</span> {Array.isArray(v) ? v.join(', ') : String(v)}</div>
                  ))}
                  {Object.keys(a.preferences).length === 0 && <span className="muted">None given</span>}
                </td>
                <td><Status value={a.status} />{a.respondBy && a.status === 'OFFERED' && <div className="muted small">reply by {date(a.respondBy)}</div>}</td>
                <td>{a.trainer ?? '—'}</td>
                <td>
                  <div className="row">
                    <select aria-label="Trainer" value={pick[a.id] ?? ''} onChange={(e) => setPick({ ...pick, [a.id]: e.target.value })}>
                      <option value="">Choose trainer…</option>
                      {trainers.data!.trainers.map((t) => (
                        <option key={t.id} value={t.id} disabled={!t.ready}>
                          {t.name} · {t.specialities.join('/')} · {t.languages.join('/')} · {t.activeClients}/{t.maxActiveClients}{t.ready ? '' : ' (onboarding incomplete)'}
                        </option>
                      ))}
                    </select>
                    <button className="btn sm primary" disabled={busy || !pick[a.id]}
                      onClick={() => run(() => api(`/admin/assignments/${a.id}/assign`, { body: { trainerId: pick[a.id] } }), a.trainer ? 'Reassigned' : 'Offer sent to trainer').then(list.reload)}>
                      {a.trainer ? 'Reassign' : 'Offer'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Cohorts() {
  const list = useApi<{ cohorts: any[] }>('/admin/cohorts');
  const trainers = useApi<{ trainers: any[] }>('/admin/trainers');
  const { busy, message, run } = useAction();
  const [form, setForm] = useState({ name: '', startsAt: '', schedule: '', sessionMinutes: 60, trainerId: '' });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(
      () => api('/admin/cohorts', {
        body: { ...form, startsAt: new Date(form.startsAt).toISOString(), trainerId: form.trainerId || undefined },
      }),
      'Cohort created with a private programme community',
    );
    if (ok) {
      setForm({ name: '', startsAt: '', schedule: '', sessionMinutes: 60, trainerId: '' });
      list.reload();
    }
  }

  return (
    <div className="grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
      <div>
        <Loading error={list.error} loading={!list.data} />
        {list.data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Cohort</th><th>Dates</th><th>Trainer</th><th className="num">Seats</th><th>Status</th></tr></thead>
              <tbody>
                {list.data.cohorts.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.name}</strong><div className="muted small">{c.schedule} · {c.sessionMinutes} min</div></td>
                    <td className="small">{date(c.startsAt)}<br />to {date(c.endsAt)}</td>
                    <td>{c.trainerName ?? <span className="muted">Unassigned</span>}</td>
                    <td className="num">{c.enrolled}/{c.capacity}{c.waitlisted > 0 && <div className="muted small">+{c.waitlisted} waitlist</div>}</td>
                    <td><Status value={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <form className="card stack" onSubmit={create}>
        <h2>New 90-day cohort</h2>
        <Notice message={message} />
        <label className="field">Name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="field">Start<input type="datetime-local" required value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></label>
        <label className="field">Schedule<input value={form.schedule} placeholder="Mon / Wed / Fri, 7:00 am IST" onChange={(e) => setForm({ ...form, schedule: e.target.value })} /></label>
        <label className="field">Session length (minutes)
          <input type="number" min={60} max={75} value={form.sessionMinutes} onChange={(e) => setForm({ ...form, sessionMinutes: Number(e.target.value) })} />
        </label>
        <label className="field">Trainer
          <select value={form.trainerId} onChange={(e) => setForm({ ...form, trainerId: e.target.value })}>
            <option value="">Assign later</option>
            {trainers.data?.trainers.filter((t) => t.ready).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <p className="muted small">Capacity is fixed at 10 members. Enrollment uses atomic seat checks and a waitlist.</p>
        <button className="btn primary" disabled={busy}>Create cohort</button>
      </form>
    </div>
  );
}

function Packages() {
  const { data, error, loading } = useApi<{ packages: any[] }>('/admin/packages');
  if (!data) return <Loading error={error} loading={loading} />;
  return (
    <div className="grid cols-3">
      {data.packages.map((p) => (
        <div key={p.id} className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>{p.name}</h2>
            <Status value={p.active ? 'ACTIVE' : 'INACTIVE'} />
          </div>
          <div style={{ fontSize: 30, fontWeight: 400, letterSpacing: -0.6 }}>{inr(p.pricePaise)}</div>
          <div className="muted">{p.durationDays} days</div>
          {Object.keys(p.rules).length > 0 && (
            <dl className="kv small">
              {Object.entries(p.rules as Record<string, unknown>).map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{String(v)}</dd></div>
              ))}
            </dl>
          )}
        </div>
      ))}
      <div className="notice info" style={{ gridColumn: '1 / -1' }}>
        Session frequency, booking notice, cancellation window, no-show and refund rules must be confirmed before sale (PRD §06, §13).
      </div>
    </div>
  );
}
