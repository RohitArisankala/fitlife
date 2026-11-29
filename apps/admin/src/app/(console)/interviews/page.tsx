'use client';

import Link from 'next/link';
import { Loading } from '@/components/ui';
import { date } from '@/lib/api';
import { useApi } from '@/lib/hooks';

interface Interview { id: string; scheduledAt: string; durationMin: number; applicationId: string; applicant: string; applicantJoined: boolean; reviewerJoined: boolean }

/** Upcoming trainer interviews (PRD §07): reviewers join the secure in-app video room from here. */
export default function Interviews() {
  const { data, error, loading } = useApi<{ interviews: Interview[]; videoConfigured: boolean }>('/admin/interviews');
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Interviews</h1>
          <p className="muted">In-app video interviews with applicants. Nothing is recorded. Record your assessment on the application afterwards.</p>
        </div>
      </div>
      <Loading error={error} loading={loading && !data} />
      {data && !data.videoConfigured && (
        <div className="notice info">In-app video is not configured. Add LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET to the API service.</div>
      )}
      {data && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>When</th><th>Applicant</th><th>In the room</th><th /></tr></thead>
            <tbody>
              {data.interviews.length === 0 && <tr><td colSpan={4} className="empty">No interviews scheduled. Schedule one from a trainer application.</td></tr>}
              {data.interviews.map((i) => {
                const start = new Date(i.scheduledAt).getTime();
                const soon = Date.now() >= start - 60 * 60000;
                return (
                  <tr key={i.id}>
                    <td>{date(i.scheduledAt)}<div className="muted small">{i.durationMin} min</div></td>
                    <td><Link href={`/trainers/view?id=${i.applicationId}`}><strong>{i.applicant}</strong></Link></td>
                    <td className="small">{i.applicantJoined ? 'Applicant joined' : 'Applicant not yet'}{i.reviewerJoined ? ' · reviewer joined' : ''}</td>
                    <td>
                      <Link className={`btn sm ${soon ? 'primary' : ''}`} href={`/interviews/room?id=${i.id}`}>{soon ? 'Join room' : 'Open room early'}</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
