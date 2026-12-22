import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ default: {} }));

import { bonusSchedule, countsAgainstBonus, isChargedBack, dailyBonus, dayKey, monthlyBonus, payoutDay, type BonusRules } from '../src/services/bonus.service';

const rules: BonusRules = {
  monthlyThreshold: 15, monthlyBase: 100_000,
  daily2: 1000, daily3: 4000, daily4: 6000, daily5: 10_000, daily6: 12_000,
  levelRate: 10_000, gradedRate: 5000, modifiedRate: 4000, giRate: 2000,
};

const lead = (i: number, planType: 'LEVEL' | 'GRADED' | 'MODIFIED' | 'GI' | null) => ({ id: `l${String(i).padStart(2, '0')}`, submittedDay: '2026-10-05', planType });

describe('dailyBonus', () => {
  it('follows the tier table', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => dailyBonus(n, rules))).toEqual([0, 0, 1000, 4000, 6000, 10_000, 12_000]);
  });
  it('a special day replaces the tiers for that day only', () => {
    const special = { ...rules, daily3: 9000 };
    expect(dailyBonus(3, special)).toBe(9000);
    expect(dailyBonus(2, special)).toBe(1000);
    expect(dailyBonus(3, rules)).toBe(4000);
  });
  it('pays the top tier above 6', () => expect(dailyBonus(9, rules)).toBe(12_000));
});

describe('monthlyBonus', () => {
  it('matches the 22-lead example: 100k + 30k + 10k + 4k', () => {
    const leads = [
      ...Array.from({ length: 15 }, (_, i) => lead(i, 'LEVEL')),
      ...[15, 16, 17].map((i) => lead(i, 'LEVEL')),
      ...[18, 19].map((i) => lead(i, 'GRADED')),
      ...[20, 21].map((i) => lead(i, 'GI')),
    ];
    const r = monthlyBonus(leads, rules);
    expect(r.extra).toEqual({ level: 3, graded: 2, modified: 0, gi: 2, unclassified: 0 });
    expect(r.total).toBe(144_000);
  });
  it('pays nothing below the threshold', () => {
    const r = monthlyBonus(Array.from({ length: 14 }, (_, i) => lead(i, 'LEVEL')), rules);
    expect(r).toMatchObject({ qualified: false, total: 0 });
  });
  it('pays base only at exactly the threshold', () => {
    expect(monthlyBonus(Array.from({ length: 15 }, (_, i) => lead(i, 'GI')), rules).total).toBe(100_000);
  });
  it('pays Modified at its own rate and flags leads with no plan', () => {
    const leads = [...Array.from({ length: 15 }, (_, i) => lead(i, 'LEVEL')), lead(15, 'MODIFIED'), lead(16, null)];
    const r = monthlyBonus(leads, rules);
    expect(r.extra).toMatchObject({ modified: 1, unclassified: 1 });
    expect(r.extraAmount).toBe(4000);
  });
  it('decides which leads are past the threshold by submission day', () => {
    const early = Array.from({ length: 15 }, (_, i) => ({ id: `e${i}`, submittedDay: '2026-10-01', planType: 'LEVEL' as const }));
    const r = monthlyBonus([{ id: 'a', submittedDay: '2026-10-20', planType: 'GI' }, ...early], rules);
    expect(r.extra.gi).toBe(1);
  });
});

describe('payoutDay', () => {
  it('pays Mon–Fri of a week on the next week’s Thursday', () => {
    // Mon 2026-10-12 … Fri 2026-10-16 → Thu 2026-10-22
    for (const d of ['2026-10-12', '2026-10-14', '2026-10-16']) expect(payoutDay(d)).toBe('2026-10-22');
  });
  it('keeps weekend submissions with their own week', () => {
    expect(payoutDay('2026-10-17')).toBe('2026-10-22');
    expect(payoutDay('2026-10-18')).toBe('2026-10-22');
    expect(payoutDay('2026-10-19')).toBe('2026-10-29');
  });
});

describe('dayKey', () => {
  it('uses Pakistan time, not UTC: 22:00 UTC is already the next day', () => {
    expect(dayKey(new Date('2026-10-16T22:00:00Z'))).toBe('2026-10-17');
    expect(dayKey(new Date('2026-10-16T18:59:00Z'))).toBe('2026-10-16');
  });
});

describe('bonusSchedule', () => {
  it('reports on the 1st after the month and pays a month later', () => {
    expect(bonusSchedule('2026-12')).toEqual({ reportReadyOn: '2027-01-01', paidOn: '2027-02-01' });
    expect(bonusSchedule('2027-01')).toEqual({ reportReadyOn: '2027-02-01', paidOn: '2027-03-01' });
    expect(bonusSchedule('2026-11')).toEqual({ reportReadyOn: '2026-12-01', paidOn: '2027-01-01' });
  });
});

describe('isChargedBack', () => {
  it('drops charged-back sales but not retained ones', () => {
    expect(isChargedBack('CHARGED_BACK', 1)).toBe(true);
    expect(isChargedBack('ACCEPTED', 1)).toBe(false);
    expect(isChargedBack('ACCEPTED', 0)).toBe(false);
  });
});

describe('countsAgainstBonus', () => {
  const first = [{ chargeMonth: 1 }];
  const second = [{ chargeMonth: 2 }, { chargeMonth: 1 }];
  it('retention and closer lose a 1st-draft charge-back only', () => {
    for (const role of ['RETENTION', 'CLOSER'] as const) {
      expect(countsAgainstBonus(role, 'CHARGED_BACK', first)).toBe(true);
      expect(countsAgainstBonus(role, 'CHARGED_BACK', [{ chargeMonth: null }])).toBe(true);
      expect(countsAgainstBonus(role, 'CHARGED_BACK', second)).toBe(false);
      expect(countsAgainstBonus(role, 'ACCEPTED', first)).toBe(false);
      expect(countsAgainstBonus(role, 'ACCEPTED', [])).toBe(false);
    }
  });
  it('junior closers have no charge-backs', () => {
    expect(countsAgainstBonus('JUNIOR_CLOSER', 'CHARGED_BACK', first)).toBe(false);
  });
});

describe('flat per-sale rates', () => {
  const flat: BonusRules = { ...rules, monthlyBase: 0, levelRate: 10_000, gradedRate: 10_000, modifiedRate: 10_000, giRate: 3_500 };
  it('pays nothing for the first 15, then the plan rate', () => {
    const leads = [...Array.from({ length: 15 }, (_, i) => lead(i, 'LEVEL')), lead(15, 'MODIFIED'), lead(16, 'GI')];
    expect(monthlyBonus(leads, flat).total).toBe(13_500);
  });
});
