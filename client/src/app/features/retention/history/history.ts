import { AdminStatusBadge } from '../../../shared/ui/admin-status';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  LucideBanknoteArrowUp,
  LucideCircleCheck,
  LucideCircleX,
  LucideClock,
  LucideHourglass,
  LucideSend,
  LucideTarget,
} from '@lucide/angular';
import { LeadService } from '../../../core/services/lead.service';
import { Lead } from '../../../core/models/lead.model';
import { createListView, phoneSearchIds } from '../../../core/list-view';
import { getAvatarTone, getInitials, pacificIsoDate, pacificToday, timeAgo } from '../../../core/format-utils';
import { EmptyState, Pagination, SearchBox, SkeletonRows, StatTile, StatusBadge } from '../../../shared/ui/ui';
import { Period, PeriodFilter, inPeriod } from '../../../shared/ui/period-filter';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';

/** Admin/client rejection of a Retention lead: sent back to the queue with a rejectionReason. */
type Tile = '' | 'ACCEPTED' | 'REJECTED' | 'PENDING' | 'CHARGE_BACKS';
const TILES: readonly string[] = ['ACCEPTED', 'REJECTED', 'PENDING', 'CHARGE_BACKS'];
const PERIODS: readonly string[] = ['day', 'week', 'month', 'all'];

const isRejected = (l: Lead): boolean => l.status === 'RETURNED_TO_RETENTION' && !!l.rejectionReason;

/**
 * What the Retention team has already sent onward, by period — the team's outcome view.
 * Masked like the Closer's history: customer, who worked it, client and outcome only.
 */
