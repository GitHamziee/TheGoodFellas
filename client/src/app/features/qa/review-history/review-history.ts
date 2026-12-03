import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideClock, LucideFlag } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { qaReviewLane } from '../qa-lane';
import { LeadService } from '../../../core/services/lead.service';
import { CallReviewService } from '../../../core/services/call-review.service';
import { CallReview, LeadReviewRow, QaCloserLeadRow, QaJuniorLeadRow, QaReviewLane, ReviewOutcome } from '../../../core/models/review.model';
import { createListView } from '../../../core/list-view';
import { formatDateTime, formatPhone, timeAgo } from '../../../core/format-utils';
import { Modal } from '../../../shared/ui/modal';
import { LeadDetail } from '../../../shared/lead-detail';
import { EmptyState, Pagination, SearchBox, SkeletonRows } from '../../../shared/ui/ui';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { ScoreSummary } from '../review-scorecard';

type QaRow = QaJuniorLeadRow | QaCloserLeadRow;

/** Review History — mounted at /qa-junior, /qa-closer and /qa-retention, same lane-by-role pattern as ReviewQueue. */
@Component({
  selector: 'app-qa-review-history',
  imports: [Modal, LeadDetail, ScoreSummary, SearchBox, Pagination, EmptyState, SkeletonRows, LucideClock, LucideFlag],
  templateUrl: './review-history.html',
  styleUrl: '../review-queue/review-queue.css',
})
export class QaReviewHistory implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.ngOnInit());
  private readonly auth = inject(AuthService);
  private readonly leadService = inject(LeadService);
  private readonly callReviewService = inject(CallReviewService);

  readonly lane = computed<QaReviewLane>(() => qaReviewLane(this.auth.role()));

  readonly reviews = signal<LeadReviewRow<QaRow>[]>([]);
  readonly callIssues = signal<CallReview[]>([]);
  readonly loading = signal(true);
  readonly selected = signal<LeadReviewRow<QaRow> | null>(null);

  readonly formatPhone = formatPhone;
  readonly formatDateTime = formatDateTime;
  readonly timeAgo = timeAgo;

  readonly passCount = computed(() => this.reviews().filter((r) => r.outcome === 'PASS').length);
  readonly failCount = computed(() => this.reviews().filter((r) => r.outcome === 'FAIL').length);
  readonly passRate = computed(() => {
    const total = this.reviews().length;
    return total ? Math.round((this.passCount() / total) * 100) : null;
  });

  /** The checks that fail most often across every saved scorecard. */
  readonly topFails = computed(() => {
    const counts = new Map<string, number>();
    for (const r of this.reviews()) {
      for (const c of r.checks ?? []) {
        if (c.result === 'FAIL') counts.set(c.label, (counts.get(c.label) ?? 0) + 1);
      }
    }
    const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const max = top[0]?.[1] ?? 1;
    return top.map(([label, count]) => ({ label, count, pct: (count / max) * 100 }));
  });

  readonly view = createListView<LeadReviewRow<QaRow>>({
    source: this.reviews,
    searchFields: (r) => [r.lead.customerName, r.lead.clientLeadId, r.lead.phone],
    statusOf: (r) => r.outcome,
    sorters: {
      customerName: (r) => r.lead.customerName,
      createdAt: (r) => new Date(r.createdAt).getTime(),
    },
    initialSort: { key: 'createdAt', dir: 'desc' },
    pageSize: 10,
  });

  readonly outcomeFilters: { label: string; value: '' | ReviewOutcome }[] = [
    { label: 'All', value: '' },
    { label: 'Pass', value: 'PASS' },
    { label: 'Fail', value: 'FAIL' },
  ];

  async ngOnInit(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const lane = this.lane();
      const [reviews, issues] = await Promise.all([
        lane === 'JUNIOR_CLOSER'
          ? this.leadService.qaJuniorHistory()
          : lane === 'RETENTION'
            ? this.leadService.qaRetentionHistory()
            : this.leadService.qaCloserHistory(),
        this.callReviewService.mine(),
      ]);
      this.reviews.set(reviews);
      this.callIssues.set(issues);
    } finally {
      this.loading.set(false);
    }
  }

  outcomeClass(outcome: ReviewOutcome): string {
    return outcome === 'PASS' ? 'badge badge--accepted' : 'badge badge--rejected';
  }

  outcomeText(outcome: ReviewOutcome): string {
    return outcome === 'PASS' ? 'Pass' : 'Fail';
  }
}
