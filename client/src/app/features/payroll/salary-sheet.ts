import { Component, computed, inject, signal } from '@angular/core';
import { LucideBanknote, LucideChevronDown, LucideTrendingUp, LucideWallet, LucideUsers } from '@lucide/angular';
import { PayrollService, SalarySheetRow } from '../../core/services/payroll.service';
import { currentMonth, dayLabel, shiftMonth } from '../../core/bonus-utils';
import { formatPkr, getAvatarTone, getInitials, humanizeEnum } from '../../core/format-utils';
import { apiErrorMessage } from '../../core/api';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { EmptyState, PageHero, SearchBox, SkeletonRows, StatTile } from '../../shared/ui/ui';

type Totals = Omit<SalarySheetRow['sales'], 'threshold'> & { basic: number; attendanceDeduction: number; punctualityBonus: number; punctualityLost: number; basicNet: number; commission: number; dailyBonus: number; gross: number };
type Group = { role: string; rows: SalarySheetRow[]; totals: Totals };

const ORDER = ['CLOSER', 'JUNIOR_CLOSER', 'RETENTION'];
const TITLES: Record<string, string> = { CLOSER: 'Closers', JUNIOR_CLOSER: 'Junior Closers', RETENTION: 'Retention', HR: 'HR', MANAGER: 'Managers' };

function roleTitle(k: string): string {
  return TITLES[k] ?? humanizeEnum(k).replace(/\bQa\b/g, 'QA').replace(/\bHr\b/g, 'HR') + 's';
}

/** On payroll, or has sales / bonus activity this month. */
function isActive(r: SalarySheetRow): boolean {
  return r.basic !== null || r.sales.approved + r.sales.pending > 0 || r.commission > 0 || r.dailyBonus > 0;
}

