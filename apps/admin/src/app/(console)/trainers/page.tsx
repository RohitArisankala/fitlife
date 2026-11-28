'use client';

import Link from 'next/link';
import { useState } from 'react';
import { APPLICATION_STATUS_LABEL, type ApplicationStatus } from '@gym/shared';
import { Loading, Status } from '@/components/ui';
import { date } from '@/lib/api';
import { useApi } from '@/lib/hooks';

const FILTERS: Array<[string, string]> = [
  ['', 'All'],
  ['SUBMITTED', 'New'],
  ['UNDER_REVIEW', 'Under review'],
  ['INTERVIEW_SCHEDULED', 'Interview scheduled'],
  ['INTERVIEW_COMPLETED', 'Awaiting decision'],
  ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'],
];

export default function TrainerApplications() {
  const [status, setStatus] = useState('');
  const { data, error, loading } = useApi<{ applications: any[] }>(`/admin/applications${status ? `?status=${status}` : ''}`);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Trainer applications</h1>
          <p className="muted">Anyone can apply. Approval requires a completed in-app interview and verified documents.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {FILTERS.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={status === v} className={status === v ? 'active' : ''} onClick={() => setStatus(v)}>
            {label}
          </button>
        ))}
      </div>
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Applicant</th><th>Status</th><th>Documents</th><th>Submitted</th><th>Updated</th></tr>
            </thead>
            <tbody>
              {data.applications.length === 0 && (
                <tr><td colSpan={5} className="empty">No applications in this state.</td></tr>
              )}
              {data.applications.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link href={`/trainers/view?id=${a.id}`}><strong>{a.name ?? 'Unnamed applicant'}</strong></Link>
                    <div className="muted small">{a.contact}</div>
                  </td>
                  <td><Status value={APPLICATION_STATUS_LABEL[a.status as ApplicationStatus] ?? a.status} /></td>
                  <td>{a.documentsVerified}/{a.documents} verified</td>
                  <td>{date(a.submittedAt)}</td>
                  <td>{date(a.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
