import { describe, expect, it } from 'vitest';
import { computeSalary, DEFAULT_POLICY, parsePolicyInput } from '../src/lib/payroll-calc';

// 60,000 / 30 days = 2,000 a day; / 600 minutes = 3.33 a minute.
const BASIC = 60_000;
const none = { fullLeaves: 0, halfLeaves: 0, lates: [] as number[] };
const p = { ...DEFAULT_POLICY, punctPenaltyValue: 1000 }; // 1,000 punctuality bonus on top of basic

describe('computeSalary', () => {
  it('charges nothing for a clean month', () => {
    const s = computeSalary(BASIC, none, p);
    expect(s.totalDeduction).toBe(0);
    expect(s.punctualityBonus).toBe(1000);
    expect(s.net).toBe(BASIC + 1000);
  });

  it('pays one full-day leave', () => {
    const s = computeSalary(BASIC, { ...none, fullLeaves: 1 }, p);
    expect(s.paidFullDays).toBe(1);
    expect(s.leaveDeduction).toBe(0);
  });

  it('deducts the second full day but is not a punctuality case until 2 unpaid', () => {
    const s = computeSalary(BASIC, { ...none, fullLeaves: 2 }, p);
    expect(s.unpaidFullDays).toBe(1);
    expect(s.leaveDeduction).toBe(2000);
    expect(s.punctualityLost).toBe(0);
  });

  it('three unpaid days: 2 unpaid triggers the punctuality penalty, shown separately', () => {
    const s = computeSalary(BASIC, { ...none, fullLeaves: 3 }, p);
    expect(s.leaveDeduction).toBe(4000);
    expect(s.punctualityLost).toBe(1000);
    expect(s.punctualityBonus).toBe(0);
    expect(s.attendanceDeduction).toBe(4000);
    expect(s.totalDeduction).toBe(4000);
    expect(s.net).toBe(BASIC - 4000);
  });

  it('allows one half-day instead of a full day, whichever is better', () => {
    const s = computeSalary(BASIC, { ...none, halfLeaves: 1 }, p);
    expect(s.leaveDeduction).toBe(0);
    const both = computeSalary(BASIC, { ...none, fullLeaves: 1, halfLeaves: 1 }, p);
    expect(both.leaveDeduction).toBe(1000); // full day free, half day unpaid
  });

  it('two half-days: one paid, one deducted, and a punctuality case', () => {
    const s = computeSalary(BASIC, { ...none, halfLeaves: 2 }, p);
    expect(s.leaveDeduction).toBe(1000);
    expect(s.punctualityLost).toBe(1000);
    expect(s.punctualityBonus).toBe(0);
  });

  it('three short lates are free; lates at or under the threshold never cost', () => {
    expect(computeSalary(BASIC, { ...none, lates: [9, 9, 9] }, p).lateDeduction).toBe(0);
    expect(computeSalary(BASIC, { ...none, lates: [4, 4, 4, 4, 4] }, p).lateDeduction).toBe(0);
  });

  it('a fourth late is charged per minute and forfeits the punctuality bonus', () => {
    const s = computeSalary(BASIC, { ...none, lates: [9, 9, 9, 6] }, p);
    expect(s.lateDeduction).toBe(20); // 6 min * 3.33
    expect(s.punctualityLost).toBe(1000);
    expect(s.punctualityBonus).toBe(0);
  });

  it('one late up to 30 minutes is free as the alternative', () => {
    const s = computeSalary(BASIC, { ...none, lates: [28] }, p);
    expect(s.lateDeduction).toBe(0);
    expect(s.punctualityLost).toBe(0);
  });

  it('a late over 30 minutes is charged and forfeits the punctuality bonus', () => {
    const s = computeSalary(BASIC, { ...none, lates: [45] }, p);
    expect(s.lateDeduction).toBe(150);
    expect(s.punctualityLost).toBe(1000);
    expect(s.punctualityBonus).toBe(0);
  });

  it('EXCESS basis charges only minutes beyond the threshold', () => {
    const s = computeSalary(BASIC, { ...none, lates: [45] }, { ...p, lateDeductBasis: 'EXCESS' });
    expect(s.lateDeduction).toBe(137); // 41 min
  });

  it('percent bonus, forfeited, and deductions cap at basic', () => {
    const s = computeSalary(BASIC, { ...none, fullLeaves: 3 }, { ...p, punctPenaltyType: 'PERCENT', punctPenaltyValue: 5 });
    expect(s.punctualityAmount).toBe(3000);
    expect(s.punctualityLost).toBe(3000);
    const tiny = computeSalary(1000, { ...none, fullLeaves: 40 }, { ...p, punctPenaltyValue: 0 });
    expect(tiny.net).toBe(0);
    const clean = computeSalary(BASIC, none, { ...p, punctPenaltyType: 'PERCENT', punctPenaltyValue: 5 });
    expect(clean.net).toBe(BASIC + 3000);
  });

  it('a condition set to 0 is switched off', () => {
    const s = computeSalary(BASIC, { ...none, halfLeaves: 2 }, { ...p, punctHalfDays: 0 });
    expect(s.punctualityLost).toBe(0);
  });
});

describe('parsePolicyInput', () => {
  it('accepts valid partial input and rejects bad values', () => {
    expect(parsePolicyInput({ freeFullDays: '2', lateDeductBasis: 'EXCESS' })).toEqual({ data: { freeFullDays: 2, lateDeductBasis: 'EXCESS' } });
    expect('error' in parsePolicyInput({ shiftHours: 0 })).toBe(true);
    expect('error' in parsePolicyInput({ freeFullDays: -1 })).toBe(true);
    expect('error' in parsePolicyInput({ punctPenaltyType: 'X' })).toBe(true);
  });
});
