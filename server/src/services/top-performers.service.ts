import type { Role } from '@prisma/client';
import prisma from '../lib/prisma';
import { dayKey, isChargedBack } from './bonus.service';

// Roles that sell, and the Lead column that credits each of them.
const CREDIT = { RETENTION: 'retentionId', CLOSER: 'closerId', JUNIOR_CLOSER: 'juniorCloserId' } as const;
export type PerformerRole = keyof typeof CREDIT;
export const isPerformerRole = (r: unknown): r is PerformerRole => typeof r === 'string' && r in CREDIT;

export type Performer = { userId: string; name: string; count: number };
export type TopPerformers = { role: PerformerRole; weekStart: string; month: string; week: Performer[]; monthly: Performer[] };

const DAY = 86_400_000;

/** Monday (Pacific, same zone as bonuses) of the week containing `day` (yyyy-mm-dd). */
function mondayOf(day: string): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  return new Date(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

function top3(tally: Map<string, Performer>): Performer[] {
  return [...tally.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 3);
}

/**
 * Top three of a role. Week = approved sales (Approval Confirmed, credited to the submission
 * day, same rule as bonuses) this Mon–Sun; month = leads marked PAID (by `closedAt`) this month.
 * Charged-back leads never count. Names and counts only — no lead data, no money.
 */
export async function topPerformers(role: PerformerRole): Promise<TopPerformers> {
  const today = dayKey(new Date());
  const weekStart = mondayOf(today);
  const month = today.slice(0, 7);
  const column = CREDIT[role];
  const typeWhere = role === 'RETENTION' ? { leadType: 'RETENTION' as const } : { leadType: { not: 'RETENTION' as const } };
  // Pad by a week so time-zone offsets can't drop a boundary lead; exact filtering is by dayKey.
  const since = new Date(Date.parse(`${month}-01T00:00:00Z`) - 8 * DAY);
  const select = {
    submittedAt: true, createdAt: true, closedAt: true, status: true,
    retentionId: true, closerId: true, juniorCloserId: true,
    retention: { select: { name: true } }, closer: { select: { name: true } }, juniorCloser: { select: { name: true } },
    _count: { select: { chargeBacks: true } },
  } as const;

  const [approved, paid] = await Promise.all([
    prisma.lead.findMany({
      where: { ...typeWhere, adminStatus: 'APPROVAL_CONFIRMED', [column]: { not: null }, OR: [{ submittedAt: { gte: since } }, { submittedAt: null, createdAt: { gte: since } }] },
      select,
    }),
    prisma.lead.findMany({
      where: { ...typeWhere, paymentStatus: 'PAID', [column]: { not: null }, closedAt: { gte: since } },
      select,
    }),
  ]);

  const nameOf = (l: (typeof approved)[number]) => (role === 'RETENTION' ? l.retention : role === 'CLOSER' ? l.closer : l.juniorCloser)?.name ?? 'Unknown';
  const add = (m: Map<string, Performer>, l: (typeof approved)[number]) => {
    const userId = l[column]!;
    const e = m.get(userId) ?? { userId, name: nameOf(l), count: 0 };
    e.count += 1;
    m.set(userId, e);
  };

  const week = new Map<string, Performer>();
  for (const l of approved) {
    if (isChargedBack(l.status, l._count.chargeBacks)) continue;
    const d = dayKey(l.submittedAt ?? l.createdAt);
    if (d >= weekStart && d <= today) add(week, l);
  }
  const monthly = new Map<string, Performer>();
  for (const l of paid) {
    if (isChargedBack(l.status, l._count.chargeBacks)) continue;
    if (dayKey(l.closedAt!).startsWith(month)) add(monthly, l);
  }
  return { role, weekStart, month, week: top3(week), monthly: top3(monthly) };
}

/** The role whose board a viewer sees: their own. Admin/Manager/HR pick one via `?role=`. */
export function ownBoardRole(role: Role): PerformerRole | null {
  return isPerformerRole(role) ? role : null;
}
