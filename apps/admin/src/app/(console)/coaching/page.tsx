'use client';

import { useState } from 'react';
import { PT_RULES } from '@gym/shared';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date, inr } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

export default function Coaching() {
  const [tab, setTab] = useState<'assignments' | 'cohorts' | 'sessions' | 'packages'>('assignments');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Coaching</h1>
          <p className="muted">Trainer matching and substitution, cohort schedules, the session calendar and package rules.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(['assignments', 'cohorts', 'sessions', 'packages'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === 'assignments' && <Assignments />}
      {tab === 'cohorts' && <Cohorts />}
      {tab === 'sessions' && <Sessions />}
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
                      onClick={() => {
                        if (a.status === 'ACCEPTED') {
                          const reason = window.prompt('Reason for changing trainer (kept in the audit log):');
                          if (!reason || reason.trim().length < 3) return;
                          void run(() => api(`/admin/assignments/${a.id}/substitute`, { body: { trainerId: pick[a.id], reason: reason.trim() } }), 'Trainer changed. Future sessions moved and everyone notified.').then(list.reload);
                        } else {
                          void run(() => api(`/admin/assignments/${a.id}/assign`, { body: { trainerId: pick[a.id] } }), a.trainer ? 'Reassigned' : 'Offer sent to trainer').then(list.reload);
                        }
                      }}>
                      {a.status === 'ACCEPTED' ? 'Substitute' : a.trainer ? 'Reassign' : 'Offer'}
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
  const [open, setOpen] = useState<string | null>(null);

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
                {list.data.cohorts.flatMap((c) => [
                  <tr key={c.id}>
                    <td><strong>{c.name}</strong><div className="muted small">{c.schedule} · {c.sessionMinutes} min</div></td>
                    <td className="small">{date(c.startsAt)}<br />to {date(c.endsAt)}</td>
                    <td>{c.trainerName ?? <span className="muted">Unassigned</span>}</td>
                    <td className="num">{c.enrolled}/{c.capacity}{c.waitlisted > 0 && <div className="muted small">+{c.waitlisted} waitlist</div>}</td>
                    <td><Status value={c.status} /><div><button className="btn sm" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Close' : 'Manage'}</button></div></td>
                  </tr>,
                  open === c.id && (
                    <tr key={`${c.id}-manage`}>
                      <td colSpan={5}><CohortManage cohort={c} trainers={trainers.data?.trainers ?? []} onDone={list.reload} /></td>
                    </tr>
                  ),
                ])}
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
        Personal training: {PT_RULES.sessionsPerWeek} sessions a week of {PT_RULES.sessionMinutes} min, booked {PT_RULES.bookingNoticeHours} h ahead, free changes until {PT_RULES.cancelWindowHours} h before; member no-shows count as used, trainer no-shows give a credit. Session length, notice and refund rules still need business sign-off (PRD §13).
      </div>
    </div>
  );
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function CohortManage({ cohort, trainers, onDone }: { cohort: any; trainers: any[]; onDone: () => void }) {
  const { busy, message, run } = useAction();
  const [days, setDays] = useState<number[]>([1, 3, 5]);
  const [time, setTime] = useState('07:00');
  const [minutes, setMinutes] = useState<number>(cohort.sessionMinutes ?? 60);
  const [trainerId, setTrainerId] = useState('');
  const [reason, setReason] = useState('');
  return (
    <div className="grid cols-2">
      <div className="stack">
        <strong>Publish live session schedule</strong>
        <div className="row">
          {WEEKDAYS.map((d, i) => (
            <label key={d} className="row small" style={{ gap: 4 }}>
              <input type="checkbox" checked={days.includes(i)} onChange={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])} />{d}
            </label>
          ))}
        </div>
        <div className="row">
          <label className="field">Start time (IST)<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
          <label className="field">Minutes<input type="number" min={60} max={75} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></label>
        </div>
        <button className="btn primary" disabled={busy || days.length === 0 || !cohort.trainerId}
          onClick={() => run(async () => {
            const r = await api<{ created: number; clashes: string[] }>(`/admin/cohorts/${cohort.id}/sessions`, { body: { weekdays: days, startTime: time, durationMin: minutes, timeZone: 'Asia/Kolkata' } });
            if (r.clashes.length) throw new Error(`Created ${r.created} sessions. ${r.clashes.length} day(s) clashed with the trainer's calendar: ${r.clashes.slice(0, 5).join(', ')}`);
          }, 'Schedule published. Members are notified.').then(onDone)}>
          Create sessions for the cohort
        </button>
        {!cohort.trainerId && <span className="muted small">Assign a trainer first.</span>}
      </div>
      <div className="stack">
        <strong>Change trainer</strong>
        <select value={trainerId} onChange={(e) => setTrainerId(e.target.value)} aria-label="New trainer">
          <option value="">Choose trainer…</option>
          {trainers.filter((t) => t.ready && t.id !== cohort.trainerId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <input placeholder="Reason (audit log)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn" disabled={busy || !trainerId || reason.trim().length < 3}
          onClick={() => run(() => api(`/admin/cohorts/${cohort.id}/substitute`, { body: { trainerId, reason: reason.trim() } }), 'Trainer changed. Members and both trainers are notified.').then(onDone)}>
          Substitute trainer
        </button>
        <Notice message={message} />
      </div>
    </div>
  );
}

function Sessions() {
  const [status, setStatus] = useState('');
  const list = useApi<{ sessions: any[]; videoConfigured: boolean }>(`/admin/sessions${status ? `?status=${status}` : ''}`);
  const { busy, message, run } = useAction();
  if (!list.data) return <Loading error={list.error} loading />;
  return (
    <div className="stack">
      {!list.data.videoConfigured && <div className="notice info">In-app video is not configured. Add LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET to the API service to open rooms.</div>}
      <div className="tabs" role="tablist">
        {['', 'SCHEDULED', 'LIVE', 'COMPLETED', 'MEMBER_NO_SHOW', 'TRAINER_NO_SHOW', 'CANCELED'].map((st) => (
          <button key={st || 'all'} role="tab" aria-selected={status === st} className={status === st ? 'active' : ''} onClick={() => setStatus(st)}>{st ? st.replace(/_/g, ' ').toLowerCase() : 'All'}</button>
        ))}
      </div>
      <Notice message={message} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Type</th><th>Trainer</th><th>Member / cohort</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead>
          <tbody>
            {list.data.sessions.length === 0 && <tr><td colSpan={7} className="empty">No sessions in this range.</td></tr>}
            {list.data.sessions.map((s) => {
              const past = new Date(s.startsAt).getTime() < Date.now();
              return (
                <tr key={s.id}>
                  <td className="small">{date(s.startsAt)}<div className="muted">{s.durationMin} min</div></td>
                  <td>{s.kind === 'PT' ? '1:1' : 'Group'}{s.usesCredit && <div className="muted small">credit</div>}</td>
                  <td>{s.trainer}</td>
                  <td>{s.member ?? s.cohort}</td>
                  <td><Status value={s.status} />{s.lateCancel && <div className="muted small">late cancel</div>}</td>
                  <td className="small">{s.trainerJoined ? 'trainer ✓' : 'trainer —'} · {s.joined} member(s)</td>
                  <td>
                    <div className="row">
                      {!past && s.status === 'SCHEDULED' && (
                        <button className="btn sm" disabled={busy} onClick={() => {
                          const reason = window.prompt('Reason for cancelling (members are notified):');
                          if (reason && reason.trim().length >= 3) void run(() => api(`/admin/sessions/${s.id}/cancel`, { body: { reason: reason.trim() } }), 'Session cancelled').then(list.reload);
                        }}>Cancel</button>
                      )}
                      {past && ['SCHEDULED', 'LIVE', 'COMPLETED'].includes(s.status) && (
                        <button className="btn sm" disabled={busy} onClick={() => {
                          const note = window.prompt('Mark as trainer no-show? The member gets a credit and earnings for it are reversed. Add a note:');
                          if (note && note.trim().length >= 3) void run(() => api(`/admin/sessions/${s.id}/outcome`, { body: { outcome: 'TRAINER_NO_SHOW', note: note.trim() } }), 'Marked as trainer no-show').then(list.reload);
                        }}>Trainer no-show</button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button className="btn sm" disabled={busy} onClick={() => run(() => api('/admin/jobs/coaching', { body: {} }), 'Wrap-up, reminders and earnings eligibility ran.').then(list.reload)}>Run session wrap-up now</button>
        <span className="muted small">Runs automatically every 10 minutes.</span>
      </div>
    </div>
  );
}
