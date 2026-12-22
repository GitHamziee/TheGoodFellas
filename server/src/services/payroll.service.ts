import prisma from '../lib/prisma';
import type { AttendanceType } from '@prisma/client';
import type { ServiceResult } from '../lib/service-result';
import { frozenOrLive, reopenSnapshot } from '../lib/payroll-snapshot';
import { reconcileDay } from './attendance-auto.service';
import { isOffDay, parseOffDays } from '../lib/attendance-time';
import { BONUS_ROLES, monthReport as bonusMonthReport, type BonusPersonRow } from './bonus.service';
import { logActivity, cleanReason, diffKeys } from '../lib/activity-log';
import { computeSalary, DEFAULT_POLICY, parsePolicyInput, type AttendancePolicyValues, type SalaryBreakdown } from '../lib/payroll-calc';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TYPES: AttendanceType[] = ['LATE', 'FULL_LEAVE', 'HALF_LEAVE', 'PRESENT'];

/** Roles that can be on payroll — everyone with a login except external CLIENT buyers and ADMIN. */
const NOT_EMPLOYEES = ['CLIENT', 'ADMIN'] as const;

export async function getPolicy(): Promise<AttendancePolicyValues> {
  const row = await prisma.attendancePolicy.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
  const { id: _id, updatedAt: _u, absenceSweptThrough: _swept, ...values } = row;
  return { ...DEFAULT_POLICY, ...values } as AttendancePolicyValues;
}

export async function updatePolicy(input: Record<string, unknown>, actorId?: string): Promise<ServiceResult<{ policy: AttendancePolicyValues }>> {
  const parsed = parsePolicyInput(input);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  const before = await getPolicy();
  await prisma.attendancePolicy.upsert({ where: { id: 'default' }, create: { id: 'default', ...parsed.data }, update: parsed.data });
  const diff = diffKeys(before, parsed.data);
  if (Object.keys(diff.updated).length) await logActivity({ actorId, action: 'POLICY_UPDATED', entity: 'POLICY', entityId: 'default', entityLabel: 'Attendance policy', ...diff, reason: input.reason });
  return { data: { policy: await getPolicy() } };
}

function monthOf(value: unknown): string | null {
  const month = typeof value === 'string' && value ? value : new Date().toISOString().slice(0, 7);
  return MONTH_RE.test(month) ? month : null;
}

export async function setBasicSalary(userId: string, value: unknown, actorId?: string, reason?: unknown): Promise<ServiceResult<{ userId: string; basicSalary: number | null }>> {
  let basicSalary: number | null = null;
  if (value !== null && value !== '') {
    const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 100_000_000) return { error: 'basicSalary must be a whole number, 0 or more', status: 400 };
    basicSalary = n;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, name: true, basicSalary: true } });
  if (!user) return { error: 'User not found', status: 404 };
  if ((NOT_EMPLOYEES as readonly string[]).includes(user.role)) return { error: 'Buyer and admin accounts are not on payroll', status: 400 };
  await prisma.user.update({ where: { id: userId }, data: { basicSalary } });
  if (user.basicSalary !== basicSalary) {
    await logActivity({ actorId, action: 'SALARY_SET', entity: 'SALARY', entityId: userId, entityLabel: user.name, previous: { basicSalary: user.basicSalary }, updated: { basicSalary }, reason });
  }
  return { data: { userId, basicSalary } };
}

export type PayrollRow = {
  userId: string;
  name: string;
  role: string;
  /** null when no salary is set — the row carries no calculation. */
  salary: SalaryBreakdown | null;
  /** Manual corrections for the month, newest first (added on top of the report, frozen or not). */
  adjustments: AdjustmentRow[];
  adjustmentTotal: number;
  /** Net salary plus manual adjustments; never below 0. */
  payable: number;
};

export type AdjustmentRow = { id: string; amount: number; reason: string; createdBy: string; createdAt: Date };

/** Basic salary for a calendar month: report ready on the 1st of the next month, paid on the 10th. */
export function salarySchedule(month: string): { reportReadyOn: string; paidOn: string } {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  return { reportReadyOn: `${ym}-01`, paidOn: `${ym}-10` };
}

