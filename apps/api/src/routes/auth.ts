import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { STAFF_ROLES, type Role } from '@gym/shared';
import { prisma } from '../db';
import { env, showsCodeOnScreen } from '../env';
import { audit } from '../lib/audit';
import { hashOtp, safeEqual, signToken } from '../lib/auth';
import { forbidden, HttpError, json, parse, unauthorized } from '../lib/http';

export const authRouter = Router();

const identifierSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^\+?[0-9]{10,15}$/.test(v), 'Enter a valid email or mobile number');

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 5;
const MAX_ATTEMPTS = 5;

/** Step 1: send a one-time code to a mobile number or email. */
authRouter.post('/otp/request', async (req, res) => {
  const { identifier } = parse(z.object({ identifier: identifierSchema }), req.body);
  // No SMS/email sender is connected yet. In production only the test list can sign in (the code is
  // shown to them on screen); everyone else gets an honest "not available yet" instead of a code
  // that would never arrive.
  const onScreen = showsCodeOnScreen(identifier);
  if (!onScreen)
    throw new HttpError(503, 'SIGN_IN_UNAVAILABLE', 'Sign-in by SMS or email is not set up yet. Ask the team to add you to the test list.');
  const since = new Date(Date.now() - 15 * 60 * 1000);
  const recent = await prisma.otpCode.count({ where: { identifier, createdAt: { gte: since } } });
  if (recent >= MAX_REQUESTS_PER_WINDOW) throw new HttpError(429, 'RATE_LIMITED', 'Too many codes requested. Try again in 15 minutes.');

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.otpCode.create({
    data: { identifier, codeHash: hashOtp(identifier, code), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
  });
  // Delivery provider (SMS / email) plugs in here. Outside production, or for test-list identifiers
  // in a hosted test environment, the code is returned so testers can sign in.
  if (!env.isProd) console.log(`[otp] ${identifier} → ${code}`);
  res.json({ sent: true, expiresInSec: OTP_TTL_MS / 1000, ...(onScreen ? { devCode: code } : {}) });
});

/**
 * Step 2: verify the code. `app` decides what a first sign-in creates:
 * member → member account; trainer → trainer applicant (never approved); admin → existing staff only.
 */
authRouter.post('/otp/verify', async (req, res) => {
  const body = parse(
    z.object({
      identifier: identifierSchema,
      code: z.string().regex(/^[0-9]{6}$/),
      app: z.enum(['member', 'trainer', 'admin']),
      /** Production console sign-in only: the team's staff access key (STAFF_ACCESS_KEY). */
      accessKey: z.string().max(200).optional(),
    }),
    req.body,
  );
  const otp = await prisma.otpCode.findFirst({
    where: { identifier: body.identifier, consumedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp || otp.attempts >= MAX_ATTEMPTS) throw unauthorized('Code expired. Request a new one.');

  // While sign-in codes are shown on screen (test list), anyone could read a staff code. In production
  // the console therefore also requires the team's staff access key. Wrong keys use up the code's
  // attempts, so guessing is rate-limited like wrong codes.
  if (body.app === 'admin' && env.isProd) {
    if (!env.staffAccessKey) throw forbidden('Console sign-in is disabled until STAFF_ACCESS_KEY is configured on the server.');
    if (!body.accessKey || !safeEqual(hashOtp('staff-key', body.accessKey), hashOtp('staff-key', env.staffAccessKey))) {
      await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      throw unauthorized('Incorrect code or staff access key');
    }
  }

  if (!safeEqual(otp.codeHash, hashOtp(body.identifier, body.code))) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    throw unauthorized('Incorrect code');
  }
  await prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });

  const isEmail = body.identifier.includes('@');
  const where = isEmail ? { email: body.identifier } : { phone: body.identifier };
  let user = await prisma.user.findUnique({ where });
  if (user?.status === 'DELETED') user = null;
  if (user?.status === 'SUSPENDED') throw forbidden('This account is suspended. Contact support.');

  if (body.app === 'admin') {
    const roles = json<Role[]>(user?.roles, []);
    if (!user || !roles.some((r) => STAFF_ROLES.includes(r))) throw forbidden('This account does not have console access');
  } else if (!user) {
    const roles: Role[] = body.app === 'trainer' ? ['TRAINER'] : ['MEMBER'];
    user = await prisma.user.create({ data: { ...where, roles: JSON.stringify(roles) } });
    await audit('user.registered', { kind: 'User', id: user.id }, user.id, { app: body.app });
  }

  if (body.app === 'trainer') {
    const roles = json<Role[]>(user.roles, []);
    if (!roles.includes('TRAINER')) {
      user = await prisma.user.update({ where: { id: user.id }, data: { roles: JSON.stringify([...roles, 'TRAINER']) } });
    }
    // Registration is not approval: create an applicant record in REGISTERED state.
    await prisma.trainerProfile.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
    await prisma.trainerApplication.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
  }
  if (body.app === 'member') {
    await prisma.memberProfile.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
  }

  res.json({
    token: signToken(user.id),
    user: { id: user.id, displayName: user.displayName, email: user.email, phone: user.phone, roles: json<Role[]>(user.roles, []) },
  });
});
