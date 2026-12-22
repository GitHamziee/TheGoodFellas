import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../config';
import type { ApiSuccess } from '../api';

const BASE = `${API_BASE_URL}/payroll`;

export type AttendancePolicy = {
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
  shiftStart: string;
  weeklyOffDays: string;
  punctUnpaidDays: number;
  punctHalfDays: number;
  punctLateCount: number;
  punctSingleLateMinutes: number;
  punctPenaltyType: 'FIXED' | 'PERCENT';
  punctPenaltyValue: number;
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
  attendanceDeduction: number;
  punctualityTriggers: string[];
  punctualityAmount: number;
  punctualityBonus: number;
  punctualityLost: number;
  totalDeduction: number;
  net: number;
};

export type SalaryAdjustment = { id: string; amount: number; reason: string; createdBy: string; createdAt: string };

export type PayrollRow = {
  userId: string;
  name: string;
  role: string;
  salary: SalaryBreakdown | null;
  adjustments: SalaryAdjustment[];
  adjustmentTotal: number;
  /** Net salary plus manual adjustments. */
  payable: number;
};

export type MySalary = {
  month: string;
  reportReadyOn: string;
  paidOn: string;
  pay: Omit<PayrollRow, 'adjustments'> & { adjustments: Omit<SalaryAdjustment, 'createdBy'>[] };
  sheet: SalarySheetRow;
  attendance: { day: string; type: AttendanceType; minutesLate: number | null; loginAt: string | null }[];
  shiftStart: string;
  offDays: string[];
};

export type MyAttendanceEntry = {
  id: string;
  action: string;
  employee: string;
  day: string | null;
  previous: { type?: string; minutesLate?: number | null; note?: string | null; day?: string } | null;
  updated: { type?: string; minutesLate?: number | null; note?: string | null } | null;
  reason: string | null;
  createdAt: string;
};

export type ActivityEntry = {
  id: string;
  actorName: string;
  action: string;
  entity: string;
  entityLabel: string | null;
  previous: unknown;
  updated: unknown;
  reason: string | null;
  createdAt: string;
};

export type SalarySheetRow = {
  userId: string;
  name: string;
  role: string;
  basic: number | null;
  attendanceDeduction: number;
  punctualityBonus: number;
  punctualityLost: number;
  adjustment: number;
  basicNet: number;
  sales: { approved: number; pending: number; chargedBack: number; net: number; threshold: number; level: number; graded: number; modified: number; gi: number; unclassified: number };
  commission: number;
  dailyBonus: number;
  gross: number;
};

export type AttendanceType = 'LATE' | 'FULL_LEAVE' | 'HALF_LEAVE' | 'PRESENT';
export type AttendanceRow = {
  id: string;
  userId: string;
  name: string;
  day: string;
  type: AttendanceType;
  minutesLate: number | null;
  note: string | null;
  loginAt: string | null;
  auto: boolean;
};

@Injectable({ providedIn: 'root' })
export class PayrollService {
  private readonly http = inject(HttpClient);

  async policy(): Promise<AttendancePolicy> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ policy: AttendancePolicy }>>(`${BASE}/policy`))).data.policy;
  }

  async savePolicy(policy: AttendancePolicy, reason?: string): Promise<AttendancePolicy> {
    return (await firstValueFrom(this.http.put<ApiSuccess<{ policy: AttendancePolicy }>>(`${BASE}/policy`, { ...policy, reason }))).data.policy;
  }

  async report(month: string): Promise<{ month: string; reportReadyOn: string; paidOn: string; policy: AttendancePolicy; rows: PayrollRow[] }> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ month: string; reportReadyOn: string; paidOn: string; policy: AttendancePolicy; rows: PayrollRow[] }>>(`${BASE}/report`, { params: { month } }))).data;
  }

  /** The signed-in salesperson's own pay statement for a month. */
  async mine(month: string): Promise<MySalary> {
    return (await firstValueFrom(this.http.get<ApiSuccess<MySalary>>(`${BASE}/mine`, { params: { month } }))).data;
  }

  async sheet(month: string): Promise<{ month: string; reportReadyOn: string; paidOn: string; rows: SalarySheetRow[] }> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ month: string; reportReadyOn: string; paidOn: string; rows: SalarySheetRow[] }>>(`${BASE}/sheet`, { params: { month } }))).data;
  }

  /** Attendance grid's employee list + shift settings — no pay figures (Receptionist-safe). */
  async roster(month: string): Promise<{ month: string; shiftStart: string; weeklyOffDays: string; employees: { userId: string; name: string; role: string }[] }> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ month: string; shiftStart: string; weeklyOffDays: string; employees: { userId: string; name: string; role: string }[] }>>(`${BASE}/roster`, { params: { month } }))).data;
  }

  /** Attendance entries the caller added / edited / deleted in a month. */
  async myAttendance(month: string): Promise<MyAttendanceEntry[]> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ entries: MyAttendanceEntry[] }>>(`${BASE}/attendance/mine`, { params: { month } }))).data.entries;
  }

  async records(month: string): Promise<AttendanceRow[]> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ records: AttendanceRow[] }>>(`${BASE}/attendance`, { params: { month } }))).data.records;
  }

  async saveRecord(body: { userId: string; day: string; type: AttendanceType; minutesLate?: number | null; note?: string }): Promise<void> {
    await firstValueFrom(this.http.put(`${BASE}/attendance`, body));
  }

  async deleteRecord(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/attendance/${id}`));
  }

  async calendar(month: string): Promise<{ day: string; working: boolean; note: string | null }[]> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ overrides: { day: string; working: boolean; note: string | null }[] }>>(`${BASE}/calendar`, { params: { month } }))).data.overrides;
  }

  /** working null clears the override so the weekly pattern applies again. */
  async setCalendarDay(day: string, working: boolean | null, note?: string): Promise<void> {
    await firstValueFrom(this.http.put(`${BASE}/calendar`, { day, working, note }));
  }

  async setSalary(userId: string, basicSalary: number | null, reason?: string): Promise<void> {
    await firstValueFrom(this.http.patch(`${BASE}/salary/${userId}`, { basicSalary, reason }));
  }

  async addAdjustment(body: { userId: string; month: string; amount: number; reason: string }): Promise<void> {
    await firstValueFrom(this.http.post(`${BASE}/adjustments`, body));
  }

  async deleteAdjustment(id: string, reason: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${BASE}/adjustments/${id}`, { body: { reason } }));
  }

  async activity(filter: { entity?: string; month?: string }): Promise<ActivityEntry[]> {
    return (await firstValueFrom(this.http.get<ApiSuccess<{ entries: ActivityEntry[] }>>(`${BASE}/activity`, { params: { ...filter } }))).data.entries;
  }
}
