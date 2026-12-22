import { logActivity, diffKeys } from '../lib/activity-log';
import prisma from '../lib/prisma';
import type { Role } from '@prisma/client';
import type { ServiceResult } from '../lib/service-result';
import { frozenOrLive, reopenSnapshot } from '../lib/payroll-snapshot';

/** Roles with bonus rules wired up. Other roles get added here (and their own BonusConfig row). */
export const BONUS_ROLES = ['RETENTION', 'CLOSER', 'JUNIOR_CLOSER'] as const;
export type BonusRole = (typeof BONUS_ROLES)[number];

/** Which Lead column credits a sale to a person of each role. */
const CREDIT_COLUMN = { RETENTION: 'retentionId', CLOSER: 'closerId', JUNIOR_CLOSER: 'juniorCloserId' } as const;

/** Starting rules for a role's first BonusConfig row. Closers / Junior Closers: flat per-sale
 * rates, the first 15 sales of the month are basic and pay nothing, no base, no daily tiers.
 * Level, Graded, Modified and GI each have their own rate; GI covers GTL Graded. Retention keeps schema defaults. */
const NEW_ROLE_DEFAULTS: Partial<Record<BonusRole, BonusRules>> = {
  CLOSER: { monthlyThreshold: 15, monthlyBase: 0, daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0, levelRate: 10_000, gradedRate: 10_000, modifiedRate: 10_000, giRate: 3_500 },
  JUNIOR_CLOSER: { monthlyThreshold: 15, monthlyBase: 0, daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0, levelRate: 10_000, gradedRate: 10_000, modifiedRate: 10_000, giRate: 3_500 },
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** Monthly bonus schedule. Sales are bucketed by the month they were submitted (never by draft
 * date). The report is ready on the 1st of the next month, paid on the 1st of the month after. */
export function bonusSchedule(month: string): { reportReadyOn: string; paidOn: string } {
  const [y, m] = month.split('-').map(Number);
  const first = (offset: number) => {
    const d = new Date(Date.UTC(y, m - 1 + offset, 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`;
  };
  return { reportReadyOn: first(1), paidOn: first(2) };
}

/** A charged-back sale no longer counts, in the month it was submitted. A retained one (accepted
 * again after the charge-back) counts as normal. */
export function isChargedBack(status: string, chargeBackCount: number): boolean {
  return chargeBackCount > 0 && status !== 'ACCEPTED' && status !== 'ASSIGNED_EXTERNAL';
}

/** Whether a charge-back takes the sale away from the credited person's bonus. Retention and Closer
 * lose it only on a 1st-draft charge-back (judged by the latest one); a 2nd draft or later belongs to
 * the Retention Manager, so the sale still counts for them. Junior Closers have no charge-backs: once
 * the closer submits to admin the sale counts for good. A legacy charge-back with no draft counts as 1st. */
export function countsAgainstBonus(role: BonusRole, status: string, chargeBacks: { chargeMonth: number | null }[]): boolean {
  if (role === 'JUNIOR_CLOSER') return false;
  if (!isChargedBack(status, chargeBacks.length)) return false;
  return (chargeBacks[0]?.chargeMonth ?? 1) === 1;
}

/** Bonus days, weeks and months follow Pakistan time — where the team works and payroll runs. A
 * shift (07:00–17:00 PKT) straddles Pacific midnight, so a Pacific day would split it in two. */
export const BONUS_TIME_ZONE = 'Asia/Karachi';

export type BonusRules = {
  monthlyThreshold: number;
  monthlyBase: number;
  daily2: number;
  daily3: number;
  daily4: number;
  daily5: number;
  daily6: number;
  levelRate: number;
  gradedRate: number;
  modifiedRate: number;
  giRate: number;
};

const RULE_KEYS: (keyof BonusRules)[] = [
  'monthlyThreshold', 'monthlyBase', 'daily2', 'daily3', 'daily4', 'daily5', 'daily6', 'levelRate', 'gradedRate', 'modifiedRate', 'giRate',
];

type PlanType = 'LEVEL' | 'GRADED' | 'MODIFIED' | 'GI' | null;
export type ApprovedLead = { id: string; submittedDay: string; planType: PlanType };

const RULE_SELECT = Object.fromEntries(RULE_KEYS.map((k) => [k, true])) as Record<keyof BonusRules, true>;

/** Calendar day (yyyy-mm-dd) an instant falls on in the business time zone. */
export function dayKey(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BONUS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

function utcMs(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** The Thursday bonuses for `day` are paid: work weeks run Monday–Saturday (Sunday is off), paid
 * the Thursday of the following week (Monday + 10 days). A stray Sunday submission stays with the week that just ended. */
export function payoutDay(day: string): string {
  const ms = utcMs(day);
  const sinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  return new Date(ms - sinceMonday * 86_400_000 + 10 * 86_400_000).toISOString().slice(0, 10);
}

/** Daily tier for N approvals submitted on one day: <2 pays nothing, >6 pays the top tier. */
export function dailyBonus(count: number, rules: BonusRules): number {
  if (count >= 6) return rules.daily6;
  if (count === 5) return rules.daily5;
  if (count === 4) return rules.daily4;
  if (count === 3) return rules.daily3;
  if (count === 2) return rules.daily2;
  return 0;
}

export type MonthlyBonus = {
  count: number;
  qualified: boolean;
  base: number;
  extra: { level: number; graded: number; modified: number; gi: number; unclassified: number };
  extraAmount: number;
  total: number;
};

/** Monthly bonus: base once `count` reaches the threshold, then a per-plan rate for every
 * lead beyond it. Leads are ordered by submission day (then id) so "past the threshold" is
 * deterministic. A lead past the threshold with no plan type pays nothing and is reported. */
export function monthlyBonus(leads: ApprovedLead[], rules: BonusRules): MonthlyBonus {
  const sorted = [...leads].sort((a, b) => a.submittedDay.localeCompare(b.submittedDay) || a.id.localeCompare(b.id));
  const extra = { level: 0, graded: 0, modified: 0, gi: 0, unclassified: 0 };
  for (const lead of sorted.slice(rules.monthlyThreshold)) {
    if (lead.planType === 'LEVEL') extra.level += 1;
    else if (lead.planType === 'GRADED') extra.graded += 1;
    else if (lead.planType === 'MODIFIED') extra.modified += 1;
    else if (lead.planType === 'GI') extra.gi += 1;
    else extra.unclassified += 1;
  }
  const qualified = sorted.length >= rules.monthlyThreshold;
  const base = qualified ? rules.monthlyBase : 0;
  const extraAmount = extra.level * rules.levelRate + extra.graded * rules.gradedRate + extra.modified * rules.modifiedRate + extra.gi * rules.giRate;
  return { count: sorted.length, qualified, base, extra, extraAmount, total: base + extraAmount };
}

export async function getRules(role: BonusRole): Promise<BonusRules> {
  const row = await prisma.bonusConfig.findUnique({ where: { role }, select: RULE_SELECT });
  if (row) return row;
  return prisma.bonusConfig.create({ data: { role, ...NEW_ROLE_DEFAULTS[role] }, select: RULE_SELECT });
}

export function parseBonusRole(value: unknown): BonusRole | null {
  return (BONUS_ROLES as readonly unknown[]).includes(value) ? (value as BonusRole) : null;
}

export async function updateRules(role: unknown, input: Record<string, unknown>, actorId?: string): Promise<ServiceResult<{ rules: BonusRules }>> {
  if (!(BONUS_ROLES as readonly unknown[]).includes(role)) return { error: 'Bonuses are not available for that role yet', status: 400 };
  const data: Partial<BonusRules> = {};
  for (const key of RULE_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < 0) return { error: `${key} must be a whole number, 0 or more`, status: 400 };
    if (key === 'monthlyThreshold' && n < 1) return { error: 'monthlyThreshold must be at least 1', status: 400 };
    data[key] = n;
  }
  const before = await getRules(role as BonusRole);
  const rules = await prisma.bonusConfig.upsert({
    where: { role: role as Role },
    create: { role: role as Role, ...NEW_ROLE_DEFAULTS[role as BonusRole], ...data },
    update: data,
    select: RULE_SELECT,
  });
  const diff = diffKeys(before as Record<string, unknown>, data);
  if (Object.keys(diff.updated).length) await logActivity({ actorId, action: 'BONUS_RULES_UPDATED', entity: 'BONUS_RULES', entityId: String(role), entityLabel: `${role} bonus rules`, ...diff, reason: input.reason });
  return { data: { rules } };
}

export type BonusDayRow = { day: string; count: number; bonus: number; payoutDay: string; special?: boolean };

export type DayRule = { day: string; daily2: number; daily3: number; daily4: number; daily5: number; daily6: number };
const DAY_KEYS = ['daily2', 'daily3', 'daily4', 'daily5', 'daily6'] as const;
const DAY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DAY_SELECT = { day: true, daily2: true, daily3: true, daily4: true, daily5: true, daily6: true } as const;

/** Special-day prices for a role, optionally limited to one month (`yyyy-mm`). */
export async function listDayRules(role: BonusRole, month?: string): Promise<DayRule[]> {
  return prisma.bonusDayRule.findMany({
    where: { role, ...(month ? { day: { startsWith: month } } : {}) },
    select: DAY_SELECT,
    orderBy: { day: 'asc' },
  });
}

/** Create or replace the prices for one day. */
export async function saveDayRule(role: unknown, input: Record<string, unknown>, actorId?: string): Promise<ServiceResult<{ rule: DayRule }>> {
  if (!(BONUS_ROLES as readonly unknown[]).includes(role)) return { error: 'Bonuses are not available for that role yet', status: 400 };
  const day = input.day;
  if (typeof day !== 'string' || !DAY_RE.test(day)) return { error: 'day must be yyyy-mm-dd', status: 400 };
  const data = {} as Record<(typeof DAY_KEYS)[number], number>;
  for (const key of DAY_KEYS) {
    const value = input[key];
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    if (!Number.isInteger(n) || n < 0) return { error: `${key} must be a whole number, 0 or more`, status: 400 };
    data[key] = n;
  }
  const old = await prisma.bonusDayRule.findUnique({ where: { role_day: { role: role as Role, day } }, select: DAY_SELECT });
  const rule = await prisma.bonusDayRule.upsert({
    where: { role_day: { role: role as Role, day } },
    create: { role: role as Role, day, ...data },
    update: data,
    select: DAY_SELECT,
  });
  await logActivity({ actorId, action: old ? 'DAY_RULE_EDITED' : 'DAY_RULE_ADDED', entity: 'BONUS_DAY_RULE', entityId: day, entityLabel: `${role} · ${day}`, previous: old, updated: rule, reason: input.reason });
  return { data: { rule } };
}

export async function deleteDayRule(role: BonusRole, day: unknown, actorId?: string, reason?: unknown): Promise<ServiceResult<{ removed: true }>> {
  if (typeof day !== 'string' || !DAY_RE.test(day)) return { error: 'day must be yyyy-mm-dd', status: 400 };
  const old = await prisma.bonusDayRule.findUnique({ where: { role_day: { role, day } }, select: DAY_SELECT });
  const { count } = await prisma.bonusDayRule.deleteMany({ where: { role, day } });
  if (!count) return { error: 'No special prices for that day', status: 404 };
  await logActivity({ actorId, action: 'DAY_RULE_REMOVED', entity: 'BONUS_DAY_RULE', entityId: day, entityLabel: `${role} · ${day}`, previous: old, updated: null, reason });
  return { data: { removed: true } };
}

export type BonusPersonRow = {
  userId: string;
  name: string;
  days: BonusDayRow[];
  dailyTotal: number;
  monthly: MonthlyBonus;
  total: number;
  /** Approved sales of this month lost to a 1st-draft charge-back (Retention / Closer only); left out of every figure. */
  chargedBack: number;
  /** Sales sent to the buyer with no answer yet (label Pending). They earn nothing until Approved. */
  pending: number;
  pendingDays: { day: string; count: number }[];
};

/** Per-person bonus report for one month (`yyyy-mm`, by submission day). Counts RETENTION
 * leads currently labelled Approved or Approval Confirmed, credited to the day they were submitted — not
 * the day the label was set, since approval lags submission by several days. */
async function computeMonthReport(role: BonusRole, month: unknown): Promise<ServiceResult<{ month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; people: BonusPersonRow[] }>> {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'month must be yyyy-mm', status: 400 };
  const [y, m] = month.split('-').map(Number);
  // Pad a day each side so time-zone offsets can't drop a boundary lead; filtered by dayKey below.
  const from = new Date(Date.UTC(y, m - 1, 1) - 86_400_000);
  const to = new Date(Date.UTC(y, m, 1) + 86_400_000);

  const rules = await getRules(role);
  const dayRules = new Map((await listDayRules(role, month)).map((r) => [r.day, r]));
  const column = CREDIT_COLUMN[role];
  const leads = await prisma.lead.findMany({
    where: {
      leadType: role === 'RETENTION' ? 'RETENTION' : { not: 'RETENTION' },
      adminStatus: { in: ['APPROVED', 'APPROVAL_CONFIRMED', 'PENDING'] },
      [column]: { not: null },
      OR: [
        { submittedAt: { gte: from, lt: to } },
        { submittedAt: null, createdAt: { gte: from, lt: to } },
      ],
    },
    select: {
      id: true, planType: true, submittedAt: true, createdAt: true, status: true, adminStatus: true,
      retentionId: true, closerId: true, juniorCloserId: true,
      retention: { select: { name: true } }, closer: { select: { name: true } }, juniorCloser: { select: { name: true } },
      chargeBacks: { select: { chargeMonth: true }, orderBy: { createdAt: 'desc' } },
    },
  });

  const byPerson = new Map<string, { name: string; leads: ApprovedLead[]; chargedBack: number; pending: Map<string, number> }>();
  for (const l of leads) {
    const submittedDay = dayKey(l.submittedAt ?? l.createdAt);
    if (!submittedDay.startsWith(month)) continue;
    const userId = l[column]!;
    const person = role === 'RETENTION' ? l.retention : role === 'CLOSER' ? l.closer : l.juniorCloser;
    const entry = byPerson.get(userId) ?? { name: person?.name ?? 'Unknown', leads: [], chargedBack: 0, pending: new Map<string, number>() };
    if (l.adminStatus === 'PENDING') entry.pending.set(submittedDay, (entry.pending.get(submittedDay) ?? 0) + 1);
    else if (countsAgainstBonus(role, l.status, l.chargeBacks)) entry.chargedBack += 1;
    else entry.leads.push({ id: l.id, submittedDay, planType: l.planType });
    byPerson.set(userId, entry);
  }

  const people: BonusPersonRow[] = [...byPerson.entries()].map(([userId, { name, leads: approved, chargedBack, pending }]) => {
    const perDay = new Map<string, number>();
    for (const l of approved) perDay.set(l.submittedDay, (perDay.get(l.submittedDay) ?? 0) + 1);
    const days = [...perDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, count]) => {
        const special = dayRules.get(day);
        return { day, count, bonus: dailyBonus(count, special ? { ...rules, ...special } : rules), payoutDay: payoutDay(day), ...(special ? { special: true } : {}) };
      });
    const dailyTotal = days.reduce((sum, d) => sum + d.bonus, 0);
    const monthly = monthlyBonus(approved, rules);
    const pendingDays = [...pending.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, count]) => ({ day, count }));
    return { userId, name, days, dailyTotal, monthly, total: dailyTotal + monthly.total, chargedBack, pending: pendingDays.reduce((s, d) => s + d.count, 0), pendingDays };
  });
  people.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return { data: { month, ...bonusSchedule(month), rules, people } };
}

export type BonusReport = { month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; people: BonusPersonRow[] };

/** The month's report: frozen on the 1st of the following month, live before that. */
export async function monthReport(role: BonusRole, month: unknown): Promise<ServiceResult<BonusReport>> {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'month must be yyyy-mm', status: 400 };
  return frozenOrLive(`BONUS:${role}`, month, bonusSchedule(month).reportReadyOn, BONUS_TIME_ZONE, () => computeMonthReport(role, month));
}

export const reopenMonthReport = (role: BonusRole, month: unknown) => reopenSnapshot(`BONUS:${role}`, month);

/** One person's own bonus for a month — the same figures the admin report shows for them, never
 * anyone else's. A person with no approvals gets an all-zero row rather than an empty result. */
export async function myReport(role: BonusRole, userId: string, name: string, month: unknown): Promise<ServiceResult<{ month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; me: BonusPersonRow; weeklyPaid: { payoutDay: string; amount: number }[] }>> {
  const result = await monthReport(role, month);
  if ('error' in result) return result;
  const { rules, people, reportReadyOn, paidOn } = result.data;
  const me = people.find((p) => p.userId === userId) ?? { userId, name, days: [], dailyTotal: 0, monthly: monthlyBonus([], rules), total: 0, chargedBack: 0, pending: 0, pendingDays: [] };
  const paid = await prisma.bonusPayout.findMany({ where: { role, userId }, select: { payoutDay: true, amount: true } });
  return { data: { month: result.data.month, reportReadyOn, paidOn, rules, me, weeklyPaid: paid } };
}

export type MyDayLead = {
  id: string;
  customerName: string;
  planType: PlanType;
  submittedAt: string;
  outcome: 'APPROVED' | 'PENDING' | 'CHARGED_BACK';
};

/** The signed-in person's own credited leads for one submission day — name, plan and outcome only
 * (no phone, no PKR). Same selection and day rule as the month report. */
export async function myDayLeads(role: BonusRole, userId: string, day: unknown): Promise<ServiceResult<{ day: string; leads: MyDayLead[] }>> {
  if (typeof day !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) return { error: 'day must be yyyy-mm-dd', status: 400 };
  const from = new Date(utcMs(day) - 86_400_000);
  const to = new Date(utcMs(day) + 2 * 86_400_000);
  const column = CREDIT_COLUMN[role];
  const rows = await prisma.lead.findMany({
    where: {
      leadType: role === 'RETENTION' ? 'RETENTION' : { not: 'RETENTION' },
      adminStatus: { in: ['APPROVED', 'APPROVAL_CONFIRMED', 'PENDING'] },
      [column]: userId,
      OR: [
        { submittedAt: { gte: from, lt: to } },
        { submittedAt: null, createdAt: { gte: from, lt: to } },
      ],
    },
    select: { id: true, customerName: true, planType: true, submittedAt: true, createdAt: true, status: true, adminStatus: true, chargeBacks: { select: { chargeMonth: true }, orderBy: { createdAt: 'desc' } } },
    orderBy: { createdAt: 'asc' },
  });
  const leads: MyDayLead[] = [];
  for (const l of rows) {
    const at = l.submittedAt ?? l.createdAt;
    if (dayKey(at) !== day) continue;
    const outcome = l.adminStatus === 'PENDING' ? 'PENDING' : countsAgainstBonus(role, l.status, l.chargeBacks) ? 'CHARGED_BACK' : 'APPROVED';
    leads.push({ id: l.id, customerName: l.customerName, planType: l.planType, submittedAt: at.toISOString(), outcome });
  }
  leads.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  return { data: { day, leads } };
}

const addDays = (day: string, by: number) => new Date(utcMs(day) + by * 86_400_000).toISOString().slice(0, 10);

/** What a person is owed for the week paid on `payoutDay` (Thursday), from the live reports of the
 * month(s) the Monday–Saturday week touches. 0 when they have nothing that week. */
async function weekAmount(role: BonusRole, userId: string, payoutDay: string): Promise<number | { error: string; status: number }> {
  const months = new Set([addDays(payoutDay, -10).slice(0, 7), addDays(payoutDay, -5).slice(0, 7)]);
  let total = 0;
  for (const month of months) {
    const report = await monthReport(role, month);
    if ('error' in report) return report;
    const person = report.data.people.find((p) => p.userId === userId);
    for (const d of person?.days ?? []) if (d.payoutDay === payoutDay) total += d.bonus;
  }
  return total;
}

export type BonusPaidRow = { userId: string; payoutDay: string; amount: number; paidBy: string; paidAt: string };

/** Everything already paid for a role — small (people × weeks), so the page gets it whole. */
export async function listPaid(role: BonusRole): Promise<BonusPaidRow[]> {
  const rows = await prisma.bonusPayout.findMany({ where: { role }, include: { paidBy: { select: { name: true } } }, orderBy: { paidAt: 'desc' } });
  return rows.map((r) => ({ userId: r.userId, payoutDay: r.payoutDay, amount: r.amount, paidBy: r.paidBy.name, paidAt: r.paidAt.toISOString() }));
}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `key` is a payout Thursday (yyyy-mm-dd) for a weekly bonus, or a month (yyyy-mm) for the monthly one. */
export async function markPaid(role: BonusRole, userId: unknown, key: unknown, paidById: string): Promise<ServiceResult<{ paid: BonusPaidRow }>> {
  if (typeof userId !== 'string' || typeof key !== 'string') return { error: 'userId and payoutDay are required', status: 400 };
  let amount: number | { error: string; status: number };
  if (MONTH_KEY.test(key)) {
    if (dayKey(new Date()) < bonusSchedule(key).reportReadyOn) return { error: 'The month is not closed yet', status: 400 };
    const report = await monthReport(role, key);
    if ('error' in report) return report;
    amount = report.data.people.find((p) => p.userId === userId)?.monthly.total ?? 0;
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return { error: 'payoutDay must be yyyy-mm-dd or yyyy-mm', status: 400 };
    if (new Date(utcMs(key)).getUTCDay() !== 4) return { error: 'payoutDay must be a Thursday', status: 400 };
    amount = await weekAmount(role, userId, key);
  }
  if (typeof amount !== 'number') return amount;
  if (amount <= 0) return { error: 'Nothing to pay', status: 400 };
  try {
    const row = await prisma.bonusPayout.create({ data: { role, userId, payoutDay: key, amount, paidById }, include: { paidBy: { select: { name: true } } } });
    return { data: { paid: { userId, payoutDay: key, amount: row.amount, paidBy: row.paidBy.name, paidAt: row.paidAt.toISOString() } } };
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') return { error: 'Already marked paid', status: 409 };
    throw err;
  }
}

export async function unmarkPaid(role: BonusRole, userId: unknown, payoutDay: unknown): Promise<ServiceResult<{ removed: true }>> {
  if (typeof userId !== 'string' || typeof payoutDay !== 'string') return { error: 'userId and payoutDay are required', status: 400 };
  const { count } = await prisma.bonusPayout.deleteMany({ where: { role, userId, payoutDay } });
  return count ? { data: { removed: true } } : { error: 'Not marked paid', status: 404 };
}