async function computeSalaryReport(monthInput: unknown): Promise<ServiceResult<{ month: string; reportReadyOn: string; paidOn: string; policy: AttendancePolicyValues; rows: PayrollRow[] }>> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const [policy, users, records] = await Promise.all([
    getPolicy(),
    prisma.user.findMany({
      where: { role: { notIn: [...NOT_EMPLOYEES] } },
      select: { id: true, name: true, role: true, basicSalary: true },
      orderBy: { name: 'asc' },
    }),
    prisma.attendanceRecord.findMany({ where: { day: { startsWith: month } }, select: { userId: true, type: true, minutesLate: true } }),
  ]);
  const byUser = new Map<string, { fullLeaves: number; halfLeaves: number; lates: number[] }>();
  for (const r of records) {
    const a = byUser.get(r.userId) ?? { fullLeaves: 0, halfLeaves: 0, lates: [] };
    if (r.type === 'FULL_LEAVE') a.fullLeaves += 1;
    else if (r.type === 'HALF_LEAVE') a.halfLeaves += 1;
    else if (r.type === 'LATE') a.lates.push(r.minutesLate ?? 0);
    byUser.set(r.userId, a);
  }
  const rows: PayrollRow[] = users.map((u) => ({
    userId: u.id,
    name: u.name,
    role: u.role,
    salary: u.basicSalary == null ? null : computeSalary(u.basicSalary, byUser.get(u.id) ?? { fullLeaves: 0, halfLeaves: 0, lates: [] }, policy),
    adjustments: [],
    adjustmentTotal: 0,
    payable: 0,
  }));
  return { data: { month, ...salarySchedule(month), policy, rows } };
}

export type AttendanceRow = {
  id: string; userId: string; name: string; day: string; type: AttendanceType; minutesLate: number | null; note: string | null;
  /** First login of the day, for automatically recorded rows. */
  loginAt: Date | null;
  /** true until HR edits the row. */
  auto: boolean;
};

/**
 * Who appears on the Attendance grid for a month, plus the two policy values the grid needs.
 * No salary or deduction figures, so it is safe for the Receptionist, who marks attendance
 * but never sees pay. Employees created after the month are left out.
 */
export async function attendanceRoster(monthInput: unknown): Promise<ServiceResult<{ month: string; shiftStart: string; weeklyOffDays: string; employees: { userId: string; name: string; role: string }[] }>> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const [y, m] = month.split('-').map(Number);
  const [policy, users] = await Promise.all([
    getPolicy(),
    prisma.user.findMany({
      where: { role: { notIn: [...NOT_EMPLOYEES] }, createdAt: { lt: new Date(Date.UTC(y, m, 1)) } },
      select: { id: true, name: true, role: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  return { data: { month, shiftStart: policy.shiftStart, weeklyOffDays: policy.weeklyOffDays, employees: users.map((u) => ({ userId: u.id, name: u.name, role: u.role })) } };
}

export async function listRecords(monthInput: unknown): Promise<ServiceResult<{ month: string; records: AttendanceRow[] }>> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const rows = await prisma.attendanceRecord.findMany({
    where: { day: { startsWith: month } },
    select: { id: true, userId: true, day: true, type: true, minutesLate: true, note: true, loginAt: true, auto: true, user: { select: { name: true } } },
    orderBy: [{ day: 'desc' }, { createdAt: 'desc' }],
  });
  return { data: { month, records: rows.map(({ user, ...r }) => ({ ...r, name: user.name })) } };
}

/** One record per employee per day: recording the same day again replaces it. */
export async function saveRecord(input: Record<string, unknown>, actorId: string): Promise<ServiceResult<{ id: string }>> {
  const { userId, day, type, minutesLate, note } = input;
  if (typeof userId !== 'string' || !userId) return { error: 'Employee is required', status: 400 };
  if (typeof day !== 'string' || !DAY_RE.test(day)) return { error: 'day must be yyyy-mm-dd', status: 400 };
  if (typeof type !== 'string' || !TYPES.includes(type as AttendanceType)) return { error: 'Invalid type', status: 400 };
  let minutes: number | null = null;
  if (type === 'LATE') {
    const n = typeof minutesLate === 'number' ? minutesLate : typeof minutesLate === 'string' ? Number(minutesLate) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 600) return { error: 'Minutes late must be a whole number from 1 to 600', status: 400 };
    minutes = n;
  }
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 300) : null;
  const [policy, override] = await Promise.all([getPolicy(), prisma.workdayOverride.findUnique({ where: { day }, select: { working: true } })]);
  if (isOffDay(day, parseOffDays(policy.weeklyOffDays), override ? new Map([[day, override.working]]) : undefined)) {
    return { error: 'That day is a day off. Mark it as a working day first to record attendance on it.', status: 400 };
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, name: true } });
  if (!user) return { error: 'Employee not found', status: 404 };
  if ((NOT_EMPLOYEES as readonly string[]).includes(user.role)) return { error: 'Buyer and admin accounts are not on payroll', status: 400 };
  // auto: false — a hand-saved row is HR's decision, whatever the login hook wrote first.
  const data = { type: type as AttendanceType, minutesLate: minutes, note: text, createdById: actorId, auto: false };
  const old = await prisma.attendanceRecord.findUnique({ where: { userId_day: { userId, day } }, select: { type: true, minutesLate: true, note: true } });
  const row = await prisma.attendanceRecord.upsert({
    where: { userId_day: { userId, day } },
    create: { userId, day, ...data },
    update: data,
    select: { id: true },
  });
  await logActivity({
    actorId,
    action: old ? 'ATTENDANCE_EDITED' : 'ATTENDANCE_ADDED',
    entity: 'ATTENDANCE',
    entityId: row.id,
    entityLabel: `${user.name} · ${day}`,
    previous: old,
    updated: { type, minutesLate: minutes, note: text },
    reason: input.reason ?? text,
  });
  return { data: row };
}

