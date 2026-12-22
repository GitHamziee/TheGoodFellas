import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../config';
import type { ApiSuccess } from '../api';

const BASE = `${API_BASE_URL}/bonuses`;

/** Roles with bonus rules; the value is the API path segment. */
export type BonusSlug = 'retention' | 'closer' | 'junior-closer';
export const BONUS_SLUGS: { slug: BonusSlug; label: string }[] = [
  { slug: 'closer', label: 'Closers' },
  { slug: 'junior-closer', label: 'Junior Closers' },
  { slug: 'retention', label: 'Retention' },
];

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

export type BonusDayRow = { day: string; count: number; bonus: number; payoutDay: string; special?: boolean };

export type DayRule = { day: string; daily2: number; daily3: number; daily4: number; daily5: number; daily6: number };

export type MonthlyBonus = {
  count: number;
  qualified: boolean;
  base: number;
  extra: { level: number; graded: number; modified: number; gi: number; unclassified: number };
  extraAmount: number;
  total: number;
};

export type BonusPersonRow = {
  userId: string;
  name: string;
  days: BonusDayRow[];
  dailyTotal: number;
  monthly: MonthlyBonus;
  total: number;
  /** Approved sales of the month that were charged back — left out of every figure. */
  chargedBack: number;
  pending?: number;
  pendingDays?: { day: string; count: number }[];
};

export type MyDayLead = {
  id: string;
  customerName: string;
  planType: 'LEVEL' | 'GRADED' | 'MODIFIED' | 'GI' | null;
  submittedAt: string;
  outcome: 'APPROVED' | 'PENDING' | 'CHARGED_BACK';
};

export type BonusReport = { month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; people: BonusPersonRow[] };

export type BonusPaidRow = { userId: string; payoutDay: string; amount: number; paidBy: string; paidAt: string };

@Injectable({ providedIn: 'root' })
export class BonusService {
  private readonly http = inject(HttpClient);

  async rules(slug: BonusSlug): Promise<BonusRules> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ rules: BonusRules }>>(`${BASE}/${slug}/rules`));
    return res.data.rules;
  }

  async saveRules(slug: BonusSlug, rules: BonusRules): Promise<BonusRules> {
    const res = await firstValueFrom(this.http.put<ApiSuccess<{ rules: BonusRules }>>(`${BASE}/${slug}/rules`, rules));
    return res.data.rules;
  }

  async dayRules(slug: BonusSlug): Promise<DayRule[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ rules: DayRule[] }>>(`${BASE}/${slug}/day-rules`));
    return res.data.rules;
  }

  async saveDayRule(slug: BonusSlug, rule: DayRule): Promise<DayRule> {
    const res = await firstValueFrom(this.http.put<ApiSuccess<{ rule: DayRule }>>(`${BASE}/${slug}/day-rules`, rule));
    return res.data.rule;
  }

  async deleteDayRule(slug: BonusSlug, day: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/${slug}/day-rules/${day}`));
  }

  /** The signed-in Retention person's own bonus. */
  async mine(slug: BonusSlug, month: string): Promise<{ month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; me: BonusPersonRow; weeklyPaid: { payoutDay: string; amount: number }[] }> {
    const res = await firstValueFrom(
      this.http.get<ApiSuccess<{ month: string; reportReadyOn: string; paidOn: string; rules: BonusRules; me: BonusPersonRow; weeklyPaid: { payoutDay: string; amount: number }[] }>>(`${BASE}/${slug}/mine`, { params: { month } })
    );
    return res.data;
  }

  /** The signed-in person's own leads for one submission day — brief details only. */
  async myDay(slug: BonusSlug, day: string): Promise<MyDayLead[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ day: string; leads: MyDayLead[] }>>(`${BASE}/${slug}/mine/day`, { params: { day } }));
    return res.data.leads;
  }

  async report(slug: BonusSlug, month: string): Promise<BonusReport> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<BonusReport>>(`${BASE}/${slug}/report`, { params: { month } }));
    return res.data;
  }

  async paid(slug: BonusSlug): Promise<BonusPaidRow[]> {
    const res = await firstValueFrom(this.http.get<ApiSuccess<{ paid: BonusPaidRow[] }>>(`${BASE}/${slug}/paid`));
    return res.data.paid;
  }

  async markPaid(slug: BonusSlug, userId: string, payoutDay: string): Promise<void> {
    await firstValueFrom(this.http.post(`${BASE}/${slug}/paid`, { userId, payoutDay }));
  }

  async unmarkPaid(slug: BonusSlug, userId: string, payoutDay: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/${slug}/paid`, { body: { userId, payoutDay } }));
  }
}
