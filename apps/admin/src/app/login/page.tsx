'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, tokenStore } from '@/lib/api';

/** Hosted builds ask for the team's staff access key as well as the sign-in code. */
const REQUIRE_ACCESS_KEY = process.env.NEXT_PUBLIC_REQUIRE_ACCESS_KEY === 'true';

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [step, setStep] = useState<'id' | 'code'>('id');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function requestCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ devCode?: string }>('/auth/otp/request', { body: { identifier } });
      setDevCode(r.devCode ?? null);
      setStep('code');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string }>('/auth/otp/verify', {
        body: { identifier, code, app: 'admin', ...(REQUIRE_ACCESS_KEY ? { accessKey } : {}) },
      });
      tokenStore.set(r.token);
      router.replace('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-bar">FITLIFE OPS</div>
        <div className="login-hero">
          <h1>Operations<br />console.</h1>
          <p>Staff only. Sign in with your work email.</p>
        </div>
        <div className="card stack" style={{ marginTop: 8 }}>
        {step === 'id' ? (
          <form className="stack" onSubmit={requestCode}>
            <label className="field">
              Work email
              <input type="email" autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="admin@gym.test" />
            </label>
            <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
          </form>
        ) : (
          <form className="stack" onSubmit={verify}>
            <label className="field">
              6-digit code
              <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={code} onChange={(e) => setCode(e.target.value)} />
              <span className="hint">Sent to {identifier}</span>
            </label>
            {devCode && <div className="notice info">Development code: <strong>{devCode}</strong></div>}
            {REQUIRE_ACCESS_KEY && (
              <label className="field">
                Staff access key
                <input type="password" autoComplete="current-password" required value={accessKey} onChange={(e) => setAccessKey(e.target.value)} />
                <span className="hint">Shared privately with the operations team.</span>
              </label>
            )}
            <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
            <button type="button" className="btn" onClick={() => setStep('id')}>Use a different email</button>
          </form>
        )}
        {error && <div className="notice error" role="alert">{error}</div>}
        </div>
      </div>
    </div>
  );
}