export async function deleteRecord(id: string, actorId?: string, reason?: unknown): Promise<ServiceResult<{ id: string }>> {
  const old = await prisma.attendanceRecord.findUnique({ where: { id }, select: { day: true, type: true, minutesLate: true, note: true, user: { select: { name: true } } } });
  const { count } = await prisma.attendanceRecord.deleteMany({ where: { id } });
  if (!count || !old) return { error: 'Record not found', status: 404 };
  const { user, ...prev } = old;
  await logActivity({ actorId, action: 'ATTENDANCE_DELETED', entity: 'ATTENDANCE', entityId: id, entityLabel: `${user.name} · ${old.day}`, previous: prev, updated: null, reason });
  return { data: { id } };
}

export type CalendarOverride = { day: string; working: boolean; note: string | null };

export async function listCalendar(monthInput: unknown): Promise<ServiceResult<{ month: string; overrides: CalendarOverride[] }>> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const overrides = await prisma.workdayOverride.findMany({ where: { day: { startsWith: month } }, select: { day: true, working: true, note: true }, orderBy: { day: 'asc' } });
  return { data: { month, overrides } };
}

/** working: true / false pins the date; null clears the override so the weekly pattern applies again. */
export async function setCalendarDay(input: Record<string, unknown>, actorId: string): Promise<ServiceResult<{ day: string; working: boolean | null }>> {
  const { day, working, note } = input;
  if (typeof day !== 'string' || !DAY_RE.test(day)) return { error: 'day must be yyyy-mm-dd', status: 400 };
  if (working !== null && typeof working !== 'boolean') return { error: 'working must be true, false or null', status: 400 };
  const prevOverride = await prisma.workdayOverride.findUnique({ where: { day }, select: { working: true, note: true } });
  if (working === null) {
    await prisma.workdayOverride.deleteMany({ where: { day } });
  } else {
    const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : null;
    await prisma.workdayOverride.upsert({ where: { day }, create: { day, working, note: text, createdById: actorId }, update: { working, note: text, createdById: actorId } });
  }
  await logActivity({
    actorId, action: 'CALENDAR_SET', entity: 'CALENDAR', entityId: day, entityLabel: day,
    previous: prevOverride, updated: working === null ? null : { working, note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : null }, reason: input.reason,
  });
  const policy = await getPolicy();
  const override = await prisma.workdayOverride.findUnique({ where: { day }, select: { working: true } });
  await reconcileDay(day, isOffDay(day, parseOffDays(policy.weeklyOffDays), override ? new Map([[day, override.working]]) : undefined));
  return { data: { day, working } };
}

