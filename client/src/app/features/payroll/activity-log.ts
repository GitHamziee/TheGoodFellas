import { Component, computed, inject, signal } from '@angular/core';
import { ActivityEntry, PayrollService } from '../../core/services/payroll.service';
import { currentMonth, shiftMonth } from '../../core/bonus-utils';
import { apiErrorMessage } from '../../core/api';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { EmptyState, PageHero, SkeletonRows } from '../../shared/ui/ui';

const ENTITIES: { key: string; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'SALARY', label: 'Salary' },
  { key: 'ADJUSTMENT', label: 'Adjustments' },
  { key: 'ATTENDANCE', label: 'Attendance' },
  { key: 'CALENDAR', label: 'Calendar' },
  { key: 'POLICY', label: 'Policy' },
  { key: 'BONUS_RULES', label: 'Bonus rules' },
  { key: 'BONUS_DAY_RULE', label: 'Special days' },
  { key: 'ROLE', label: 'Roles' },
];

/** Every manual salary / attendance / bonus / role change: who, when, old → new, and why. */
@Component({
  selector: 'app-activity-log',
  imports: [PageHero, EmptyState, SkeletonRows],
  styles: `
    .al-bar { display: flex; gap: 0.75rem; flex-wrap: wrap; align-items: center; padding: 0.9rem 1.1rem; border-bottom: 1px solid var(--border); }
    .al-nav { display: inline-flex; align-items: center; gap: 0.25rem; background: var(--surface-muted); border: 1px solid var(--border); border-radius: 999px; padding: 0.2rem; }
    .al-nav button { border: 0; background: transparent; width: 1.9rem; height: 1.9rem; border-radius: 999px; cursor: pointer; font-weight: 700; color: var(--text); }
    .al-nav button:disabled { opacity: 0.3; cursor: default; }
    .al-nav span { min-width: 7.5rem; text-align: center; font-weight: 700; font-size: 0.88rem; }
    .al-vals { font-size: 0.82rem; font-variant-numeric: tabular-nums; }
    .al-old { color: #b91c1c; }
    .al-new { color: #15803d; }
    .al-when { white-space: nowrap; font-size: 0.82rem; }
  `,
  template: `
    <div class="page">
      <app-page-hero eyebrow="Payroll" title="Activity Log" tone="moss" [count]="entries().length" countLabel="changes" />
      @if (error()) {
        <div class="error">{{ error() }}</div>
      }
      <div class="card card--flush">
        <div class="al-bar">
          <div class="al-nav">
            <button type="button" (click)="shift(-1)" aria-label="Previous month">‹</button>
            <span>{{ monthName() }}</span>
            <button type="button" [disabled]="month() >= thisMonth" (click)="shift(1)" aria-label="Next month">›</button>
          </div>
          <div class="pills">
            @for (e of entities; track e.key) {
              <button type="button" class="pill" [class.active]="entity() === e.key" (click)="setEntity(e.key)">{{ e.label }}</button>
            }
          </div>
        </div>
        @if (loading()) {
          <app-skeleton-rows [count]="5" />
        } @else if (entries().length === 0) {
          <app-empty-state title="No changes recorded" hint="" />
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>When</th><th>By</th><th>Change</th><th>Subject</th><th>Previous</th><th>Updated</th><th>Reason</th></tr>
              </thead>
              <tbody>
                @for (e of entries(); track e.id) {
                  <tr>
                    <td class="al-when">{{ when(e.createdAt) }}</td>
                    <td>{{ e.actorName }}</td>
                    <td>{{ action(e.action) }}</td>
                    <td>{{ e.entityLabel ?? '—' }}</td>
                    <td class="al-vals al-old">{{ show(e.previous) }}</td>
                    <td class="al-vals al-new">{{ show(e.updated) }}</td>
                    <td>{{ e.reason ?? '—' }}</td>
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
export class ActivityLog {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly payroll = inject(PayrollService);

  readonly entities = ENTITIES;
  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly entity = signal('');
  readonly entries = signal<ActivityEntry[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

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
      this.entries.set(await this.payroll.activity({ month: this.month(), ...(this.entity() ? { entity: this.entity() } : {}) }));
      this.error.set(null);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not load the activity log.'));
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    void this.refresh();
  }

  setEntity(key: string): void {
    this.entity.set(key);
    void this.refresh();
  }

  when(iso: string): string {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  action(a: string): string {
    return a.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }

  show(v: unknown): string {
    if (v === null || v === undefined) return '—';
    if (typeof v !== 'object') return String(v);
    return Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => `${k}: ${val === null ? '—' : String(val)}`)
      .join(', ');
  }
}
