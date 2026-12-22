import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import { BONUS_SLUGS, BonusPaidRow, BonusPersonRow, BonusRules, BonusService, BonusSlug } from '../../../core/services/bonus.service';
import { addDays, currentMonth, dayLabel, mondayOf, todayKey } from '../../../core/bonus-utils';
import { formatPkr } from '../../../core/format-utils';
import { apiErrorMessage } from '../../../core/api';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { Period, PeriodFilter } from '../../../shared/ui/period-filter';
import { EmptyState, SkeletonRows, StatTile } from '../../../shared/ui/ui';

type View = 'weekly' | 'monthly';
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type WeekRow = { userId: string; name: string; perDay: number[]; count: number; pending: number; bonus: number };

/** What to pay, per sales role: weekly (Monday–Saturday, paid the Thursday after) and monthly. Read-only — rates live on Bonus Rules. */
@Component({
  selector: 'app-admin-bonuses',
  imports: [EmptyState, PeriodFilter, SkeletonRows, StatTile],
  template: `
    <div class="page">
      <header class="team-head"><div class="team-title"><h1>Bonus Payouts</h1></div></header>

      <div class="bp-bar">
        <div class="pills">
          @for (r of roles; track r.slug) {
            <button type="button" class="pill" [class.active]="slug() === r.slug" (click)="pick(r.slug)">{{ r.label }}</button>
          }
        </div>
        <app-period-filter [allowed]="allowed()" [clip]="false" [period]="period()" [anchor]="anchor()" (periodChange)="onPeriod($event)" (anchorChange)="onAnchor($event)" />
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      @if (view() === 'weekly' && hasWeekly()) {
        <div class="stats-row">
          <app-stat-tile [value]="pkr(weekTotal())" label="Total" tone="tone-b" />
          <app-stat-tile [value]="pkr(weekPaid())" label="Paid" tone="tone-c" />
          <app-stat-tile [value]="pkr(weekTotal() - weekPaid())" label="Outstanding" tone="tone-d" />
          <app-stat-tile [value]="label(payoutDay())" label="Payout" tone="tone-gold" />
        </div>

        @if (loading()) {
          <app-skeleton-rows [count]="4" />
        } @else if (weekRows().length === 0) {
          <app-empty-state title="No approvals this week" hint="" />
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  @for (d of weekdays; track d) { <th class="num">{{ d }}</th> }
                  <th class="num">Approvals</th>
                  <th class="num">Pending</th>
                  <th class="num">Bonus</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                @for (r of weekRows(); track r.userId) {
                  <tr>
                    <td><span class="cell-main">{{ r.name }}</span></td>
                    @for (n of r.perDay; track $index) { <td class="num">{{ n || '–' }}</td> }
                    <td class="num">{{ r.count }}</td>
                    <td class="num">{{ r.pending || '–' }}</td>
                    <td class="num"><strong>{{ pkr(r.bonus) }}</strong></td>
                    <td>
                      @if (r.bonus === 0) {
                        –
                      } @else if (paidRow(r.userId, payoutDay()); as pd) {
                        <span class="pill active">Paid · {{ pd.paidBy }}</span>
                        @if (canPay()) { <button type="button" class="btn btn--ghost" [disabled]="busy()" (click)="unpay(r.userId, payoutDay())">Undo</button> }
                      } @else if (canPay()) {
                        <button type="button" class="btn" [disabled]="busy()" (click)="pay(r.userId, payoutDay())">Mark paid</button>
                      } @else {
                        <span class="pill">Unpaid</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      } @else {
        <div class="stats-row">
          <app-stat-tile [value]="pkr(monthTotal())" label="Total" tone="tone-b" />
          <app-stat-tile [value]="'' + monthApprovals()" label="Approvals" tone="tone-c" />
          <app-stat-tile [value]="schedule() ? label(schedule()!.reportReadyOn) : '–'" label="Report" tone="tone-d" />
          <app-stat-tile [value]="schedule() ? label(schedule()!.paidOn) : '–'" label="Payout" tone="tone-gold" />
        </div>

        @if (loading()) {
          <app-skeleton-rows [count]="4" />
        } @else if (people().length === 0) {
          <app-empty-state title="No approvals this month" hint="" />
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th class="num">Approvals</th>
                  <th class="num">Level</th>
                  <th class="num">Graded</th>
                  <th class="num">Modified</th>
                  <th class="num">GI</th>
                  @if (hasWeekly()) { <th class="num">Daily</th> }
                  <th class="num">Monthly</th>
                  <th class="num">Pending</th>
                  <th class="num">Charged back</th>
                  <th class="num">Total</th>
                  <th>Monthly status</th>
                </tr>
              </thead>
              <tbody>
                @for (p of people(); track p.userId) {
                  <tr>
                    <td><span class="cell-main">{{ p.name }}</span></td>
                    <td class="num">{{ p.monthly.count }} / {{ rules().monthlyThreshold }}</td>
                    <td class="num">{{ p.monthly.extra.level || '–' }}</td>
                    <td class="num">{{ p.monthly.extra.graded || '–' }}</td>
                    <td class="num">{{ p.monthly.extra.modified || '–' }}</td>
                    <td class="num">{{ p.monthly.extra.gi || '–' }}</td>
                    @if (hasWeekly()) { <td class="num">{{ pkr(p.dailyTotal) }}</td> }
                    <td class="num">{{ pkr(p.monthly.total) }}</td>
                    <td class="num">{{ p.pending || '–' }}</td>
                    <td class="num">{{ p.chargedBack || '–' }}</td>
                    <td class="num"><strong>{{ pkr(p.total) }}</strong></td>
                    <td>
                      @if (p.monthly.total === 0) {
                        –
                      } @else if (paidRow(p.userId, month()); as pd) {
                        <span class="pill active">Paid · {{ pd.paidBy }}</span>
                        @if (canPay()) { <button type="button" class="btn btn--ghost" [disabled]="busy()" (click)="unpay(p.userId, month())">Undo</button> }
                      } @else if (canPay() && monthClosed()) {
                        <button type="button" class="btn" [disabled]="busy()" (click)="pay(p.userId, month())">Mark paid</button>
                      } @else {
                        <span class="pill">Unpaid</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      }
    </div>
  `,
  styles: `
    .bp-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
    .team-head { margin-bottom: 16px; }
    th.num, td.num { text-align: right; white-space: nowrap; }
  `,
})
export class AdminBonuses implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly bonuses = inject(BonusService);
  private readonly auth = inject(AuthService);
  /** Admin and HR hand the money over; Manager only reads. */
  readonly canPay = computed(() => ['ADMIN', 'HR', 'MANAGER'].includes(this.auth.role() ?? ''));

  readonly roles = BONUS_SLUGS;
  readonly weekdays = WEEKDAYS;
  readonly slug = signal<BonusSlug>('retention');
  readonly view = signal<View>('weekly');
  /** Only Retention has daily tiers, so only Retention has a weekly bonus. */
  readonly hasWeekly = computed(() => this.slug() === 'retention');

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly currentWeek = mondayOf(todayKey());
  readonly weekStart = signal(this.currentWeek);
  readonly weekEnd = computed(() => addDays(this.weekStart(), 5));
  readonly payoutDay = computed(() => addDays(this.weekStart(), 10));

  /** People from every month report the viewed period touches. */
  readonly people = signal<BonusPersonRow[]>([]);
  readonly weekPeople = signal<BonusPersonRow[]>([]);
  readonly paid = signal<BonusPaidRow[]>([]);
  readonly rules = signal<BonusRules>({
    monthlyThreshold: 15, monthlyBase: 0, daily2: 0, daily3: 0, daily4: 0, daily5: 0, daily6: 0, levelRate: 0, gradedRate: 0, modifiedRate: 0, giRate: 0,
  });
  readonly schedule = signal<{ reportReadyOn: string; paidOn: string } | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly pkr = formatPkr;
  readonly label = dayLabel;

  readonly weekRows = computed<WeekRow[]>(() => {
    const start = this.weekStart();
    const end = this.weekEnd();
    const rows = new Map<string, WeekRow>();
    for (const p of this.weekPeople()) {
      for (const d of p.days) {
        if (d.day < start || d.day > end) continue;
        const row = rows.get(p.userId) ?? { userId: p.userId, name: p.name, perDay: [0, 0, 0, 0, 0, 0], count: 0, pending: 0, bonus: 0 };
        const idx = (new Date(`${d.day}T00:00:00Z`).getUTCDay() + 6) % 7;
        if (idx < 6) row.perDay[idx] += d.count;
        row.count += d.count;
        row.bonus += d.bonus;
        rows.set(p.userId, row);
      }
      for (const d of p.pendingDays ?? []) {
        if (d.day < start || d.day > end) continue;
        const row = rows.get(p.userId) ?? { userId: p.userId, name: p.name, perDay: [0, 0, 0, 0, 0, 0], count: 0, pending: 0, bonus: 0 };
        row.pending += d.count;
        rows.set(p.userId, row);
      }
    }
    for (const row of rows.values()) {
      const done = this.paidRow(row.userId, this.payoutDay());
      if (done) row.bonus = done.amount;
    }
    return [...rows.values()].sort((a, b) => b.bonus - a.bonus || a.name.localeCompare(b.name));
  });
  readonly weekTotal = computed(() => this.weekRows().reduce((s, r) => s + r.bonus, 0));
  readonly weekPaid = computed(() => this.weekRows().reduce((s, r) => s + (this.paidRow(r.userId, this.payoutDay()) ? r.bonus : 0), 0));
  readonly monthTotal = computed(() => this.people().reduce((s, p) => s + p.total, 0));
  readonly monthApprovals = computed(() => this.people().reduce((s, p) => s + p.monthly.count, 0));

  readonly paidRow = (userId: string, key: string) => this.paid().find((p) => p.userId === userId && p.payoutDay === key) ?? null;
  /** The monthly bonus can be paid once the report is ready (the 1st of the next month). */
  readonly monthClosed = computed(() => (this.schedule() ? todayKey() >= this.schedule()!.reportReadyOn : false));

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  pick(slug: BonusSlug): void {
    this.slug.set(slug);
    if (slug !== 'retention') this.view.set('monthly');
    void this.refresh();
  }

  readonly allowed = computed<Period[]>(() => (this.hasWeekly() ? ['week', 'month'] : ['month']));
  readonly period = computed<Period>(() => (this.view() === 'weekly' && this.hasWeekly() ? 'week' : 'month'));
  readonly anchor = computed(() => (this.period() === 'week' ? this.weekStart() : `${this.month()}-01`));

  onPeriod(period: Period): void {
    if (period === 'week') {
      this.weekStart.set(this.month() === this.thisMonth ? this.currentWeek : mondayOf(`${this.month()}-01`));
      this.view.set('weekly');
    } else {
      this.month.set(this.anchor().slice(0, 7));
      this.view.set('monthly');
    }
    void this.refresh();
  }

  onAnchor(anchor: string): void {
    if (this.period() === 'week') this.weekStart.set(mondayOf(anchor));
    else this.month.set(anchor.slice(0, 7));
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    this.error.set(null);
    const slug = this.slug();
    try {
      if (this.view() === 'weekly' && this.hasWeekly()) {
        const months = [...new Set([this.weekStart().slice(0, 7), this.weekEnd().slice(0, 7)])];
        const [reports, paid] = await Promise.all([Promise.all(months.map((m) => this.bonuses.report(slug, m))), this.bonuses.paid(slug)]);
        if (slug !== this.slug()) return;
        const byUser = new Map<string, BonusPersonRow>();
        for (const rep of reports) {
          for (const p of rep.people) {
            const have = byUser.get(p.userId);
            byUser.set(p.userId, have ? { ...have, days: [...have.days, ...p.days] } : p);
          }
        }
        this.weekPeople.set([...byUser.values()]);
        this.paid.set(paid);
      } else {
        const [report, paid] = await Promise.all([this.bonuses.report(slug, this.month()), this.bonuses.paid(slug)]);
        if (slug !== this.slug()) return;
        this.paid.set(paid);
        this.rules.set(report.rules);
        this.people.set(report.people);
        this.schedule.set({ reportReadyOn: report.reportReadyOn, paidOn: report.paidOn });
      }
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load bonuses.'));
    } finally {
      this.loading.set(false);
    }
  }

  async pay(userId: string, key: string): Promise<void> {
    await this.run(() => this.bonuses.markPaid(this.slug(), userId, key));
  }

  async unpay(userId: string, key: string): Promise<void> {
    await this.run(() => this.bonuses.unmarkPaid(this.slug(), userId, key));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
      this.paid.set(await this.bonuses.paid(this.slug()));
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not update the payout.'));
    } finally {
      this.busy.set(false);
    }
  }
}
