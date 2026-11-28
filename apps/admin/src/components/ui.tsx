'use client';

export function Status({ value }: { value: string }) {
  const v = value.toUpperCase();
  const kind = ['APPROVED', 'PAID', 'ACTIVE', 'PUBLISHED', 'VERIFIED', 'ACCEPTED', 'OPEN', 'CAPTURED', 'COMPLETED'].includes(v)
    ? 'ok'
    : ['REJECTED', 'FAILED', 'REFUNDED', 'SUSPENDED', 'DEACTIVATED', 'CANCELED', 'ARCHIVED', 'ENDED', 'DECLINED'].includes(v)
      ? 'bad'
      : ['PREMIUM'].includes(v)
        ? 'premium'
        : 'warn';
  return <span className={`badge ${kind}`}>{value.replace(/_/g, ' ').toLowerCase()}</span>;
}

export function Notice({ message }: { message: { kind: 'ok' | 'error'; text: string } | null }) {
  if (!message) return null;
  return (
    <div className={`notice ${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </div>
  );
}

export function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <div className="notice error" role="alert">{error}</div>;
  if (loading) return <div className="empty">Loading…</div>;
  return null;
}

export function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}
