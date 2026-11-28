import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { hasPermission, type Permission, type Role, STAFF_ROLES } from '@gym/shared';
import { prisma } from '../db';
import { env } from '../env';
import { forbidden, json, unauthorized } from './http';

export interface AuthUser {
  id: string;
  roles: Role[];
  status: string;
  timezone: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, env.jwtSecret, { expiresIn: '30d' });
}

export function hashOtp(identifier: string, code: string): string {
  return crypto.createHmac('sha256', env.otpSecret).update(`${identifier}:${code}`).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Loads the user on every request so suspensions and role changes apply immediately. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  // Already authenticated earlier in this request (routers sharing a path) — skip the extra lookup.
  if (req.user) {
    next();
    return;
  }
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  let sub: string;
  try {
    sub = (jwt.verify(header.slice(7), env.jwtSecret) as { sub: string }).sub;
  } catch {
    throw unauthorized('Session expired. Please sign in again.');
  }
  const user = await prisma.user.findUnique({ where: { id: sub } });
  if (!user || user.status === 'DELETED') throw unauthorized();
  if (user.status === 'SUSPENDED') throw forbidden('This account is suspended. Contact support.');
  req.user = { id: user.id, roles: json<Role[]>(user.roles, []), status: user.status, timezone: user.timezone };
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!req.user.roles.some((r) => roles.includes(r))) throw forbidden();
    next();
  };
}

export const requireStaff = requireRole(...STAFF_ROLES);

export function requirePermission(p: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw unauthorized();
    if (!hasPermission(req.user.roles, p)) throw forbidden(`Missing permission: ${p}`);
    next();
  };
}

export function me(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
