/** Bonus days follow Pakistan time, same as the server, whatever the browser's own zone is. */
export const BONUS_TIME_ZONE = 'Asia/Karachi';

export function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BONUS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function currentMonth(): string {
  return todayKey().slice(0, 7);
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export type BonusWeekRow = { weekStart: string; weekEnd: string; payoutDay: string; count: number; bonus: number };

function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + by)).toISOString().slice(0, 10);
}

/** Daily rows folded into Monday–Saturday weeks. Days sharing a payout Thursday are one week; the
 * week's bonus is the sum of its daily bonuses, paid that Thursday (the one after the week ends). */
export function groupWeeks(days: { day: string; count: number; bonus: number; payoutDay: string }[]): BonusWeekRow[] {
  const byPayout = new Map<string, BonusWeekRow>();
  for (const d of days) {
    const row = byPayout.get(d.payoutDay) ?? { weekStart: shiftDay(d.payoutDay, -10), weekEnd: shiftDay(d.payoutDay, -5), payoutDay: d.payoutDay, count: 0, bonus: 0 };
    row.count += d.count;
    row.bonus += d.bonus;
    byPayout.set(d.payoutDay, row);
  }
  return [...byPayout.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export function addDays(day: string, by: number): string {
  return shiftDay(day, by);
}

/** Monday (yyyy-mm-dd) of the week an ISO day falls in. */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const since = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return shiftDay(day, -since);
}

/** "Dec 7" style label. */
export function shortDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
