import { NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { LucideLock } from '@lucide/angular';
import { Lead } from '../../core/models/lead.model';
import { QaLeadSummary, QaPerson, ReviewCheck, ReviewOutcome } from '../../core/models/review.model';
import { AuthService } from '../../core/services/auth.service';
import { LeadService } from '../../core/services/lead.service';
import { formatDateTime, humanizeEnum } from '../../core/format-utils';
import { LeadDetail } from '../../shared/lead-detail';
import { Modal } from '../../shared/ui/modal';
import { Detail, SkeletonRows } from '../../shared/ui/ui';

export interface QaVerdict {
  outcome: ReviewOutcome;
  checks: ReviewCheck[] | null;
  comment: string | null;
  reviewer: QaPerson;
  createdAt: string;
}

/**
 * Drill-down from a QA report row to the lead behind it. ADMIN gets the full lead; MANAGER
 * gets it too unless a Junior Closer originated the lead (getLeadById 403s that case — those
 * belong to Team Lead); TEAM_LEAD only ever sees the masked summary. Whenever the full fetch
 * isn't allowed or fails, the summary built from the report row is shown instead.
 */
@Component({
  selector: 'app-qa-lead-peek',
  imports: [NgTemplateOutlet, Modal, Detail, LeadDetail, SkeletonRows, LucideLock],
  template: `
    <app-modal title="Lead" [subtitle]="lead().customerName" [wide]="!!full()" (close)="close.emit()">
      @if (verdict()) {
        <div class="pills tabs" role="tablist">
          <button type="button" role="tab" class="pill" [class.active]="tab() === 'review'" [attr.aria-selected]="tab() === 'review'" (click)="tab.set('review')">Review</button>
          <button type="button" role="tab" class="pill" [class.active]="tab() === 'lead'" [attr.aria-selected]="tab() === 'lead'" (click)="tab.set('lead')">Lead details</button>
        </div>
      }

      @if (tab() === 'review' && verdict()) {
        @if (verdict(); as v) {
        <section class="verdict" [class.verdict--fail]="v.outcome === 'FAIL'">
          <header class="verdict-head">
            <span [class]="v.outcome === 'PASS' ? 'badge badge--accepted' : 'badge badge--rejected'">
              {{ v.outcome === 'PASS' ? 'Pass' : 'Fail' }}
            </span>
            <span class="verdict-meta">{{ v.reviewer.name }} · {{ formatDateTime(v.createdAt) }}</span>
            @if (v.checks?.length) {
              <span class="verdict-count">{{ failedCount() }} of {{ v.checks!.length }} failed</span>
            }
          </header>
          @if (v.comment) {
            <p class="verdict-comment">{{ v.comment }}</p>
          } @else if (!v.checks?.length) {
            <p class="verdict-comment">No comment left.</p>
          }
          @if (v.checks?.length) {
            <ul class="checks">
              @for (c of v.checks; track c.key) {
                <li class="check">
                  <span class="check-label">{{ c.label }}</span>
                  <span class="check-note">{{ c.note }}</span>
                  <span class="check-result" [class.check-result--pass]="c.result === 'PASS'" [class.check-result--fail]="c.result === 'FAIL'">
                    {{ c.result === 'NA' ? 'N/A' : c.result === 'PASS' ? 'Pass' : 'Fail' }}
                  </span>
                </li>
              }
            </ul>
          }
        </section>
        }
      } @else if (full()) {
        @if (loading()) {
          <app-skeleton-rows [count]="4" />
        } @else if (detail(); as d) {
          <app-lead-detail [lead]="d" [hideEmpty]="true" />
        } @else {
          <div class="error">Could not load the full lead — showing the summary instead.</div>
          <ng-container *ngTemplateOutlet="summary" />
        }
      } @else {
        <div class="locked">
          <svg lucideLock></svg>
          <span>Restricted view — only the summary is visible for your role.</span>
        </div>
        <ng-container *ngTemplateOutlet="summary" />
      }
    </app-modal>

    <ng-template #summary>
      <div class="detail-grid stack-top">
        <app-detail label="Customer" [value]="lead().customerName" />
        <app-detail label="Status" [value]="humanizeEnum(lead().status)" />
        <app-detail label="Lead type" [value]="lead().leadType" />
        <app-detail label="D-code" [value]="lead().dCode" />
        <app-detail label="State" [value]="lead().state" />
        <app-detail label="Junior Closer" [value]="lead().juniorCloser?.name" />
        <app-detail label="Closer" [value]="lead().closer?.name" />
        <app-detail label="Retention" [value]="lead().retention?.name" />
        <app-detail label="Created" [value]="formatDateTime(lead().createdAt)" />
      </div>
    </ng-template>
  `,
  styles: `
    .pills.tabs { margin-bottom: 1.1rem; }
    .verdict { display: flex; flex-direction: column; gap: 0.8rem; margin-bottom: 1.1rem; }
    .verdict-head { display: flex; align-items: center; flex-wrap: wrap; gap: 0.7rem; }
    .verdict-meta { font-size: 0.78rem; color: var(--gray-600); }
    .verdict-count { margin-left: auto; font-size: 0.78rem; font-weight: 600; color: var(--gray-600); }
    .verdict--fail .verdict-count { color: var(--danger-700); }
    .verdict-comment { margin: 0; padding: 0.7rem 0.85rem; border-radius: var(--radius-sm); background: var(--gray-50); font-size: 0.86rem; line-height: 1.5; overflow-wrap: anywhere; }
    .checks { list-style: none; margin: 0; padding: 0; }
    .check { display: grid; grid-template-columns: 10.5rem minmax(0, 1fr) 3rem; column-gap: 1rem; padding: 0.7rem 0; border-top: 1px solid var(--gray-200); font-size: 0.82rem; line-height: 1.5; }
    .check:last-child { border-bottom: 1px solid var(--gray-200); }
    .check-label { font-weight: 650; }
    .check-note { color: var(--gray-600); white-space: pre-line; overflow-wrap: anywhere; }
    .check-result { text-align: right; font-weight: 700; color: var(--gray-500); }
    .check-result--pass { color: var(--success-700); }
    .check-result--fail { color: var(--danger-700); }
    @media (max-width: 640px) {
      .check { grid-template-columns: minmax(0, 1fr) auto; }
      .check-label { grid-area: 1 / 1; }
      .check-result { grid-area: 1 / 2; }
      .check-note { grid-area: 2 / 1 / 3 / -1; }
    }
  `,
})
export class QaLeadPeek implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly leadService = inject(LeadService);

  readonly lead = input.required<QaLeadSummary>();
  readonly verdict = input<QaVerdict | null>(null);
  readonly close = output<void>();

  /** Only meaningful when there is a verdict; without one the lead is all there is to show. */
  readonly tab = signal<'review' | 'lead'>('review');
  readonly detail = signal<Lead | null>(null);
  readonly loading = signal(false);

  readonly failedCount = computed(() => this.verdict()?.checks?.filter((c) => c.result === 'FAIL').length ?? 0);

  readonly formatDateTime = formatDateTime;
  readonly humanizeEnum = humanizeEnum;

  readonly full = computed(() => {
    const role = this.auth.role();
    if (role === 'ADMIN') return true;
    return role === 'MANAGER' && !this.lead().juniorCloserId;
  });

  async ngOnInit(): Promise<void> {
    if (!this.full()) return;
    this.loading.set(true);
    try {
      this.detail.set(await this.leadService.getLead(this.lead().id));
    } catch {
      this.detail.set(null);
    } finally {
      this.loading.set(false);
    }
  }
}
