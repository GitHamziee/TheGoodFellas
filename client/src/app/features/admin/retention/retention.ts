import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  LucideCalendarDays,
  LucideCircleCheck,
  LucideDatabase,
  LucideInbox,
  LucidePencil,
  LucideRefreshCw,
  LucideUserCheck,
  LucideUserX,
} from '@lucide/angular';
import { LeadService, SheetSyncResult } from '../../../core/services/lead.service';
import { UserService } from '../../../core/services/user.service';
import { Lead } from '../../../core/models/lead.model';
import { createListView } from '../../../core/list-view';
import { formatDateTime, formatPhone, getAvatarTone, getInitials, isToday, pacificIsoDate, todayDateInput } from '../../../core/format-utils';
import { Modal } from '../../../shared/ui/modal';
import { PageHero, EmptyState, Pagination, SearchBox, SkeletonRows, StatTile } from '../../../shared/ui/ui';
import { DayBar, rangeBounds } from '../../../shared/ui/day-bar';
import { LeadDetail } from '../../../shared/lead-detail';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { apiErrorMessage } from '../../../core/api';
import { toastNotice } from '../../../core/toast-notice';

interface LookupUser {
  id: string;
  name: string;
  email: string;
}

/** Admin's landing spot for AI-sourced leads: whoever worked the call submits it through the
 * public retention intake form, unassigned, then admin hands each one to a Retention person
 * here. Once assigned, it moves into that person's Retention Queue — this page never shows
 * assigned leads again. */
