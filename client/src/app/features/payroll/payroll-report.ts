import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideArrowUpRight, LucideCalendarDays, LucideChevronLeft, LucideChevronRight, LucideX } from '@lucide/angular';
import { PayrollRow, PayrollService, SalaryBreakdown, SalarySheetRow } from '../../core/services/payroll.service';
import { currentMonth, dayLabel, shiftMonth } from '../../core/bonus-utils';
import { formatPkr, getAvatarTone, getInitials, humanizeEnum } from '../../core/format-utils';
import { apiErrorMessage } from '../../core/api';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { EmptyState, SearchBox, SkeletonRows } from '../../shared/ui/ui';

type Filter = 'all' | 'deducted' | 'clean' | 'unset';

/** One employee: attendance-based salary (report) joined with sales, commission and gross (sheet). */
type Emp = {
  userId: string;
  name: string;
  role: string;
  salary: SalaryBreakdown | null;
  pay: PayrollRow;
  sheet: SalarySheetRow | null;
  net: number;
  lost: number;
  commission: number;
  dailyBonus: number;
  gross: number;
  sales: number;
  pending: number;
  active: boolean;
};

const ROLE_ORDER = ['CLOSER', 'JUNIOR_CLOSER', 'RETENTION', 'RETENTION_MANAGER'];
const ROLE_TITLES: Record<string, string> = { CLOSER: 'Closers', JUNIOR_CLOSER: 'Junior Closers', RETENTION: 'Retention', RETENTION_MANAGER: 'Retention Managers', HR: 'HR' };

function roleTitle(role: string): string {
  return ROLE_TITLES[role] ?? humanizeEnum(role).replace(/\bQa\b/g, 'QA') + 's';
}

/** Bar segment widths (%) of net / lost / commission / bonus against their sum. */
type Split = { net: number; lost: number; commission: number; bonus: number };

function split(net: number, lost: number, commission: number, bonus: number): Split {
  const total = net + lost + commission + bonus;
  if (total <= 0) return { net: 0, lost: 0, commission: 0, bonus: 0 };
  const pct = (v: number) => (v / total) * 100;
  return { net: pct(net), lost: pct(lost), commission: pct(commission), bonus: pct(bonus) };
}

