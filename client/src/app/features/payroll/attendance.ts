import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AttendanceRow, AttendanceType, PayrollService } from '../../core/services/payroll.service';
import { AuthService } from '../../core/services/auth.service';
import { currentMonth, shiftMonth } from '../../core/bonus-utils';
import { apiErrorMessage } from '../../core/api';
import { toastNotice } from '../../core/toast-notice';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { Modal } from '../../shared/ui/modal';
import { getInitials } from '../../core/format-utils';
import { SkeletonRows } from '../../shared/ui/ui';

type Employee = { id: string; name: string; role: string };
type DayCol = { day: string; num: number; weekday: string; off: boolean; overridden: boolean };
type DayEditing = { day: string; off: boolean; overridden: boolean };
type Cell = { text: string; tone: 'ok' | 'late' | 'absent' | 'half' | 'off' | 'none'; title: string };
type Editing = { userId: string; name: string; day: string; record: AttendanceRow | null };
type EditType = AttendanceType | 'NONE';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PKT_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: false });

const pad = (n: number): string => String(n).padStart(2, '0');

/** Monthly attendance sheet: one row per employee, one column per day. HR clicks a cell to edit it. */
@Component({
  selector: 'app-payroll-attendance',
  imports: [FormsModule, Modal, SkeletonRows],
  template: `
    <div class="page att-page">
      <div class="att-tiles">
        <div class="att-tile att-tile--ok"><b>{{ todayStats().ok }}</b><span>On time today</span></div>
        <div class="att-tile att-tile--late"><b>{{ todayStats().late }}</b><span>Late today</span></div>
        <div class="att-tile att-tile--abs"><b>{{ todayStats().absent }}</b><span>Absent today</span></div>
        <div class="att-tile"><b>{{ todayStats().pending }}</b><span>Not in yet</span></div>
      </div>

      <div class="card card--flush">
        <div class="card-head att-head">
          <h2>Monthly sheet</h2>
          <div class="att-legend">
            <span class="att-chip att-ok">On time</span>
            <span class="att-chip att-late">Late</span>
            <span class="att-chip att-absent">Absent</span>
            <span class="att-chip att-half">Half day</span>
          </div>
          <input class="att-search" type="search" placeholder="Search employee" [ngModel]="search()" (ngModelChange)="search.set($event)" name="search" />
          <div class="pills">
            <button type="button" class="pill" (click)="shift(-1)">←</button>
            <span class="pill active">{{ monthTitle() }}</span>
            <button type="button" class="pill" [disabled]="month() >= thisMonth" (click)="shift(1)">→</button>
          </div>
        </div>
        @if (error()) {
          <div class="error">{{ error() }}</div>
        }
        @if (loading()) {
          <app-skeleton-rows [count]="6" />
        } @else {
          <div class="att-scroll">
            <table class="att-grid">
              <thead>
                <tr>
                  <th class="att-name">Employee</th>
                  @for (d of days(); track d.day) {
                    <th class="att-day-head" [class.att-off-head]="d.off" [class.att-today]="d.day === today" [class.att-overridden]="d.overridden" [class.att-day-head--static]="!canEditDays()" [title]="d.overridden ? (d.off ? 'Day off (set by HR)' : 'Working day (set by HR)') : canEditDays() ? 'Change working / off day' : ''" (click)="openDay(d)"><b>{{ d.num }}</b><span>{{ d.weekday.slice(0, 1) }}</span></th>
                  }
                  <th class="att-sum">On time</th>
                  <th class="att-sum">Late</th>
                  <th class="att-sum">Absent</th>
                </tr>
              </thead>
              <tbody>
                @for (e of visible(); track e.id) {
                  @let t = totals().get(e.id);
                  <tr>
                    <th class="att-name">
                      <div class="att-namebox">
                        <span class="att-avatar">{{ initials(e.name) }}</span>
                        <span class="att-who">{{ e.name }}<small>{{ e.role }}</small></span>
                      </div>
                    </th>
                    @for (d of days(); track d.day) {
                      @let c = cell(e.id, d);
                      <td [class.att-today]="d.day === today" [class.att-off-col]="d.off" (click)="open(e, d.day)" [title]="c.title">
                        @if (c.text) {
                          <span class="att-chip att-{{ c.tone }}">{{ c.text }}</span>
                        }
                      </td>
                    }
                    <td class="att-total att-t-ok">{{ t?.ok ?? 0 }}</td>
                    <td class="att-total att-t-late">{{ t?.late ?? 0 }}</td>
                    <td class="att-total att-t-abs">{{ (t?.absent ?? 0) + (t?.half ?? 0) / 2 }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    </div>

    @if (dayEditing(); as de) {
      <app-modal [title]="dayText(de.day)" subtitle="Working day or day off" (close)="dayEditing.set(null)">
        <div class="att-day-choices">
          <button type="button" class="btn" [class.btn--ghost]="!(de.overridden && !de.off)" [disabled]="saving()" (click)="setDay(de.day, true)">Working day</button>
          <button type="button" class="btn" [class.btn--ghost]="!(de.overridden && de.off)" [disabled]="saving()" (click)="setDay(de.day, false)">Day off</button>
          @if (de.overridden) {
            <button type="button" class="btn btn--ghost" [disabled]="saving()" (click)="setDay(de.day, null)">Use weekly default</button>
          }
        </div>
        @if (modalError()) {
          <div class="error">{{ modalError() }}</div>
        }
      </app-modal>
    }

    @if (editing(); as ed) {
      <app-modal [title]="ed.name" [subtitle]="dayText(ed.day)" (close)="editing.set(null)">
        <div class="form-grid">
          <label>Status
            <select [(ngModel)]="editType" name="editType">
              <option value="PRESENT">On time</option>
              <option value="LATE">Late login</option>
              <option value="FULL_LEAVE">Absent / full-day leave</option>
              <option value="HALF_LEAVE">Half-day leave</option>
              <option value="NONE">Not recorded</option>
            </select>
          </label>
          @if (editType === 'LATE') {
            <label>Minutes late<input type="number" min="1" max="600" [(ngModel)]="editMinutes" name="editMinutes" /></label>
          }
        </div>
        @if (modalError()) {
          <div class="error">{{ modalError() }}</div>
        }
        @if (ed.record) {
          <button footer type="button" class="btn btn--ghost att-delete" [disabled]="saving()" (click)="deleteEntry()">Delete entry</button>
        }
        <button footer type="button" class="btn" [disabled]="saving()" (click)="save()">
          @if (saving()) { <span class="spinner"></span> Saving… } @else { Save }
        </button>
      </app-modal>
    }
  `,
  styles: `
    .page.att-page { max-width: none; }
    .att-tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.75rem; margin-bottom: 1rem; }
    .att-tile { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 0.8rem 1rem; display: flex; align-items: baseline; gap: 0.6rem; }
    .att-tile b { font-size: 1.6rem; line-height: 1; }
    .att-tile span { color: var(--text-muted); font-size: 0.8rem; }
    .att-tile--ok b { color: #15803d; }
    .att-tile--late b { color: #dc2626; }
    .att-tile--abs b { color: #a16207; }
    .att-head { gap: 0.75rem; flex-wrap: wrap; }
    .att-head h2 { margin-right: auto; }
    .att-legend { display: flex; gap: 0.35rem; }
    .att-search { min-width: 12rem; }

    .att-scroll { overflow: auto; max-height: calc(100vh - 11rem); }
    .att-grid { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 0.78rem; }
    .att-grid th, .att-grid td { padding: 0; border-bottom: 1px solid #d1d5db; border-right: 1px solid #d1d5db; text-align: center; white-space: nowrap; }
    .att-grid thead th { position: sticky; top: 0; z-index: 2; background: var(--surface); padding: 0.45rem 0; color: var(--text-muted); font-weight: 500; border-bottom: 1px solid var(--border); }
    .att-grid thead th b { display: block; color: var(--text, #111); font-size: 0.8rem; }
    .att-grid thead th span { font-size: 0.65rem; text-transform: uppercase; }
    .att-grid thead th.att-off-head { background: var(--gray-200, #e5e7eb); }
    .att-grid thead th.att-today b { display: block; width: 1.6rem; margin: 0 auto; border-radius: 999px; background: var(--gold-500); color: #1a1a1a; }

    .att-grid .att-name { position: sticky; left: 0; z-index: 3; background: var(--surface); text-align: left; padding: 0.4rem 0.9rem; min-width: 11rem; width: 11rem; border-right: 2px solid #9ca3af; font-weight: 600; }
    .att-namebox { display: flex; align-items: center; gap: 0.6rem; }
    .att-grid thead .att-name { z-index: 4; color: var(--text-muted); font-weight: 500; }
    .att-avatar { flex: none; width: 1.9rem; height: 1.9rem; border-radius: 50%; background: #1a1a1a; color: var(--gold-500); display: grid; place-items: center; font-size: 0.68rem; font-weight: 700; }
    .att-who { display: flex; flex-direction: column; line-height: 1.2; }
    .att-who small { color: var(--text-muted); font-weight: 400; font-size: 0.68rem; text-transform: capitalize; }

    .att-grid tbody tr:nth-child(even) td, .att-grid tbody tr:nth-child(even) .att-name, .att-grid tbody tr:nth-child(even) .att-total { background-color: #f1f2f4; }
    .att-grid tbody td { min-width: 2.3rem; height: 2.5rem; cursor: pointer; }
    .att-grid tbody tr:hover td { background-color: #faf6e3; }
    .att-grid tbody tr:hover .att-name, .att-grid tbody tr:hover .att-total { background-color: #f7f1d6; }
    .att-grid tbody td.att-off-col { background: repeating-linear-gradient(135deg, rgba(0, 0, 0, 0.05) 0 5px, rgba(0, 0, 0, 0.11) 5px 10px); }
    .att-grid tbody td.att-today { background: rgba(212, 175, 55, 0.12); }

    .att-chip { display: inline-block; min-width: 1.6rem; padding: 0.18rem 0.25rem; border-radius: 6px; font-size: 0.68rem; font-weight: 600; font-variant-numeric: tabular-nums; }
    .att-ok { background: #dcfce7; color: #166534; }
    .att-late { background: #fee2e2; color: #b91c1c; }
    .att-absent { background: #fef3c7; color: #92400e; }
    .att-half { background: #cffafe; color: #155e75; }

    .att-grid thead th.att-sum { z-index: 4; min-width: 3.2rem; width: 3.2rem; padding: 0.45rem 0; border-left: 1px solid var(--border); }
    .att-total { position: sticky; z-index: 1; background: var(--surface); min-width: 3.2rem; width: 3.2rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .att-grid .att-sum:nth-last-child(3), .att-total:nth-last-child(3) { right: 6.4rem; }
    .att-grid .att-sum:nth-last-child(2), .att-total:nth-last-child(2) { right: 3.2rem; }
    .att-grid .att-sum:last-child, .att-total:last-child { right: 0; }
    .att-grid .att-sum, .att-total { position: sticky; }
    .att-grid tbody td.att-total { cursor: default; }
    .att-t-ok { color: #15803d; border-left: 1px solid var(--border); }
    .att-t-late { color: #dc2626; }
    .att-t-abs { color: #a16207; }
    .att-delete { color: #b91c1c; margin-right: auto; }
    .att-day-head { cursor: pointer; }
    .att-day-head:hover b { text-decoration: underline; }
    .att-day-head--static { cursor: default; }
    .att-day-head--static:hover b { text-decoration: none; }
    .att-grid thead th.att-overridden span::after { content: ' •'; color: var(--gold-500); }
    .att-day-choices { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    @media (max-width: 900px) { .att-tiles { grid-template-columns: repeat(2, 1fr); } }
  `,
})
export class PayrollAttendance {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);
  /** Working/off days drive payroll, so they stay with HR, Manager and Admin — the Receptionist only marks attendance. */
  private readonly auth = inject(AuthService);
  readonly canEditDays = computed(() => this.auth.role() !== 'RECEPTIONIST');

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly records = signal<AttendanceRow[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly policy = signal<{ shiftStart: string; weeklyOffDays: string } | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly modalError = signal<string | null>(null);
  readonly editing = signal<Editing | null>(null);
  readonly dayEditing = signal<DayEditing | null>(null);
  readonly overrides = signal<Map<string, boolean>>(new Map());
  readonly notice = toastNotice();

  editType: EditType = 'PRESENT';
  editMinutes: number | null = null;

  readonly today = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10); // Pakistan date
  readonly initials = getInitials;
  readonly search = signal('');
  readonly todayStats = computed(() => {
    const stats = { ok: 0, late: 0, absent: 0, pending: 0 };
    const todayRows = new Map(this.records().filter((r) => r.day === this.today).map((r) => [r.userId, r.type]));
    for (const e of this.employees()) {
      const t = todayRows.get(e.id);
      if (t === 'PRESENT') stats.ok += 1;
      else if (t === 'LATE') stats.late += 1;
      else if (t === 'FULL_LEAVE' || t === 'HALF_LEAVE') stats.absent += 1;
      else stats.pending += 1;
    }
    return stats;
  });
  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase();
    return q ? this.employees().filter((e) => e.name.toLowerCase().includes(q)) : this.employees();
  });
  readonly totals = computed(() => {
    const map = new Map<string, { ok: number; late: number; absent: number; half: number }>();
    for (const r of this.records()) {
      const t = map.get(r.userId) ?? { ok: 0, late: 0, absent: 0, half: 0 };
      if (r.type === 'PRESENT') t.ok += 1;
      else if (r.type === 'LATE') t.late += 1;
      else if (r.type === 'FULL_LEAVE') t.absent += 1;
      else t.half += 1;
      map.set(r.userId, t);
    }
    return map;
  });
  readonly presentOn = computed(() => {
    const map = new Map<string, number>();
    for (const r of this.records()) if (r.type === 'PRESENT' || r.type === 'LATE') map.set(r.day, (map.get(r.day) ?? 0) + 1);
    return map;
  });

  readonly monthTitle = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  });

  private readonly offDays = computed(
    () => new Set((this.policy()?.weeklyOffDays ?? '0').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n))),
  );

  readonly days = computed<DayCol[]>(() => {
    const [y, m] = this.month().split('-').map(Number);
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const off = this.offDays();
    const overrides = this.overrides();
    return Array.from({ length: count }, (_, i) => {
      const dow = new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay();
      const day = `${y}-${pad(m)}-${pad(i + 1)}`;
      const working = overrides.get(day);
      return { day, num: i + 1, weekday: WEEKDAYS[dow], off: working === undefined ? off.has(dow) : !working, overridden: working !== undefined };
    });
  });

  private readonly byKey = computed(() => new Map(this.records().map((r) => [`${r.userId}|${r.day}`, r])));

  constructor() {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const [records, roster, calendar] = await Promise.all([this.payroll.records(this.month()), this.payroll.roster(this.month()), this.payroll.calendar(this.month())]);
      this.records.set(records);
      this.overrides.set(new Map(calendar.map((c) => [c.day, c.working])));
      this.policy.set({ shiftStart: roster.shiftStart, weeklyOffDays: roster.weeklyOffDays });
      this.employees.set(roster.employees.map((r) => ({ id: r.userId, name: r.name, role: r.role.replaceAll('_', ' ').toLowerCase() })));
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load attendance.'));
    } finally {
      this.loading.set(false);
      setTimeout(() => document.querySelector('.att-grid thead th.att-today')?.scrollIntoView({ inline: 'center', block: 'nearest' }), 0);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    void this.refresh();
  }

  dayText(day: string): string {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  }

  cell(userId: string, d: DayCol): Cell {
    const r = this.byKey().get(`${userId}|${d.day}`);
    if (!r) return { text: '', tone: d.off ? 'off' : 'none', title: d.off ? 'Day off' : '' };
    const title = r.auto ? 'Automatic' : 'Manual';
    if (r.type === 'FULL_LEAVE') return { text: 'A', tone: 'absent', title };
    if (r.type === 'HALF_LEAVE') return { text: 'H', tone: 'half', title };
    const time = r.loginAt ? PKT_TIME.format(new Date(r.loginAt)) : this.lateTime(r);
    if (r.type === 'LATE') return { text: time ?? `+${r.minutesLate ?? 0}m`, tone: 'late', title: `${r.minutesLate ?? 0} min late${title ? ' · ' + title : ''}` };
    return { text: time ?? 'P', tone: 'ok', title };
  }

  /** A manually entered late row has no login time — derive it from the shift start. */
  private lateTime(r: AttendanceRow): string | null {
    const start = this.policy()?.shiftStart;
    if (r.type !== 'LATE' || r.minutesLate == null || !start) return null;
    const [h, m] = start.split(':').map(Number);
    const total = h * 60 + m + r.minutesLate;
    return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
  }

  openDay(d: DayCol): void {
    if (!this.canEditDays()) return;
    this.modalError.set(null);
    this.dayEditing.set({ day: d.day, off: d.off, overridden: d.overridden });
  }

  async setDay(day: string, working: boolean | null): Promise<void> {
    this.saving.set(true);
    this.modalError.set(null);
    try {
      await this.payroll.setCalendarDay(day, working);
      this.dayEditing.set(null);
      await this.refresh();
    } catch (err) {
      this.modalError.set(apiErrorMessage(err, 'Could not update the day.'));
    } finally {
      this.saving.set(false);
    }
  }

  open(e: Employee, day: string): void {
    const record = this.byKey().get(`${e.id}|${day}`) ?? null;
    if (!record && this.days().find((d) => d.day === day)?.off) {
      this.notice.set('That day is a day off. Click its date at the top to make it a working day first.');
      return;
    }
    this.editType = record?.type ?? (day > this.today ? 'NONE' : 'PRESENT');
    this.editMinutes = record?.minutesLate ?? null;
    this.modalError.set(null);
    this.editing.set({ userId: e.id, name: e.name, day, record });
  }

  async deleteEntry(): Promise<void> {
    const ed = this.editing();
    if (!ed?.record) return;
    this.saving.set(true);
    this.modalError.set(null);
    try {
      await this.payroll.deleteRecord(ed.record.id);
      this.notice.set('Entry deleted.');
      this.editing.set(null);
      await this.refresh();
    } catch (err) {
      this.modalError.set(apiErrorMessage(err, 'Could not delete the entry.'));
    } finally {
      this.saving.set(false);
    }
  }

  async save(): Promise<void> {
    const ed = this.editing();
    if (!ed) return;
    this.modalError.set(null);
    this.saving.set(true);
    try {
      if (this.editType === 'NONE') {
        if (ed.record) await this.payroll.deleteRecord(ed.record.id);
      } else {
        await this.payroll.saveRecord({
          userId: ed.userId,
          day: ed.day,
          type: this.editType,
          minutesLate: this.editType === 'LATE' ? Number(this.editMinutes) : null,
        });
      }
      this.notice.set('Attendance saved.');
      this.editing.set(null);
      await this.refresh();
    } catch (err) {
      this.modalError.set(apiErrorMessage(err, 'Could not save attendance.'));
    } finally {
      this.saving.set(false);
    }
  }
}
