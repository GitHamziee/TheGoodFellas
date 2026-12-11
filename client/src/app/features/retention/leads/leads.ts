import { AdminStatusBadge } from '../../../shared/ui/admin-status';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LucideClock,
  LucidePhoneCall,
  LucideSend,
  LucideSquarePen,
} from '@lucide/angular';
import { LeadService } from '../../../core/services/lead.service';
import { AuthService } from '../../../core/services/auth.service';
import { ZoomPhoneService } from '../../../core/services/zoom-phone.service';
import { Lead } from '../../../core/models/lead.model';
import { highlightFromQuery } from '../../../core/highlight';
import { ListView, createListView, phoneSearchIds } from '../../../core/list-view';
import { getAvatarTone, getInitials, pacificIsoDate, timeAgo } from '../../../core/format-utils';
import { DayBar, rangeBounds } from '../../../shared/ui/day-bar';
import { DRAFT_REASON_LABEL, US_STATE_OPTIONS } from '../../../core/lead-options';
import { EmptyState, SearchBox, SkeletonRows, StatusBadge } from '../../../shared/ui/ui';
import { Select } from '../../../shared/ui/select';
import { NotePeek } from '../../../shared/ui/lead-notes';
import { isSilentReload, reloadOnChange } from '../../../core/live-reload';
import { apiErrorMessage } from '../../../core/api';

/**
 * The Retention team's work queue — new, drafts (incl. sent-back) and the caller's callbacks.
 * The whole team's list, since any Retention person can open and submit a teammate's lead;
 * masked like the Closer's (no phone or carrier). Shown in full, no pagination. What has
 * already gone onward lives on the History page.
 */
type PendingTab = 'new' | 'drafts' | 'callbacks';

/** An admin/client rejection sends a Retention lead back to the queue as RETURNED_TO_RETENTION
 *  with a rejectionReason (cleared on resubmit) — that is what separates it from a sent-back
 *  or charge-back return, and it belongs under Declined, not New Leads. */
const isRejected = (l: Lead): boolean => l.status === 'RETURNED_TO_RETENTION' && !!l.rejectionReason;

const STATE_KEYWORDS = new Map(US_STATE_OPTIONS.map((o) => [o.value, o.keywords]));
/** Lower-cased full name or postal code → full name. */
const STATE_BY_ALIAS = new Map(
  US_STATE_OPTIONS.flatMap((o) => [
    [o.value.toLowerCase(), o.value],
    [o.keywords.toLowerCase(), o.value],
  ]),
);
/** Sheet imports store a state as its code ("TX"), forms as its name ("Texas") — both group
 *  under the full name. Anything unrecognised is kept as typed. */
const stateKey = (state: string | null | undefined): string => {
  const raw = state?.trim() ?? '';
  return STATE_BY_ALIAS.get(raw.toLowerCase()) ?? raw;
};

