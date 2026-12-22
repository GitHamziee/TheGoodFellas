import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideClipboardCheck, LucideSave, LucideSend, LucideTrash2, LucideUserPlus } from '@lucide/angular';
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
import { formatDate } from '../../core/format-utils';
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

const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : '');

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * The Interview Sheet — one component for every role that uses it. The Receptionist adds
 * candidates (fields up to the Submission Date) and can correct one until HR records the
 * interview; HR, Admin and Manager see every column and fill the HR side. The server
 * enforces both the field split and the rules (interview-input.ts) — this only mirrors them.
 */
@Component({
  selector: 'app-interview-sheet',
  imports: [FormsModule, Modal, PageHero, SearchBox, Pagination, EmptyState, SkeletonRows, LucideClipboardCheck, LucideUserPlus, LucideSend, LucideSave, LucideTrash2],
  templateUrl: './interview-sheet.html',
  styles: `
    .intake { border: 0; padding: 0; margin: 0; min-width: 0; }
    .field { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.85rem; color: var(--gray-700); font-weight: 600; }
    .seg { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .seg .pill { border: 1px solid var(--gray-200); }
    .nowrap { white-space: nowrap; }
    .sr { font-variant-numeric: tabular-nums; font-weight: 700; }
    .feedback { max-width: 18rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `,
})
export class InterviewSheet implements OnInit {
  private readonly liveReload = reloadOnChange(() => this.refresh());
  private readonly interviews = inject(InterviewService);
  private readonly auth = inject(AuthService);

  readonly candidates = signal<InterviewCandidate[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly notice = toastNotice();
  readonly saving = signal(false);

  /** null = closed; 'new' = adding; otherwise the row being opened. */
  readonly editing = signal<InterviewCandidate | 'new' | null>(null);
  readonly draft = signal<Draft | null>(null);

  readonly hrSide = computed(() => {
    const role = this.auth.role();
    return role === 'HR' || role === 'ADMIN' || role === 'MANAGER';
  });
  readonly isNew = computed(() => this.editing() === 'new');
  /** The Receptionist's copy locks once HR has recorded the interview. */
  readonly locked = computed(() => {
    const row = this.editing();
    return !this.hrSide() && row !== null && row !== 'new' && row.stage !== 'SUBMITTED';
  });

  readonly stageLabel = STAGE_LABEL;
  readonly stageBadge = STAGE_BADGE;
  readonly date = (iso: string | null | undefined) => formatDate(day(iso) || null);
  readonly stages: CandidateStage[] = ['SUBMITTED', 'INTERVIEWED', 'SELECTED', 'REJECTED', 'JOINED'];

  readonly view = createListView<InterviewCandidate>({
    source: this.candidates,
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
    const counts: Record<string, number> = { '': this.candidates().length, SUBMITTED: 0, INTERVIEWED: 0, SELECTED: 0, REJECTED: 0, JOINED: 0 };
    for (const c of this.candidates()) counts[c.stage]++;
    return counts;
  });

  readonly highlightId = highlightFromQuery(
    () => this.candidates(),
    (c) => this.view.reveal((r) => r.id === c.id)
  );

  async ngOnInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!isSilentReload()) this.loading.set(true);
    try {
      this.candidates.set(await this.interviews.list());
    } catch {
      this.error.set('Could not load the Interview Sheet. Refresh to try again.');
    } finally {
      this.loading.set(false);
    }
  }

  sortArrow(key: string): string {
    if (this.view.sortKey() !== key) return '';
    return this.view.sortDir() === 'asc' ? '↑' : '↓';
  }

  async openNew(): Promise<void> {
    this.error.set(null);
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
      return next;
    });
  }

  /** Every field up to the Submission Date is filled (Reference is optional). */
  readonly intakeComplete = computed(() => {
    const d = this.draft();
    return !!d && !!d.srNo && !!d.name.trim() && !!d.phone.trim() && !!d.cnic.trim() && !!d.designation.trim() && !!d.experience && !!d.submissionDate;
  });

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
    const row = this.editing();
    return row !== null && row !== 'new' && (this.hrSide() || row.stage === 'SUBMITTED');
  });

  async remove(): Promise<void> {
    const row = this.editing();
    if (!row || row === 'new') return;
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
