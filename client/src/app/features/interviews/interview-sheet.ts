import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  LucideCat,
  LucideDog,
  LucideRabbit,
  LucideBird,
  LucideFish,
  LucideSquirrel,
  LucideTurtle,
  LucidePanda,
  LucideSnail,
  LucideAward,
  LucideBriefcase,
  LucideCalendarCheck,
  LucideCalendarDays,
  LucideCheck,
  LucideClipboardCheck,
  LucideCreditCard,
  LucideHash,
  LucideIdCard,
  LucideLandmark,
  LucideLock,
  LucideMessageSquare,
  LucidePencil,
  LucidePhone,
  LucideSave,
  LucideSend,
  LucideSprout,
  LucideThumbsDown,
  LucideThumbsUp,
  LucideTrash2,
  LucideUserPlus,
  LucideUserRound,
  LucideUsers,
} from '@lucide/angular';
import { AuthService } from '../../core/services/auth.service';
import { InterviewService } from '../../core/services/interview.service';
import {
  CandidateExperience,
  CandidateSelection,
  CandidateStage,
  InterviewCandidate,
  InterviewCandidateInput,
} from '../../core/models/interview.model';
import { createListView } from '../../core/list-view';
import { formatDate, getAvatarTone, getInitials } from '../../core/format-utils';
import { currentMonth, shiftMonth } from '../../core/bonus-utils';
import { highlightFromQuery } from '../../core/highlight';
import { isSilentReload, reloadOnChange } from '../../core/live-reload';
import { apiErrorMessage } from '../../core/api';
import { toastNotice } from '../../core/toast-notice';
import { Modal } from '../../shared/ui/modal';
import { EmptyState, PageHero, Pagination, SearchBox, SkeletonRows } from '../../shared/ui/ui';

interface Draft {
  srNo: number | null;
  name: string;
  phone: string;
  cnic: string;
  designation: string;
  experience: CandidateExperience | '';
  reference: string;
  submissionDate: string;
  interviewDate: string;
  selection: CandidateSelection | '';
  hrFeedback: string;
  joiningDate: string;
  appointmentDate: string;
  bankName: string;
  bankAccount: string;
}

type StepState = 'done' | 'current' | 'todo' | 'bad';
interface JourneyStep {
  label: string;
  detail: string;
  state: StepState;
}

const STAGE_LABEL: Record<CandidateStage, string> = {
  SUBMITTED: 'Submitted',
  INTERVIEWED: 'Interviewed',
  SELECTED: 'Selected',
  REJECTED: 'Rejected',
  JOINED: 'Joined',
};

/** Reuses the lead badge colours so a stage reads the same as a lead status. */
const STAGE_BADGE: Record<CandidateStage, string> = {
  SUBMITTED: 'badge--submitted',
  INTERVIEWED: 'badge--assigned',
  SELECTED: 'badge--new',
  REJECTED: 'badge--rejected',
  JOINED: 'badge--accepted',
};

const DEFAULT_DESIGNATIONS = ['Closer', 'Junior Closer', 'Retention', 'QA', 'Team Lead'];
const BANKS = [
  'Allied Bank',
  'Askari Bank',
  'Bank Al Habib',
  'Bank Alfalah',
  'Bank Islami',
  'Easypaisa',
  'Faysal Bank',
  'Habib Bank (HBL)',
  'JazzCash',
  'JS Bank',
  'MCB Bank',
  'Meezan Bank',
  'National Bank of Pakistan',
  'Standard Chartered',
  'United Bank (UBL)',
];

/** Placeholder avatar until a name is typed — one picked at random each time the form opens. */
const ANIMALS = ['cat', 'dog', 'rabbit', 'bird', 'fish', 'squirrel', 'turtle', 'panda', 'snail'] as const;
type Animal = (typeof ANIMALS)[number];
const randomAnimal = (): Animal => ANIMALS[Math.floor(Math.random() * ANIMALS.length)];

const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : '');

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Shapes digits as they are typed: 0300-1234567 (anything that isn't a 03… mobile is left alone). */
function shapePhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (!/^03/.test(d) || raw.trim().startsWith('+')) return raw;
  const x = d.slice(0, 11);
  return x.length > 4 ? `${x.slice(0, 4)}-${x.slice(4)}` : x;
}

