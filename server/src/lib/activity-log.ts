import type { Prisma } from '@prisma/client';
import prisma from './prisma';

export type ActivityEntity = 'SALARY' | 'POLICY' | 'ATTENDANCE' | 'CALENDAR' | 'BONUS_RULES' | 'BONUS_DAY_RULE' | 'ROLE' | 'ADJUSTMENT';

export type ActivityInput = {
  actorId: string | null | undefined;
  action: string;
  entity: ActivityEntity;
  entityId?: string | null;
  entityLabel?: string | null;
  previous?: unknown;
  updated?: unknown;
  reason?: unknown;
};

/** Optional free-text reason from a request body; trimmed, capped, null when blank. */
export function cleanReason(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : null;
}

const json = (v: unknown) => (v === undefined || v === null ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/** Records one manual change. Never throws — a logging failure must not undo the change itself. */
export async function logActivity(input: ActivityInput): Promise<void> {
  try {
    const actor = input.actorId ? await prisma.user.findUnique({ where: { id: input.actorId }, select: { name: true } }) : null;
    await prisma.activityLog.create({
      data: {
        actorId: input.actorId ?? null,
        actorName: actor?.name ?? 'System',
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        entityLabel: input.entityLabel ?? null,
        previous: json(input.previous),
        updated: json(input.updated),
        reason: cleanReason(input.reason),
      },
    });
  } catch (err) {
    console.error('activity log failed', err);
  }
}

/** Only the keys of `next` whose value differs from `before` — for logging a partial update. */
export function diffKeys<T extends Record<string, unknown>>(before: Record<string, unknown>, next: T): { previous: Record<string, unknown>; updated: Record<string, unknown> } {
  const previous: Record<string, unknown> = {};
  const updated: Record<string, unknown> = {};
  for (const k of Object.keys(next)) {
    if (before[k] !== next[k]) {
      previous[k] = before[k];
      updated[k] = next[k];
    }
  }
  return { previous, updated };
}
