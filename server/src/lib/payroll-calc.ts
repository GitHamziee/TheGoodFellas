/** Pure payroll maths — no DB. Amounts are whole PKR. */
import { parseClock } from './attendance-time';

export type AttendancePolicyValues = {
  freeFullDays: number;
  freeHalfDays: number;
  lateShortCount: number;
  lateShortMaxMinutes: number;
  lateLongCount: number;
  lateLongMaxMinutes: number;
  lateDeductThresholdMinutes: number;
  lateDeductBasis: 'FULL' | 'EXCESS';
  shiftHours: number;
  salaryMonthDays: number;
  /** Company shift start, HH:MM Pakistan time — first logins after it are late. */
  shiftStart: string;
  /** Comma-separated weekdays nobody is expected in (0 = Sunday ... 6 = Saturday). */
  weeklyOffDays: string;
  punctUnpaidDays: number;
  punctHalfDays: number;
  punctLateCount: number;
  punctSingleLateMinutes: number;
  punctPenaltyType: 'FIXED' | 'PERCENT';
  punctPenaltyValue: number;
};

export const DEFAULT_POLICY: AttendancePolicyValues = {
  freeFullDays: 1,
  freeHalfDays: 1,
  lateShortCount: 3,
  lateShortMaxMinutes: 10,
  lateLongCount: 1,
  lateLongMaxMinutes: 30,
  lateDeductThresholdMinutes: 4,
  lateDeductBasis: 'FULL',
  shiftHours: 10,
  salaryMonthDays: 30,
  shiftStart: '07:00',
  weeklyOffDays: '0',
  punctUnpaidDays: 2,
  punctHalfDays: 2,
  punctLateCount: 3,
  punctSingleLateMinutes: 30,
  punctPenaltyType: 'FIXED',
  punctPenaltyValue: 0,
};

export type AttendanceInput = {
  fullLeaves: number;
  halfLeaves: number;
  /** One entry per late login, in minutes. */
  lates: number[];
};

export type SalaryBreakdown = {
  basic: number;
  dailyRate: number;
  minuteRate: number;
  fullLeaves: number;
  halfLeaves: number;
  lateLogins: number;
  lateMinutes: number;
  paidFullDays: number;
  paidHalfDays: number;
  unpaidFullDays: number;
  unpaidHalfDays: number;
  coveredLates: number;
  chargedLateMinutes: number;
  leaveDeduction: number;
  lateDeduction: number;
  /** Ordinary attendance deductions: leave + late. */
  attendanceDeduction: number;
  punctualityTriggers: string[];
  /** The punctuality bonus on offer (paid on top of basic). */
  punctualityAmount: number;
  /** Punctuality bonus earned: the full amount, or 0 when a condition was met. */
  punctualityBonus: number;
  /** Punctuality bonus lost to a met condition. */
  punctualityLost: number;
  totalDeduction: number;
  net: number;
};

/** Minutes of one uncovered late login that are charged. */
function chargedMinutes(minutes: number, p: AttendancePolicyValues): number {
  if (minutes <= p.lateDeductThresholdMinutes) return 0;
  return p.lateDeductBasis === 'EXCESS' ? minutes - p.lateDeductThresholdMinutes : minutes;
}

/** Charged minutes after the free allowance: tries both alternatives (several short lates, or a
 * few long ones) and keeps whichever costs the employee less. */
function lateCharge(lates: number[], p: AttendancePolicyValues): { minutes: number; covered: number } {
  const options = [
    { count: p.lateShortCount, eligible: (m: number) => m < p.lateShortMaxMinutes },
    { count: p.lateLongCount, eligible: (m: number) => m <= p.lateLongMaxMinutes },
  ];
  let best = { minutes: Infinity, covered: 0 };
  for (const opt of options) {
    // Cover the most expensive eligible lates first.
    const order = lates.map((m, i) => ({ m, i })).filter((x) => opt.eligible(x.m)).sort((x, y) => y.m - x.m).slice(0, Math.max(0, opt.count));
    const coveredIdx = new Set(order.map((x) => x.i));
    const minutes = lates.reduce((sum, m, i) => sum + (coveredIdx.has(i) ? 0 : chargedMinutes(m, p)), 0);
    if (minutes < best.minutes) best = { minutes, covered: coveredIdx.size };
  }
  return best;
}

