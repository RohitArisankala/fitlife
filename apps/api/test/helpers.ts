import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db';

export const app = createApp();
export const api = () => request(app);

export function uniqueEmail(prefix = 'user') {
  return `${prefix}.${crypto.randomBytes(5).toString('hex')}@test.local`;
}

export async function login(identifier: string, appName: 'member' | 'trainer' | 'admin' = 'member') {
  const r1 = await api().post('/auth/otp/request').send({ identifier });
  if (r1.status !== 200) throw new Error(`otp request failed: ${r1.status} ${JSON.stringify(r1.body)}`);
  const r2 = await api().post('/auth/otp/verify').send({ identifier, code: r1.body.devCode, app: appName });
  if (r2.status !== 200) throw new Error(`otp verify failed: ${r2.status} ${JSON.stringify(r2.body)}`);
  const token: string = r2.body.token;
  return { token, userId: r2.body.user.id as string, auth: { Authorization: `Bearer ${token}` } };
}

export async function newMember() {
  return login(uniqueEmail('member'));
}

export async function buy(
  auth: Record<string, string>,
  productCode: 'PREMIUM_MONTHLY' | 'PT_PACKAGE' | 'GROUP_PACKAGE',
  extra: Record<string, unknown> = {},
) {
  const checkout = await api()
    .post('/billing/checkout')
    .set(auth)
    .set('Idempotency-Key', crypto.randomUUID())
    .send({ productCode, ...extra });
  if (checkout.status !== 201) return { checkout, complete: null };
  const complete = await api().post('/billing/mock/complete').set(auth).send({ orderId: checkout.body.order.id, outcome: 'success' });
  return { checkout, complete };
}

export { prisma };
