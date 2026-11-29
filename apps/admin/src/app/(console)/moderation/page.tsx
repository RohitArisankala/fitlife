'use client';

import { useState } from 'react';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

const REASON: Record<string, string> = { harassment: 'Harassment', spam: 'Spam', off_platform: 'Off-platform', inappropriate: 'Inappropriate', unsafe: 'Unsafe advice', other: 'Other' };

/** Moderation (PRD §09/§10): review queue, appeals, active restrictions and trainer updates. All decisions are audited. */
export default function Moderation() {
  const [tab, setTab] = useState<'reports' | 'appeals' | 'restrictions' | 'trainers'>('reports');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Moderation</h1>
          <p className="muted">Reports from members and trainers, appeals and restrictions. Authors are told the reason; reporters stay anonymous.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(['reports', 'appeals', 'restrictions', 'trainers'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'reports' ? 'Review queue' : t === 'appeals' ? 'Appeals' : t === 'restrictions' ? 'Restrictions' : 'Trainer updates'}
          </button>
        ))}
      </div>
      {tab === 'reports' && <Reports />}
      {tab === 'appeals' && <Appeals />}
      {tab === 'restrictions' && <Restrictions />}
      {tab === 'trainers' && <TrainerUpdates />}
    </div>
  );
}

function Reports() {
  const [status, setStatus] = useState<'OPEN' | 'ACTIONED' | 'DISMISSED' | 'APPEALED'>('OPEN');
  const { data, error, reload } = useApi<{ items: any[] }>(`/admin/moderation/reports?status=${status}`);
  const { busy, message, run } = useAction();
  const [form, setForm] = useState<Record<string, { note: string; kind: string; days: string }>>({});
  const f = (id: string) => form[id] ?? { note: '', kind: 'NO_POSTING', days: '7' };
  const decide = (id: string, action: string) =>
    run(() => api(`/admin/moderation/reports/${id}/decide`, {
      body: { action, note: f(id).note.trim(), ...(action === 'RESTRICT' ? { restriction: { kind: f(id).kind, ...(f(id).days ? { days: Number(f(id).days) } : {}) } } : {}) },
    }), 'Decision saved. The author and reporters were notified.').then(reload);

  return (
    <div className="stack">
      <div className="row">
        {(['OPEN', 'ACTIONED', 'DISMISSED', 'APPEALED'] as const).map((s) => (
          <button key={s} className={`btn sm ${status === s ? 'primary' : ''}`} onClick={() => setStatus(s)}>{s.toLowerCase()}</button>
        ))}
      </div>
      <Notice message={message} />
      <Loading error={error} loading={!data} />
      {data?.items.length === 0 && <div className="empty">Nothing to review.</div>}
      {data?.items.map((it) => (
        <div key={it.id} className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row">
              <span className="badge warn">{it.targetKind.toLowerCase()}</span>
              {it.reasons.map((r: string) => <span key={r} className="badge">{REASON[r] ?? r}</span>)}
              <strong>{it.reports} report{it.reports === 1 ? '' : 's'}</strong>
              {it.content && <Status value={it.content.status} />}
            </div>
            <span className="muted small">{date(it.createdAt)}</span>
          </div>
          {it.subject && <div className="small">Author: <strong>{it.subject.name}</strong>{it.subject.priorActions > 0 && <span className="muted"> · {it.subject.priorActions} earlier action(s)</span>}</div>}
          {it.content ? (
            <div>
              <div className="label">{it.content.context}</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{it.content.body || <span className="muted">(photo only)</span>}</div>
              {it.content.images.length > 0 && (
                <div className="row">{it.content.images.map((u: string) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt="Reported" style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 10 }} /></a>)}</div>
              )}
            </div>
          ) : (
            <div className="muted small">User report. Check their recent activity before acting.</div>
          )}
          {it.details.length > 0 && <div className="muted small">Reporter notes: {it.details.map((d: string) => `“${d}”`).join(' ')}</div>}
          {status === 'OPEN' ? (
            <div className="stack">
              <label className="field">Reason shown to the author (cite the guideline)
                <input value={f(it.id).note} onChange={(e) => setForm({ ...form, [it.id]: { ...f(it.id), note: e.target.value } })} placeholder="e.g. Breaks guideline 2: no contact details or outside payments." />
              </label>
              <div className="row">
                <select value={f(it.id).kind} onChange={(e) => setForm({ ...form, [it.id]: { ...f(it.id), kind: e.target.value } })} aria-label="Restriction">
                  <option value="NO_POSTING">No posting</option>
                  <option value="NO_CHAT">No messages</option>
                  <option value="SUSPENDED_COMMUNITY">Community suspension</option>
                </select>
                <input style={{ width: 90 }} type="number" min={1} max={365} value={f(it.id).days} onChange={(e) => setForm({ ...form, [it.id]: { ...f(it.id), days: e.target.value } })} aria-label="Days" />
                <span className="muted small">days</span>
              </div>
              <div className="row">
                <button className="btn sm" disabled={busy || f(it.id).note.trim().length < 5} onClick={() => decide(it.id, 'DISMISS')}>Dismiss</button>
                {it.targetKind !== 'USER' && <button className="btn sm" disabled={busy || f(it.id).note.trim().length < 5} onClick={() => decide(it.id, 'REMOVE')}>Remove content</button>}
                <button className="btn sm" disabled={busy || f(it.id).note.trim().length < 5} onClick={() => decide(it.id, 'WARN')}>Remove + warn</button>
                <button className="btn sm primary" disabled={busy || f(it.id).note.trim().length < 5} onClick={() => decide(it.id, 'RESTRICT')}>Remove + restrict</button>
              </div>
            </div>
          ) : (
            it.resolution && <div className="muted small">Decision ({it.action?.toLowerCase()}): {it.resolution}</div>
          )}
        </div>
      ))}
    </div>
  );
}

