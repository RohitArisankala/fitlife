'use client';

import { useState } from 'react';
import { Loading, Notice, Stat, Status } from '@/components/ui';
import { api, date } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';

const KIND_LABEL: Record<string, string> = {
  INPUT_ESCALATED: 'Escalated to a professional',
  OUTPUT_FILTERED: 'Unsafe reply replaced',
  RATE_LIMITED: 'Fair-use limit reached',
  PROVIDER_ERROR: 'AI unavailable (fallback shown)',
  REFUSAL: 'Model declined',
  BUDGET_REACHED: 'Daily budget reached',
};

/** AI coach oversight (PRD §05/§10): cost, safety events and the human review queue. */
export default function AiSafety() {
  const [status, setStatus] = useState<'OPEN' | 'REVIEWED' | 'ACTIONED'>('OPEN');
  const overview = useApi<any>('/admin/ai/overview');
  const reports = useApi<{ reports: any[] }>(`/admin/ai/reports?status=${status}`);
  const events = useApi<{ events: any[] }>('/admin/ai/events?take=50');
  const { busy, message, run } = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});

  async function review(id: string, next: 'REVIEWED' | 'ACTIONED') {
    const ok = await run(() => api(`/admin/ai/reports/${id}/review`, { body: { status: next, note: notes[id] ?? '' } }), 'Review saved.');
    if (ok) {
      await reports.reload();
      await overview.reload();
    }
  }

  const o = overview.data;
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>AI coach</h1>
          <p className="muted">Spend, safety events and member reports. Safety events store a category only, never the member's words.</p>
        </div>
      </div>
      <Loading error={overview.error} loading={overview.loading && !o} />
      {o && (
        <>
          {!o.configured && (
            <div className="notice info">
              The AI model is not configured, so members get reviewed library picks instead. Add <code>ANTHROPIC_API_KEY</code> to the API service to switch it on.
            </div>
          )}
          <div className="grid cols-4">
            <Stat label="Replies · 30 days" value={o.last30Days.replies.toLocaleString('en-IN')} hint={`${o.last30Days.members} members`} />
            <Stat label="Est. spend · 30 days" value={`$${o.last30Days.costUsd.toFixed(2)}`} hint={`Today $${o.todayCostUsd.toFixed(3)} of $${o.dailyBudgetUsd} budget`} />
            <Stat label="Escalated" value={o.last30Days.escalated} hint={`${o.last30Days.filtered} unsafe replies replaced`} />
            <Stat label="Open reports" value={o.openReports} hint={`${o.last30Days.fallbacks} fallback replies`} />
          </div>
          <div className="card">
            <div className="muted small">
              Model <code>{o.model}</code> · fair use {o.limits.free}/day Free, {o.limits.premium}/day Premium · tokens in {o.last30Days.inputTokens.toLocaleString('en-IN')}, out {o.last30Days.outputTokens.toLocaleString('en-IN')}
            </div>
          </div>
        </>
      )}

      <div className="page-head" style={{ marginTop: 8 }}>
        <div>
          <h2>Review queue</h2>
          <p className="muted small">Replies members reported or marked as not helpful. They chose to send these for review.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {(['OPEN', 'REVIEWED', 'ACTIONED'] as const).map((s) => (
          <button key={s} role="tab" aria-selected={status === s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>
            {s === 'OPEN' ? 'To review' : s === 'REVIEWED' ? 'Reviewed' : 'Actioned'}
          </button>
        ))}
      </div>
      <Notice message={message} />
      <Loading error={reports.error} loading={reports.loading && !reports.data} />
      {reports.data && reports.data.reports.length === 0 && <div className="empty">Nothing here.</div>}
      {reports.data?.reports.map((r) => (
        <div key={r.id} className="card stack">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row">
              <Status value={r.rating === 'REPORT' ? 'REPORTED' : 'NOT_HELPFUL'} />
              {r.reason && <span className="badge warn">{r.reason}</span>}
              {r.reply.safety && <span className="badge premium">{r.reply.safety.toLowerCase()}</span>}
              {r.reply.fallback && <span className="badge">fallback</span>}
            </div>
            <span className="muted small">{date(r.createdAt)} · {r.reply.model ?? 'no model'} · {r.reply.promptVersion}</span>
          </div>
          {r.question && (
            <div>
              <div className="label">Member asked</div>
              <div>{r.question}</div>
            </div>
          )}
          <div>
            <div className="label">Coach replied</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{r.reply.content}</div>
            {Array.isArray(r.reply.suggestions) && r.reply.suggestions.length > 0 && (
              <div className="muted small">Suggested: {r.reply.suggestions.map((s: any) => s.title).join(', ')}</div>
            )}
          </div>
          {r.comment && <div className="muted">“{r.comment}”</div>}
          {status === 'OPEN' ? (
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="field" style={{ flex: 1 }}>
                Review note
                <input value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} placeholder="What you found and what changed" />
              </label>
              <button className="btn" disabled={busy || (notes[r.id] ?? '').trim().length < 3} onClick={() => review(r.id, 'REVIEWED')}>No action needed</button>
              <button className="btn primary" disabled={busy || (notes[r.id] ?? '').trim().length < 3} onClick={() => review(r.id, 'ACTIONED')}>Actioned</button>
            </div>
          ) : (
            r.reviewNote && <div className="muted small">Review: {r.reviewNote}</div>
          )}
        </div>
      ))}

      <div className="page-head" style={{ marginTop: 8 }}>
        <div>
          <h2>Safety events · 30 days</h2>
        </div>
      </div>
      {o && o.events.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Event</th><th>Category</th><th>Count</th></tr></thead>
            <tbody>
              {o.events.map((e: any) => (
                <tr key={`${e.kind}${e.category}`}>
                  <td>{KIND_LABEL[e.kind] ?? e.kind}</td>
                  <td><code>{e.category}</code></td>
                  <td>{e.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {events.data && events.data.events.length > 0 && (
        <details>
          <summary className="muted small">Latest {events.data.events.length} events</summary>
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Event</th><th>Category</th></tr></thead>
              <tbody>
                {events.data.events.map((e) => (
                  <tr key={e.id}>
                    <td className="small">{date(e.createdAt)}</td>
                    <td>{KIND_LABEL[e.kind] ?? e.kind}</td>
                    <td><code>{e.category}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      {o && o.events.length === 0 && <div className="empty">No safety events in the last 30 days.</div>}
    </div>
  );
}
