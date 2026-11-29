import { prisma, type Tx } from '../db';
import { pushTo } from './push';

/** In-app inbox entry (PRD §11), also pushed to the person's phones when push is configured. */
export async function notify(userId: string, n: { kind: string; title: string; body: string; link?: string }, tx: Tx = prisma) {
  await tx.notification.create({ data: { userId, kind: n.kind, title: n.title, body: n.body, link: n.link ?? null } });
  void pushTo([userId], n);
}

export async function notifyMany(userIds: string[], n: { kind: string; title: string; body: string; link?: string }, tx: Tx = prisma) {
  if (userIds.length === 0) return;
  const unique = [...new Set(userIds)];
  await tx.notification.createMany({ data: unique.map((userId) => ({ userId, kind: n.kind, title: n.title, body: n.body, link: n.link ?? null })) });
  void pushTo(unique, n);
}

/** Display a UTC instant in the reader's timezone (India by default). */
export function when(at: Date, timeZone = 'Asia/Kolkata') {
  try {
    return at.toLocaleString('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  } catch {
    return at.toISOString();
  }
}
