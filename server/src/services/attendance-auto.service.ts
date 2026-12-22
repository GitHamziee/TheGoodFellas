import prisma from '../lib/prisma';
import { addDays, classifyLogin, isOffDay, parseClock, parseOffDays, pktDay, pktDayStart } from '../lib/attendance-time';

/** Login-driven attendance. Same roster rule as payroll: everyone with a login except external buyers and admins. */
const NOT_EMPLOYEES = ['CLIENT', 'ADMIN'];

/** (user, day) pairs already checked in during this process — keeps /auth/me from hitting the DB every time. */
const checkedIn = new Set<string>();

/**
 * Records the first login of the day as PRESENT, or LATE against the company shift start.
 * Later logins the same day, and days HR has already filled in by hand, are left alone.
 * Best-effort: callers fire-and-forget so attendance can never fail a login.
 */
export async function recordCheckIn(userId: string, role: string, at = new Date()): Promise<void> {
  if (NOT_EMPLOYEES.includes(role)) return;
  const day = pktDay(at);
  const key = `${userId}:${day}`;
  if (checkedIn.has(key)) return;

  const policy = await prisma.attendancePolicy.findUnique({ where: { id: 'default' } });
  const shiftStart = parseClock(policy?.shiftStart ?? '07:00') ?? 7 * 60;
  const override = await prisma.workdayOverride.findUnique({ where: { day }, select: { working: true } });
  if (isOffDay(day, parseOffDays(policy?.weeklyOffDays ?? '0'), override ? new Map([[day, override.working]]) : undefined)) {
    checkedIn.add(key);
    return;
  }
  const { type, minutesLate } = classifyLogin(at, shiftStart);
  // skipDuplicates: the (userId, day) unique key makes the first writer win, even across restarts or instances.
  await prisma.attendanceRecord.createMany({
    data: [{ userId, day, type, minutesLate, loginAt: at, auto: true }],
    skipDuplicates: true,
  });
  checkedIn.add(key);
  if (checkedIn.size > 5000) checkedIn.clear();
}

/**
 * Marks FULL_LEAVE (auto) for every salaried employee with no record on a finished working day.
 * Covers each day since the last sweep up to yesterday (PKT); the first ever run covers yesterday only.
 * HR corrects a wrongly marked day by re-saving it, which clears `auto`; the day is never swept twice.
 * Returns how many absences were written.
 */
export async function sweepAbsences(now = new Date()): Promise<number> {
  const yesterday = addDays(pktDay(now), -1);
  const policy = await prisma.attendancePolicy.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
  const last = policy.absenceSweptThrough;
  if (last && last >= yesterday) return 0;

  const offDays = parseOffDays(policy.weeklyOffDays);
  // A long outage is capped at 31 days so a stale checkpoint can't mass-mark the past.
  let from = last ? addDays(last, 1) : yesterday;
  if (from < addDays(yesterday, -30)) from = addDays(yesterday, -30);

  const overrides = await loadOverrides(from, yesterday);
  let written = 0;
  for (let day = from; day <= yesterday; day = addDays(day, 1)) {
    if (isOffDay(day, offDays, overrides)) continue;
    const staff = await prisma.user.findMany({
      where: {
        role: { notIn: NOT_EMPLOYEES as never[] },
        basicSalary: { not: null },
        // Not someone who joined mid-day or later.
        createdAt: { lt: pktDayStart(day) },
        attendanceRecords: { none: { day } },
      },
      select: { id: true },
    });
    if (staff.length === 0) continue;
    const res = await prisma.attendanceRecord.createMany({
      data: staff.map((u) => ({ userId: u.id, day, type: 'FULL_LEAVE' as const, note: 'No login', auto: true })),
      skipDuplicates: true,
    });
    written += res.count;
  }
  await prisma.attendancePolicy.update({ where: { id: 'default' }, data: { absenceSweptThrough: yesterday } });
  return written;
}

/** day -> working? for the dated overrides inside [from, to]. */
export async function loadOverrides(from: string, to: string): Promise<Map<string, boolean>> {
  const rows = await prisma.workdayOverride.findMany({ where: { day: { gte: from, lte: to } }, select: { day: true, working: true } });
  return new Map(rows.map((r) => [r.day, r.working]));
}

/**
 * HR just changed whether `day` is a working day. Keeps already-written attendance consistent:
 * - turned into a day off: drops the automatic rows (logins, absences) so nothing counts against pay;
 *   anything HR wrote by hand stays.
 * - turned into a working day that the absence sweep has already passed: writes the absences it skipped.
 */
export async function reconcileDay(day: string, offNow: boolean, now = new Date()): Promise<void> {
  if (offNow) {
    await prisma.attendanceRecord.deleteMany({ where: { day, auto: true } });
    return;
  }
  const yesterday = addDays(pktDay(now), -1);
  if (day > yesterday) return;
  const policy = await prisma.attendancePolicy.findUnique({ where: { id: 'default' } });
  if (!policy?.absenceSweptThrough || day > policy.absenceSweptThrough) return; // the next sweep covers it
  const staff = await prisma.user.findMany({
    where: { role: { notIn: NOT_EMPLOYEES as never[] }, basicSalary: { not: null }, createdAt: { lt: pktDayStart(day) }, attendanceRecords: { none: { day } } },
    select: { id: true },
  });
  if (staff.length === 0) return;
  await prisma.attendanceRecord.createMany({
    data: staff.map((u) => ({ userId: u.id, day, type: 'FULL_LEAVE' as const, note: 'No login', auto: true })),
    skipDuplicates: true,
  });
}