/** 12345-1234567-1 as it is typed. */
function shapeCnic(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

/**
 * The Interview Sheet — one component for every role that uses it. The Receptionist adds
 * candidates (fields up to the Submission Date) and can correct one until HR records the
 * interview; HR, Admin and Manager see every column and fill the HR side. The server
 * enforces both the field split and the rules (interview-input.ts) — this only mirrors them.
 */
@Component({
  selector: 'app-interview-sheet',
  imports: [
    FormsModule,
    Modal,
    PageHero,
    SearchBox,
    Pagination,
    EmptyState,
    SkeletonRows,
    LucideCat,
    LucideDog,
    LucideRabbit,
    LucideBird,
    LucideFish,
    LucideSquirrel,
    LucideTurtle,
    LucidePanda,
    LucideSnail,
    LucideAward,
    LucideBriefcase,
    LucideCalendarCheck,
    LucideCalendarDays,
    LucideCheck,
    LucideClipboardCheck,
    LucideCreditCard,
    LucideHash,
    LucideIdCard,
    LucideLandmark,
    LucideLock,
    LucideMessageSquare,
    LucidePencil,
    LucidePhone,
    LucideSave,
    LucideSend,
    LucideSprout,
    LucideThumbsDown,
    LucideThumbsUp,
    LucideTrash2,
    LucideUserPlus,
    LucideUserRound,
    LucideUsers,
  ],
  templateUrl: './interview-sheet.html',
  styleUrl: './interview-sheet.css',
})
export class InterviewSheet implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly interviews = inject(InterviewService);
  private readonly auth = inject(AuthService);

  /** Interview History (route data `history: true`): the forms this person submitted, by month. */
  readonly history = inject(ActivatedRoute).snapshot.data['history'] === true;
  readonly thisMonth = currentMonth();
  readonly month = signal(this.thisMonth);
  readonly monthName = computed(() => {
    const [y, m] = this.month().split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  });

  readonly candidates = signal<InterviewCandidate[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  readonly saving = signal(false);

  /** null = closed; 'new' = adding; otherwise the row being opened. */
  readonly editing = signal<InterviewCandidate | 'new' | null>(null);
  readonly draft = signal<Draft | null>(null);
  /** HR side: candidate details show as a read-only summary until Edit is pressed. */
  readonly editIntake = signal(false);
  readonly animal = signal<Animal>(randomAnimal());

  readonly hrSide = computed(() => {
    const role = this.auth.role();
    return role === 'HR' || role === 'ADMIN' || role === 'MANAGER';
  });
  readonly isNew = computed(() => this.editing() === 'new');
  readonly row = computed(() => {
    const r = this.editing();
    return r && r !== 'new' ? r : null;
  });
  /** The Receptionist's copy locks once HR has recorded the interview. */
  readonly locked = computed(() => {
    const row = this.row();
    return !this.hrSide() && !!row && row.stage !== 'SUBMITTED';
  });
  /** Whether the candidate fields render as inputs (vs. the read-only summary). */
  readonly intakeEditable = computed(() => this.isNew() || (this.hrSide() ? this.editIntake() : !this.locked()));

  /**
   * What the list shows — the Receptionist's sheet and history never overlap. Sheet: forms still
   * waiting for HR. History: this month's own forms HR has picked up. HR / Admin / Manager: everything.
   */
  readonly shown = computed(() => {
    const rows = this.candidates();
    if (this.history) return rows.filter((c) => c.stage !== 'SUBMITTED' && c.submissionDate.startsWith(this.month()));
    return this.hrSide() ? rows : rows.filter((c) => c.stage === 'SUBMITTED');
  });
  /** Stage pills are pointless on the Receptionist's sheet, where every row is Submitted. */
  readonly showStages = computed(() => this.history || this.hrSide());

  readonly stageLabel = STAGE_LABEL;
  readonly stageBadge = STAGE_BADGE;
  readonly banks = BANKS;
  readonly initials = getInitials;
  readonly avatarTone = getAvatarTone;
  readonly date = (iso: string | null | undefined) => formatDate(day(iso) || null);
  readonly stages: CandidateStage[] = this.history ? ['INTERVIEWED', 'SELECTED', 'REJECTED', 'JOINED'] : ['SUBMITTED', 'INTERVIEWED', 'SELECTED', 'REJECTED', 'JOINED'];

  readonly view = createListView<InterviewCandidate>({
    source: this.shown,
    searchFields: (c) => [String(c.srNo), c.name, c.phone, c.cnic, c.designation, c.reference],
    statusOf: (c) => c.stage,
    sorters: {
      srNo: (c) => c.srNo,
      name: (c) => c.name.toLowerCase(),
      submissionDate: (c) => c.submissionDate,
      interviewDate: (c) => c.interviewDate ?? '',
    },
    initialSort: { key: 'srNo', dir: 'desc' },
    pageSize: 15,
  });

  readonly stageCounts = computed(() => {
    const counts: Record<string, number> = { '': this.shown().length, SUBMITTED: 0, INTERVIEWED: 0, SELECTED: 0, REJECTED: 0, JOINED: 0 };
    for (const c of this.shown()) counts[c.stage]++;
    return counts;
  });

  /** Quick picks: the usual roles plus any designation already on the sheet. */
  readonly designations = computed(() => {
    const seen = new Map<string, string>();
    for (const d of [...DEFAULT_DESIGNATIONS, ...this.candidates().map((c) => c.designation)]) {
      const key = d.trim().toLowerCase();
      if (key && !seen.has(key)) seen.set(key, d.trim());
    }
    return [...seen.values()].slice(0, 8);
  });

  readonly highlightId = highlightFromQuery(
    () => this.candidates(),
    (c) => this.view.reveal((r) => r.id === c.id)
  );

  // ─── Form progress ─────────────────────────────────────────────

  /** Required intake fields filled, out of 7 (Reference is optional). */
  readonly requiredDone = computed(() => {
    const d = this.draft();
    if (!d) return 0;
    return [!!d.srNo, !!d.name.trim(), !!d.phone.trim(), !!d.cnic.trim(), !!d.designation.trim(), !!d.experience, !!d.submissionDate].filter(Boolean).length;
  });
  readonly intakeComplete = computed(() => this.requiredDone() === 7);
  /** Stroke offset for the completeness ring (circumference of r=26 ≈ 163.4). */
  readonly ringOffset = computed(() => 163.4 * (1 - this.requiredDone() / 7));

  /** The candidate's road so far, from what the viewer is allowed to see. */
  readonly journey = computed<JourneyStep[]>(() => {
    const d = this.draft();
    const row = this.row();
    if (!d) return [];
    const stage: CandidateStage = this.hrSide()
      ? d.selection === 'SELECTED'
        ? d.joiningDate
          ? 'JOINED'
          : 'SELECTED'
        : d.selection === 'REJECTED'
          ? 'REJECTED'
          : d.interviewDate
            ? 'INTERVIEWED'
            : 'SUBMITTED'
      : (row?.stage ?? 'SUBMITTED');
    const rank = { SUBMITTED: 0, INTERVIEWED: 1, SELECTED: 2, REJECTED: 2, JOINED: 3 }[stage];
    const fmt = (v: string) => (v ? formatDate(v) : '');
    const isNew = this.isNew();
    return [
      {
        label: isNew ? 'Entry' : 'Submitted to HR',
        detail: isNew ? `${this.requiredDone()} of 7 filled` : [fmt(d.submissionDate), row?.submittedBy].filter(Boolean).join(' · '),
        state: isNew ? 'current' : 'done',
      },
      {
        label: 'Interview',
        detail: fmt(d.interviewDate) || (rank >= 1 ? 'Held' : ''),
        state: rank >= 1 ? 'done' : isNew ? 'todo' : 'current',
      },
      {
        label: stage === 'REJECTED' ? 'Rejected' : stage === 'SELECTED' || stage === 'JOINED' ? 'Selected' : 'Decision',
        detail: '',
        state: stage === 'REJECTED' ? 'bad' : rank >= 2 ? 'done' : rank === 1 ? 'current' : 'todo',
      },
      {
        label: 'Joined',
        detail: fmt(d.joiningDate),
        state: stage === 'JOINED' ? 'done' : stage === 'SELECTED' ? 'current' : 'todo',
      },
    ];
  });

  /** HR steps unlock in order — the same order the server enforces. */
  readonly decisionOpen = computed(() => !!this.draft()?.interviewDate);
  readonly joiningOpen = computed(() => this.draft()?.selection === 'SELECTED');
  readonly bankOpen = computed(() => this.joiningOpen() && !!this.draft()?.joiningDate);

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      this.candidates.set(await (this.history ? this.interviews.mine() : this.interviews.list()));
    } catch {
      this.error.set(`Could not load the Interview ${this.history ? 'History' : 'Sheet'}. Refresh to try again.`);
    } finally {
      this.loading.set(false);
    }
  }

  shift(by: number): void {
    this.month.set(shiftMonth(this.month(), by));
    this.view.page.set(1);
  }

  sortArrow(key: string): string {
    if (this.view.sortKey() !== key) return '';
    return this.view.sortDir() === 'asc' ? '↑' : '↓';
  }

  async openNew(): Promise<void> {
    this.error.set(null);
    this.editIntake.set(true);
    this.animal.set(randomAnimal());
    this.draft.set({
      srNo: null,
      name: '',
      phone: '',
      cnic: '',
      designation: '',
      experience: '',
      reference: '',
      submissionDate: today(),
      interviewDate: '',
      selection: '',
      hrFeedback: '',
      joiningDate: '',
      appointmentDate: '',
      bankName: '',
      bankAccount: '',
    });
    this.editing.set('new');
    try {
      const srNo = await this.interviews.nextSrNo();
      this.draft.update((d) => (d && d.srNo === null ? { ...d, srNo } : d));
    } catch {
      /* leave SR# for the receptionist to type */
    }
  }

  open(c: InterviewCandidate): void {
    this.error.set(null);
    this.editIntake.set(false);
    this.animal.set(randomAnimal());
    this.draft.set({
      srNo: c.srNo,
      name: c.name,
      phone: c.phone,
      cnic: c.cnic,
      designation: c.designation,
      experience: c.experience,
      reference: c.reference ?? '',
      submissionDate: day(c.submissionDate),
      interviewDate: day(c.interviewDate),
      selection: c.selection ?? '',
      hrFeedback: c.hrFeedback ?? '',
      joiningDate: day(c.joiningDate),
      appointmentDate: day(c.appointmentDate),
      bankName: c.bankName ?? '',
      bankAccount: c.bankAccount ?? '',
    });
    this.editing.set(c);
  }

  close(): void {
    this.editing.set(null);
    this.draft.set(null);
  }

  set<K extends keyof Draft>(key: K, value: Draft[K]): void {
    this.draft.update((d) => {
      if (!d) return d;
      const next = { ...d, [key]: value };
      // Joining details belong to a selected candidate only — drop them when the decision changes away.
      if (key === 'selection' && value !== 'SELECTED') {
        next.joiningDate = '';
        next.appointmentDate = '';
        next.bankName = '';
        next.bankAccount = '';
      }
      if (key === 'joiningDate' && !value) {
        next.appointmentDate = '';
        next.bankName = '';
        next.bankAccount = '';
      }
      // No decision without an interview date.
      if (key === 'interviewDate' && !value) {
        next.selection = '';
        next.hrFeedback = '';
        next.joiningDate = '';
        next.appointmentDate = '';
        next.bankName = '';
        next.bankAccount = '';
      }
      return next;
    });
  }

  setPhone(value: string): void {
    this.set('phone', shapePhone(value));
  }

  setCnic(value: string): void {
    this.set('cnic', shapeCnic(value));
  }

  async save(): Promise<void> {
    const d = this.draft();
    const row = this.editing();
    if (!d || !row) return;
    const input: InterviewCandidateInput = {
      srNo: d.srNo,
      name: d.name,
      phone: d.phone,
      cnic: d.cnic,
      designation: d.designation,
      experience: d.experience,
      reference: d.reference,
      submissionDate: d.submissionDate,
    };
    if (this.hrSide() && row !== 'new') {
      Object.assign(input, {
        interviewDate: d.interviewDate,
        selection: d.selection,
        hrFeedback: d.hrFeedback,
        joiningDate: d.joiningDate,
        appointmentDate: d.appointmentDate,
        bankName: d.bankName,
        bankAccount: d.bankAccount,
      });
    }

    this.error.set(null);
    this.saving.set(true);
    try {
      if (row === 'new') {
        const created = await this.interviews.create(input);
        this.candidates.update((rows) => [created, ...rows]);
        this.notice.set(`${created.name} submitted to HR.`);
      } else {
        const updated = await this.interviews.update(row.id, input);
        this.candidates.update((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
        this.notice.set(`Saved ${updated.name}.`);
      }
      this.close();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not save the candidate.'));
    } finally {
      this.saving.set(false);
    }
  }

  readonly canDelete = computed(() => {
    const row = this.row();
    return !!row && (this.hrSide() || row.stage === 'SUBMITTED');
  });

  async remove(): Promise<void> {
    const row = this.row();
    if (!row) return;
    if (!confirm(`Remove SR# ${row.srNo} — ${row.name} from the Interview Sheet?`)) return;
    this.saving.set(true);
    try {
      await this.interviews.remove(row.id);
      this.candidates.update((rows) => rows.filter((r) => r.id !== row.id));
      this.notice.set(`Removed ${row.name}.`);
      this.close();
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Could not remove the candidate.'));
    } finally {
      this.saving.set(false);
    }
  }
}