/** Monthly pay: one dark summary, a card per employee, every breakdown in a slide-over panel. */
@Component({
  selector: 'app-payroll-report',
  host: { '(document:keydown.escape)': 'close()' },
  imports: [FormsModule, EmptyState, SkeletonRows, SearchBox, LucideArrowUpRight, LucideCalendarDays, LucideChevronLeft, LucideChevronRight, LucideX],
  styles: `
    :host { display: block; }
    .po { display: flex; flex-direction: column; gap: 1.75rem; }

    /* ── Hero ───────────────────────────── */
    .hero {
      position: relative; overflow: hidden; border-radius: 1.5rem; padding: 2rem 2.25rem;
      background: radial-gradient(90% 120% at 100% 0%, rgba(212, 175, 55, 0.22), transparent 60%), radial-gradient(60% 80% at 0% 100%, rgba(212, 175, 55, 0.08), transparent 70%), var(--ink-900);
      color: #fff; display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 2.5rem;
    }
    .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    .eyebrow { font-size: 0.72rem; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase; color: var(--gold-400); }
    .month { display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.2rem; border-radius: 999px; background: rgba(255, 255, 255, 0.07); border: 1px solid rgba(255, 255, 255, 0.1); }
    .month button { width: 1.9rem; height: 1.9rem; border: 0; border-radius: 999px; background: transparent; color: #fff; display: grid; place-items: center; cursor: pointer; }
    .month button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); }
    .month button:disabled { opacity: 0.25; cursor: default; }
    .month span { min-width: 8rem; text-align: center; font-size: 0.88rem; font-weight: 600; }
    .big-label { margin-top: 2rem; font-size: 0.85rem; color: var(--gray-400); }
    .big { margin-top: 0.3rem; font-size: clamp(2.4rem, 5vw, 3.6rem); font-weight: 800; letter-spacing: -0.03em; line-height: 1; font-variant-numeric: tabular-nums; }
    .big small { font-size: 0.35em; font-weight: 700; color: var(--gold-400); letter-spacing: 0.06em; margin-right: 0.4rem; vertical-align: 0.9em; }
    .paid { margin-top: 0.9rem; display: inline-flex; align-items: center; gap: 0.45rem; font-size: 0.82rem; color: var(--gray-300); }
    .paid svg { color: var(--gold-400); }

    .bar { display: flex; height: 0.6rem; border-radius: 999px; overflow: hidden; background: rgba(255, 255, 255, 0.08); gap: 2px; }
    .bar i { display: block; height: 100%; min-width: 0; }
    .bar .s-net { background: #e7e5e4; }
    .bar .s-lost { background: repeating-linear-gradient(135deg, #f87171 0 3px, #fca5a5 3px 6px); }
    .bar .s-com { background: var(--gold-400); }
    .bar .s-bon { background: #4ade80; }
    .hero .bar { margin-top: 1.75rem; height: 0.75rem; }
    .legend { margin-top: 0.85rem; display: flex; gap: 1.4rem; flex-wrap: wrap; font-size: 0.8rem; color: var(--gray-400); }
    .legend span { display: inline-flex; align-items: center; gap: 0.45rem; }
    .legend b { color: #fff; font-weight: 600; font-variant-numeric: tabular-nums; }
    .dot { width: 0.55rem; height: 0.55rem; border-radius: 999px; display: inline-block; }

    .ledger { align-self: stretch; display: flex; flex-direction: column; justify-content: center; gap: 0; padding-left: 2.5rem; border-left: 1px solid rgba(255, 255, 255, 0.08); }
    .ledger div { display: flex; justify-content: space-between; align-items: baseline; padding: 0.85rem 0; border-bottom: 1px solid rgba(255, 255, 255, 0.06); font-size: 0.88rem; color: var(--gray-400); }
    .ledger div:last-child { border-bottom: 0; }
    .ledger b { color: #fff; font-weight: 600; font-variant-numeric: tabular-nums; font-size: 0.98rem; }
    .ledger .red b { color: #fca5a5; }
    .ledger .tot { color: #fff; }
    .ledger .tot b { font-size: 1.1rem; }

    /* ── Toolbar ────────────────────────── */
    .tools { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    .seg { display: inline-flex; padding: 0.25rem; border-radius: 999px; background: var(--gray-100); gap: 0.15rem; }
    .seg button { border: 0; background: transparent; padding: 0.5rem 1rem; border-radius: 999px; font: inherit; font-size: 0.84rem; font-weight: 600; color: var(--gray-600); cursor: pointer; display: inline-flex; gap: 0.45rem; align-items: center; }
    .seg button em { font-style: normal; font-size: 0.74rem; color: var(--gray-400); }
    .seg button.on { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
    .seg button.on em { color: var(--gold-700); }
    .tools app-search-box { flex: 0 1 18rem; }

    /* ── Cards ──────────────────────────── */
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(17.5rem, 1fr)); gap: 1.1rem; }
    .emp {
      position: relative; text-align: left; font: inherit; color: inherit; cursor: pointer;
      background: var(--surface); border: 1px solid var(--border); border-radius: 1.15rem; padding: 1.35rem 1.4rem 1.25rem;
      display: flex; flex-direction: column; gap: 1.1rem; transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
    }
    .emp:hover { transform: translateY(-2px); box-shadow: var(--shadow-lg); border-color: var(--gold-200); }
    .emp:hover .go { opacity: 1; transform: none; }
    .emp.idle { background: var(--gray-50); }
    .emp-head { display: flex; align-items: center; gap: 0.8rem; }
    .emp-head .avatar-sm { width: 2.5rem; height: 2.5rem; font-size: 0.85rem; }
    .who { min-width: 0; flex: 1; }
    .nm { font-weight: 700; font-size: 0.98rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .rl { font-size: 0.78rem; color: var(--text-muted); margin-top: 0.1rem; }
    .go { color: var(--gold-700); opacity: 0; transform: translate(-3px, 3px); transition: all 0.15s ease; }
    .amt-label { font-size: 0.72rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
    .amt { margin-top: 0.2rem; font-size: 1.65rem; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.1; }
    .amt small { font-size: 0.5em; color: var(--text-muted); font-weight: 700; margin-right: 0.3rem; letter-spacing: 0.04em; }
    .amt.zero { color: var(--gray-300); }
    .emp .bar { background: var(--gray-100); height: 0.45rem; }
    .emp .bar .s-net { background: var(--ink-700); }
    .tags { display: flex; gap: 0.4rem; flex-wrap: wrap; min-height: 1.6rem; margin-top: auto; }
    .tag { font-size: 0.74rem; font-weight: 600; padding: 0.25rem 0.6rem; border-radius: 999px; background: var(--gray-100); color: var(--gray-600); white-space: nowrap; }
    .tag.red { background: var(--danger-50); color: var(--danger-700); }
    .tag.amber { background: var(--warning-50); color: var(--warning-700); }
    .tag.green { background: var(--success-50); color: var(--success-700); }
    .tag.gold { background: var(--gold-100); color: var(--gold-800); }
    .grp { display: flex; flex-direction: column; gap: 0.9rem; }
    .grp + .grp { margin-top: 0.75rem; }
    .grp-head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; padding-bottom: 0.6rem; border-bottom: 1px solid var(--border); }
    .grp-head h3 { margin: 0; font-size: 1.05rem; font-weight: 800; letter-spacing: -0.01em; display: flex; align-items: center; gap: 0.55rem; }
    .grp-head h3 em { font-style: normal; font-size: 0.74rem; font-weight: 700; padding: 0.12rem 0.5rem; border-radius: 999px; background: var(--gold-100); color: var(--gold-800); }
    .grp-tot { font-size: 0.78rem; font-weight: 700; color: var(--text-muted); letter-spacing: 0.04em; }
    .grp-tot b { font-size: 1rem; color: var(--text); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
    .more { align-self: center; border: 1px dashed var(--gray-300); background: transparent; border-radius: 999px; padding: 0.6rem 1.3rem; font: inherit; font-size: 0.84rem; font-weight: 600; color: var(--gray-600); cursor: pointer; }
    .more:hover { border-color: var(--gold-500); color: var(--text); }

    /* ── Drawer ─────────────────────────── */
    .scrim { position: fixed; inset: 0; z-index: 60; background: rgba(10, 10, 10, 0.35); backdrop-filter: blur(3px); animation: fade 0.18s ease; }
    .drawer {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 61; width: min(32rem, 100vw); overflow-y: auto;
      background: var(--surface); box-shadow: -20px 0 50px rgba(0, 0, 0, 0.18); animation: slide 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
      display: flex; flex-direction: column;
    }
    @keyframes slide { from { transform: translateX(100%); } }
    @keyframes fade { from { opacity: 0; } }
    .d-top { position: relative; padding: 1.6rem 1.75rem 1.75rem; color: #fff; background: radial-gradient(100% 140% at 100% 0%, rgba(212, 175, 55, 0.25), transparent 60%), var(--ink-900); }
    .d-close { position: absolute; top: 1.1rem; right: 1.1rem; width: 2.1rem; height: 2.1rem; border-radius: 999px; border: 0; background: rgba(255, 255, 255, 0.1); color: #fff; display: grid; place-items: center; cursor: pointer; }
    .d-close:hover { background: rgba(255, 255, 255, 0.2); }
    .d-id { display: flex; align-items: center; gap: 0.85rem; }
    .d-id .avatar-sm { width: 2.9rem; height: 2.9rem; font-size: 0.95rem; }
    .d-id .nm { font-size: 1.15rem; }
    .d-id .rl { color: var(--gray-400); }
    .d-top .big-label { margin-top: 1.6rem; }
    .d-top .big { font-size: 2.5rem; }
    .d-top .bar { margin-top: 1.25rem; }
    .d-body { padding: 1.5rem 1.75rem 2rem; display: flex; flex-direction: column; gap: 1.75rem; }
    .sec h5 { margin: 0 0 0.75rem; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-muted); }
    .lines { display: flex; flex-direction: column; }
    .ln { display: flex; justify-content: space-between; gap: 1rem; padding: 0.55rem 0; font-size: 0.9rem; border-bottom: 1px dashed var(--gray-200); }
    .ln span { color: var(--gray-600); }
    .ln b { font-weight: 600; font-variant-numeric: tabular-nums; }
    .ln.total { border-bottom: 0; border-top: 1.5px solid var(--text); margin-top: 0.2rem; padding-top: 0.7rem; }
    .ln.total span, .ln.total b { color: var(--text); font-weight: 800; }
    .neg { color: var(--danger-700); }
    .pos { color: var(--success-700); }
    .kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.6rem; }
    .kpis.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .kpi { padding: 0.8rem 0.85rem; border-radius: 0.85rem; background: var(--gray-50); border: 1px solid var(--gray-100); }
    .kpi b { display: block; font-size: 1.35rem; font-weight: 800; font-variant-numeric: tabular-nums; }
    .kpi span { font-size: 0.74rem; color: var(--text-muted); }
    .kpi.hot { background: var(--warning-50); border-color: #fde68a; }
    .kpi.bad { background: var(--danger-50); border-color: #fecaca; }
    .kpi.bad b { color: var(--danger-700); }
    .sec .lines { margin-top: 0.6rem; }
    .flags { display: flex; gap: 0.35rem; flex-wrap: wrap; margin-top: 0.75rem; }
    .adj { display: flex; align-items: center; gap: 0.75rem; padding: 0.6rem 0; border-bottom: 1px dashed var(--gray-200); font-size: 0.86rem; }
    .adj strong { min-width: 6.5rem; font-variant-numeric: tabular-nums; }
    .adj .why { flex: 1; color: var(--gray-600); }
    .adj .by { display: block; font-size: 0.74rem; color: var(--text-muted); }
    .adj-form { display: grid; grid-template-columns: 8rem minmax(0, 1fr) auto; gap: 0.5rem; margin-top: 0.75rem; }
    .adj-form input { padding: 0.55rem 0.75rem; border: 1px solid var(--border); border-radius: 0.65rem; background: var(--surface); font: inherit; font-size: 0.86rem; min-width: 0; }
    .adj-form input:focus { outline: none; border-color: var(--gold-500); box-shadow: 0 0 0 3px rgba(212, 175, 55, 0.18); }

    @media (max-width: 960px) {
      .hero { grid-template-columns: minmax(0, 1fr); padding: 1.6rem; gap: 1.5rem; }
      .ledger { padding-left: 0; border-left: 0; border-top: 1px solid rgba(255, 255, 255, 0.08); padding-top: 0.5rem; }
    }
    @media (max-width: 520px) {
      .kpis.four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .adj-form { grid-template-columns: minmax(0, 1fr); }
    }
  `,
  template: `
    <div class="page po">
      <section class="hero">
        <div>
          <div class="hero-top">
            <span class="eyebrow">Payroll</span>
            <div class="month">
              <button type="button" (click)="shift(-1)" aria-label="Previous month"><svg lucideChevronLeft width="16" height="16"></svg></button>
              <span>{{ monthName() }}</span>
              <button type="button" [disabled]="month() >= thisMonth" (click)="shift(1)" aria-label="Next month"><svg lucideChevronRight width="16" height="16"></svg></button>
            </div>
          </div>
          <div class="big-label">Gross payable</div>
          <div class="big"><small>PKR</small>{{ n(totals().gross) }}</div>
          @if (schedule(); as sc) {
            <div class="paid"><svg lucideCalendarDays width="15" height="15"></svg>Report {{ label(sc.reportReadyOn) }} · Paid {{ label(sc.paidOn) }}</div>
          }
          <div class="bar">
            <i class="s-net" [style.width.%]="totals().split.net"></i>
            <i class="s-lost" [style.width.%]="totals().split.lost"></i>
            <i class="s-com" [style.width.%]="totals().split.commission"></i>
            <i class="s-bon" [style.width.%]="totals().split.bonus"></i>
          </div>
          <div class="legend">
            <span><i class="dot" style="background:#e7e5e4"></i>Net salary <b>{{ n(totals().net) }}</b></span>
            <span><i class="dot" style="background:var(--gold-400)"></i>Commission <b>{{ n(totals().commission) }}</b></span>
            <span><i class="dot" style="background:#4ade80"></i>Bonuses <b>{{ n(totals().bonus) }}</b></span>
            <span><i class="dot" style="background:#f87171"></i>Deducted <b>{{ n(totals().deductions) }}</b></span>
          </div>
        </div>
        <div class="ledger">
          <div><span>Basic salaries</span><b>{{ pkr(totals().basic) }}</b></div>
          <div class="red"><span>Attendance deductions</span><b>− {{ pkr(totals().deductions) }}</b></div>
          <div><span>Punctuality &amp; adjustments</span><b>{{ signed(totals().extras) }}</b></div>
          <div class="tot"><span>Net salary</span><b>{{ pkr(totals().net) }}</b></div>
          <div><span>Employees paid</span><b>{{ activeCount() }}</b></div>
        </div>
      </section>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      <div class="tools">
        <div class="seg">
          @for (f of filters; track f.key) {
            <button type="button" [class.on]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} <em>{{ counts()[f.key] }}</em></button>
          }
        </div>
        <app-search-box placeholder="Search employees" [value]="search()" (valueChange)="search.set($event)" />
      </div>

      @if (loading()) {
        <app-skeleton-rows [count]="6" />
      } @else if (visible().length === 0) {
        <app-empty-state title="No employees match" hint="" />
      } @else {
        @for (g of groups(); track g.role) {
        <section class="grp">
          <header class="grp-head">
            <h3>{{ g.title }} <em>{{ g.rows.length }}</em></h3>
            <span class="grp-tot">PKR <b>{{ n(g.gross) }}</b></span>
          </header>
        <div class="grid">
          @for (e of g.rows; track e.userId) {
            <button type="button" class="emp" [class.idle]="!e.active" (click)="open.set(e.userId)">
              <div class="emp-head">
                <span class="avatar-sm" [class]="avatarTone(e.userId)">{{ initials(e.name) }}</span>
                <div class="who"><div class="nm">{{ e.name }}</div><div class="rl">{{ role(e.role) }}</div></div>
                <svg lucideArrowUpRight class="go" width="18" height="18"></svg>
              </div>
              <div>
                <div class="amt-label">Gross</div>
                <div class="amt" [class.zero]="!e.gross"><small>PKR</small>{{ n(e.gross) }}</div>
              </div>
              <div class="bar">
                <i class="s-net" [style.width.%]="bar(e).net"></i>
                <i class="s-lost" [style.width.%]="bar(e).lost"></i>
                <i class="s-com" [style.width.%]="bar(e).commission"></i>
                <i class="s-bon" [style.width.%]="bar(e).bonus"></i>
              </div>
              <div class="tags">
                @if (!e.salary) { <span class="tag">No salary</span> }
                @if (e.salary?.attendanceDeduction) { <span class="tag red">− {{ n(e.salary!.attendanceDeduction) }}</span> }
                @if (e.salary && !e.salary.totalDeduction) { <span class="tag green">Perfect attendance</span> }
                @if (e.commission) { <span class="tag gold">{{ n(e.commission) }} commission</span> }
                @if (e.sales) { <span class="tag">{{ e.sales }} sales</span> }
                @if (e.pending) { <span class="tag amber">{{ e.pending }} pending</span> }
              </div>
            </button>
          }
        </div>
        </section>
        }
        @if (hiddenCount()) {
          <button type="button" class="more" (click)="showIdle.set(!showIdle())">{{ showIdle() ? 'Hide' : 'Show' }} {{ hiddenCount() }} without salary or sales</button>
        }
      }
    </div>

    @if (selected(); as e) {
      <div class="scrim" (click)="close()"></div>
      <aside class="drawer" role="dialog" aria-modal="true" [attr.aria-label]="e.name">
        <div class="d-top">
          <button type="button" class="d-close" (click)="close()" aria-label="Close"><svg lucideX width="16" height="16"></svg></button>
          <div class="d-id">
            <span class="avatar-sm" [class]="avatarTone(e.userId)">{{ initials(e.name) }}</span>
            <div><div class="nm">{{ e.name }}</div><div class="rl">{{ role(e.role) }} · {{ monthName() }}</div></div>
          </div>
          <div class="big-label">Gross salary</div>
          <div class="big"><small>PKR</small>{{ n(e.gross) }}</div>
          <div class="bar">
            <i class="s-net" [style.width.%]="bar(e).net"></i>
            <i class="s-lost" [style.width.%]="bar(e).lost"></i>
            <i class="s-com" [style.width.%]="bar(e).commission"></i>
            <i class="s-bon" [style.width.%]="bar(e).bonus"></i>
          </div>
        </div>

        <div class="d-body">
          <div class="sec">
            <h5>Pay statement</h5>
            <div class="lines">
              @if (e.salary; as s) {
                <div class="ln"><span>Basic salary</span><b>{{ pkr(s.basic) }}</b></div>
                <div class="ln"><span>Leave deduction</span><b [class.neg]="s.leaveDeduction">{{ s.leaveDeduction ? '− ' + pkr(s.leaveDeduction) : pkr(0) }}</b></div>
                <div class="ln"><span>Late deduction</span><b [class.neg]="s.lateDeduction">{{ s.lateDeduction ? '− ' + pkr(s.lateDeduction) : pkr(0) }}</b></div>
                <div class="ln"><span>Punctuality bonus</span><b [class.pos]="s.punctualityBonus" [class.neg]="s.punctualityLost">{{ s.punctualityLost ? 'Lost ' + pkr(s.punctualityLost) : '+ ' + pkr(s.punctualityBonus) }}</b></div>
              } @else {
                <div class="ln"><span>Basic salary</span><b class="neg">Not set</b></div>
              }
              <div class="ln"><span>Adjustments</span><b [class.neg]="e.pay.adjustmentTotal < 0" [class.pos]="e.pay.adjustmentTotal > 0">{{ signed(e.pay.adjustmentTotal) }}</b></div>
              <div class="ln"><span>Commission</span><b>+ {{ pkr(e.commission) }}</b></div>
              <div class="ln"><span>Daily bonuses</span><b>+ {{ pkr(e.dailyBonus) }}</b></div>
              <div class="ln total"><span>Gross salary</span><b>{{ pkr(e.gross) }}</b></div>
            </div>
          </div>

          @if (e.salary; as s) {
            <div class="sec">
              <h5>Attendance</h5>
              <div class="kpis">
                <div class="kpi" [class.hot]="s.fullLeaves"><b>{{ s.fullLeaves }}</b><span>Full leaves · {{ s.paidFullDays }} paid</span></div>
                <div class="kpi" [class.hot]="s.halfLeaves"><b>{{ s.halfLeaves }}</b><span>Half leaves · {{ s.paidHalfDays }} paid</span></div>
                <div class="kpi" [class.hot]="s.lateLogins"><b>{{ s.lateLogins }}</b><span>Late · {{ s.coveredLates }} allowed</span></div>
              </div>
              <div class="lines">
                <div class="ln"><span>Late minutes charged</span><b>{{ s.chargedLateMinutes }} of {{ s.lateMinutes }}</b></div>
                <div class="ln"><span>Daily rate</span><b>{{ pkr(s.dailyRate) }}</b></div>
                <div class="ln"><span>Per minute</span><b>{{ pkr(s.minuteRate) }}</b></div>
              </div>
              @if (s.punctualityTriggers.length) {
                <div class="flags">
                  @for (t of s.punctualityTriggers; track t) { <span class="tag red">{{ t }}</span> }
                </div>
              }
            </div>
          }

          @if (e.sheet; as x) {
            <div class="sec">
              <h5>Sales</h5>
              <div class="kpis four">
                <div class="kpi"><b>{{ x.sales.approved }}</b><span>Approved</span></div>
                <div class="kpi" [class.hot]="x.sales.pending"><b>{{ x.sales.pending }}</b><span>Pending</span></div>
                <div class="kpi" [class.bad]="x.sales.chargedBack"><b>{{ x.sales.chargedBack }}</b><span>Charged back</span></div>
                <div class="kpi"><b>{{ x.sales.net }}</b><span>Net</span></div>
              </div>
              <div class="lines">
                <div class="ln"><span>Level</span><b>{{ x.sales.level }}</b></div>
                <div class="ln"><span>Modified / Graded</span><b>{{ x.sales.modified + x.sales.graded }}</b></div>
                <div class="ln"><span>GI</span><b>{{ x.sales.gi }}</b></div>
                @if (x.sales.unclassified) {
                  <div class="ln"><span>No plan type</span><b class="neg">{{ x.sales.unclassified }}</b></div>
                }
                <div class="ln"><span>Basic threshold</span><b>{{ x.sales.threshold }}</b></div>
              </div>
            </div>
          }

          <div class="sec">
            <h5>Adjustments</h5>
            @for (a of e.pay.adjustments; track a.id) {
              <div class="adj">
                <strong [class.neg]="a.amount < 0" [class.pos]="a.amount > 0">{{ signed(a.amount) }}</strong>
                <span class="why">{{ a.reason }}<span class="by">{{ a.createdBy }} · {{ when(a.createdAt) }}</span></span>
                <button type="button" class="btn btn-ghost btn-sm" (click)="removeAdjustment(a.id)">Remove</button>
              </div>
            }
            <div class="adj-form">
              <input type="number" step="1" placeholder="± Amount" [ngModel]="adjAmount()" (ngModelChange)="adjAmount.set($event)" />
              <input type="text" maxlength="500" placeholder="Reason" [ngModel]="adjReason()" (ngModelChange)="adjReason.set($event)" />
              <button type="button" class="btn btn-primary btn-sm" [disabled]="saving()" (click)="addAdjustment(e.userId)">Add</button>
            </div>
          </div>
        </div>
      </aside>
    }
  `,
})
export class PayrollReport {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly rows = signal<PayrollRow[]>([]);
  private readonly sheets = signal<Map<string, SalarySheetRow>>(new Map());
  readonly schedule = signal<{ reportReadyOn: string; paidOn: string } | null>(null);
  readonly label = dayLabel;
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly open = signal<string | null>(null);
  readonly search = signal('');
  readonly filter = signal<Filter>('all');
  readonly showIdle = signal(false);
  readonly pkr = formatPkr;
  readonly role = (r: string) => humanizeEnum(r).replace(/\bQa\b/g, 'QA').replace(/\bHr\b/g, 'HR');
  readonly initials = getInitials;
  readonly avatarTone = getAvatarTone;
  readonly adjAmount = signal<number | null>(null);
  readonly adjReason = signal('');
  readonly saving = signal(false);

