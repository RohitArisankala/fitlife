'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { APPLICATION_STATUS_LABEL, type ApplicationStatus } from '@gym/shared';
import { Loading, Notice, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

const ACTION_LABEL: Record<string, string> = {
  UNDER_REVIEW: 'Start review',
  INTERVIEW_SCHEDULED: 'Schedule interview',
  INTERVIEW_COMPLETED: 'Record interview result',
  APPROVED: 'Approve',
  REJECTED: 'Reject',
  CHANGES_REQUESTED: 'Request changes',
  SUSPENDED: 'Suspend',
  DEACTIVATED: 'Deactivate',
};

/** Static-site friendly: the application id comes from ?id= instead of a dynamic route segment. */
export default function ApplicationDetailPage() {
  return (
    <Suspense fallback={<div className="empty">Loading…</div>}>
      <ApplicationDetail />
    </Suspense>
  );
}

function ApplicationDetail() {
  const id = useSearchParams().get('id') ?? '';
  const { data, error, loading, reload } = useApi<{ application: any }>(`/admin/applications/${id}`);
  const { busy, message, run } = useAction();
  const [action, setAction] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [assessment, setAssessment] = useState('');
  const [score, setScore] = useState(3);

  if (!data) return <Loading error={error} loading={loading} />;
  const a = data.application;
  const needsNote = action && ['REJECTED', 'CHANGES_REQUESTED', 'SUSPENDED'].includes(action);

  async function submit() {
    const body: Record<string, unknown> = { to: action };
    if (note) body.note = note;
    if (action === 'INTERVIEW_SCHEDULED') body.scheduledAt = new Date(scheduledAt).toISOString();
    if (action === 'INTERVIEW_COMPLETED') Object.assign(body, { assessment, score });
    const ok = await run(() => api(`/admin/applications/${id}/transition`, { body }), 'Application updated');
    if (ok) {
      setAction(null);
      setNote('');
      reload();
    }
  }

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head">
        <div>
          <Link href="/trainers" className="small">← All applications</Link>
          <h1>{a.name ?? 'Unnamed applicant'}</h1>
          <div className="row">
            <Status value={APPLICATION_STATUS_LABEL[a.status as ApplicationStatus] ?? a.status} />
            <span className="muted small">{a.contact}</span>
          </div>
        </div>
      </div>
      <Notice message={message} />
      {a.statusReason && <div className="notice info">Last note to applicant: {a.statusReason}</div>}

      <div className="grid cols-2">
        <div className="card">
          <h2>Profile</h2>
          {a.profile ? (
            <dl className="kv">
              <dt>Location</dt><dd>{a.profile.location ?? '—'}</dd>
              <dt>Experience</dt><dd>{a.profile.yearsExperience ?? '—'} years</dd>
              <dt>Languages</dt><dd>{a.profile.languages.join(', ') || '—'}</dd>
              <dt>Specialities</dt><dd>{a.profile.specialities.join(', ') || '—'}</dd>
              <dt>Qualifications</dt><dd>{a.profile.qualifications.join('; ') || '—'}</dd>
              <dt>Bio</dt><dd>{a.profile.bio ?? '—'}</dd>
            </dl>
          ) : <p className="muted">No profile yet.</p>}
        </div>

        <div className="card">
          <h2>Verification documents</h2>
          <p className="muted small">Stored privately. Open through a signed link when connected to object storage.</p>
          <table>
            <tbody>
              {a.documents.length === 0 && <tr><td className="muted">No documents uploaded.</td></tr>}
              {a.documents.map((d: any) => (
                <tr key={d.id}>
                  <td><strong>{d.kind.toLowerCase()}</strong><div className="muted small">{d.fileName}</div></td>
                  <td><Status value={d.status} /></td>
                  <td className="num">
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn sm" disabled={busy || d.status === 'VERIFIED'}
                        onClick={() => run(() => api(`/admin/documents/${d.id}/review`, { body: { status: 'VERIFIED' } }), 'Document verified').then(reload)}>
                        Verify
                      </button>
                      <button className="btn sm danger" disabled={busy || d.status === 'REJECTED'}
                        onClick={() => run(() => api(`/admin/documents/${d.id}/review`, { body: { status: 'REJECTED' } }), 'Document rejected').then(reload)}>
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card stack">
        <h2>Decision</h2>
        {a.actions.length === 0 ? (
          <p className="muted">No reviewer actions available in this state.</p>
        ) : (
          <div className="row">
            {a.actions.map((t: string) => (
              <button key={t} className={`btn ${t === 'APPROVED' ? 'primary' : ['REJECTED', 'SUSPENDED', 'DEACTIVATED'].includes(t) ? 'danger' : ''}`}
                onClick={() => setAction(t)} aria-pressed={action === t}>
                {ACTION_LABEL[t] ?? t}
              </button>
            ))}
          </div>
        )}
        {action && (
          <div className="stack" style={{ maxWidth: 560 }}>
            {action === 'INTERVIEW_SCHEDULED' && (
              <label className="field">
                Interview time
                <input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} required />
                <span className="hint">Held in the secure in-app video room. No external meeting links.</span>
              </label>
            )}
            {action === 'INTERVIEW_COMPLETED' && (
              <>
                <label className="field">
                  Assessment
                  <textarea value={assessment} onChange={(e) => setAssessment(e.target.value)} placeholder="Technique knowledge, communication, safety awareness…" />
                </label>
                <label className="field">
                  Score (1–5)
                  <input type="number" min={1} max={5} value={score} onChange={(e) => setScore(Number(e.target.value))} />
                </label>
              </>
            )}
            <label className="field">
              {needsNote ? 'Reason shown to the applicant' : 'Note (optional)'}
              <textarea value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="row">
              <button className="btn primary" disabled={busy || (!!needsNote && !note) || (action === 'INTERVIEW_SCHEDULED' && !scheduledAt) || (action === 'INTERVIEW_COMPLETED' && !assessment)} onClick={submit}>
                Confirm: {ACTION_LABEL[action] ?? action}
              </button>
              <button className="btn" onClick={() => setAction(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h2>Interviews</h2>
          {a.interviews.length === 0 && <p className="muted">None scheduled.</p>}
          {a.interviews.map((i: any) => (
            <div key={i.id} style={{ marginBottom: 12 }}>
              <div className="row"><strong>{date(i.scheduledAt)}</strong><Status value={i.status} /></div>
              {i.assessment && <p className="small">{i.assessment} {i.score ? `· score ${i.score}/5` : ''}</p>}
            </div>
          ))}
        </div>
        <div className="card">
          <h2>History</h2>
          {a.history.map((h: any) => (
            <div key={h.id} className="small" style={{ marginBottom: 6 }}>
              <strong>{APPLICATION_STATUS_LABEL[h.toStatus as ApplicationStatus] ?? h.toStatus}</strong>
              <span className="muted"> · {date(h.createdAt)}</span>
              {h.note && <div className="muted">{h.note}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