/** Month-by-month pay sheet: sales, commission, basic, deductions and gross pay per employee. */
@Component({
  selector: 'app-salary-sheet',
  imports: [PageHero, StatTile, EmptyState, SkeletonRows, SearchBox, LucideBanknote, LucideChevronDown, LucideTrendingUp, LucideWallet, LucideUsers],
  styles: `
    .ss-bar { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; padding: 0.9rem 1.1rem; border-bottom: 1px solid var(--border); }
    .ss-bar .grow { flex: 1 1 14rem; }
    .ss-month-nav { display: inline-flex; align-items: center; gap: 0.25rem; background: var(--surface-muted); border: 1px solid var(--border); border-radius: 999px; padding: 0.2rem; }
    .ss-month-nav button { border: 0; background: transparent; width: 1.9rem; height: 1.9rem; border-radius: 999px; cursor: pointer; font-weight: 700; color: var(--text); }
    .ss-month-nav button:hover:not(:disabled) { background: var(--surface); box-shadow: var(--shadow-sm); }
    .ss-month-nav button:disabled { opacity: 0.3; cursor: default; }
    .ss-month-nav span { min-width: 7.5rem; text-align: center; font-weight: 700; font-size: 0.88rem; }
    .ss-cols { display: grid; grid-template-columns: minmax(0, 1.7fr) 4.5rem minmax(0, 2.2fr) repeat(4, minmax(0, 1fr)) 2.25rem; column-gap: 0.75rem; align-items: center; }
    .ss-head { background: var(--ink-900); color: var(--gray-300); font-size: 0.7rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; padding: 0.75rem 1.1rem; border-bottom: 2px solid var(--gold-500); }
    .ss-head .r, .ss-row .r { text-align: right; }
    .ss-head .gold { color: var(--gold-400); }
    .ss-group { display: flex; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; background: var(--gold-100); border-bottom: 1px solid var(--gold-200); padding: 0.6rem 1.1rem; font-size: 0.72rem; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--gold-800); }
    .ss-group .tot { letter-spacing: 0; text-transform: none; font-variant-numeric: tabular-nums; }
    .ss-row { padding: 0.8rem 1.1rem; border-bottom: 1px solid var(--border); cursor: pointer; background: var(--surface); width: 100%; border-inline: 0; border-top: 0; text-align: left; font: inherit; color: inherit; }
    .ss-row:hover, .ss-row.open { background: var(--surface-muted); }
    .ss-emp { display: flex; align-items: center; gap: 0.65rem; min-width: 0; }
    .ss-emp .nm { font-weight: 600; font-size: 0.92rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ss-net { text-align: right; font-weight: 800; font-size: 1rem; font-variant-numeric: tabular-nums; }
    .ss-meta { display: flex; gap: 0.35rem; flex-wrap: nowrap; overflow: hidden; font-size: 0.78rem; color: var(--text-muted); white-space: nowrap; }
    .ss-meta .sep::before { content: '·'; margin-right: 0.35rem; }
    .ss-meta .bad { color: var(--danger-700); font-weight: 600; }
    .ss-meta .warn { color: var(--warning-700); font-weight: 600; }
    .ss-none { color: var(--gray-300); }
    .ss-more { align-self: center; margin-left: auto; }
    .ss-num { font-variant-numeric: tabular-nums; font-size: 0.92rem; }
    .ss-num.dim { color: var(--text-muted); }
    .ss-gross { font-weight: 800; font-size: 0.98rem; color: var(--success-700); }
    .ss-gross.ss-none { color: var(--gray-300); font-weight: 500; }
    .ss-chev { justify-self: center; color: var(--text-muted); transition: transform 0.15s; }
    .ss-chev.open { transform: rotate(180deg); }
    .ss-detail { background: var(--surface-muted); border-bottom: 1px solid var(--border); padding: 1rem 1.1rem 1.2rem; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.85rem; }
    .ss-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 0.85rem 1rem; box-shadow: var(--shadow-sm); }
    .ss-card h4 { margin: 0 0 0.6rem; font-size: 0.7rem; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-muted); }
    .ss-card dl { margin: 0; display: grid; grid-template-columns: 1fr auto; gap: 0.35rem 0.8rem; font-size: 0.84rem; }
    .ss-card dt { color: var(--text-muted); }
    .ss-card dd { margin: 0; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
    .ss-card .total { grid-column: 1 / -1; display: flex; justify-content: space-between; border-top: 1px solid var(--border); padding-top: 0.45rem; margin-top: 0.15rem; font-weight: 800; }
    .ss-card .pay { border-color: var(--gold-300); }
    .neg { color: var(--danger-700); }
    .pos { color: var(--success-700); }
    @media (max-width: 980px) {
      .ss-cols { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 2.25rem; }
      .ss-cols .hide-s { display: none; }
      .ss-head { display: none; }
      .ss-detail { grid-template-columns: minmax(0, 1fr); }
    }
  `,
  template: `
    <div class="page">
      <app-page-hero eyebrow="Payroll" title="Salary Sheet" tone="moss" [count]="rows().length" countLabel="employees" />

      <div class="stats-row">
        <app-stat-tile [value]="pkr(grand().basicNet)" label="Basic + punctuality" tone="tone-c"><svg lucideWallet></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(grand().commission)" label="Commission" tone="tone-d"><svg lucideTrendingUp></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(grand().dailyBonus)" label="Daily bonuses" tone="tone-b"><svg lucideBanknote></svg></app-stat-tile>
        <app-stat-tile [value]="pkr(grand().gross)" label="Gross payable" tone="tone-success"><svg lucideUsers></svg></app-stat-tile>
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      <div class="card card--flush">
        <div class="ss-bar">
          <div class="ss-month-nav">
            <button type="button" (click)="shift(-1)" aria-label="Previous month">‹</button>
            <span>{{ monthName() }}</span>
            <button type="button" [disabled]="month() >= thisMonth" (click)="shift(1)" aria-label="Next month">›</button>
          </div>
          @if (schedule(); as sc) {
            <span class="pill">Report ready {{ label(sc.reportReadyOn) }}</span>
            <span class="pill">Salary paid {{ label(sc.paidOn) }}</span>
          }
          <div class="grow"><app-search-box placeholder="Search employees" [value]="search()" (valueChange)="search.set($event)" /></div>
        </div>
        <div class="ss-bar">
          <div class="pills">
            @for (t of tabs(); track t.key) {
              <button type="button" class="pill" [class.active]="role() === t.key" (click)="role.set(t.key)">{{ t.label }} <span class="count-pill">{{ t.count }}</span></button>
            }
          </div>
          @if (hiddenCount() || showAll()) {
            <button type="button" class="pill ss-more" [class.active]="showAll()" (click)="showAll.set(!showAll())">{{ showAll() ? 'Hide' : 'Show' }} {{ hiddenCount() }} without salary or sales</button>
          }
        </div>

        @if (loading()) {
          <app-skeleton-rows [count]="6" />
        } @else if (groups().length === 0) {
          <app-empty-state title="No employees match" hint="" />
        } @else {
          <div class="ss-head ss-cols">
            <div>Employee</div>
            <div class="r hide-s">Net</div>
            <div class="hide-s">Sales breakdown</div>
            <div class="r">Commission</div>
            <div class="r hide-s">Basic</div>
            <div class="r hide-s">Bonuses</div>
            <div class="r gold">Gross</div>
            <div></div>
          </div>
          @for (g of groups(); track g.role) {
            <div class="ss-group">
              <span>{{ roleName(g.role) }} · {{ g.rows.length }}</span>
              <span class="tot">@if (g.totals.commission) {Commission {{ pkr(g.totals.commission) }} · }Gross {{ pkr(g.totals.gross) }}</span>
            </div>
            @for (r of g.rows; track r.userId) {
              <button type="button" class="ss-row ss-cols" [class.open]="open() === r.userId" (click)="toggle(r.userId)">
                <div class="ss-emp">
                  <span class="avatar-sm" [class]="avatarTone(r.userId)">{{ initials(r.name) }}</span>
                  <span class="nm">{{ r.name }}</span>
                </div>
                @if (hasSales(r)) {
                  <div class="ss-net hide-s">{{ r.sales.net }}</div>
                  <div class="ss-meta hide-s">
                    <span>{{ r.sales.approved }} approved</span>
                    @if (r.sales.pending) { <span class="sep warn">{{ r.sales.pending }} pending</span> }
                    @if (r.sales.chargedBack) { <span class="sep bad">{{ r.sales.chargedBack }} charged back</span> }
                  </div>
                } @else {
                  <div class="ss-net ss-none hide-s">–</div>
                  <div class="ss-meta hide-s"></div>
                }
                <div class="r ss-num" [class.dim]="!r.commission">{{ r.commission ? pkr(r.commission) : '–' }}</div>
                <div class="r ss-num hide-s">
                  @if (r.basic === null) {
                    <span class="ss-none">–</span>
                  } @else {
                    {{ pkr(r.basicNet - r.punctualityBonus) }}
                  }
                </div>
                <div class="r ss-num hide-s" [class.dim]="!(r.dailyBonus + r.punctualityBonus)">{{ r.dailyBonus + r.punctualityBonus ? pkr(r.dailyBonus + r.punctualityBonus) : '–' }}</div>
                <div class="r ss-num ss-gross" [class.ss-none]="!r.gross">{{ r.gross ? pkr(r.gross) : '–' }}</div>
                <svg lucideChevronDown class="ss-chev" [class.open]="open() === r.userId" width="16" height="16"></svg>
              </button>
              @if (open() === r.userId) {
                <div class="ss-detail">
                  <div class="ss-card">
                    <h4>Sales</h4>
                    <dl>
                      <dt>Total submissions</dt><dd>{{ submissions(r) }}</dd>
                      <dt>Pending</dt><dd>{{ r.sales.pending }}</dd>
                      <dt>Approved</dt><dd>{{ r.sales.approved }}</dd>
                      <dt>Charged back</dt><dd [class.neg]="r.sales.chargedBack">{{ r.sales.chargedBack ? '− ' + r.sales.chargedBack : 0 }}</dd>
                      <div class="total"><span>Net sales</span><span>{{ r.sales.net }}</span></div>
                    </dl>
                  </div>
                  <div class="ss-card">
                    <h4>Commission · first {{ r.sales.threshold }} are basic</h4>
                    <dl>
                      <dt>Level</dt><dd>{{ r.sales.level }}</dd>
                      <dt>Modified / Graded</dt><dd>{{ r.sales.modified + r.sales.graded }}</dd>
                      <dt>GI</dt><dd>{{ r.sales.gi }}</dd>
                      @if (r.sales.unclassified) {
                        <dt>No plan type</dt><dd class="neg">{{ r.sales.unclassified }}</dd>
                      }
                      <div class="total"><span>Commission</span><span>{{ pkr(r.commission) }}</span></div>
                    </dl>
                  </div>
                  <div class="ss-card pay">
                    <h4>Pay</h4>
                    <dl>
                      <dt>Basic salary</dt><dd>{{ r.basic === null ? 'Not set' : pkr(r.basic) }}</dd>
                      <dt>Attendance deduction</dt><dd [class.neg]="r.attendanceDeduction">{{ r.attendanceDeduction ? '− ' + pkr(r.attendanceDeduction) : pkr(0) }}</dd>
                      <dt>Punctuality bonus</dt>
                      <dd [class.pos]="r.punctualityBonus" [class.neg]="r.punctualityLost">{{ r.punctualityLost ? 'Lost ' + pkr(r.punctualityLost) : '+ ' + pkr(r.punctualityBonus) }}</dd>
                      <dt>Daily bonuses</dt><dd>+ {{ pkr(r.dailyBonus) }}</dd>
                      <dt>Commission</dt><dd>+ {{ pkr(r.commission) }}</dd>
                      <div class="total"><span>Gross salary</span><span>{{ pkr(r.gross) }}</span></div>
                    </dl>
                  </div>
                </div>
              }
            }
          }
        }
      </div>
    </div>
  `,
})
export class SalarySheet {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly rows = signal<SalarySheetRow[]>([]);
  readonly schedule = signal<{ reportReadyOn: string; paidOn: string } | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly search = signal('');
  readonly label = dayLabel;
  readonly pkr = formatPkr;
  readonly showAll = signal(false);
  readonly roleName = (k: string) => roleTitle(k);
  readonly role = signal('ALL');
  readonly open = signal<string | null>(null);
  readonly initials = getInitials;
  readonly avatarTone = getAvatarTone;

  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

