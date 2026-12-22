import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  config: { monthlyThreshold: 15, monthlyBase: 0, daily2: 1000, daily3: 4000, daily4: 6000, daily5: 8000, daily6: 12000, levelRate: 0, gradedRate: 0, modifiedRate: 0, giRate: 0 },
  dayRules: [] as { day: string; daily2: number; daily3: number; daily4: number; daily5: number; daily6: number }[],
  leads: [] as unknown[],
  created: [] as { amount: number; payoutDay: string }[],
}));

vi.mock('../src/lib/prisma', () => ({
  default: {
    bonusConfig: { findUnique: async () => db.config },
    bonusDayRule: { findMany: async ({ where }: { where: { day?: { startsWith: string } } }) => db.dayRules.filter((r) => !where.day || r.day.startsWith(where.day.startsWith)) },
    lead: { findMany: async () => db.leads },
    bonusPayout: {
      create: async ({ data }: { data: { amount: number; payoutDay: string } }) => { db.created.push(data); return { ...data, paidAt: new Date(), paidBy: { name: 'Admin' } }; },
    },
  },
}));
// Skip the frozen-month snapshot layer: always compute live.
vi.mock('../src/lib/payroll-snapshot', () => ({ frozenOrLive: async (_k: string, _m: string, _r: string, _tz: string, live: () => unknown) => live(), reopenSnapshot: async () => ({}) }));

import { markPaid, monthReport } from '../src/services/bonus.service';

let n = 0;
const sale = (day: string, over: Record<string, unknown> = {}) => ({
  id: `l${String(++n).padStart(3, '0')}`, planType: 'LEVEL', submittedAt: new Date(`${day}T07:00:00Z`), createdAt: new Date(`${day}T07:00:00Z`),
  status: 'ACCEPTED', adminStatus: 'APPROVED', retentionId: 'u1', closerId: null, juniorCloserId: null,
  retention: { name: 'Ali' }, closer: null, juniorCloser: null, chargeBacks: [], ...over,
});
const many = (day: string, count: number) => Array.from({ length: count }, () => sale(day));

// Mon 21 – Fri 25 Dec 2026 → paid Thursday 31 Dec 2026
const week = () => [...many('2026-12-21', 2), ...many('2026-12-22', 2), ...many('2026-12-23', 2), ...many('2026-12-24', 3), ...many('2026-12-25', 2)];

beforeEach(() => { n = 0; db.dayRules = []; db.created = []; db.leads = week(); });

describe('weekly bonus with a special day', () => {
  it('without a special day: 4 × 1,000 + 3 sales at 4,000 = 8,000', async () => {
    const r = await monthReport('RETENTION', '2026-12');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.people[0].days.map((d) => d.bonus)).toEqual([1000, 1000, 1000, 4000, 1000]);
    expect(r.data.people[0].days.some((d) => d.special)).toBe(false);
  });

  it('Thursday set to 9,000 on 3 sales: only that day changes, week = 13,000', async () => {
    db.dayRules = [{ day: '2026-12-24', daily2: 1000, daily3: 9000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    const r = await monthReport('RETENTION', '2026-12');
    if ('error' in r) throw new Error(r.error);
    const p = r.data.people[0];
    expect(p.days.map((d) => [d.day, d.count, d.bonus, !!d.special])).toEqual([
      ['2026-12-21', 2, 1000, false], ['2026-12-22', 2, 1000, false], ['2026-12-23', 2, 1000, false], ['2026-12-24', 3, 9000, true], ['2026-12-25', 2, 1000, false],
    ]);
    expect(p.dailyTotal).toBe(13_000);
    expect(new Set(p.days.map((d) => d.payoutDay))).toEqual(new Set(['2026-12-31']));
  });

  it('marking the week paid records 13,000', async () => {
    db.dayRules = [{ day: '2026-12-24', daily2: 1000, daily3: 9000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    const r = await markPaid('RETENTION', 'u1', '2026-12-31', 'admin1');
    if ('error' in r) throw new Error(r.error);
    expect(db.created).toEqual([{ role: 'RETENTION', userId: 'u1', payoutDay: '2026-12-31', amount: 13_000, paidById: 'admin1' }]);
  });

  it('a special day in another week does not touch this week', async () => {
    db.dayRules = [{ day: '2026-12-17', daily2: 0, daily3: 99_999, daily4: 0, daily5: 0, daily6: 0 }];
    const r = await markPaid('RETENTION', 'u1', '2026-12-31', 'admin1');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.paid.amount).toBe(8000);
  });

  it('a special day can lower a price too (2 sales → 0)', async () => {
    db.dayRules = [{ day: '2026-12-21', daily2: 0, daily3: 4000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    const r = await markPaid('RETENTION', 'u1', '2026-12-31', 'admin1');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.paid.amount).toBe(7000);
  });

  it('a 1st-draft charge-back on Thursday drops it to 2 sales → 1,000, not 9,000', async () => {
    db.dayRules = [{ day: '2026-12-24', daily2: 1000, daily3: 9000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    db.leads = [...many('2026-12-21', 2), ...many('2026-12-24', 2), sale('2026-12-24', { status: 'CHARGED_BACK', chargeBacks: [{ chargeMonth: 1 }] })];
    const r = await monthReport('RETENTION', '2026-12');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.people[0].days.find((d) => d.day === '2026-12-24')?.bonus).toBe(1000);
  });

  it('PENDING sales do not count toward the special tier', async () => {
    db.dayRules = [{ day: '2026-12-24', daily2: 1000, daily3: 9000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    db.leads = [...many('2026-12-24', 2), sale('2026-12-24', { adminStatus: 'PENDING' })];
    const r = await monthReport('RETENTION', '2026-12');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.people[0].days[0].bonus).toBe(1000);
  });

  it('a week spanning two months (Dec 28 – Jan 2) sums both reports, special day in January', async () => {
    db.dayRules = [{ day: '2027-01-01', daily2: 5000, daily3: 4000, daily4: 6000, daily5: 8000, daily6: 12000 }];
    db.leads = [...many('2026-12-28', 2), ...many('2027-01-01', 2)];
    const r = await markPaid('RETENTION', 'u1', '2027-01-07', 'admin1');
    if ('error' in r) throw new Error(r.error);
    expect(r.data.paid.amount).toBe(1000 + 5000);
  });
});