  readonly filters: { key: Filter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'deducted', label: 'Deductions' },
    { key: 'clean', label: 'Clean' },
    { key: 'unset', label: 'No salary' },
  ];

  readonly emps = computed<Emp[]>(() => {
    const sheets = this.sheets();
    return this.rows().map((p) => {
      const x = sheets.get(p.userId) ?? null;
      const sales = x?.sales.approved ?? 0;
      const pending = x?.sales.pending ?? 0;
      const gross = x?.gross ?? p.payable;
      const net = x?.basicNet ?? p.payable;
      return {
        userId: p.userId,
        name: p.name,
        role: p.role,
        salary: p.salary,
        pay: p,
        sheet: x,
        net,
        lost: p.salary ? Math.max(0, p.salary.basic - net) : 0,
        commission: x?.commission ?? 0,
        dailyBonus: x?.dailyBonus ?? 0,
        gross,
        sales,
        pending,
        active: !!p.salary || gross > 0 || sales + pending > 0 || p.adjustments.length > 0,
      };
    });
  });

  readonly selected = computed(() => this.emps().find((e) => e.userId === this.open()) ?? null);

  readonly counts = computed<Record<Filter, number>>(() => {
    const rows = this.emps();
    return {
      all: rows.filter((e) => e.active).length,
      deducted: rows.filter((e) => e.salary && e.salary.totalDeduction > 0).length,
      clean: rows.filter((e) => e.salary && e.salary.totalDeduction === 0).length,
      unset: rows.filter((e) => !e.salary).length,
    };
  });

  private readonly matching = computed(() => {
    const term = this.search().trim().toLowerCase();
    const f = this.filter();
    return this.emps().filter((e) => {
      if (term && !e.name.toLowerCase().includes(term)) return false;
      if (f === 'deducted') return !!e.salary && e.salary.totalDeduction > 0;
      if (f === 'clean') return !!e.salary && e.salary.totalDeduction === 0;
      if (f === 'unset') return !e.salary;
      return true;
    });
  });

  /** Idle employees (no salary, no sales, no pay) stay folded away on the All tab unless searched for or expanded. */
  private readonly folding = computed(() => this.filter() === 'all' && !this.search().trim());

  readonly visible = computed(() => {
    const fold = this.folding() && !this.showIdle();
    return this.matching()
      .filter((e) => !fold || e.active)
      .sort((a, b) => Number(b.active) - Number(a.active) || b.gross - a.gross || a.name.localeCompare(b.name));
  });

  /** Cards grouped by role: sales roles first, then everyone else alphabetically; richest first inside a group. */
  readonly groups = computed(() => {
    const byRole = new Map<string, Emp[]>();
    for (const e of this.visible()) byRole.set(e.role, [...(byRole.get(e.role) ?? []), e]);
    const rank = (r: string) => (ROLE_ORDER.includes(r) ? ROLE_ORDER.indexOf(r) : ROLE_ORDER.length);
    return [...byRole.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
      .map(([role, rows]) => ({ role, title: roleTitle(role), rows, gross: rows.reduce((t, e) => t + e.gross, 0) }));
  });

  readonly hiddenCount = computed(() => (this.folding() ? this.matching().filter((e) => !e.active).length : 0));

  readonly activeCount = computed(() => this.emps().filter((e) => e.gross > 0).length);

  readonly totals = computed(() => {
    let basic = 0, deductions = 0, net = 0, lost = 0, commission = 0, bonus = 0, gross = 0;
    for (const e of this.emps()) {
      basic += e.salary?.basic ?? 0;
      deductions += e.salary?.attendanceDeduction ?? 0;
      net += e.net;
      lost += e.lost;
      commission += e.commission;
      bonus += e.dailyBonus;
      gross += e.gross;
    }
    return { basic, deductions, extras: net - basic + deductions, net, commission, bonus, gross, split: split(net, lost, commission, bonus) };
  });

  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

  constructor() {
    void this.refresh();
  }

  bar(e: Emp): Split {
    return split(e.net, e.lost, e.commission, e.dailyBonus);
  }

  close(): void {
    this.open.set(null);
    this.adjAmount.set(null);
    this.adjReason.set('');
  }

  n(v: number): string {
    return Math.round(v).toLocaleString('en-US');
  }

  signed(v: number): string {
    return v === 0 ? formatPkr(0) : `${v > 0 ? '+ ' : '− '}${formatPkr(Math.abs(v))}`;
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

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const [report, sheet] = await Promise.all([this.payroll.report(this.month()), this.payroll.sheet(this.month())]);
      this.rows.set(report.rows);
      this.sheets.set(new Map(sheet.rows.map((r) => [r.userId, r])));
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
    this.close();
    void this.refresh();
  }
}