  readonly groups = computed<Group[]>(() => {
    const term = this.search().trim().toLowerCase();
    const byRole = new Map<string, SalarySheetRow[]>();
    const only = this.role();
    const everyone = this.showAll();
    for (const r of this.rows()) {
      if (term && !r.name.toLowerCase().includes(term)) continue;
      if (only === 'OTHER' ? ORDER.includes(r.role) : only !== 'ALL' && r.role !== only) continue;
      if (!everyone && !isActive(r)) continue;
      byRole.set(r.role, [...(byRole.get(r.role) ?? []), r]);
    }
    const rank = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);
    return [...byRole.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([role, rows]) => ({ role, rows: rows.sort((a, b) => b.gross - a.gross || a.name.localeCompare(b.name)), totals: this.sum(rows) }));
  });

  readonly grand = computed(() => this.sum(this.groups().flatMap((g) => g.rows)));

  readonly hiddenCount = computed(() => this.rows().filter((r) => !isActive(r)).length);

  readonly tabs = computed(() => {
    const rows = this.rows().filter((r) => this.showAll() || isActive(r));
    const n = (f: (r: SalarySheetRow) => boolean) => rows.filter(f).length;
    return [
      { key: 'ALL', label: 'All', count: rows.length },
      ...ORDER.map((k) => ({ key: k, label: TITLES[k], count: n((r) => r.role === k) })),
      { key: 'OTHER', label: 'Other staff', count: n((r) => !ORDER.includes(r.role)) },
    ].filter((t) => t.key === 'ALL' || t.count > 0 || ORDER.includes(t.key));
  });

  constructor() {
    void this.refresh();
  }

  hasSales(r: SalarySheetRow): boolean {
    return r.sales.approved + r.sales.pending > 0;
  }

  submissions(r: SalarySheetRow): number {
    return r.sales.approved + r.sales.pending;
  }

  private sum(rows: SalarySheetRow[]): Totals {
    const t: Totals = { approved: 0, pending: 0, chargedBack: 0, net: 0, level: 0, graded: 0, modified: 0, gi: 0, unclassified: 0, basic: 0, attendanceDeduction: 0, punctualityBonus: 0, punctualityLost: 0, basicNet: 0, commission: 0, dailyBonus: 0, gross: 0 };
    for (const r of rows) {
      t.approved += r.sales.approved; t.pending += r.sales.pending; t.chargedBack += r.sales.chargedBack; t.net += r.sales.net;
      t.level += r.sales.level; t.graded += r.sales.graded; t.modified += r.sales.modified; t.gi += r.sales.gi; t.unclassified += r.sales.unclassified;
      t.basic += r.basic ?? 0; t.attendanceDeduction += r.attendanceDeduction; t.punctualityBonus += r.punctualityBonus; t.punctualityLost += r.punctualityLost;
      t.basicNet += r.basicNet; t.commission += r.commission; t.dailyBonus += r.dailyBonus; t.gross += r.gross;
    }
    return t;
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const sheet = await this.payroll.sheet(this.month());
      this.rows.set(sheet.rows);
      this.schedule.set({ reportReadyOn: sheet.reportReadyOn, paidOn: sheet.paidOn });
      this.error.set(null);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load the salary sheet.'));
    } finally {
      this.loading.set(false);
    }
  }

  toggle(id: string): void {
    this.open.update((cur) => (cur === id ? null : id));
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    this.open.set(null);
    void this.refresh();
  }
}
