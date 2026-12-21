import type { LeadStatus } from './lead.model';

export type RetentionHistoryState = 'PENDING' | 'ACTIVE' | 'CHARGED_BACK' | 'RETAINED';

export type RetentionTimelineKind =
  | 'CREATED'
  | 'ASSIGNED_TO_RETENTION'
  | 'SUBMITTED'
  | 'RETURNED_TO_RETENTION'
  | 'ASSIGNED_TO_CLIENT'
  | 'ASSIGNED_EXTERNAL'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'PAID'
  | 'RETURNED_TO_CLOSER'
  | 'RETURNED_TO_JUNIOR'
  | 'STATUS_SET'
  | 'EDITED'
  | 'SAVED_AS_DRAFT'
  | 'CHARGED_BACK';

export interface RetentionHistoryRow {
  id: string;
  clientLeadId?: string | null;
  customerName: string;
  status: LeadStatus;
  state: RetentionHistoryState;
  createdAt: string;
  lastActivityAt: string;
  closer: string | null;
  paidAt: string | null;
  chargedBackAt: string | null;
  chargeBackCount: number;
  chargeBackDates: string[];
  /** Whole months from first paid to first charge-back (or today while still active). */
  monthsOnBook: number | null;
  workedBy: string[];
  reassignedTo: string | null;
  retainedBy: string | null;
  /** Current buyer, or the last one the lead was with. */
  buyer: { id: string; name: string; external: boolean } | null;
}

export interface RetentionTimelineEntry {
  at: string;
  kind: RetentionTimelineKind;
  actor: string | null;
  target: string | null;
  note: string | null;
  chargeMonth?: number | null;
}
