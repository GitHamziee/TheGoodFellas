import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AttendancePolicy, PayrollService } from '../../core/services/payroll.service';
import { apiErrorMessage } from '../../core/api';
import { toastNotice } from '../../core/toast-notice';

/** Every attendance / deduction rule, editable at any time. Changes apply to the whole report. */
@Component({
  selector: 'app-payroll-policy',
  imports: [FormsModule],
  template: `
    <div class="page pol-page">
      <div class="pol-head">
        <h1>Attendance Policy</h1>
        @if (form()) {
          <button type="button" class="btn pol-save" [disabled]="saving()" (click)="save()">
            @if (saving()) { <span class="spinner"></span> Saving… } @else { Save policy }
          </button>
        }
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      @if (form(); as f) {
        <div class="pol-grid">
          <div class="pol-col">
          <section class="pol-card">
            <h2>Schedule <small>Pakistan time · applies to every day</small></h2>
            <div class="pol-row"><span>Shift starts</span><div class="pol-ctl"><input type="time" [(ngModel)]="f.shiftStart" name="shiftStart" /></div></div>
            <div class="pol-row"><span>Shift length</span><div class="pol-ctl"><input type="number" min="1" [(ngModel)]="f.shiftHours" name="shiftHours" /><em>hours</em></div></div>
            <div class="pol-row"><span>Days in salary month</span><div class="pol-ctl"><input type="number" min="1" [(ngModel)]="f.salaryMonthDays" name="salaryMonthDays" /><em>days</em></div></div>
            <div class="pol-row pol-row--stack">
              <span>Weekly days off</span>
              <div class="pol-days">
                @for (d of weekdays; track d.value) {
                  <button type="button" class="pol-day" [class.on]="isOff(f.weeklyOffDays, d.value)" (click)="toggleOff(f, d.value)">{{ d.label }}</button>
                }
              </div>
            </div>
          </section>
          <section class="pol-card">
            <h2>Free leave <small>one option applies</small></h2>
            <div class="pol-row"><span>Paid full-day leaves / month</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.freeFullDays" name="freeFullDays" /></div></div>
            <div class="pol-or">or</div>
            <div class="pol-row"><span>Paid half-day leaves / month</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.freeHalfDays" name="freeHalfDays" /></div></div>
          </section>
          <section class="pol-card">
            <h2>Late login deduction</h2>
            <div class="pol-row"><span>Deduct lates over</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.lateDeductThresholdMinutes" name="lateDeductThresholdMinutes" /><em>min</em></div></div>
            <div class="pol-row"><span>Minutes charged</span>
              <div class="pol-ctl">
                <select [(ngModel)]="f.lateDeductBasis" name="lateDeductBasis">
                  <option value="FULL">All late minutes</option>
                  <option value="EXCESS">Only minutes over</option>
                </select>
              </div>
            </div>
          </section>
          </div>
          <div class="pol-col">
          <section class="pol-card">
            <h2>Free late logins <small>one option applies</small></h2>
            <div class="pol-row"><span>Late logins allowed</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.lateShortCount" name="lateShortCount" /></div></div>
            <div class="pol-row"><span>each less than</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.lateShortMaxMinutes" name="lateShortMaxMinutes" /><em>min</em></div></div>
            <div class="pol-or">or</div>
            <div class="pol-row"><span>Late logins allowed</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.lateLongCount" name="lateLongCount" /></div></div>
            <div class="pol-row"><span>each up to</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.lateLongMaxMinutes" name="lateLongMaxMinutes" /><em>min</em></div></div>
          </section>
          <section class="pol-card">
            <h2>Punctuality bonus <small>lost when any condition is met · 0 turns a condition off</small></h2>
            <div class="pol-row"><span>Unpaid days off, at least</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.punctUnpaidDays" name="punctUnpaidDays" /><em>days</em></div></div>
            <div class="pol-row"><span>Half-days off, at least</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.punctHalfDays" name="punctHalfDays" /><em>days</em></div></div>
            <div class="pol-row"><span>Late logins, more than</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.punctLateCount" name="punctLateCount" /></div></div>
            <div class="pol-row"><span>Any single late over</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.punctSingleLateMinutes" name="punctSingleLateMinutes" /><em>min</em></div></div>
            <div class="pol-row"><span>Bonus type</span>
              <div class="pol-ctl">
                <select [(ngModel)]="f.punctPenaltyType" name="punctPenaltyType">
                  <option value="FIXED">Fixed (PKR)</option>
                  <option value="PERCENT">Percent of basic</option>
                </select>
              </div>
            </div>
            <div class="pol-row"><span>Bonus</span><div class="pol-ctl"><input type="number" min="0" [(ngModel)]="f.punctPenaltyValue" name="punctPenaltyValue" /><em>{{ f.punctPenaltyType === 'PERCENT' ? '%' : 'PKR' }}</em></div></div>
          </section>
          </div>
        </div>
      }
    </div>
  `,
  styles: `
    .page.pol-page { max-width: none; }
    .pol-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem; }
    .pol-head h1 { margin: 0; font-size: 1.35rem; }
    .pol-save { position: fixed; right: 1.5rem; bottom: 1.5rem; z-index: 50; box-shadow: 0 6px 20px rgba(0,0,0,0.25); }
    .pol-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; align-items: start; }
    .pol-col { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
    .pol-ctl:not(:has(em)) { padding-right: 2.7rem; }
    .pol-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 1rem 1.25rem 0.5rem; }
    .pol-card h2 { margin: 0 0 0.5rem; font-size: 1rem; display: flex; align-items: baseline; gap: 0.6rem; }
    .pol-card h2 small { color: var(--text-muted); font-weight: 400; font-size: 0.75rem; }
    .pol-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.6rem 0; border-top: 1px solid var(--gray-100, #f3f4f6); }
    .pol-row > span { font-size: 0.88rem; }
    .pol-row--stack { flex-direction: column; align-items: flex-start; gap: 0.5rem; }
    .pol-ctl { display: flex; align-items: center; gap: 0.5rem; }
    .pol-ctl input, .pol-ctl select { width: 8.5rem; margin: 0; }
    .pol-ctl input[type='number'] { text-align: right; }
    .pol-ctl em { font-style: normal; color: var(--text-muted); font-size: 0.78rem; min-width: 2.2rem; }
    .pol-or { text-align: center; color: var(--text-muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; padding: 0.1rem 0; }
    .pol-days { display: flex; gap: 0.4rem; flex-wrap: wrap; }
    .pol-day { border: 1px solid var(--border); background: var(--surface); border-radius: 8px; padding: 0.4rem 0.8rem; font-weight: 600; font-size: 0.82rem; color: var(--text-muted); cursor: pointer; }
    .pol-day:hover { border-color: var(--gold-500); }
    .pol-day.on { background: #1a1a1a; border-color: #1a1a1a; color: var(--gold-500); }
    @media (max-width: 1000px) { .pol-grid { grid-template-columns: 1fr; } }
  `,
})
export class PayrollPolicy {
  private readonly payroll = inject(PayrollService);
  readonly form = signal<AttendancePolicy | null>(null);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  readonly weekdays = [
    { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' }, { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' }, { value: 0, label: 'Sun' },
  ];

  isOff(list: string, day: number): boolean {
    return list.split(',').includes(String(day));
  }

  toggleOff(f: AttendancePolicy, day: number): void {
    const set = new Set(f.weeklyOffDays.split(',').filter(Boolean));
    if (!set.delete(String(day))) set.add(String(day));
    f.weeklyOffDays = [...set].sort().join(',');
  }

  constructor() {
    this.payroll.policy().then(
      (p) => this.form.set({ ...p }),
      (err) => this.error.set(apiErrorMessage(err, 'Could not load the policy.'))
    );
  }

  async save(): Promise<void> {
    const f = this.form();
    if (!f) return;
    this.error.set(null);
    this.saving.set(true);
    try {
      this.form.set({ ...(await this.payroll.savePolicy({ ...f })) });
      this.notice.set('Policy saved.');
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not save the policy.'));
    } finally {
      this.saving.set(false);
    }
  }
}