@Component({
  selector: 'app-retention-leads',
  imports: [AdminStatusBadge,
    DayBar,
    FormsModule,
    NotePeek,
    RouterLink,
    Select,
    StatusBadge,
    SearchBox,
    EmptyState,
    SkeletonRows,
    LucideSend,
    LucideClock,
    LucideSquarePen,
    LucidePhoneCall,
  ],
  templateUrl: './leads.html',
  styleUrl: './leads.css',
})
export class RetentionLeads implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly leadService = inject(LeadService);
  private readonly auth = inject(AuthService);
  private readonly zoom = inject(ZoomPhoneService);

  readonly pending = signal<Lead[]>([]);
  /** Charge-backs toggle: this person's own leads that have ever been charged back (from the
   *  history feed — they've left the work queue, so there's nothing to open or dial). */
  readonly chargeBacksOnly = signal(false);
  private readonly ownChargeBacks = signal<Lead[]>([]);
  /** Teammates' draft-1 charge-backs (shared with the whole team) — only those still to rework. */
  private readonly sharedChargeBacks = signal<Lead[]>([]);
  /** Follows the teammate filter like New Leads / Drafts / Declined: "me" = own, a teammate or
   *  "All teammates" brings in the shared ones too. */
  private readonly allChargeBackLeads = computed(() => {
    const filter = this.teammateFilter();
    const seen = new Set<string>();
    return [...this.ownChargeBacks(), ...this.sharedChargeBacks()].filter((l) => {
      if (seen.has(l.id) || (filter && l.retention?.id !== filter) || !this.inState(l) || !this.inBuyer(l)) return false;
      seen.add(l.id);
      return true;
    });
  });
  private readonly chargeBackLeads = computed(() => this.allChargeBackLeads().filter((l) => this.inDay(l)));
  readonly chargeBackCount = computed(() => this.chargeBackLeads().length);

  /** Date filter — Pacific yyyy-MM-dd, '' for every day. Starts on every day: this is a work
   *  queue, so older leads must not be hidden by default. */
  readonly day = signal('');
  /** End of a date range (inclusive); '' means just `day`. */
  readonly dayTo = signal('');
  /** [from, to) bounds of the picked day(s), or null when unfiltered. Searching looks across
   *  every day, as on the other pages. */
  private readonly dayRange = computed((): [number, number] | null =>
    this.day() && !this.pendingView.search().trim() ? rangeBounds(this.day(), this.dayTo()) : null,
  );
  /** The date the row shows: the charge-back date on Charge-backs, otherwise when it came in. */
  private dateOf(l: Lead): string {
    return this.chargeBacksOnly() && l.chargeBacks?.length ? l.chargeBacks[0].createdAt : l.createdAt;
  }
  private inDay(l: Lead): boolean {
    const range = this.dayRange();
    if (!range) return true;
    const t = new Date(this.dateOf(l)).getTime();
    return t >= range[0] && t < range[1];
  }
  /** Declined toggle: leads an admin/client turned down, back in the queue for a re-write.
   *  Follows the teammate filter like New Leads and Drafts. */
  readonly declinedOnly = signal(false);
  readonly declinedCount = computed(() => this.pendingSplit().declined.length);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  readonly currentUserId = computed(() => this.auth.user()?.id ?? null);
  /** '' = everyone, otherwise a specific teammate's user id — defaults to "me". */
  readonly teammateFilter = signal('');
  /** '' = every state, otherwise a state's full name. Applies to every tab. */
  readonly stateFilter = signal('');
  private inState(l: Lead): boolean {
    const state = this.stateFilter();
    return !state || stateKey(l.state) === state;
  }
  /** '' = every buyer, '-' = no suggested buyer, otherwise the buyer's id. Applies to every tab. */
  readonly buyerFilter = signal('');
  private inBuyer(l: Lead): boolean {
    const buyer = this.buyerFilter();
    if (!buyer) return true;
    return buyer === '-' ? !l.suggestedClient : l.suggestedClient?.id === buyer;
  }
  /** Only buyers that appear on loaded leads, so a pick never lands on an empty list. */
  readonly buyerOptions = computed(() => {
    const present = new Map<string, string>();
    let anyUnset = false;
    for (const l of [...this.pending(), ...this.ownChargeBacks(), ...this.sharedChargeBacks()]) {
      if (l.suggestedClient) present.set(l.suggestedClient.id, l.suggestedClient.name);
      else anyUnset = true;
    }
    return [
      { value: '', label: 'All buyers' },
      ...[...present]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([value, label]) => ({ value, label })),
      ...(anyUnset ? [{ value: '-', label: 'No buyer' }] : []),
    ];
  });
  /** Only states that appear on loaded leads, so a pick never lands on an empty list. */
  readonly stateOptions = computed(() => {
    const present = new Set<string>();
    for (const l of [...this.pending(), ...this.ownChargeBacks(), ...this.sharedChargeBacks()]) {
      const key = stateKey(l.state);
      if (key) present.add(key);
    }
    return [
      { value: '', label: 'All states' },
      ...[...present]
        .sort((a, b) => a.localeCompare(b))
        .map((s) => ({ value: s, label: s, keywords: STATE_KEYWORDS.get(s) })),
    ];
  });

  readonly isRejected = isRejected;
  readonly getInitials = getInitials;
  readonly getAvatarTone = getAvatarTone;
  readonly timeAgo = timeAgo;

  private readonly teammates = computed(() => {
    const seen = new Map<string, string>();
    // Always listed, so the filter never points at a missing option when I have no leads.
    const me = this.auth.user();
    if (me) seen.set(me.id, me.name);
    for (const lead of this.pending()) {
      if (lead.retention) seen.set(lead.retention.id, lead.retention.name);
    }
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly teammateOptions = computed(() => [
    { value: '', label: 'All teammates' },
    ...this.teammates().map((t) => ({
      value: t.id,
      label: t.id === this.currentUserId() ? `${t.name} (me)` : t.name,
    })),
  ]);

  readonly pendingTabs = [
    { label: 'New Leads', value: 'new' },
    { label: 'Drafts', value: 'drafts' },
    { label: 'Callbacks', value: 'callbacks' },
  ] as const;
  readonly pendingTab = signal<PendingTab>('new');

  /** The server only returns callbacks the caller marked, so any callbackById here is "mine". */
  private readonly allPendingSplit = computed(() => {
    const filter = this.teammateFilter();
    const split: Record<PendingTab | 'declined', Lead[]> = { new: [], drafts: [], callbacks: [], declined: [] };
    for (const l of this.pending()) {
      if (!this.inState(l) || !this.inBuyer(l)) continue;
      if (l.callbackById) {
        // Callbacks ignore the teammate filter — they can sit on anyone's assignment.
        split.callbacks.push(l);
      } else if (!filter || l.retention?.id === filter) {
        split[isRejected(l) ? 'declined' : l.status === 'DRAFT' ? 'drafts' : 'new'].push(l);
      }
    }
    return split;
  });

  /** The split narrowed to the picked day(s) — what the tabs count and the table lists. */
  readonly pendingSplit = computed(() => {
    const all = this.allPendingSplit();
    if (!this.dayRange()) return all;
    return {
      new: all.new.filter((l) => this.inDay(l)),
      drafts: all.drafts.filter((l) => this.inDay(l)),
      callbacks: all.callbacks.filter((l) => this.inDay(l)),
      declined: all.declined.filter((l) => this.inDay(l)),
    };
  });

  /** The current tab's rows on every day — feeds the day bar's per-day counts. */
  private readonly tabRowsAllDays = computed(() =>
    this.chargeBacksOnly()
      ? this.allChargeBackLeads()
      : this.declinedOnly()
        ? this.allPendingSplit().declined
        : this.allPendingSplit()[this.pendingTab()],
  );
  readonly dayCounts = computed(() => {
    const counts: Record<string, number> = {};
    for (const l of this.tabRowsAllDays()) {
      const iso = pacificIsoDate(this.dateOf(l));
      counts[iso] = (counts[iso] ?? 0) + 1;
    }
    return counts;
  });
  readonly dayTotal = computed(() => this.tabRowsAllDays().length);

  private readonly pendingRows = computed(() =>
    this.chargeBacksOnly()
      ? this.chargeBackLeads()
      : this.declinedOnly()
        ? this.pendingSplit().declined
        : this.pendingSplit()[this.pendingTab()],
  );

  setState(state: string): void {
    this.stateFilter.set(state);
    this.pendingView.page.set(1);
  }

  setBuyer(buyer: string): void {
    this.buyerFilter.set(buyer);
    this.pendingView.page.set(1);
  }

  setDay(day: string, to: string): void {
    this.day.set(day);
    this.dayTo.set(to);
    this.pendingView.page.set(1);
  }

  toggleChargeBacks(): void {
    this.chargeBacksOnly.update((v) => !v);
    this.declinedOnly.set(false);
    this.pendingView.page.set(1);
  }

  toggleDeclined(): void {
    this.declinedOnly.update((v) => !v);
    this.chargeBacksOnly.set(false);
    this.pendingView.page.set(1);
  }

  setPendingTab(tab: PendingTab): void {
    this.chargeBacksOnly.set(false);
    this.declinedOnly.set(false);
    this.pendingTab.set(tab);
    this.pendingView.page.set(1);
  }

  readonly pendingView = createListView<Lead>({
    source: this.pendingRows,
    searchFields: (l) => [l.customerName, l.clientLeadId, l.state, l.retention?.name],
    matches: (l) => this.phoneHits().has(l.id),
    sorters: {
      customerName: (l) => l.customerName,
      createdAt: (l) => new Date(l.createdAt).getTime(),
      updatedAt: (l) => new Date(l.updatedAt ?? l.createdAt).getTime(),
    },
    initialSort: { key: 'updatedAt', dir: 'desc' },
    // The team's queue is shown in full — no pager on this page.
    pageSize: 1000,
  });
  /** The list carries no phone, so a phone search is matched server-side. */
  private readonly phoneHits = phoneSearchIds(this.pendingView.search, (q) => this.leadService.retentionPhoneSearch(q));

  // A charge-back notification can arrive after the lead was already resubmitted, so it is no
  // longer in the work queue — fall back to the Charge-backs view, where it still lives.
  readonly highlightId = highlightFromQuery(
    () => [...this.pending(), ...this.ownChargeBacks(), ...this.sharedChargeBacks()],
    (lead) => {
      this.chargeBacksOnly.set(false);
      this.declinedOnly.set(false);
      this.teammateFilter.set('');
      this.stateFilter.set('');
      this.buyerFilter.set('');
      this.setDay('', '');
      if (this.pending().some((l) => l.id === lead.id)) {
        this.declinedOnly.set(isRejected(lead) && !lead.callbackById);
        this.pendingTab.set(lead.callbackById ? 'callbacks' : lead.status === 'DRAFT' ? 'drafts' : 'new');
      } else {
        this.chargeBacksOnly.set(true);
      }
      this.pendingView.reveal((l) => l.id === lead.id);
    },
  );

  async ngOnInit(): Promise<void> {
    // Default the filter to "assigned to me" once we know who's logged in.
    const me = this.currentUserId();
    if (me) this.teammateFilter.set(me);
    await this.refresh();
    // Nothing of mine to show: open on the whole team instead of a blank page. First load only,
    // so a live refresh never switches the view while someone is working.
    if (!this.pending().some((l) => !l.callbackById && l.retention?.id === me)) {
      this.teammateFilter.set('');
    }
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      const [queue, history, shared] = await Promise.all([
        this.leadService.retentionQueue(),
        this.leadService.retentionHistory(),
        this.leadService.retentionSharedHistory(),
      ]);
      this.pending.set(queue);
      this.ownChargeBacks.set(history.filter((l) => l.chargeBacks?.length));
      this.sharedChargeBacks.set(shared.filter((l) => l.chargeBacks?.length));
    } catch {
      this.error.set('Could not load the leads. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  readonly dialingId = signal<string | null>(null);

  /** The queue list is masked (no phone), so fetch the lead and hand the number straight to
   *  the dialer — it's never rendered on this page. */
  async dialLead(id: string): Promise<void> {
    this.dialingId.set(id);
    this.error.set(null);
    try {
      const lead = await this.leadService.getLead(id);
      if (!this.zoom.dial(lead.phone)) this.error.set(`${lead.customerName}'s phone number cannot be dialed.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not dial this lead.'));
    } finally {
      this.dialingId.set(null);
    }
  }

  /** Why a draft was parked — the picked reason, or the typed note when the reason is "Other". */
  draftReasonText(lead: Lead): string | null {
    if (!lead.draftReason) return null;
    const label = DRAFT_REASON_LABEL[lead.draftReason];
    return lead.draftReasonNote ? `${label} — ${lead.draftReasonNote}` : label;
  }

  sortArrow(view: ListView<Lead>, key: string): string {
    if (view.sortKey() !== key) return '';
    return view.sortDir() === 'asc' ? '↑' : '↓';
  }
}