@Component({
  selector: 'app-retention-history',
  imports: [AdminStatusBadge, RouterLink,
    PeriodFilter,
    StatTile,
    StatusBadge,
    SearchBox,
    Pagination,
    EmptyState,
    SkeletonRows,
    LucideSend,
    LucideClock,
    LucideHourglass,
    LucideCircleCheck,
    LucideCircleX,
    LucideTarget,
    LucideBanknoteArrowUp,
  ],
  templateUrl: './history.html',
  styleUrl: './history.css',
})
export class RetentionHistory implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly leadService = inject(LeadService);

  readonly mine = signal<Lead[]>([]);
  readonly shared = signal<Lead[]>([]);
  readonly tab = signal<'mine' | 'shared'>('mine');
  /** Shared leads are all awaiting rework, so only All / Declined (and Charge-backs) apply. */
  readonly filters = computed(() =>
    this.tab() === 'shared' ? this.statusFilters.filter((f) => f.value === '' || f.value === 'REJECTED') : this.statusFilters,
  );

  setTab(tab: 'mine' | 'shared'): void {
    this.tab.set(tab);
    // A status / charge-back filter left over from the other tab would silently empty this one.
    this.chargeBacksOnly.set(false);
    this.pendingOnly.set(false);
    this.view.setStatus('');
  }
  readonly allPast = computed(() => (this.tab() === 'shared' ? this.shared() : this.mine()));
  /** A dashboard tile links here with its period and tile (`?period=&anchor=&tile=`). */
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly period = signal<Period>(PERIODS.includes(this.query.get('period') ?? '') ? (this.query.get('period') as Period) : 'day');
  readonly anchor = signal(this.query.get('anchor') || pacificIsoDate(pacificToday()));
  /** Charge-backs toggle: only leads that have ever been charged back, placed in the period
   *  by their latest charge-back date rather than when they were last worked. */
  readonly chargeBacksOnly = signal(false);
  /** Pending tile: only leads marked Pending. */
  readonly pendingOnly = signal(false);
  readonly highlightId = signal<string | null>(inject(ActivatedRoute).snapshot.queryParamMap.get('highlight'));
  // The Shared tab is a to-do list of teammates' leads, so it is not cut down by the period.
  readonly past = computed(() =>
    this.tab() === 'shared'
      ? this.allPast()
      : this.chargeBacksOnly()
      ? inPeriod(
          this.allPast().filter((l) => l.chargeBacks?.length),
          this.period(),
          this.anchor(),
          (l) => l.chargeBacks[0].createdAt,
        )
      : inPeriod(this.allPast(), this.period(), this.anchor(), (l) => l.updatedAt ?? l.createdAt).filter(
          (l) => !this.pendingOnly() || l.adminStatus === 'PENDING',
        ),
  );
  readonly chargeBackCount = computed(() =>
    inPeriod(
      this.allPast().filter((l) => l.chargeBacks?.length),
      this.period(),
      this.anchor(),
      (l) => l.chargeBacks[0].createdAt,
    ).length,
  );
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  readonly isRejected = isRejected;
  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;
  readonly timeAgo = timeAgo;

  readonly statusFilters = [
    { label: 'All', value: '' },
    { label: 'Submitted', value: 'SUBMITTED' },
    { label: 'Assigned', value: 'ASSIGNED' },
    { label: 'Approved', value: 'ACCEPTED' },
    { label: 'Declined', value: 'REJECTED' },
  ];

  readonly view = createListView<Lead>({
    source: this.past,
    searchFields: (l) => [l.customerName, l.clientLeadId, l.retention?.name, l.client?.name],
    matches: (l) => this.phoneHits().has(l.id),
    statusOf: (l) => (isRejected(l) ? 'REJECTED' : l.status),
    sorters: {
      customerName: (l) => l.customerName,
      status: (l) => l.status,
      createdAt: (l) => new Date(l.createdAt).getTime(),
      updatedAt: (l) => new Date(l.updatedAt ?? l.createdAt).getTime(),
    },
    initialSort: { key: 'updatedAt', dir: 'desc' },
    pageSize: 10,
  });
  /** The list carries no phone, so a phone search is matched server-side. */
  private readonly phoneHits = phoneSearchIds(this.view.search, (q) => this.leadService.retentionPhoneSearch(q));

  readonly statusCounts = computed(() => {
    const rows = this.past();
    const counts: Record<string, number> = { '': rows.length };
    for (const f of this.statusFilters) if (f.value) counts[f.value] = 0;
    for (const l of rows) {
      const s = isRejected(l) ? 'REJECTED' : l.status;
      counts[s] = (counts[s] ?? 0) + 1;
    }
    return counts;
  });

  /** Tile counts ignore the Charge-backs toggle, so selecting a tile doesn't change them. */
  private readonly periodRows = computed(() =>
    inPeriod(this.allPast(), this.period(), this.anchor(), (l) => l.updatedAt ?? l.createdAt),
  );

  /** A stat tile is a shortcut to one of the filters below; clicking it again shows everything. */
  selectTile(key: Tile): void {
    const off = this.isTileActive(key);
    this.chargeBacksOnly.set(!off && key === 'CHARGE_BACKS');
    this.pendingOnly.set(!off && key === 'PENDING');
    this.view.setStatus(off || key === 'CHARGE_BACKS' || key === 'PENDING' ? '' : key);
  }

  isTileActive(key: Tile): boolean {
    if (key === 'CHARGE_BACKS') return this.chargeBacksOnly();
    if (key === 'PENDING') return this.pendingOnly();
    return !this.chargeBacksOnly() && !this.pendingOnly() && this.view.status() === key;
  }

  /** A status pill or the Charge-backs toggle replaces whatever tile was picked. */
  pickFilter(status: string): void {
    this.chargeBacksOnly.set(false);
    this.pendingOnly.set(false);
    this.view.setStatus(status);
  }

  toggleChargeBacks(): void {
    this.chargeBacksOnly.set(!this.chargeBacksOnly());
    this.pendingOnly.set(false);
    this.view.setStatus('');
  }

  readonly stats = computed(() => {
    const past = this.periodRows();
    const accepted = past.filter((l) => l.status === 'ACCEPTED').length;
    const rejected = past.filter(isRejected).length;
    const decided = accepted + rejected;
    return {
      submitted: past.length,
      accepted,
      rejected,
      acceptRate: decided ? Math.round((accepted / decided) * 100) : null,
      pending: past.filter((l) => l.adminStatus === 'PENDING').length,
      chargedBack: this.chargeBackCount(),
    };
  });

  async ngOnInit(): Promise<void> {
    const tile = this.query.get('tile') ?? '';
    if (TILES.includes(tile)) this.selectTile(tile as Tile);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const [mine, shared] = await Promise.all([this.leadService.retentionHistory(), this.leadService.retentionSharedHistory()]);
      this.mine.set(mine);
      this.shared.set(shared);
      if (this.highlightId()) {
        setTimeout(() => document.getElementById('hl-' + this.highlightId())?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
        setTimeout(() => this.highlightId.set(null), 6000);
      }
    } catch {
      this.error.set('Could not load the history. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  sortArrow(key: string): string {
    if (this.view.sortKey() !== key) return '';
    return this.view.sortDir() === 'asc' ? '↑' : '↓';
  }
}
