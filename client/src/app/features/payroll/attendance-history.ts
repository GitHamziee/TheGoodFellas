import { Component, computed, inject, signal } from '@angular/core';
import { MyAttendanceEntry, PayrollService } from '../../core/services/payroll.service';
import { currentMonth, shiftMonth } from '../../core/bonus-utils';
import { apiErrorMessage } from '../../core/api';
import { formatDate } from '../../core/format-utils';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { EmptyState, PageHero, SearchBox, SkeletonRows } from '../../shared/ui/ui';

const TYPE_LABEL: Record<string, string> = { PRESENT: 'On time', LATE: 'Late', FULL_LEAVE: 'Absent', HALF_LEAVE: 'Half day' };
const ACTION: Record<string, { label: string; badge: string }> = {
  ATTENDANCE_ADDED: { label: 'Added', badge: 'badge--accepted' },
  ATTENDANCE_EDITED: { label: 'Changed', badge: 'badge--submitted' },
  ATTENDANCE_DELETED: { label: 'Deleted', badge: 'badge--rejected' },
};

/** The attendance entries the signed-in person marked — the Receptionist's own history. */
@Component({
  selector: 'app-attendance-history',
  imports: [PageHero, EmptyState, SkeletonRows, SearchBox],
  styles: `
    .ah-bar { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; padding: 0.9rem 1.1rem; border-bottom: 1px solid var(--border); }
    .ah-nav { display: inline-flex; align-items: center; gap: 0.25rem; background: var(--surface-muted); border: 1px solid var(--border); border-radius: 999px; padding: 0.2rem; }
    .ah-nav button { border: 0; background: transparent; width: 1.9rem; height: 1.9rem; border-radius: 999px; cursor: pointer; font-weight: 700; color: var(--text); }
    .ah-nav button:disabled { opacity: 0.3; cursor: default; }
    .ah-nav span { min-width: 7.5rem; text-align: center; font-weight: 700; font-size: 0.88rem; }
    .ah-old { color: var(--gray-400); text-decoration: line-through; }
    .nowrap { white-space: nowrap; }
  `,
  template: `
    <div class="page">
      <app-page-hero eyebrow="Attendance" title="My Attendance History" tone="moss" [count]="loading() ? '–' : entries().length" countLabel="entries" />
      @if (error()) {
        <div class="error">{{ error() }}</div>
      }
      <div class="card card--flush">
        <div class="ah-bar">
          <div class="ah-nav">
            <button type="button" (click)="shift(-1)" aria-label="Previous month">‹</button>
            <span>{{ monthName() }}</span>
            <button type="button" [disabled]="month() >= thisMonth" (click)="shift(1)" aria-label="Next month">›</button>
          </div>
          <app-search-box [value]="search()" placeholder="Search employee…" (valueChange)="search.set($event)" />
        </div>
        @if (loading()) {
          <app-skeleton-rows [count]="6" />
        } @else if (visible().length === 0) {
          <app-empty-state [title]="search() ? 'No entries match' : 'No attendance marked this month'" />
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Marked on</th><th>Employee</th><th>Attendance day</th><th>Action</th><th>Attendance</th><th>Note</th></tr>
              </thead>
              <tbody>
                @for (e of visible(); track e.id) {
                  <tr>
                    <td class="nowrap">{{ when(e.createdAt) }}</td>
                    <td><span class="cell-main">{{ e.employee }}</span></td>
                    <td class="nowrap">{{ e.day ? formatDate(e.day) : '—' }}</td>
                    <td><span class="badge" [class]="actionOf(e).badge">{{ actionOf(e).label }}</span></td>
                    <td>
                      @if (e.previous && e.action !== 'ATTENDANCE_ADDED') {
                        <span class="ah-old">{{ describe(e.previous) }}</span>
                        @if (e.updated) { → }
                      }
                      @if (e.updated) {
                        {{ describe(e.updated) }}
                      }
                    </td>
                    <td>{{ e.reason ?? e.updated?.note ?? '—' }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
    </div>
  `,
})
export class AttendanceHistory {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly entries = signal<MyAttendanceEntry[]>([]);
  readonly search = signal('');
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly formatDate = formatDate;

  readonly visible = computed(() => {
    const q = this.search().trim().toLowerCase();
    return q ? this.entries().filter((e) => e.employee.toLowerCase().includes(q)) : this.entries();
  });

  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

  constructor() {
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      this.entries.set(await this.payroll.myAttendance(this.month()));
      this.error.set(null);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load your attendance history.'));
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    void this.refresh();
  }

  when(iso: string): string {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  actionOf(e: MyAttendanceEntry): { label: string; badge: string } {
    return ACTION[e.action] ?? { label: e.action, badge: 'badge--neutral' };
  }

  describe(v: { type?: string; minutesLate?: number | null }): string {
    const label = TYPE_LABEL[v.type ?? ''] ?? v.type ?? '—';
    return v.type === 'LATE' && v.minutesLate ? `${label} · ${v.minutesLate} min` : label;
  }
}
