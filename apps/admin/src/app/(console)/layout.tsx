'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { hasPermission, type Permission } from '@gym/shared';
import { api, tokenStore } from '@/lib/api';
import { SessionContext, type Session } from '@/lib/session';

const NAV: Array<{ href: string; label: string; perm?: Permission }> = [
  { href: '/', label: 'Overview' },
  { href: '/analytics', label: 'Analytics', perm: 'users.read' },
  { href: '/trainers', label: 'Trainer applications', perm: 'trainers.review' },
  { href: '/interviews', label: 'Interviews', perm: 'trainers.review' },
  { href: '/coaching', label: 'Coaching', perm: 'coaching.manage' },
  { href: '/cases', label: 'Support cases', perm: 'coaching.manage' },
  { href: '/content', label: 'Content studio', perm: 'content.edit' },
  { href: '/moderation', label: 'Moderation', perm: 'moderation.manage' },
  { href: '/challenges', label: 'Challenges', perm: 'moderation.manage' },
  { href: '/ai', label: 'AI coach', perm: 'moderation.manage' },
  { href: '/users', label: 'Users', perm: 'users.read' },
  { href: '/finance', label: 'Finance', perm: 'finance.read' },
  { href: '/payouts', label: 'Payouts', perm: 'finance.read' },
  { href: '/audit', label: 'Audit log', perm: 'audit.read' },
];

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    if (!tokenStore.get()) {
      router.replace('/login');
      return;
    }
    api<{ user: Session }>('/admin/session')
      .then((r) => setSession(r.user))
      .catch(() => router.replace('/login'));
  }, [router]);

  if (!session) return <div className="empty">Loading…</div>;

  return (
    <SessionContext.Provider value={session}>
      <div className="shell">
        <nav className="sidebar" aria-label="Console">
          <div className="logo">FITLIFE OPS</div>
          {NAV.filter((n) => !n.perm || hasPermission(session.roles, n.perm)).map((n) => {
            const active = n.href === '/' ? pathname === '/' : pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
                {n.label}
              </Link>
            );
          })}
          <div className="spacer" />
          <div className="who">
            <div style={{ color: 'var(--on-brick)', fontWeight: 500 }}>{session.displayName ?? session.email}</div>
            <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', marginTop: 2 }}>{session.roles.join(', ')}</div>
            <button
              className="btn sm"
              style={{ marginTop: 8 }}
              onClick={() => {
                tokenStore.clear();
                router.replace('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </nav>
        <main className="main">{children}</main>
      </div>
    </SessionContext.Provider>
  );
}
