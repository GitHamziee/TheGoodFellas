import { describe, expect, it } from 'vitest';
import { addDays, classifyLogin, isOffDay, parseClock, parseOffDays, pktDay, pktDayStart, pktMinutes } from '../src/lib/attendance-time';

describe('attendance time (Pakistan, UTC+5)', () => {
  it('rolls the day over at midnight PKT, not UTC', () => {
    // 19:30 UTC on the 1st is already 00:30 on the 2nd in Pakistan.
    expect(pktDay(new Date('2026-12-01T19:30:00Z'))).toBe('2026-12-02');
    expect(pktDay(new Date('2026-12-01T18:59:00Z'))).toBe('2026-12-01');
    expect(pktMinutes(new Date('2026-12-01T02:05:00Z'))).toBe(7 * 60 + 5);
  });

  it('pktDayStart is the instant the PKT day begins', () => {
    expect(pktDayStart('2026-12-02').toISOString()).toBe('2026-12-01T19:00:00.000Z');
  });

  it('addDays crosses month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('parses the shift start clock', () => {
    expect(parseClock('07:30')).toBe(450);
    expect(parseClock('7:30')).toBeNull();
    expect(parseClock('24:00')).toBeNull();
  });

  it('classifies a first login against the shift start', () => {
    const start = parseClock('07:00')!;
    expect(classifyLogin(new Date('2026-12-02T02:35:00Z'), start)).toEqual({ type: 'LATE', minutesLate: 35 }); 
  });

  it('on time at or before the start', () => {
    const start = parseClock('07:00')!;
    expect(classifyLogin(new Date('2026-12-02T02:00:00Z'), start)).toEqual({ type: 'PRESENT', minutesLate: null }); // 07:00 PKT
    expect(classifyLogin(new Date('2026-12-01T20:30:00Z'), start)).toEqual({ type: 'PRESENT', minutesLate: null }); // 01:30 PKT
  });

  it('knows off days from weekday numbers', () => {
    const off = parseOffDays('0,6');
    expect(isOffDay('2026-12-06', off)).toBe(true); // Sunday
    expect(isOffDay('2026-12-05', off)).toBe(true); // Saturday
    expect(isOffDay('2026-12-07', off)).toBe(false); // Monday
    expect(parseOffDays('9,x,3')).toEqual(new Set([3]));
  });
});