@Component({
  selector: 'app-admin-retention',
  imports: [
    PageHero,
    StatTile,
    DayBar,
    FormsModule,
    Modal,
    LeadDetail,
    SearchBox,
    Pagination,
    EmptyState,
    SkeletonRows,
    LucideInbox,
    LucideRefreshCw,
    LucideCircleCheck,
    LucidePencil,
    LucideUserCheck,
    LucideUserX,
    LucideDatabase,
    LucideCalendarDays,
  ],
  templateUrl: './retention.html',
  styles: `
    .sync-list { list-style: none; margin: 0.9rem 0 0; padding: 0; }
    .sync-list li { display: flex; align-items: center; gap: 0.75rem; padding: 0.65rem 0; border-top: 1px solid var(--border); }
    .sync-who { display: flex; flex-direction: column; min-width: 0; margin-right: auto; }
    .sync-reason { white-space: normal; text-align: right; max-width: 55%; }
  `,
})
export class AdminRetention implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly leadService = inject(LeadService);
  private readonly userService = inject(UserService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Every imported lead, assigned or not — feeds the stat tiles. */
  readonly imports = signal<Lead[]>([]);
  /** The unassigned slice of `imports` — what the table works on. */
  readonly leads = signal<Lead[]>([]);
  readonly retentionPeople = signal<LookupUser[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();

  readonly syncing = signal(false);
  /** Outcome of the last manual sync — the popup is open while set. */
  readonly syncResult = signal<SheetSyncResult | null>(null);
  readonly syncTab = signal<'added' | 'failed'>('added');

  readonly detailLead = signal<Lead | null>(null);
  /** Leads the assign modal is open for — one from a row button, or the ticked batch. */
  readonly assignLeads = signal<Lead[]>([]);
  readonly assigning = signal(false);
  readonly selectedIds = signal<Set<string>>(new Set());
  readonly personSearch = signal('');
  readonly chosenRetentionId = signal('');

  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;
  readonly formatPhone = formatPhone;
  readonly formatDateTime = formatDateTime;

  /** Which imports the table lists — picked with the stat tiles. */
  readonly scope = signal<'unassigned' | 'assigned' | 'all'>('unassigned');
  private readonly scoped = computed(() => {
    const scope = this.scope();
    if (scope === 'unassigned') return this.leads();
    return scope === 'assigned' ? this.imports().filter((l) => !!l.retentionId) : this.imports();
  });
  /** No card is highlighted until one is clicked, even though the table opens on unassigned. */
  private readonly tilePicked = signal(false);
  readonly activeTile = computed(() => {
    if (!this.tilePicked()) return null;
    if (this.scope() !== 'all') return this.scope();
    return this.day() === todayDateInput() && !this.dayTo() ? 'today' : 'all';
  });
  readonly scopedTotal = computed(() => this.scoped().length);

  /** Import day shown in the table — Pacific yyyy-MM-dd, '' for every day. Starts on every day:
   * this is a queue, so older unassigned leads must not be hidden by default. */
  readonly day = signal('');
  /** End of a date range (inclusive); '' means just `day`. */
  readonly dayTo = signal('');

  /** Lead count per Pacific day, for the day tabs. */
  readonly dayCounts = computed(() => {
    const counts: Record<string, number> = {};
    for (const l of this.scoped()) {
      const iso = pacificIsoDate(l.createdAt);
      counts[iso] = (counts[iso] ?? 0) + 1;
    }
    return counts;
  });

  private readonly byDay = computed((): Lead[] => {
    const rows = this.scoped();
    // Searching looks across every day, as on the other pages.
    if (!this.day() || this.view.search().trim()) return rows;
    const [from, to] = rangeBounds(this.day(), this.dayTo());
    return rows.filter((l) => {
      const t = new Date(l.createdAt).getTime();
      return t >= from && t < to;
    });
  });

  readonly view = createListView<Lead>({
    source: this.byDay,
    searchFields: (l) => [l.customerName, l.clientLeadId, l.phone, l.state, l.carrierName],
    sorters: {
      customerName: (l) => l.customerName,
      createdAt: (l) => new Date(l.createdAt).getTime(),
      updatedAt: (l) => new Date(l.updatedAt ?? l.createdAt).getTime(),
    },
    initialSort: { key: 'updatedAt', dir: 'desc' },
    pageSize: 12,
  });

  readonly stats = computed(() => {
    const all = this.imports();
    const unassigned = all.filter((l) => !l.retentionId).length;
    return {
      total: all.length,
      today: all.filter((l) => isToday(l.createdAt)).length,
      assigned: all.length - unassigned,
      unassigned,
    };
  });

  readonly selectedCount = computed(() => this.selectedIds().size);

  readonly allVisibleSelected = computed(() => {
    const rows = this.view.rows();
    const open = rows.filter((l) => !l.retentionId);
    return open.length > 0 && open.every((l) => this.selectedIds().has(l.id));
  });

  readonly filteredPeople = computed(() => {
    const term = this.personSearch().trim().toLowerCase();
    // On a reassign, whoever already has the lead is not an option.
    const leads = this.assignLeads();
    const current = leads.length === 1 ? leads[0].retentionId : null;
    const pool = this.retentionPeople().filter((p) => p.id !== current);
    if (!term) return pool;
    return pool.filter(
      (p) => p.name.toLowerCase().includes(term) || p.email.toLowerCase().includes(term)
    );
  });

  async ngOnInit(): Promise<void> {
    const [people] = await Promise.all([this.userService.listRetention(), this.refresh()]);
    this.retentionPeople.set(people);
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      // Imported = came in through the intake form/sheet: still unassigned, or handed out by
      // Admin (retentionAssignedAt). Leads a Retention person built themselves have neither.
      const imports = (await this.leadService.retentionAll()).filter(
        (l) => !l.retentionId || !!l.retentionAssignedAt
      );
      this.imports.set(imports);
      this.leads.set(imports.filter((l) => !l.retentionId));
    } catch {
      this.error.set('Could not load unassigned retention leads. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  async syncSheet(): Promise<void> {
    this.error.set(null);
    this.notice.set(null);
    this.syncing.set(true);
    try {
      const r = await this.leadService.syncRetentionSheet();
      const sold = r.confirmedSales ? ` · ${r.confirmedSales} confirmed ${r.confirmedSales === 1 ? 'sale' : 'sales'} skipped` : '';
      const skipped = sold + (r.invalid.length ? ` · ${r.invalid.length} failed` : '');
      r.invalid.sort((a, b) => a.row - b.row);
      this.syncTab.set(r.added.length ? 'added' : 'failed');
      this.syncResult.set(r.added.length || r.invalid.length ? r : null);
      // Green only for a clean import; amber when rows failed, neutral when nothing was new.
      const kind = r.invalid.length ? 'warning' : r.imported ? 'success' : 'info';
      this.notice.set(`${r.imported} new ${r.imported === 1 ? 'lead' : 'leads'} imported${skipped}`, kind);
      await this.refresh();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not sync the sheet.'));
    } finally {
      this.syncing.set(false);
    }
  }

  reasonOf(item: object): string {
    return 'reason' in item ? String(item.reason) : '';
  }

  /** A tile shows the leads behind its number, so it also resets the date filter and search. */
  selectTile(tile: 'all' | 'today' | 'assigned' | 'unassigned'): void {
    this.tilePicked.set(true);
    this.scope.set(tile === 'today' ? 'all' : tile);
    this.day.set(tile === 'today' ? todayDateInput() : '');
    this.dayTo.set('');
    this.view.clearFilters();
    this.clearSelection();
  }

  sortArrow(key: string): string {
    if (this.view.sortKey() !== key) return '';
    return this.view.sortDir() === 'asc' ? '↑' : '↓';
  }

  isSelected(lead: Lead): boolean {
    return this.selectedIds().has(lead.id);
  }

  toggleSelect(lead: Lead): void {
    this.selectedIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(lead.id)) next.delete(lead.id);
      else next.add(lead.id);
      return next;
    });
  }

  toggleSelectAllVisible(): void {
    const rows = this.view.rows().filter((l) => !l.retentionId);
    const allSelected = this.allVisibleSelected();
    this.selectedIds.update((ids) => {
      const next = new Set(ids);
      for (const lead of rows) {
        if (allSelected) next.delete(lead.id);
        else next.add(lead.id);
      }
      return next;
    });
  }

  clearSelection(): void {
    this.selectedIds.set(new Set());
  }

  openEdit(lead: Lead, event?: Event): void {
    event?.stopPropagation();
    // Relative, so it stays inside whichever portal (/admin or /manager) this page is mounted in.
    void this.router.navigate([lead.id], { relativeTo: this.route });
  }

  openAssign(lead: Lead, event?: Event): void {
    event?.stopPropagation();
    this.openAssignFor([lead]);
  }

  openBatchAssign(): void {
    const ids = this.selectedIds();
    this.openAssignFor(this.leads().filter((l) => ids.has(l.id)));
  }

  private openAssignFor(leads: Lead[]): void {
    if (leads.length === 0) return;
    this.error.set(null);
    this.personSearch.set('');
    this.chosenRetentionId.set('');
    this.assignLeads.set(leads);
  }

  private async confirmReassign(lead: Lead, retentionId: string): Promise<void> {
    try {
      const updated = await this.leadService.reassignRetention(lead.id, retentionId);
      this.imports.update((rows) => rows.map((l) => (l.id === lead.id ? updated : l)));
      this.assignLeads.set([]);
      this.notice.set(`${lead.customerName} reassigned to ${updated.retention?.name ?? 'retention'}.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not reassign the lead.'));
    } finally {
      this.assigning.set(false);
    }
  }

  async confirmAssign(): Promise<void> {
    const leads = this.assignLeads();
    const retentionId = this.chosenRetentionId();
    if (leads.length === 0 || !retentionId) return;

    this.error.set(null);
    this.assigning.set(true);
    // An already-assigned lead goes through reassign, which works in any status and tells both people.
    if (leads.length === 1 && leads[0].retentionId) return this.confirmReassign(leads[0], retentionId);
    try {
      const { count } = await this.leadService.batchAssignRetention(leads.map((l) => l.id), retentionId);
      const person = this.retentionPeople().find((p) => p.id === retentionId);
      // Assigning moves the leads into that person's Retention Queue — they leave this page.
      const assignedIds = new Set(leads.map((l) => l.id));
      this.leads.update((rows) => rows.filter((l) => !assignedIds.has(l.id)));
      this.imports.update((rows) =>
        rows.map((l) =>
          assignedIds.has(l.id)
            ? { ...l, retentionId, retention: person ?? null, retentionAssignedAt: new Date().toISOString() }
            : l
        )
      );
      this.selectedIds.update((ids) => new Set([...ids].filter((id) => !assignedIds.has(id))));
      this.assignLeads.set([]);
      const what = leads.length === 1 ? leads[0].customerName : `${count} ${count === 1 ? 'lead' : 'leads'}`;
      this.notice.set(`${what} assigned to ${person?.name ?? 'retention'}.`);
      // Anything skipped server-side (already assigned elsewhere) drops off on the reload.
      if (count < leads.length) await this.refresh();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not assign the leads.'));
    } finally {
      this.assigning.set(false);
    }
  }
}
