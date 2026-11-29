'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

const DEFAULT_RULES = `An active day is any day you complete a workout in the app, reach your daily step goal, or check in with something active you did (a walk, yoga, sport).
Finish with the required number of active days to earn the challenge badge and free Premium days. Rewards are added automatically when the challenge ends.
Weight and body measurements are never used. Rest days are part of training — you don't need to be active every day.
Leaderboards are opt-in and show first names and active days only.`;

/** 60-day challenges (PRD §09): published eligibility rules, consistency-based rewards (badge + Premium days). */
export default function Challenges() {
  const { data, error, reload } = useApi<{ challenges: any[] }>('/admin/challenges');
  const { busy, message, run } = useAction();
  const [form, setForm] = useState({ title: '', description: '', rules: DEFAULT_RULES, startsAt: '', durationDays: 60, joinWindowDays: 7, activeDaysRequired: 40, rewardPremiumDays: 30, badgeCode: '' });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(() => api('/admin/challenges', { body: { ...form, startsAt: new Date(form.startsAt).toISOString() } }), 'Draft created. Check the rules, then publish.');
    if (ok) {
      setForm({ ...form, title: '', description: '', startsAt: '', badgeCode: '' });
      void reload();
    }
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Challenges</h1>
          <p className="muted">Rules are locked once published. Finishers get a badge and free Premium days automatically when the challenge ends.</p>
        </div>
      </div>
      <Notice message={message} />
      <div className="grid" style={{ gridTemplateColumns: '2fr 1fr' }}>
        <div className="stack">
          <Loading error={error} loading={!data} />
          {data?.challenges.length === 0 && <div className="empty">No challenges yet.</div>}
          {data?.challenges.map((c) => (
            <div key={c.id} className="card stack">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div className="row"><strong>{c.title}</strong><Status value={c.status} /></div>
                <span className="muted small">{date(c.startsAt)} – {date(c.endsAt)}</span>
              </div>
              <div className="muted small">{c.activeDaysRequired} active days · {c.rewardPremiumDays} Premium days · join by {date(c.joinBy)} · badge <code>{c.badgeCode}</code></div>
              <div className="small">{c.participants} joined · {c.onTrack} active · {c.completed} completed</div>
              <details><summary className="muted small">Published rules</summary><div style={{ whiteSpace: 'pre-wrap' }} className="small">{c.rules}</div></details>
              <div className="row">
                {c.status === 'DRAFT' && <button className="btn sm primary" disabled={busy} onClick={() => run(() => api(`/admin/challenges/${c.id}/publish`, { body: {} }), 'Published. Members were notified.').then(reload)}>Publish</button>}
                {c.status === 'PUBLISHED' && new Date(c.endsAt).getTime() < Date.now() && <button className="btn sm primary" disabled={busy} onClick={() => run(() => api(`/admin/challenges/${c.id}/finalize`, { body: {} }), 'Rewards issued').then(reload)}>Issue rewards now</button>}
                {(c.status === 'DRAFT' || c.status === 'PUBLISHED') && <button className="btn sm" disabled={busy} onClick={() => window.confirm('Cancel this challenge? Participants are notified.') && run(() => api(`/admin/challenges/${c.id}/cancel`, { body: {} }), 'Cancelled').then(reload)}>Cancel</button>}
              </div>
            </div>
          ))}
        </div>
        <form className="card stack" onSubmit={create}>
          <h2>New challenge</h2>
          <label className="field">Title<input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="60-Day Consistency Challenge" /></label>
          <label className="field">Short description<textarea required rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          <label className="field">Start<input required type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} /></label>
          <div className="row">
            <label className="field">Days<input type="number" min={7} max={120} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Number(e.target.value) })} /></label>
            <label className="field">Active days needed<input type="number" min={1} max={120} value={form.activeDaysRequired} onChange={(e) => setForm({ ...form, activeDaysRequired: Number(e.target.value) })} /></label>
          </div>
          <div className="row">
            <label className="field">Join window (days)<input type="number" min={0} max={30} value={form.joinWindowDays} onChange={(e) => setForm({ ...form, joinWindowDays: Number(e.target.value) })} /></label>
            <label className="field">Premium days reward<input type="number" min={0} max={90} value={form.rewardPremiumDays} onChange={(e) => setForm({ ...form, rewardPremiumDays: Number(e.target.value) })} /></label>
          </div>
          <label className="field">Badge code<input required pattern="[a-z0-9-]{3,40}" value={form.badgeCode} onChange={(e) => setForm({ ...form, badgeCode: e.target.value })} placeholder="consistency-jan-2027" /></label>
          <label className="field">Eligibility rules (published)<textarea required rows={8} value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} /></label>
          <button className="btn primary" disabled={busy}>Create draft</button>
        </form>
      </div>
    </div>
  );
}