export function computeSalary(basicSalary: number, att: AttendanceInput, p: AttendancePolicyValues): SalaryBreakdown {
  const basic = Math.max(0, Math.round(basicSalary));
  const dailyRate = basic / Math.max(1, p.salaryMonthDays);
  const minuteRate = dailyRate / Math.max(1, p.shiftHours * 60);

  // Leave: free full day(s) OR free half day(s), whichever leaves less unpaid time (in days).
  const unpaidOptionA = { full: Math.max(0, att.fullLeaves - p.freeFullDays), half: att.halfLeaves };
  const unpaidOptionB = { full: att.fullLeaves, half: Math.max(0, att.halfLeaves - p.freeHalfDays) };
  const daysA = unpaidOptionA.full + unpaidOptionA.half / 2;
  const daysB = unpaidOptionB.full + unpaidOptionB.half / 2;
  const unpaid = daysA <= daysB ? unpaidOptionA : unpaidOptionB;
  const leaveDays = unpaid.full + unpaid.half / 2;
  const leaveDeduction = Math.round(leaveDays * dailyRate);

  const late = lateCharge(att.lates, p);
  const lateDeduction = Math.round(late.minutes * minuteRate);

  const punctualityTriggers: string[] = [];
  if (p.punctUnpaidDays > 0 && unpaid.full >= p.punctUnpaidDays) punctualityTriggers.push(`${unpaid.full} unpaid days off`);
  if (p.punctHalfDays > 0 && att.halfLeaves >= p.punctHalfDays) punctualityTriggers.push(`${att.halfLeaves} half-days off`);
  if (p.punctLateCount > 0 && att.lates.length > p.punctLateCount) punctualityTriggers.push(`${att.lates.length} late logins`);
  const longest = att.lates.reduce((a, b) => Math.max(a, b), 0);
  if (p.punctSingleLateMinutes > 0 && longest > p.punctSingleLateMinutes) punctualityTriggers.push(`A ${longest}-minute late login`);

  // The punctuality bonus is paid on top of basic and forfeited when any condition is met.
  const punctualityAmount = p.punctPenaltyType === 'PERCENT' ? Math.round((basic * p.punctPenaltyValue) / 100) : p.punctPenaltyValue;
  const punctualityLost = punctualityTriggers.length === 0 ? 0 : punctualityAmount;
  const punctualityBonus = punctualityAmount - punctualityLost;

  const attendanceDeduction = Math.min(basic, leaveDeduction + lateDeduction);
  const totalDeduction = attendanceDeduction;

  return {
    basic,
    dailyRate: Math.round(dailyRate),
    minuteRate: Math.round(minuteRate * 100) / 100,
    fullLeaves: att.fullLeaves,
    halfLeaves: att.halfLeaves,
    lateLogins: att.lates.length,
    lateMinutes: att.lates.reduce((a, b) => a + b, 0),
    paidFullDays: att.fullLeaves - unpaid.full,
    paidHalfDays: att.halfLeaves - unpaid.half,
    unpaidFullDays: unpaid.full,
    unpaidHalfDays: unpaid.half,
    coveredLates: late.covered,
    chargedLateMinutes: late.minutes,
    leaveDeduction,
    lateDeduction,
    attendanceDeduction,
    punctualityTriggers,
    punctualityAmount,
    punctualityBonus,
    punctualityLost,
    totalDeduction,
    net: basic - totalDeduction + punctualityBonus,
  };
}

const INT_KEYS = [
  'freeFullDays', 'freeHalfDays', 'lateShortCount', 'lateShortMaxMinutes', 'lateLongCount', 'lateLongMaxMinutes',
  'lateDeductThresholdMinutes', 'shiftHours', 'salaryMonthDays', 'punctUnpaidDays', 'punctHalfDays', 'punctLateCount',
  'punctSingleLateMinutes', 'punctPenaltyValue',
] as const;

/** Validates a (partial) policy body; returns only the recognised, valid fields. */
export function parsePolicyInput(input: Record<string, unknown>): { data: Partial<AttendancePolicyValues> } | { error: string } {
  const data: Record<string, number | string> = {};
  for (const key of INT_KEYS) {
    const v = input[key];
    if (v === undefined) continue;
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) return { error: `${key} must be a whole number, 0 or more` };
    data[key] = n;
  }
  if (data.shiftHours !== undefined && (data.shiftHours as number) < 1) return { error: 'shiftHours must be at least 1' };
  if (data.salaryMonthDays !== undefined && (data.salaryMonthDays as number) < 1) return { error: 'salaryMonthDays must be at least 1' };
  if (input.lateDeductBasis !== undefined) {
    if (input.lateDeductBasis !== 'FULL' && input.lateDeductBasis !== 'EXCESS') return { error: 'lateDeductBasis must be FULL or EXCESS' };
    data.lateDeductBasis = input.lateDeductBasis;
  }
  if (input.punctPenaltyType !== undefined) {
    if (input.punctPenaltyType !== 'FIXED' && input.punctPenaltyType !== 'PERCENT') return { error: 'punctPenaltyType must be FIXED or PERCENT' };
    data.punctPenaltyType = input.punctPenaltyType;
  }
  if (input.shiftStart !== undefined) {
    if (typeof input.shiftStart !== 'string' || parseClock(input.shiftStart) === null) return { error: 'shiftStart must be HH:MM (24-hour)' };
    data.shiftStart = input.shiftStart;
  }
  if (input.weeklyOffDays !== undefined) {
    const raw = input.weeklyOffDays;
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',').filter((s) => s.trim() !== '') : null;
    if (!list || list.some((v) => !Number.isInteger(Number(v)) || Number(v) < 0 || Number(v) > 6)) return { error: 'weeklyOffDays must be weekday numbers 0-6' };
    data.weeklyOffDays = [...new Set(list.map(Number))].sort().join(',');
  }
  const type = (data.punctPenaltyType ?? input.punctPenaltyType) as string | undefined;
  if (type === 'PERCENT' && (data.punctPenaltyValue as number) > 100) return { error: 'A percentage penalty cannot exceed 100' };
  return { data: data as Partial<AttendancePolicyValues> };
}