/** Salary report for a month: frozen on the 1st of the following month, live before that. */
export async function monthReport(monthInput: unknown): ReturnType<typeof computeSalaryReport> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const report = await frozenOrLive('SALARY', month, salarySchedule(month).reportReadyOn, 'Asia/Karachi', () => computeSalaryReport(month));
  if ('error' in report) return report;
  // Adjustments are overlaid live so one added after the month froze still shows, with no reopen.
  const adjustments = await prisma.salaryAdjustment.findMany({ where: { month }, orderBy: { createdAt: 'desc' }, select: { id: true, userId: true, amount: true, reason: true, createdBy: true, createdAt: true } });
  const byUser = new Map<string, AdjustmentRow[]>();
  for (const { userId, ...a } of adjustments) byUser.set(userId, [...(byUser.get(userId) ?? []), a]);
  const rows = report.data.rows.map((r) => {
    const list = byUser.get(r.userId) ?? [];
    const adjustmentTotal = list.reduce((sum, a) => sum + a.amount, 0);
    return { ...r, adjustments: list, adjustmentTotal, payable: Math.max(0, (r.salary?.net ?? 0) + adjustmentTotal) };
  });
  return { data: { ...report.data, rows } };
}

export async function addAdjustment(input: Record<string, unknown>, actorId: string): Promise<ServiceResult<{ adjustment: AdjustmentRow }>> {
  const month = monthOf(input.month);
  if (!month || typeof input.month !== 'string') return { error: 'month must be yyyy-mm', status: 400 };
  if (typeof input.userId !== 'string' || !input.userId) return { error: 'Employee is required', status: 400 };
  const n = typeof input.amount === 'number' ? input.amount : typeof input.amount === 'string' && input.amount.trim() !== '' ? Number(input.amount) : NaN;
  if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 100_000_000) return { error: 'Amount must be a whole number other than 0 (negative to deduct)', status: 400 };
  const reason = cleanReason(input.reason);
  if (!reason) return { error: 'A reason is required', status: 400 };
  const [user, actor] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { role: true, name: true } }),
    prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }),
  ]);
  if (!user) return { error: 'Employee not found', status: 404 };
  if ((NOT_EMPLOYEES as readonly string[]).includes(user.role)) return { error: 'Buyer and admin accounts are not on payroll', status: 400 };
  const row = await prisma.salaryAdjustment.create({
    data: { userId: input.userId, month, amount: n, reason, createdById: actorId, createdBy: actor?.name ?? 'Unknown' },
    select: { id: true, amount: true, reason: true, createdBy: true, createdAt: true },
  });
  await logActivity({ actorId, action: 'ADJUSTMENT_ADDED', entity: 'ADJUSTMENT', entityId: row.id, entityLabel: `${user.name} · ${month}`, previous: null, updated: { amount: n }, reason });
  return { data: { adjustment: row } };
}

export async function deleteAdjustment(id: string, actorId: string, reasonInput: unknown): Promise<ServiceResult<{ id: string }>> {
  const old = await prisma.salaryAdjustment.findUnique({ where: { id }, select: { amount: true, reason: true, month: true, user: { select: { name: true } } } });
  if (!old) return { error: 'Adjustment not found', status: 404 };
  const reason = cleanReason(reasonInput);
  if (!reason) return { error: 'A reason is required to remove an adjustment', status: 400 };
  await prisma.salaryAdjustment.delete({ where: { id } });
  await logActivity({ actorId, action: 'ADJUSTMENT_REMOVED', entity: 'ADJUSTMENT', entityId: id, entityLabel: `${old.user.name} · ${old.month}`, previous: { amount: old.amount, reason: old.reason }, updated: null, reason });
  return { data: { id } };
}

export type ActivityRow = { id: string; actorName: string; action: string; entity: string; entityLabel: string | null; previous: unknown; updated: unknown; reason: string | null; createdAt: Date };

