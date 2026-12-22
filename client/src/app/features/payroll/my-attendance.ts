import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MySalary, PayrollService } from '../../core/services/payroll.service';
import { currentMonth, dayLabel, shiftMonth, todayKey } from '../../core/bonus-utils';
import { formatPkr, formatTime } from '../../core/format-utils';
import { apiErrorMessage } from '../../core/api';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { SkeletonRows } from '../../shared/ui/ui';

type Status = 'PRESENT' | 'LATE' | 'HALF_LEAVE' | 'FULL_LEAVE';
type Day = { day: string; dom: number; status: Status | null; minutesLate: number | null; login: string; off: boolean; future: boolean; today: boolean };

/** The signed-in salesperson's (Retention, Closer or Junior Closer) own attendance for a month. */
@Component({
  selector: 'app-my-attendance',
  imports: [SkeletonRows],
  styles: `
    .ma { display: flex; flex-direction: column; gap: 24px; font-variant-numeric: tabular-nums; }
    .ma button { font-family: inherit; cursor: pointer; }
    .ma button:focus-visible { outline: 2px solid #b1953a; outline-offset: 2px; }
    .ma h2 { margin: 0; font-size: 16px; font-weight: 600; }
    .ma-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; }
    .ma-title { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 700; letter-spacing: -0.02em; }
    .ma-month { display: flex; align-items: center; gap: 4px; padding: 4px; background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; }
    .ma-month button { width: 44px; height: 40px; border: 0; border-radius: 8px; background: transparent; color: #0a0a0a; display: flex; align-items: center; justify-content: center; }
    .ma-month button:disabled { color: #b4b4ba; cursor: default; }
    .ma-month span { min-width: 124px; text-align: center; font-weight: 600; }
    .ma-row { display: flex; flex-wrap: wrap; gap: 24px; align-items: stretch; }
    .ma-card { background: #fff; border: 1px solid #e4e4e7; border-radius: 16px; min-width: 0; box-sizing: border-box; }

    .ma-hero { flex: 1.4 1 440px; min-width: 0; box-sizing: border-box; padding: 28px; border-radius: 16px; background: #0a0a0a; color: #fff; display: flex; flex-direction: column; justify-content: space-between; gap: 28px; }
    .ma-hero-top { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .ma-hero h2 { font-size: 14px; font-weight: 500; color: #c9c9ce; }
    .ma-big { margin-top: 6px; font-size: clamp(40px, 5vw, 56px); line-height: 1; font-weight: 700; letter-spacing: -0.03em; color: #e3c25f; }
    .ma-big small { margin-left: 8px; font-size: 18px; font-weight: 600; letter-spacing: 0; color: #c9c9ce; }
    .ma-ontime { padding: 8px 14px; border-radius: 12px; background: #1c1c1f; text-align: right; }
    .ma-ontime b { display: block; font-size: 22px; font-weight: 700; }
    .ma-ontime span { font-size: 12px; color: #a1a1aa; }
    .ma-strip { display: flex; gap: 3px; height: 28px; }
    .ma-strip > div { flex: 1 1 0; min-width: 3px; border-radius: 4px; background: #3f3f46; }
    .ma-legend { display: flex; flex-wrap: wrap; gap: 8px 22px; margin-top: 14px; font-size: 13px; color: #c9c9ce; }
    .ma-legend span { display: flex; align-items: center; gap: 7px; }
    .ma-legend b { color: #fff; font-weight: 600; }
    .ma-legend i { width: 10px; height: 10px; border-radius: 3px; background: #3f3f46; }

    .ma-allow { flex: 1 1 340px; padding: 24px 28px 14px; }
    .ma-allow h2 { margin-bottom: 6px; }
    .ma-meter { padding: 12px 0; border-bottom: 1px solid #ececef; }
    .ma-meter:last-child { border-bottom: 0; }
    .ma-meter-top { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
    .ma-meter-top span { color: #4a4a50; }
    .ma-meter-top b { font-weight: 600; white-space: nowrap; }
    .ma-pips { display: flex; gap: 4px; margin-top: 8px; }
    .ma-pips i { flex: 1 1 0; max-width: 40px; height: 6px; border-radius: 3px; background: #e4e4e7; }
    .ma-pips i.used { background: #0a0a0a; }
    .ma-pips i.over { background: #a3241c; }
    .ma-flags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .ma-flag { padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: #fdf0ef; color: #a3241c; }
    .neg { color: #a3241c; }
    .pos { color: #15803d; }

    .ma-cal { flex: 1 1 420px; padding: 24px 28px; }
    .ma-cal h2 { margin-bottom: 16px; }
    .ma-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); row-gap: 12px; }
    .ma-wd { padding-bottom: 6px; text-align: center; font-size: 12px; font-weight: 500; color: #5f5f66; }
    .ma-d { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 2px 0; }
    .ma-dot { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 600; color: #3f3f46; background: #f4f4f5; box-sizing: border-box; transition: transform 0.12s; }
    .ma-d:hover .ma-dot { transform: scale(1.06); }
    .ma-d.off .ma-dot { background: repeating-linear-gradient(135deg, #f4f4f5 0 3px, #fff 3px 6px); color: #a1a1aa; font-weight: 500; }
    .ma-d.future .ma-dot { background: transparent; color: #c4c4c8; font-weight: 500; }
    .ma-d.today .ma-dot { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #c4a544; }
    .ma-d.today:not(.marked) .ma-dot { background: #fff; color: #0a0a0a; }

    .ma-log { flex: 1 1 340px; display: flex; flex-direction: column; min-height: 320px; }
    .ma-log-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 24px 28px 12px; }
    .ma-log-head small { font-size: 13px; color: #5f5f66; }
    .ma-log-body { position: relative; flex: 1 1 0; min-height: 0; }
    .ma-log-scroll { position: absolute; inset: 0; overflow-y: auto; padding: 0 28px 12px; }
    .ma-log-row { display: flex; align-items: center; gap: 12px; padding: 11px 0; border-bottom: 1px solid #ececef; font-size: 14px; }
    .ma-log-row:last-child { border-bottom: 0; }
    .ma-log-row .dt { flex: 1 1 0; min-width: 0; font-weight: 500; }
    .ma-log-row .tm { min-width: 64px; text-align: right; font-weight: 600; }
    .ma-pill { padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .ma-empty { padding: 4px 0 16px; color: #5f5f66; font-size: 14px; }

    .s-PRESENT { background: #16a34a; color: #fff; border-color: transparent !important; }
    .s-LATE { background: #e3c25f; color: #3d3005; border-color: transparent !important; }
    .s-HALF_LEAVE { background: #f59e0b; color: #fff; border-color: transparent !important; }
    .s-FULL_LEAVE { background: #b91c1c; color: #fff; border-color: transparent !important; }
    .ma-strip > div.s-PRESENT, .ma-legend i.s-PRESENT { background: #16a34a; }
    .ma-strip > div.s-LATE, .ma-legend i.s-LATE { background: #e3c25f; }
    .ma-strip > div.s-HALF_LEAVE, .ma-legend i.s-HALF_LEAVE { background: #f59e0b; }
    .ma-strip > div.s-FULL_LEAVE, .ma-legend i.s-FULL_LEAVE { background: #dc2626; }
    .ma-pill.s-PRESENT { background: #e8f5ec; color: #15803d; }
    .ma-pill.s-LATE { background: #fdf6e3; color: #6b5512; }
    .ma-pill.s-HALF_LEAVE { background: #fff1e6; color: #b45309; }
    .ma-pill.s-FULL_LEAVE { background: #fdf0ef; color: #a3241c; }

    @media (max-width: 520px) { .ma-hero, .ma-allow, .ma-cal { padding: 20px; } .ma-dot { width: 32px; height: 32px; font-size: 13px; } }
  `,
  template: `
    <div class="page ma">
      <div class="ma-head">
        <h1 class="ma-title">Attendance</h1>
        <div class="ma-month" role="group" aria-label="Month">
          <button type="button" aria-label="Previous month" (click)="shift(-1)"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4 6 9l5 5" /></svg></button>
          <span>{{ monthName() }}</span>
          <button type="button" aria-label="Next month" [disabled]="month() >= thisMonth" (click)="shift(1)"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m7 4 5 5-5 5" /></svg></button>
        </div>
      </div>

      @if (error()) {
        <div class="error">{{ error() }}</div>
      }

      @if (loading()) {
        <app-skeleton-rows [count]="4" />
      } @else if (data(); as d) {
        <div class="ma-row">
          <section class="ma-hero" aria-label="Days attended">
            <div class="ma-hero-top">
              <div>
                <h2>Days attended</h2>
                <div class="ma-big">{{ stats().attended }}<small>of {{ stats().working }} working days</small></div>
              </div>
              @if (stats().onTime !== null) {
                <div class="ma-ontime"><b>{{ stats().onTime }}%</b><span>On time</span></div>
              }
            </div>
            <div>
              @if (workDays().length) {
                <div class="ma-strip" aria-hidden="true">
                  @for (w of workDays(); track w.day) { <div [class]="w.status ? 's-' + w.status : ''" [title]="label(w.day) + ' · ' + statusText(w)"></div> }
                </div>
              }
              <div class="ma-legend">
                <span><i class="s-PRESENT"></i>On time <b>{{ stats().present }}</b></span>
                <span><i class="s-LATE"></i>Late <b>{{ stats().late }}</b></span>
                <span><i class="s-HALF_LEAVE"></i>Half leave <b>{{ stats().half }}</b></span>
                <span><i class="s-FULL_LEAVE"></i>Full leave <b>{{ stats().full }}</b></span>
                <span><i></i>Not marked <b>{{ stats().unmarked }}</b></span>
              </div>
            </div>
          </section>

          @if (d.pay.salary; as s) {
            <section class="ma-card ma-allow" aria-label="Allowances">
              <h2>Allowances</h2>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Full leaves</span><b>{{ s.fullLeaves }} taken · {{ s.paidFullDays }} paid</b></div>
                <div class="ma-pips">@for (p of pips(s.paidFullDays + s.unpaidFullDays, s.paidFullDays); track $index) { <i [class]="p"></i> }</div>
              </div>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Half leaves</span><b>{{ s.halfLeaves }} taken · {{ s.paidHalfDays }} paid</b></div>
                <div class="ma-pips">@for (p of pips(s.paidHalfDays + s.unpaidHalfDays, s.paidHalfDays); track $index) { <i [class]="p"></i> }</div>
              </div>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Late logins</span><b>{{ s.lateLogins }} · {{ s.coveredLates }} allowed</b></div>
                <div class="ma-pips">@for (p of pips(s.lateLogins, s.coveredLates); track $index) { <i [class]="p"></i> }</div>
              </div>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Late minutes charged</span><b>{{ s.chargedLateMinutes }} of {{ s.lateMinutes }}</b></div>
              </div>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Deducted</span><b [class.neg]="s.attendanceDeduction">{{ s.attendanceDeduction ? '− ' + pkr(s.attendanceDeduction) : pkr(0) }}</b></div>
              </div>
              <div class="ma-meter">
                <div class="ma-meter-top"><span>Punctuality bonus</span><b [class.pos]="s.punctualityBonus" [class.neg]="s.punctualityLost">{{ s.punctualityLost ? 'Lost ' + pkr(s.punctualityLost) : '+ ' + pkr(s.punctualityBonus) }}</b></div>
                @if (s.punctualityTriggers.length) {
                  <div class="ma-flags">@for (t of s.punctualityTriggers; track t) { <span class="ma-flag">{{ t }}</span> }</div>
                }
              </div>
            </section>
          }
        </div>

        <div class="ma-row">
          <section class="ma-card ma-cal" aria-label="Calendar">
            <h2>{{ monthName() }}</h2>
            <div class="ma-grid">
              @for (w of weekdays; track w) { <div class="ma-wd">{{ w }}</div> }
              @for (c of cells(); track $index) {
                @if (c) {
                  <div class="ma-d" [class.off]="c.off && !c.status" [class.future]="c.future" [class.today]="c.today" [class.marked]="!!c.status" [title]="label(c.day) + ' · ' + statusText(c) + (c.login ? ' · ' + c.login : '')">
                    <span class="ma-dot" [class]="'ma-dot' + (c.status ? ' s-' + c.status : '')">{{ c.dom }}</span>
                  </div>
                } @else {
                  <div></div>
                }
              }
            </div>
          </section>

          <section class="ma-card ma-log" aria-label="Daily log">
            <div class="ma-log-head">
              <h2>Daily log</h2>
              <small>Shift {{ shift12(d.shiftStart) }}</small>
            </div>
            <div class="ma-log-body">
              <div class="ma-log-scroll">
                @for (r of log(); track r.day) {
                  <div class="ma-log-row">
                    <span class="dt">{{ label(r.day) }}</span>
                    <span class="ma-pill" [class]="'ma-pill s-' + r.status">{{ statusText(r) }}</span>
                    <span class="tm">{{ r.login || '—' }}</span>
                  </div>
                } @empty {
                  <div class="ma-empty">No attendance marked</div>
                }
              </div>
            </div>
          </section>
        </div>
      }
    </div>
  `,
})
export class MyAttendance implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  });
  readonly data = signal<MySalary | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  readonly label = dayLabel;
  readonly pkr = formatPkr;

  /** Every day of the month with its record, off-day flag and login time. */
  readonly days = computed<Day[]>(() => {
    const d = this.data();
    const byDay = new Map((d?.attendance ?? []).map((a) => [a.day, a]));
    const off = new Set(d?.offDays ?? []);
    const [y, m] = this.month().split('-').map(Number);
    const today = todayKey();
    const out: Day[] = [];
    for (let i = 1; i <= new Date(y, m, 0).getDate(); i++) {
      const day = `${this.month()}-${String(i).padStart(2, '0')}`;
      const a = byDay.get(day);
      out.push({
        day,
        dom: i,
        status: (a?.type as Status | undefined) ?? null,
        minutesLate: a?.minutesLate ?? null,
        login: a?.loginAt ? formatTime(a.loginAt).replace(/\s*[A-Z]{2,5}$/, '') : '',
        off: off.has(day),
        future: day > today,
        today: day === today,
      });
    }
    return out;
  });
  /** Working days up to today, in order — the hero strip. */
  readonly workDays = computed(() => this.days().filter((d) => !d.future && (!d.off || d.status)));
  /** Monday-first calendar cells; null pads the first week. */
  readonly cells = computed<(Day | null)[]>(() => {
    const [y, m] = this.month().split('-').map(Number);
    return [...Array<null>((new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7).fill(null), ...this.days()];
  });
  /** Marked days, newest first. */
  readonly log = computed(() => this.days().filter((d): d is Day & { status: Status } => !!d.status).reverse());
  readonly stats = computed(() => {
    const w = this.workDays();
    const n = (s: Status) => w.filter((d) => d.status === s).length;
    const present = n('PRESENT');
    const late = n('LATE');
    const half = n('HALF_LEAVE');
    const full = n('FULL_LEAVE');
    return {
      working: w.length,
      present, late, half, full,
      unmarked: w.filter((d) => !d.status).length,
      attended: present + late + half,
      onTime: present + late ? Math.round((present / (present + late)) * 100) : null,
    };
  });

  statusText(d: Pick<Day, 'status' | 'minutesLate' | 'off'>): string {
    switch (d.status) {
      case 'PRESENT': return 'On time';
      case 'LATE': return d.minutesLate ? `${d.minutesLate} min late` : 'Late';
      case 'HALF_LEAVE': return 'Half leave';
      case 'FULL_LEAVE': return 'Full leave';
      default: return d.off ? 'Off' : 'Not marked';
    }
  }

  /** `total` pips, the first `free` of them inside the allowance and the rest over it. */
  pips(total: number, free: number): string[] {
    const n = Math.max(total, free, 1);
    return Array.from({ length: n }, (_, i) => (i < Math.min(total, free) ? 'used' : i < total ? 'over' : ''));
  }

  shift12(hhmm: string): string {
    const [h, m] = hhmm.split(':').map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    this.error.set(null);
    try {
      this.data.set(await this.payroll.mine(this.month()));
    } catch (err) {
      this.data.set(null);
      this.error.set(apiErrorMessage(err, 'Could not load your attendance.'));
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    void this.refresh();
  }
}
