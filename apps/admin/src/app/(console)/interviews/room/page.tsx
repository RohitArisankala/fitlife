'use client';

import '@livekit/components-styles';
import { LiveKitRoom, VideoConference } from '@livekit/components-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Join { url: string; token: string; role: string; interview: { id: string; scheduledAt: string; durationMin: number } }

/** Reviewer's interview room in the browser (PRD §07/§09). The API checks the reviewer's permission. */
export default function InterviewRoomPage() {
  return (
    <Suspense fallback={<div className="empty">Loading…</div>}>
      <InterviewRoom />
    </Suspense>
  );
}

function InterviewRoom() {
  const id = useSearchParams().get('id') ?? '';
  const [join, setJoin] = useState<Join | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(false);

  const connect = useCallback(async () => {
    setError(null);
    setLeft(false);
    try {
      setJoin(await api<Join>('/video/token', { body: { kind: 'interview', id } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    if (id) void connect();
  }, [id, connect]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Interview room</h1>
          <p className="muted">Secure in-app video. Not recorded. The applicant joins from the FitLife Coach app.</p>
        </div>
        <Link className="btn" href="/interviews">Back to interviews</Link>
      </div>
      {error && <div className="notice error" role="alert">{error} <button className="btn sm" onClick={connect}>Try again</button></div>}
      {left && <div className="notice info">You left the room. <button className="btn sm primary" onClick={connect}>Rejoin</button></div>}
      {join && !left && (
        <div data-lk-theme="default" style={{ height: '72vh', borderRadius: 18, overflow: 'hidden' }}>
          <LiveKitRoom
            serverUrl={join.url}
            token={join.token}
            connect
            audio
            video
            options={{ adaptiveStream: true, dynacast: true }}
            onDisconnected={() => setLeft(true)}
            onError={(e) => setError(e.message)}
            style={{ height: '100%' }}
          >
            <VideoConference />
          </LiveKitRoom>
        </div>
      )}
      <p className="muted small">After the interview, record the assessment and score on the application (Interview completed).</p>
    </div>
  );
}
