/** Pure date maths for automatic attendance — no DB. All attendance days are Pakistan time
 * (UTC+5, no daylight saving), matching how the team keeps its sheet. */

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd of an instant, in Pakistan time. */
export function pktDay(at: Date): string {
  const d = new Date(at.getTime() + PKT_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Minutes since midnight of an instant, in Pakistan time. */
export function pktMinutes(at: Date): number {
  const d = new Date(at.getTime() + PKT_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** The instant a Pakistan-time day begins. */
export function pktDayStart(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) - PKT_OFFSET_MS);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** "07:30" -> 450, or null when malformed. */
export function parseClock(value: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** "0,6" -> {0,6}; entries outside 0-6 are dropped. */
export function parseOffDays(value: string): Set<number> {
  return new Set(
    value
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
  );
}

/** True when nobody is expected on this day (weekday 0 = Sunday). A dated override
 * (day -> working?) beats the weekly pattern, so an off Saturday or a working Saturday is one row. */
export function isOffDay(day: string, offDays: Set<number>, overrides?: ReadonlyMap<string, boolean>): boolean {
  const override = overrides?.get(day);
  if (override !== undefined) return !override;
  const [y, m, d] = day.split('-').map(Number);
  return offDays.has(new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

/** A first login of the day: on time, or late by whole minutes past the shift start. */
export function classifyLogin(at: Date, shiftStartMinutes: number): { type: 'PRESENT' | 'LATE'; minutesLate: number | null } {
  const late = pktMinutes(at) - shiftStartMinutes;
  return late > 0 ? { type: 'LATE', minutesLate: late } : { type: 'PRESENT', minutesLate: null };
}
