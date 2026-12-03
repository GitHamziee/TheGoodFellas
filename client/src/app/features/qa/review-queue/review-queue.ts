import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { LucideArrowRight, LucideClipboardCheck } from '@lucide/angular';
import { AuthService } from '../../../core/services/auth.service';
import { qaReviewLane } from '../qa-lane';
import { LeadService } from '../../../core/services/lead.service';
import { QaCloserLeadRow, QaJuniorLeadRow, QaReviewLane, ScoreRow } from '../../../core/models/review.model';
import { blankScorecard } from '../qa-criteria';
import { ScoreRows, scoreProblem, scoreVerdict } from '../review-scorecard';
import { createListView } from '../../../core/list-view';
import { formatMoney, getAvatarTone, getInitials, humanizeEnum } from '../../../core/format-utils';
import { Modal } from '../../../shared/ui/modal';
import { LeadDetail } from '../../../shared/lead-detail';
import { EmptyState, Pagination, SearchBox, SkeletonRows } from '../../../shared/ui/ui';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';

type QaRow = QaJuniorLeadRow | QaCloserLeadRow;

/**
 * Review Queue — mounted at /qa-junior, /qa-closer and /qa-retention (see the "ONE shared component"
 * convention used by chat/settings). Which lane's leads/fields show up is entirely
 * determined by the logged-in user's role, read from AuthService.
 */
@Component({
  selector: 'app-qa-review-queue',
  imports: [
    Modal,
    LeadDetail,
    SearchBox,
    Pagination,
    EmptyState,
    SkeletonRows,
    ScoreRows,
    LucideClipboardCheck,
    LucideArrowRight,
  ],
  templateUrl: './review-queue.html',
  styleUrl: './review-queue.css',
})
export class QaReviewQueue implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.reload());
  private readonly auth = inject(AuthService);
  private readonly leadService = inject(LeadService);

  readonly lane = computed<QaReviewLane>(() => qaReviewLane(this.auth.role()));
  readonly leads = signal<QaRow[]>([]);
  readonly loading = signal(true);
  readonly selected = signal<QaRow | null>(null);
  closeReview(): void {
    this.stepping.set(false);
    this.selected.set(null);
  }

  readonly rows = signal<ScoreRow[]>([]);
  readonly comment = signal('');
  readonly verdict = computed(() => scoreVerdict(this.rows()));
  readonly problem = computed(() => scoreProblem(this.rows()));
  readonly scored = computed(() => this.rows().filter((r) => r.result !== null).length);
  readonly submitting = signal(false);
  readonly error = signal<string | null>(null);

  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;

  /** True while stepping through the queue with "Start reviewing" — a submit then opens the next lead. */
  private readonly stepping = signal(false);
  readonly remainingAfter = computed(() => this.view.filtered().length - 1);

  /** Days a lead has been waiting, from when it was submitted to QA. */
  daysWaiting(l: QaRow): number {
    const since = new Date(l.submittedAt ?? l.updatedAt).getTime();
    return Math.max(0, Math.floor((Date.now() - since) / 86_400_000));
  }

  waitingText(l: QaRow): string {
    const d = this.daysWaiting(l);
    return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`;
  }

  waitingTone(l: QaRow): 'fresh' | 'soon' | 'late' {
    const d = this.daysWaiting(l);
    return d === 0 ? 'fresh' : d < 3 ? 'soon' : 'late';
  }

  readonly overdueCount = computed(() => this.leads().filter((l) => this.daysWaiting(l) >= 3).length);
  readonly todayCount = computed(() => this.leads().filter((l) => this.daysWaiting(l) === 0).length);
  readonly oldestDays = computed(() => this.leads().reduce((max, l) => Math.max(max, this.daysWaiting(l)), 0));

  readonly formatMoney = formatMoney;
  readonly humanizeEnum = humanizeEnum;

  readonly view = createListView<QaRow>({
    source: this.leads,
    searchFields: (l) => [l.customerName, l.clientLeadId, l.phone, l.state, l.carrierName, l.retention?.name],
    statusOf: (l) => {
      const d = this.daysWaiting(l);
      return d === 0 ? 'today' : d >= 3 ? 'late' : 'mid';
    },
    sorters: {
      waiting: (l) => new Date(l.submittedAt ?? l.updatedAt).getTime(),
    },
    initialSort: { key: 'waiting', dir: 'asc' },
    pageSize: 10,
  });

  async ngOnInit(): Promise<void> {
    await this.reload();
  }

  private async reload(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const lane = this.lane();
      this.leads.set(
        lane === 'JUNIOR_CLOSER'
          ? await this.leadService.qaJuniorQueue()
          : lane === 'RETENTION'
            ? await this.leadService.qaRetentionQueue()
            : await this.leadService.qaCloserQueue(),
      );
    } finally {
      this.loading.set(false);
    }
  }

  /** Opens the first lead in the current view; each submit then moves on to the next. */
  startReviewing(): void {
    const first = this.view.filtered()[0];
    if (!first) return;
    this.stepping.set(true);
    this.openReview(first);
  }

  openReview(row: QaRow): void {
    this.selected.set(row);
    this.rows.set(blankScorecard(this.lane()));
    this.comment.set('');
    this.error.set(null);
  }

  async submit(): Promise<void> {
    const row = this.selected();
    if (!row || this.problem()) return;

    this.submitting.set(true);
    this.error.set(null);
    try {
      await this.leadService.submitQaReview(
        row.id,
        this.rows().map((r) => ({ key: r.key, label: r.label, result: r.result!, note: r.note.trim() || null })),
        this.comment(),
      );
      const next = this.stepping() ? this.view.filtered().find((r) => r.id !== row.id) : undefined;
      this.leads.update((rows) => rows.filter((r) => r.id !== row.id));
      if (next) {
        this.openReview(next);
      } else {
        this.stepping.set(false);
        this.selected.set(null);
      }
    } catch {
      this.error.set('Could not save the review. It may have already been reviewed — refresh and try again.');
    } finally {
      this.submitting.set(false);
    }
  }
}