/** Newest first; filter by entity and/or a yyyy-mm month. */
export async function listActivity(query: { entity?: unknown; month?: unknown; take?: unknown }): Promise<ServiceResult<{ entries: ActivityRow[] }>> {
  const where: { entity?: string; createdAt?: { gte: Date; lt: Date } } = {};
  if (typeof query.entity === 'string' && query.entity) where.entity = query.entity;
  if (typeof query.month === 'string' && query.month) {
    if (!MONTH_RE.test(query.month)) return { error: 'month must be yyyy-mm', status: 400 };
    const [y, m] = query.month.split('-').map(Number);
    where.createdAt = { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
  }
  const take = Math.min(500, Math.max(1, Number(query.take) || 200));
  const entries = await prisma.activityLog.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, actorName: true, action: true, entity: true, entityLabel: true, previous: true, updated: true, reason: true, createdAt: true },
  });
  return { data: { entries } };
}

export type MyAttendanceEntry = {
  id: string;
  action: string;
  employee: string;
  day: string | null;
  previous: unknown;
  updated: unknown;
  reason: string | null;
  createdAt: Date;
};

/**
 * The attendance entries one person added, edited or deleted in a month (by when they did it),
 * newest first — the Receptionist's own history. Read from the activity log, so it carries
 * attendance type / minutes late / note only, never pay.
 */
export async function myAttendanceActivity(actorId: string, monthInput: unknown): Promise<ServiceResult<{ month: string; entries: MyAttendanceEntry[] }>> {
  const month = monthOf(monthInput);
  if (!month) return { error: 'month must be yyyy-mm', status: 400 };
  const [y, m] = month.split('-').map(Number);
  const rows = await prisma.activityLog.findMany({
    where: { actorId, entity: 'ATTENDANCE', createdAt: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } },
    orderBy: { createdAt: 'desc' },
    take: 1000,
    select: { id: true, action: true, entityLabel: true, previous: true, updated: true, reason: true, createdAt: true },
  });
  const entries = rows.map(({ entityLabel, ...r }) => {
    // entityLabel is "<employee name> · <yyyy-mm-dd>" (see saveRecord / deleteRecord).
    const at = entityLabel?.lastIndexOf(' · ') ?? -1;
    return { ...r, employee: at >= 0 ? entityLabel!.slice(0, at) : (entityLabel ?? '—'), day: at >= 0 ? entityLabel!.slice(at + 3) : null };
  });
  return { data: { month, entries } };
}

export const reopenMonthReport = (month: unknown) => reopenSnapshot('SALARY', month);

export type SalarySheetRow = {
  userId: string;
  name: string;
  role: string;
  /** null when no basic salary is set. */
  basic: number | null;
  attendanceDeduction: number;
  /** Punctuality bonus earned (0 when forfeited). */
  punctualityBonus: number;
  /** Punctuality bonus lost to a met condition. */
  punctualityLost: number;
  /** Manual salary adjustments for the month (signed PKR). */
  adjustment: number;
  /** Basic minus deductions plus punctuality bonus and manual adjustments. */
  basicNet: number;
  sales: {
    approved: number;
    pending: number;
    chargedBack: number;
    net: number;
    threshold: number;
    level: number;
    graded: number;
    modified: number;
    gi: number;
    unclassified: number;
  };
  /** Per-sale bonus beyond the monthly threshold, plus the monthly base once qualified. */
  commission: number;
  /** Sum of the daily-tier bonuses. */
  dailyBonus: number;
  gross: number;
};

/** One row per employee for a month: basic salary and deductions (attendance report) alongside
 * sales and bonus figures (bonus report), merged by person. */
export async function salarySheet(monthInput: unknown): Promise<ServiceResult<{ month: string; reportReadyOn: string; paidOn: string; rows: SalarySheetRow[] }>> {
  const salary = await monthReport(monthInput);
  if ('error' in salary) return salary;
  const rows = await sheetRows(salary.data.month, salary.data.rows, BONUS_ROLES);
  if ('error' in rows) return rows;
  return { data: { month: salary.data.month, reportReadyOn: salary.data.reportReadyOn, paidOn: salary.data.paidOn, rows: rows.data } };
}

/**
 * The caller's own salary-sheet figures for a month — the same pay statement, attendance and
 * sales an admin sees for them on the Salary Report, and nobody else's. Adjustments carry
 * amount, reason and date only.
 */
export type MyAttendanceDay = { day: string; type: AttendanceType; minutesLate: number | null; loginAt: string | null };

