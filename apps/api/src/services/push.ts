import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { prisma } from '../db';
import { env } from '../env';

/**
 * Push notifications through Firebase Cloud Messaging. Every in-app inbox entry is also pushed to
 * the person's devices when FCM is configured. Payloads carry a title, a short body and an in-app
 * link — never health data or message contents beyond a short preview the person would see anyway.
 */

export type Sender = (tokens: string[], n: { title: string; body: string; link?: string }) => Promise<{ invalid: string[] }>;

let app: App | null = null;
function firebase(): App | null {
  if (!env.firebaseServiceAccount) return null;
  if (app) return app;
  const raw = env.firebaseServiceAccount.trim().startsWith('{') ? env.firebaseServiceAccount : Buffer.from(env.firebaseServiceAccount, 'base64').toString('utf8');
  app = getApps()[0] ?? initializeApp({ credential: cert(JSON.parse(raw)) });
  return app;
}

const fcmSender: Sender = async (tokens, n) => {
  const a = firebase();
  if (!a) return { invalid: [] };
  const r = await getMessaging(a).sendEachForMulticast({
    tokens,
    notification: { title: n.title, body: n.body.slice(0, 180) },
    data: n.link ? { link: n.link } : {},
    android: { priority: 'high', notification: { channelId: 'default' } },
  });
  const invalid: string[] = [];
  r.responses.forEach((x, i) => {
    const code = x.error?.code ?? '';
    if (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token') || code.includes('invalid-argument')) invalid.push(tokens[i]);
  });
  return { invalid };
};

let sender: Sender | null = null;
export function setPushSender(s: Sender | null) {
  sender = s;
}
export const pushConfigured = () => !!sender || !!env.firebaseServiceAccount;

export async function pushTo(userIds: string[], n: { title: string; body: string; link?: string }) {
  if (!pushConfigured() || userIds.length === 0) return;
  const tokens = await prisma.pushToken.findMany({ where: { userId: { in: [...new Set(userIds)] }, disabledAt: null }, select: { token: true } });
  if (tokens.length === 0) return;
  try {
    const { invalid } = await (sender ?? fcmSender)(tokens.map((t) => t.token), n);
    if (invalid.length) await prisma.pushToken.updateMany({ where: { token: { in: invalid } }, data: { disabledAt: new Date() } });
  } catch (e) {
    console.error('[push]', e instanceof Error ? e.message : e);
  }
}