function Appeals() {
  const [status, setStatus] = useState<'OPEN' | 'UPHELD' | 'OVERTURNED'>('OPEN');
  const { data, error, reload } = useApi<{ appeals: any[] }>(`/admin/moderation/appeals?status=${status}`);
  const { busy, message, run } = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <div className="stack">
      <div className="row">
        {(['OPEN', 'UPHELD', 'OVERTURNED'] as const).map((s) => <button key={s} className={`btn sm ${status === s ? 'primary' : ''}`} onClick={() => setStatus(s)}>{s.toLowerCase()}</button>)}
      </div>
      <Notice message={message} />
      <Loading error={error} loading={!data} />
      {data?.appeals.length === 0 && <div className="empty">No appeals.</div>}
      {data?.appeals.map((a) => (
        <div key={a.id} className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>{a.user}</strong>
            <span className="muted small">{date(a.createdAt)}</span>
          </div>
          {a.originalDecision && <div className="small">Original decision: <strong>{String(a.originalDecision.action).toLowerCase()}</strong> — {a.originalDecision.note}</div>}
          <div style={{ whiteSpace: 'pre-wrap' }}>“{a.body}”</div>
          {status === 'OPEN' ? (
            <>
              <label className="field">Note to the member
                <input value={notes[a.id] ?? ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
              </label>
              <div className="row">
                <button className="btn sm" disabled={busy || (notes[a.id] ?? '').trim().length < 5} onClick={() => run(() => api(`/admin/moderation/appeals/${a.id}/decide`, { body: { outcome: 'UPHELD', note: notes[a.id].trim() } }), 'Decision upheld').then(reload)}>Uphold decision</button>
                <button className="btn sm primary" disabled={busy || (notes[a.id] ?? '').trim().length < 5} onClick={() => run(() => api(`/admin/moderation/appeals/${a.id}/decide`, { body: { outcome: 'OVERTURNED', note: notes[a.id].trim() } }), 'Overturned: content restored and restriction lifted').then(reload)}>Overturn</button>
              </div>
              <span className="muted small">Another moderator should review appeals against their own decisions.</span>
            </>
          ) : (
            a.decisionNote && <div className="muted small">Decision: {a.decisionNote}</div>
          )}
        </div>
      ))}
    </div>
  );
}

function Restrictions() {
  const { data, error, reload } = useApi<{ restrictions: any[] }>('/admin/moderation/restrictions');
  const { busy, message, run } = useAction();
  return (
    <div className="stack">
      <Notice message={message} />
      <Loading error={error} loading={!data} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Person</th><th>Restriction</th><th>Reason</th><th>Ends</th><th /></tr></thead>
            <tbody>
              {data.restrictions.length === 0 && <tr><td colSpan={5} className="empty">No active restrictions.</td></tr>}
              {data.restrictions.map((r) => (
                <tr key={r.id}>
                  <td>{r.user}</td>
                  <td>{r.kind.replace(/_/g, ' ').toLowerCase()}</td>
                  <td className="small">{r.reason}</td>
                  <td className="small">{r.endsAt ? date(r.endsAt) : 'Until lifted'}</td>
                  <td><button className="btn sm" disabled={busy} onClick={() => run(() => api(`/admin/moderation/restrictions/${r.id}/revoke`, { body: {} }), 'Lifted').then(reload)}>Lift</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TrainerUpdates() {
  const list = useApi<{ communities: Array<{ id: string; kind: string; name: string }> }>('/community');
  const { busy, message, run } = useAction();
  const [text, setText] = useState('');
  const trainer = list.data?.communities.find((c) => c.kind === 'TRAINER');
  return (
    <div className="card stack">
      <h2>Post to the trainer community</h2>
      <p className="muted small">Approved trainers see this in their app. Use it for coaching updates and policy changes.</p>
      <Notice message={message} />
      {!trainer ? (
        <button className="btn" onClick={() => run(() => api('/admin/communities/trainer', { body: {} }), 'Trainer community created').then(list.reload)}>Create trainer community</button>
      ) : (
        <>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Reminder: complete session notes within 24 hours." />
          <button className="btn primary" disabled={busy || text.trim().length < 3}
            onClick={() => run(async () => { await api(`/community/${trainer.id}/posts`, { body: { body: text.trim(), kind: 'ANNOUNCEMENT' } }); setText(''); }, 'Posted to trainers')}>
            Post announcement
          </button>
        </>
      )}
    </div>
  );
}
