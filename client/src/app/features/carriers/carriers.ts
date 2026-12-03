import { Component, OnInit, Pipe, PipeTransform, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideBuilding2,
  LucideCheck,
  LucideChevronDown,
  LucideCreditCard,
  LucideFileText,
  LucideGlobe,
  LucideKeyRound,
  LucideLandmark,
  LucideMail,
  LucideMapPin,
  LucideMessageSquare,
  LucideMic,
  LucidePackage,
  LucidePencil,
  LucidePlus,
  LucideShieldCheck,
  LucideTrash2,
  LucideWallet,
  LucideX,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { CarrierService } from '../../core/services/carrier.service';
import { AUTHORIZATION_OPTIONS, Carrier, CarrierInput, PAYMENT_OPTIONS } from '../../core/models/carrier.model';
import { US_STATES, stateCode } from '../../core/us-states';
import { getInitials } from '../../core/format-utils';
import { apiErrorMessage } from '../../core/api';
import { toastNotice } from '../../core/toast-notice';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { Modal } from '../../shared/ui/modal';
import { EmptyState, SearchBox, SkeletonRows } from '../../shared/ui/ui';
import { StateMap } from './state-map';

type StateStatus = 'approved' | 'denied' | null;

const blank = (): CarrierInput => ({
  name: '',
  authorizationTypes: [],
  approvedStates: [],
  deniedStates: [],
  products: [],
  acceptedPayments: [],
  notes: '',
});

@Pipe({ name: 'paymentsWhere' })
export class PaymentsWhere implements PipeTransform {
  transform<T extends { on: boolean }>(options: T[], on: boolean): T[] {
    return options.filter((o) => o.on === on);
  }
}

/** Resources > Carriers, shared by ADMIN, MANAGER (who edit) and CLOSER, RETENTION, RETENTION_MANAGER (read-only). */
@Component({
  selector: 'app-carriers',
  imports: [
    FormsModule,
    PaymentsWhere,
    Modal,
    SearchBox,
    EmptyState,
    SkeletonRows,
    StateMap,
    LucideBuilding2,
    LucideCheck,
    LucideChevronDown,
    LucideCreditCard,
    LucideFileText,
    LucideGlobe,
    LucideKeyRound,
    LucideLandmark,
    LucideMail,
    LucideMapPin,
    LucideMessageSquare,
    LucideMic,
    LucidePackage,
    LucidePencil,
    LucidePlus,
    LucideShieldCheck,
    LucideTrash2,
    LucideWallet,
    LucideX,
  ],
  templateUrl: './carriers.html',
  styleUrl: './carriers.css',
})
export class Carriers implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly carrierService = inject(CarrierService);
  private readonly auth = inject(AuthService);

  readonly canEdit = computed(() => ['ADMIN', 'MANAGER'].includes(this.auth.role() ?? ''));
  readonly carriers = signal<Carrier[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  readonly search = signal('');
  readonly expanded = signal<string | null>(null);

  /** The form is open while non-null; `editingId` is null for a new carrier. */
  readonly draft = signal<CarrierInput | null>(null);
  readonly editingId = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);

  readonly authorizationOptions = AUTHORIZATION_OPTIONS;
  readonly paymentOptions = PAYMENT_OPTIONS;
  readonly getInitials = getInitials;

  readonly states = US_STATES.map((name) => ({ name, code: stateCode(name) })).sort((a, b) =>
    a.code.localeCompare(b.code),
  );

  readonly paymentGroups = [
    { title: 'Accepted', on: true },
    { title: 'Not Accepted', on: false },
  ];

  readonly rows = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.carriers()
      .filter((c) => !q || [c.name, ...c.products.map((p) => p.heading)].some((t) => t.toLowerCase().includes(q)))
      .map((c) => ({
        carrier: c,
        authorizations: AUTHORIZATION_OPTIONS.map((o) => ({ ...o, on: c.authorizationTypes.includes(o.value) })),
        payments: PAYMENT_OPTIONS.map((o) => ({ ...o, on: c.acceptedPayments.includes(o.value) })),
      }));
  });

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      this.carriers.set(await this.carrierService.list());
    } catch {
      this.error.set('Could not load carriers. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  toggle(id: string): void {
    this.expanded.set(this.expanded() === id ? null : id);
  }

  openForm(carrier?: Carrier): void {
    this.formError.set(null);
    this.paintMode.set('approved');
    this.editingId.set(carrier?.id ?? null);
    this.draft.set(carrier ? structuredClone(carrier) : blank());
  }

  private patch(changes: Partial<CarrierInput>): void {
    this.draft.update((d) => (d ? { ...d, ...changes } : d));
  }

  toggleOption(key: 'authorizationTypes' | 'acceptedPayments', value: string): void {
    const list = this.draft()![key];
    this.patch({ [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] });
  }

  stateStatus(state: string): StateStatus {
    const d = this.draft()!;
    if (d.approvedStates.includes(state)) return 'approved';
    return d.deniedStates.includes(state) ? 'denied' : null;
  }

  /** What a click on the map does. */
  readonly paintMode = signal<'approved' | 'denied' | 'clear'>('approved');
  readonly paintModes = [
    { value: 'approved', label: 'Approved' },
    { value: 'denied', label: 'Denied' },
    { value: 'clear', label: 'Clear' },
  ] as const;

  /** Applies the picked mode; clicking a state that already has it unsets the state. */
  paintState(state: string): void {
    const d = this.draft()!;
    const mode = this.paintMode();
    const apply = mode !== 'clear' && this.stateStatus(state) !== mode;
    const approvedStates = d.approvedStates.filter((s) => s !== state);
    const deniedStates = d.deniedStates.filter((s) => s !== state);
    if (apply) (mode === 'approved' ? approvedStates : deniedStates).push(state);
    this.patch({ approvedStates, deniedStates });
  }

  /** Marks every state not yet picked, so only the exceptions need clicking. */
  fillRemaining(status: 'approved' | 'denied'): void {
    const rest = US_STATES.filter((s) => this.stateStatus(s) === null);
    const key = status === 'approved' ? 'approvedStates' : 'deniedStates';
    this.patch({ [key]: [...this.draft()![key], ...rest] });
  }

  clearStates(): void {
    this.patch({ approvedStates: [], deniedStates: [] });
  }

  addProduct(): void {
    this.patch({ products: [...this.draft()!.products, { heading: '', comment: '' }] });
  }

  removeProduct(index: number): void {
    this.patch({ products: this.draft()!.products.filter((_, i) => i !== index) });
  }

  async save(): Promise<void> {
    const draft = this.draft();
    if (!draft) return;
    // A product row left completely empty is dropped rather than rejected.
    const input = { ...draft, products: draft.products.filter((p) => p.heading.trim() || p.comment.trim()) };
    const id = this.editingId();

    this.formError.set(null);
    this.saving.set(true);
    try {
      const saved = id ? await this.carrierService.update(id, input) : await this.carrierService.create(input);
      this.carriers.update((list) =>
        [...list.filter((c) => c.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)),
      );
      this.expanded.set(saved.id);
      this.draft.set(null);
      this.notice.set(`Saved ${saved.name}.`);
    } catch (err) {
      this.formError.set(apiErrorMessage(err, 'Could not save the carrier.'));
    } finally {
      this.saving.set(false);
    }
  }

  async remove(carrier: Carrier): Promise<void> {
    if (!confirm(`Delete ${carrier.name}?`)) return;
    this.error.set(null);
    try {
      await this.carrierService.remove(carrier.id);
      this.carriers.update((list) => list.filter((c) => c.id !== carrier.id));
      this.notice.set(`Deleted ${carrier.name}.`);
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not delete the carrier.'));
    }
  }
}
