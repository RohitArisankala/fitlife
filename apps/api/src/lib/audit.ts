import { prisma, type Tx } from '../db';

/** Audit sensitive actions (PRD §10). Keep `meta` minimal: no health data, no secrets. */
export async function audit(
  action: string,
  target: { kind: string; id: string },
  actorId: string | null,
  meta: Record<string, unknown> = {},
  tx: Tx = prisma,
) {
  await tx.auditEvent.create({
    data: { action, targetKind: target.kind, targetId: target.id, actorId, meta: JSON.stringify(meta) },
  });
}
