import { TopPerformers } from '../../../shared/ui/top-performers';
import { AdminStatusBadge } from '../../../shared/ui/admin-status';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideBanknoteArrowUp,
  LucideCircleCheck,
  LucideClock,
  LucideHourglass,
  LucideSend,
  LucideTarget,
  LucideUsers,
} from '@lucide/angular';
import { LeadService } from '../../../core/services/lead.service';
import { AuthService } from '../../../core/services/auth.service';
import { Lead } from '../../../core/models/lead.model';
import { getAvatarTone, getInitials, humanizeEnum, pacificIsoDate, pacificToday, timeAgo } from '../../../core/format-utils';
import { EmptyState, SkeletonRows, StatTile, StatusBadge } from '../../../shared/ui/ui';
import { Period, PeriodFilter, inPeriod } from '../../../shared/ui/period-filter';
import { reloadOnChange } from '../../../core/live-reload';

/**
 * Retention's landing page — mirrors Closer's dashboard shape (queue at a glance + recent
 * outcomes), but pulls from the shared team queue/history rather than an individually-owned
 * inbox, and never shows money — see retentionHistory()/listRetentionHistory().
 */
@Component({
  selector: 'app-retention-dashboard',
  imports: [TopPerformers, AdminStatusBadge, 
    RouterLink,
    PeriodFilter,
    StatTile,
    StatusBadge,
    EmptyState,
    SkeletonRows,
    LucideSend,
    LucideBanknoteArrowUp,
    LucideClock,
    LucideHourglass,
    LucideCircleCheck,
    LucideTarget,
    LucideUsers,
  ],
  templateUrl: './dashboard.html',
})
export class RetentionDashboard implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.ngOnInit());
  private readonly leadService = inject(LeadService);
  private readonly auth = inject(AuthService);

  readonly queue = signal<Lead[]>([]);
  readonly allHistory = signal<Lead[]>([]);
  readonly period = signal<Period>('day');
  readonly anchor = signal(pacificIsoDate(pacificToday()));
  /** Past leads worked inside the selected period, dated like the History page (last update),
   *  so a tile's count matches the list it opens. The queue backlog is never filtered. */
  readonly history = computed(() => inPeriod(this.allHistory(), this.period(), this.anchor(), (l) => l.updatedAt ?? l.createdAt));
  readonly loading = signal(true);

  readonly firstName = computed(() => this.auth.user()?.name?.split(' ')[0] ?? '');
  readonly currentUserId = computed(() => this.auth.user()?.id ?? null);

  readonly timeAgo = timeAgo;
  readonly humanizeEnum = humanizeEnum;
  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;

  readonly stats = computed(() => {
    const queue = this.queue();
    const past = this.history();
    const mine = this.currentUserId();
    const accepted = past.filter((l) => l.status === 'ACCEPTED').length;
    const rejected = past.filter((l) => l.status === 'REJECTED' || (l.status === 'RETURNED_TO_RETENTION' && !!l.rejectionReason)).length;
    const decided = accepted + rejected;
    return {
      queueTotal: queue.length,
      mine: queue.filter((l) => l.retention?.id === mine).length,
      submitted: past.length,
      accepted,
      acceptRate: decided ? Math.round((accepted / decided) * 100) : null,
      pending: past.filter((l) => l.adminStatus === 'PENDING').length,
      // Placed by the latest charge-back date, as History's Charge-backs filter does.
      chargedBack: inPeriod(
        this.allHistory().filter((l) => l.chargeBacks?.length),
        this.period(),
        this.anchor(),
        (l) => l.chargeBacks[0].createdAt,
      ).length,
    };
  });

  /** History link for a tile: same period, plus the tile's filter. */
  historyQuery(tile?: string): Record<string, string> {
    return { period: this.period(), anchor: this.anchor(), ...(tile ? { tile } : {}) };
  }

  /** My own queue items, oldest first — those are the ones at risk of going stale. */
  readonly upNext = computed(() => {
    const mine = this.currentUserId();
    return [...this.queue()]
      .filter((l) => l.retention?.id === mine)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(0, 5);
  });

  /** Whole team's most recent outcomes — history is a shared view, same as the queue. */
  readonly recentOutcomes = computed(() =>
    [...this.history()]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5),
  );

  async ngOnInit(): Promise<void> {
    try {
      const [queue, history] = await Promise.all([
        this.leadService.retentionQueue(),
        this.leadService.retentionHistory(),
      ]);
      this.queue.set(queue);
      this.allHistory.set(history);
    } finally {
      this.loading.set(false);
    }
  }
}
