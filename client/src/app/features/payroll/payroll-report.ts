import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideBanknote, LucideChevronDown, LucideClock, LucideShieldAlert, LucideWallet } from '@lucide/angular';
import { PayrollRow, PayrollService } from '../../core/services/payroll.service';
import { currentMonth, dayLabel, shiftMonth } from '../../core/bonus-utils';
import { formatPkr, getAvatarTone, getInitials, humanizeEnum } from '../../core/format-utils';
import { apiErrorMessage } from '../../core/api';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { EmptyState, PageHero, SearchBox, SkeletonRows, StatTile } from '../../shared/ui/ui';

type Filter = 'all' | 'deducted' | 'clean' | 'unset';

/** Monthly basic salary: basic − attendance deductions − punctuality deduction, per employee. */
@Component({
  selector: 'app-payroll-report',
  imports: [FormsModule, PageHero, StatTile, EmptyState, SkeletonRows, SearchBox, LucideBanknote, LucideClock, LucideShieldAlert, LucideWallet, LucideChevronDown],
  styles: `
    .pr-rep-bar { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; padding: 0.9rem 1.1rem; border-bottom: 1px solid var(--border); }
    .pr-rep-bar .grow { flex: 1 1 14rem; }
    .pr-month-nav { display: inline-flex; align-items: center; gap: 0.25rem; background: var(--surface-muted); border: 1px solid var(--border); border-radius: 999px; padding: 0.2rem; }
    .pr-month-nav button { border: 0; background: transparent; width: 1.9rem; height: 1.9rem; border-radius: 999px; cursor: pointer; font-weight: 700; color: var(--text); }
    .pr-month-nav button:hover:not(:disabled) { background: var(--surface); box-shadow: var(--shadow-sm); }
    .pr-month-nav button:disabled { opacity: 0.3; cursor: default; }
    .pr-month-nav span { min-width: 7.5rem; text-align: center; font-weight: 700; font-size: 0.88rem; }
    .pr-emp { display: flex; align-items: center; gap: 0.7rem; }
    .pr-emp .role { font-size: 0.74rem; color: var(--text-muted); }
    .pr-unset { color: var(--text-muted); font-style: italic; }
    .pr-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .pr-money.zero { color: var(--text-muted); }
    .pr-chips { display: flex; gap: 0.35rem; flex-wrap: wrap; }
    .pr-mini { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.18rem 0.55rem; border-radius: 999px; font-size: 0.74rem; font-weight: 600; background: var(--surface-muted); border: 1px solid var(--border); color: var(--text-muted); }
    .pr-mini.on { background: #fff4e0; border-color: #f1d9a8; color: #8a5a00; }
    .pr-ded { color: #b91c1c; font-weight: 600; }
    .pr-flag { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.18rem 0.55rem; border-radius: 999px; font-size: 0.74rem; font-weight: 700; background: #fde8e8; color: #b91c1c; }
    .pr-net { min-width: 9rem; }
    .pr-net strong { font-size: 0.98rem; }
    .pr-net-bar { height: 6px; border-radius: 999px; background: #fbd5d5; margin-top: 0.35rem; overflow: hidden; }
    .pr-net-bar i { display: block; height: 100%; background: linear-gradient(90deg, #22a06b, #15803d); border-radius: 999px; }
    .pr-net-bar.none { background: var(--border); }
    .pr-chev { transition: transform 0.15s; color: var(--text-muted); }
    .pr-chev.open { transform: rotate(180deg); }
    .pr-detail { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.2fr); gap: 0.8rem; padding: 0.4rem 0.4rem 0.8rem; }
    .pr-dcard { background: var(--surface-muted); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 0.85rem 1rem; }
    .pr-dcard h4 { margin: 0 0 0.55rem; font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
    .pr-dcard dl { margin: 0; display: grid; grid-template-columns: 1fr auto; gap: 0.3rem 0.8rem; font-size: 0.84rem; }
    .pr-dcard dd { margin: 0; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
    .pr-dcard dt { color: var(--text-muted); }
    .pr-dcard .total { grid-column: 1 / -1; border-top: 1px solid var(--border); padding-top: 0.4rem; margin-top: 0.2rem; display: flex; justify-content: space-between; font-weight: 700; }
    .pr-dcard.pay { background: var(--surface); box-shadow: var(--shadow-sm); }
    .pr-dcard.pay .pr-net-line { font-size: 1.35rem; font-weight: 800; margin-top: 0.4rem; }
    .pr-trig { margin-top: 0.5rem; display: flex; gap: 0.3rem; flex-wrap: wrap; }
    .pr-adj { grid-column: 1 / -1; }
    .pr-adj-list { display: flex; flex-direction: column; gap: 0.35rem; margin-bottom: 0.6rem; font-size: 0.84rem; }
    .pr-adj-item { display: flex; justify-content: space-between; gap: 0.8rem; align-items: baseline; }
    .pr-adj-item .why { color: var(--text-muted); flex: 1; }
    .pr-adj-form { display: flex; gap: 0.5rem; flex-wrap: wrap; align-items: center; }
    .pr-adj-form input { padding: 0.4rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); }
    .pr-adj-form .amt { width: 9rem; }
    .pr-adj-form .reason { flex: 1 1 14rem; }
    .pr-plus { color: #15803d; font-weight: 600; }
    @media (max-width: 1100px) { .pr-detail { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 640px) { .pr-detail { grid-template-columns: 1fr; } }
  `,
  template: `
    <div class="page">
      <app-page-hero eyebrow="Payroll" title="Salary Report" tone="moss" [count]="rows().length" countLabel="employees" />

      <div class="stats-row">
        <app-stat-tile [value]="pkr(total('basic'))" label="Basic salaries" tone="tone-c"><svg lucideWallet></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(total('attendanceDeduction'))" label="Attendance deductions" tone="tone-d"><svg lucideClock></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(total('punctualityBonus'))" label="Punctuality bonuses" tone="tone-danger"><svg lucideShieldAlert></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(totalPayable())" label="Net payable" tone="tone-success"><svg lucideBanknote></svg></app-stat-tile>
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      <div class="card card--flush">
        <div class="pr-rep-bar">
          <div class="pr-month-nav">
            <button type="button" (click)="shift(-1)" aria-label="Previous month">‹</button>
            <span>{{ monthName() }}</span>
            <button type="button" [disabled]="month() >= thisMonth" (click)="shift(1)" aria-label="Next month">›</button>
          </div>
          @if (schedule(); as sc) {
            <span class="pill">Report ready {{ label(sc.reportReadyOn) }}</span>
            <span class="pill">Salary paid {{ label(sc.paidOn) }}</span>
          }
          <div class="grow"><app-search-box placeholder="Search employees" [value]="search()" (valueChange)="search.set($event)" /></div>
          <div class="pills">
            @for (f of filters; track f.key) {
              <button type="button" class="pill" [class.active]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} <span class="count-pill">{{ counts()[f.key] }}</span></button>
            }
          </div>
        </div>

        @if (loading()) {
          <app-skeleton-rows [count]="5" />
        } @else if (visible().length === 0) {
          <app-empty-state title="No employees match" hint="" />
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Basic</th>
                  <th>Attendance</th>
                  <th>Attendance deduction</th>
                  <th>Punctuality</th>
                  <th>Net pay</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (r of visible(); track r.userId) {
                  <tr [class.clickable]="r.salary" (click)="r.salary && toggle(r.userId)">
                    <td>
                      <div class="pr-emp">
                        <span class="avatar-sm" [class]="avatarTone(r.userId)">{{ initials(r.name) }}</span>
                        <span class="who"><span class="cell-main">{{ r.name }}</span><span class="role">{{ role(r.role) }}</span></span>
                      </div>
                    </td>
                    <td class="pr-money" (click)="$event.stopPropagation()">
                      @if (r.salary) {
                        {{ pkr(r.salary.basic) }}
                      } @else {
                        <span class="pr-unset">Not set</span>
                      }
                    </td>
                    @if (r.salary; as s) {
                      <td>
                        <div class="pr-chips">
                          <span class="pr-mini" [class.on]="s.fullLeaves">{{ s.fullLeaves }} full</span>
                          <span class="pr-mini" [class.on]="s.halfLeaves">{{ s.halfLeaves }} half</span>
                          <span class="pr-mini" [class.on]="s.lateLogins">{{ s.lateLogins }} late</span>
                        </div>
                      </td>
                      <td class="pr-money" [class.zero]="!s.attendanceDeduction"><span [class.pr-ded]="s.attendanceDeduction">{{ s.attendanceDeduction ? '− ' + pkr(s.attendanceDeduction) : pkr(0) }}</span></td>
                      <td>
                        @if (s.punctualityTriggers.length) {
                          <span class="pr-flag" [title]="s.punctualityTriggers.join(', ')">{{ s.punctualityLost ? 'Lost ' + pkr(s.punctualityLost) : 'Flagged' }}</span>
                        } @else if (s.punctualityBonus) {
                          <span class="pr-money">+ {{ pkr(s.punctualityBonus) }}</span>
                        } @else {
                          <span class="pr-money zero">{{ pkr(0) }}</span>
                        }
                      </td>
                      <td class="pr-net">
                        <strong class="pr-money">{{ pkr(r.payable) }}</strong>
                        <div class="pr-net-bar" [class.none]="!s.basic"><i [style.width.%]="s.basic ? Math.min(100, (r.payable / s.basic) * 100) : 0"></i></div>
                      </td>
                      <td><svg lucideChevronDown class="pr-chev" [class.open]="open() === r.userId" width="16" height="16"></svg></td>
                    } @else {
                      <td colspan="5" class="pr-money zero">Salary not set</td>
                    }
                  </tr>
                  @if (open() === r.userId && r.salary; as s) {
                    <tr>
                      <td colspan="7">
                        <div class="pr-detail">
                          <div class="pr-dcard">
                            <h4>Leave</h4>
                            <dl>
                              <dt>Full days</dt><dd>{{ s.fullLeaves }} ({{ s.paidFullDays }} paid)</dd>
                              <dt>Half days</dt><dd>{{ s.halfLeaves }} ({{ s.paidHalfDays }} paid)</dd>
                              <dt>Daily rate</dt><dd>{{ pkr(s.dailyRate) }}</dd>
                              <div class="total"><span>Deducted</span><span>{{ pkr(s.leaveDeduction) }}</span></div>
                            </dl>
                          </div>
                          <div class="pr-dcard">
                            <h4>Late logins</h4>
                            <dl>
                              <dt>Logins</dt><dd>{{ s.lateLogins }} ({{ s.coveredLates }} allowed)</dd>
                              <dt>Minutes charged</dt><dd>{{ s.chargedLateMinutes }} of {{ s.lateMinutes }}</dd>
                              <dt>Per minute</dt><dd>{{ pkr(s.minuteRate) }}</dd>
                              <div class="total"><span>Deducted</span><span>{{ pkr(s.lateDeduction) }}</span></div>
                            </dl>
                          </div>
                          <div class="pr-dcard">
                            <h4>Punctuality</h4>
                            <dl>
                              <dt>Bonus on offer</dt><dd>{{ pkr(s.punctualityAmount) }}</dd>
                              <dt>Earned</dt><dd>{{ pkr(s.punctualityBonus) }}</dd>
                            </dl>
                            <div class="pr-trig">
                              @for (t of s.punctualityTriggers; track t) {
                                <span class="pr-flag">{{ t }}</span>
                              } @empty {
                                <span class="pr-mini">No flags</span>
                              }
                            </div>
                          </div>
                          <div class="pr-dcard pay">
                            <h4>Payable</h4>
                            <dl>
                              <dt>Basic</dt><dd>{{ pkr(s.basic) }}</dd>
                              <dt>Attendance</dt><dd class="pr-ded">− {{ pkr(s.attendanceDeduction) }}</dd>
                              <dt>Punctuality bonus</dt><dd>+ {{ pkr(s.punctualityBonus) }}</dd>
                              <dt>Adjustments</dt><dd [class.pr-ded]="r.adjustmentTotal < 0" [class.pr-plus]="r.adjustmentTotal > 0">{{ signed(r.adjustmentTotal) }}</dd>
                            </dl>
                            <div class="pr-net-line">{{ pkr(r.payable) }}</div>
                          </div>
                          <div class="pr-dcard pr-adj">
                            <h4>Manual adjustments</h4>
                            @if (r.adjustments.length) {
                              <div class="pr-adj-list">
                                @for (a of r.adjustments; track a.id) {
                                  <div class="pr-adj-item">
                                    <strong [class.pr-ded]="a.amount < 0" [class.pr-plus]="a.amount > 0">{{ signed(a.amount) }}</strong>
                                    <span class="why">{{ a.reason }} — {{ a.createdBy }}, {{ when(a.createdAt) }}</span>
                                    <button type="button" class="btn btn-ghost btn-sm" (click)="removeAdjustment(a.id)">Remove</button>
                                  </div>
                                }
                              </div>
                            }
                            <div class="pr-adj-form">
                              <input class="amt" type="number" step="1" placeholder="Amount (− to deduct)" [ngModel]="adjAmount()" (ngModelChange)="adjAmount.set($event)" />
                              <input class="reason" type="text" maxlength="500" placeholder="Reason" [ngModel]="adjReason()" (ngModelChange)="adjReason.set($event)" />
                              <button type="button" class="btn btn-primary btn-sm" [disabled]="saving()" (click)="addAdjustment(r.userId)">Add adjustment</button>
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    </div>
  `,
})
export class PayrollReport {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly rows = signal<PayrollRow[]>([]);
  readonly schedule = signal<{ reportReadyOn: string; paidOn: string } | null>(null);
  readonly label = dayLabel;
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly open = signal<string | null>(null);
  readonly search = signal('');
  readonly filter = signal<Filter>('all');
  readonly pkr = formatPkr;
  readonly role = humanizeEnum;
  readonly initials = getInitials;
  readonly avatarTone = getAvatarTone;

  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'deducted', label: 'With deductions' },
    { key: 'clean', label: 'Clean' },
    { key: 'unset', label: 'No salary' },
  ];

  readonly counts = computed<Record<Filter, number>>(() => {
    const rows = this.rows();
    return {
      all: rows.length,
      deducted: rows.filter((r) => r.salary && r.salary.totalDeduction > 0).length,
      clean: rows.filter((r) => r.salary && r.salary.totalDeduction === 0).length,
      unset: rows.filter((r) => !r.salary).length,
    };
  });

  readonly visible = computed(() => {
    const term = this.search().trim().toLowerCase();
    const f = this.filter();
    return this.rows().filter((r) => {
      if (term && !r.name.toLowerCase().includes(term)) return false;
      if (f === 'deducted') return !!r.salary && r.salary.totalDeduction > 0;
      if (f === 'clean') return !!r.salary && r.salary.totalDeduction === 0;
      if (f === 'unset') return !r.salary;
      return true;
    }).sort((a, b) => Number(!!b.salary) - Number(!!a.salary));
  });

  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

  constructor() {
    void this.refresh();
  }

  readonly Math = Math;
  readonly adjAmount = signal<number | null>(null);
  readonly adjReason = signal('');
  readonly saving = signal(false);

  totalPayable(): number {
    return this.rows().reduce((sum, r) => sum + (r.salary ? r.payable : 0), 0);
  }

  signed(n: number): string {
    return n === 0 ? formatPkr(0) : `${n > 0 ? '+' : '− '}${formatPkr(Math.abs(n))}`;
  }

  when(iso: string): string {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  async addAdjustment(userId: string): Promise<void> {
    const amount = Number(this.adjAmount());
    if (!Number.isInteger(amount) || amount === 0) return void this.error.set('Enter a whole-number amount other than 0.');
    if (!this.adjReason().trim()) return void this.error.set('A reason is required.');
    this.saving.set(true);
    try {
      await this.payroll.addAdjustment({ userId, month: this.month(), amount, reason: this.adjReason().trim() });
      this.adjAmount.set(null);
      this.adjReason.set('');
      await this.refresh();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not save the adjustment.'));
    } finally {
      this.saving.set(false);
    }
  }

  async removeAdjustment(id: string): Promise<void> {
    const reason = window.prompt('Reason for removing this adjustment');
    if (!reason?.trim()) return;
    try {
      await this.payroll.deleteAdjustment(id, reason.trim());
      await this.refresh();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not remove the adjustment.'));
    }
  }

  total(key: 'basic' | 'attendanceDeduction' | 'punctualityBonus' | 'net'): number {
    return this.rows().reduce((sum, r) => sum + (r.salary?.[key] ?? 0), 0);
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const report = await this.payroll.report(this.month());
      this.rows.set(report.rows);
      this.schedule.set({ reportReadyOn: report.reportReadyOn, paidOn: report.paidOn });
      this.error.set(null);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load the salary report.'));
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    this.open.set(null);
    void this.refresh();
  }

  toggle(id: string): void {
    this.open.update((cur) => (cur === id ? null : id));
  }
}