export async function mySalary(userId: string, monthInput: unknown): Promise<ServiceResult<{
  month: string; reportReadyOn: string; paidOn: string;
  pay: Omit<PayrollRow, 'adjustments'> & { adjustments: Omit<AdjustmentRow, 'createdBy'>[] };
  sheet: SalarySheetRow;
  attendance: MyAttendanceDay[];
  /** Company shift start, HH:MM Pakistan time. */
  shiftStart: string;
  /** Days of the month nobody is expected in (weekly off days and dated overrides applied). */
  offDays: string[];
}>> {
  const salary = await monthReport(monthInput);
  if ('error' in salary) return salary;
  const row = salary.data.rows.find((r) => r.userId === userId);
  if (!row) return { error: 'You are not on payroll', status: 404 };
  const roles = BONUS_ROLES.filter((r) => r === row.role);
  const sheet = await sheetRows(salary.data.month, [row], roles);
  if ('error' in sheet) return sheet;
  const pay = { ...row, adjustments: row.adjustments.map(({ createdBy: _by, ...a }) => a) };
  // Own records only; HR's note stays off this view.
  const month = salary.data.month;
  const [attendance, overrides] = await Promise.all([
    prisma.attendanceRecord.findMany({
      where: { userId, day: { startsWith: month } },
      select: { day: true, type: true, minutesLate: true, loginAt: true },
      orderBy: { day: 'asc' },
    }),
    prisma.workdayOverride.findMany({ where: { day: { startsWith: month } }, select: { day: true, working: true } }),
  ]);
  const weekly = parseOffDays(salary.data.policy.weeklyOffDays);
  const overrideMap = new Map(overrides.map((o) => [o.day, o.working]));
  const [y, m] = month.split('-').map(Number);
  const offDays: string[] = [];
  for (let d = 1; d <= new Date(Date.UTC(y, m, 0)).getUTCDate(); d++) {
    const day = `${month}-${String(d).padStart(2, '0')}`;
    if (isOffDay(day, weekly, overrideMap)) offDays.push(day);
  }
  return {
    data: {
      month: salary.data.month, reportReadyOn: salary.data.reportReadyOn, paidOn: salary.data.paidOn, pay, sheet: sheet.data[0],
      attendance: attendance.map((a) => ({ ...a, loginAt: a.loginAt ? a.loginAt.toISOString() : null })),
      shiftStart: salary.data.policy.shiftStart,
      offDays,
    },
  };
}

async function sheetRows(month: string, payRows: PayrollRow[], roles: readonly (typeof BONUS_ROLES)[number][]): Promise<ServiceResult<SalarySheetRow[]>> {
  const reports = await Promise.all(roles.map((role) => bonusMonthReport(role, month)));
  const people = new Map<string, BonusPersonRow>();
  const thresholds = new Map<string, number>();
  for (const [i, r] of reports.entries()) {
    if ('error' in r) return r;
    thresholds.set(roles[i], r.data.rules.monthlyThreshold);
    for (const p of r.data.people) people.set(p.userId, p);
  }
  const rows: SalarySheetRow[] = payRows.map((e) => {
    const p = people.get(e.userId);
    const m = p?.monthly;
    const chargedBack = p?.chargedBack ?? 0;
    const net = m?.count ?? 0;
    const commission = m?.total ?? 0;
    const dailyBonus = p?.dailyTotal ?? 0;
    const basicNet = e.payable;
    return {
      userId: e.userId,
      name: e.name,
      role: e.role,
      basic: e.salary?.basic ?? null,
      attendanceDeduction: e.salary?.attendanceDeduction ?? 0,
      punctualityBonus: e.salary?.punctualityBonus ?? 0,
      punctualityLost: e.salary?.punctualityLost ?? 0,
      adjustment: e.adjustmentTotal,
      basicNet,
      sales: {
        approved: net + chargedBack,
        pending: p?.pending ?? 0,
        chargedBack,
        net,
        threshold: thresholds.get(e.role) ?? 0,
        level: m?.extra.level ?? 0,
        graded: m?.extra.graded ?? 0,
        modified: m?.extra.modified ?? 0,
        gi: m?.extra.gi ?? 0,
        unclassified: m?.extra.unclassified ?? 0,
      },
      commission,
      dailyBonus,
      gross: basicNet + commission + dailyBonus,
    };
  });
  return { data: rows };
}
