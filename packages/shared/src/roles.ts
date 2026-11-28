/** Role-based access for the admin console (PRD §10). */
export const ROLES = [
  'MEMBER', 'TRAINER', 'ADMIN', 'SUPPORT', 'CONTENT_EDITOR', 'INTERVIEWER', 'FINANCE', 'MODERATOR',
] as const;
export type Role = (typeof ROLES)[number];

export type Permission =
  | 'users.read'
  | 'users.manage'
  | 'content.edit'
  | 'content.publish'
  | 'trainers.review'
  | 'trainers.approve'
  | 'coaching.manage'
  | 'finance.read'
  | 'finance.refund'
  | 'entitlements.override'
  | 'moderation.manage'
  | 'audit.read';

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  MEMBER: [],
  TRAINER: [],
  ADMIN: [
    'users.read', 'users.manage', 'content.edit', 'content.publish', 'trainers.review', 'trainers.approve',
    'coaching.manage', 'finance.read', 'entitlements.override', 'moderation.manage', 'audit.read',
  ],
  SUPPORT: ['users.read', 'coaching.manage'],
  CONTENT_EDITOR: ['content.edit', 'content.publish'],
  INTERVIEWER: ['trainers.review'],
  // Separation of duties: only FINANCE issues refunds; ADMIN can read finance but not refund.
  FINANCE: ['finance.read', 'finance.refund'],
  MODERATOR: ['moderation.manage'],
};

export function hasPermission(roles: readonly string[], p: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r as Role]?.includes(p));
}

export const STAFF_ROLES: Role[] = ['ADMIN', 'SUPPORT', 'CONTENT_EDITOR', 'INTERVIEWER', 'FINANCE', 'MODERATOR'];
