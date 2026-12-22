import { CandidateExperience, CandidateSelection } from '@prisma/client';

/** Fields the Receptionist fills — everything up to and including the Submission Date. */
export const INTAKE_KEYS = ['srNo', 'name', 'phone', 'cnic', 'designation', 'experience', 'reference', 'submissionDate'] as const;
/** Fields only HR (or Admin/Manager) fill, after the Submission Date. */
export const HR_KEYS = ['interviewDate', 'selection', 'hrFeedback', 'joiningDate', 'appointmentDate', 'bankName', 'bankAccount'] as const;

export type IntakeKey = (typeof INTAKE_KEYS)[number];
export type HrKey = (typeof HR_KEYS)[number];
export type CandidateKey = IntakeKey | HrKey;

export interface CandidateFields {
  srNo: number;
  name: string;
  phone: string;
  cnic: string;
  designation: string;
  experience: CandidateExperience;
  reference: string | null;
  submissionDate: Date;
  interviewDate: Date | null;
  selection: CandidateSelection | null;
  hrFeedback: string | null;
  joiningDate: Date | null;
  appointmentDate: Date | null;
  bankName: string | null;
  bankAccount: string | null;
}

export type CandidateStage = 'SUBMITTED' | 'INTERVIEWED' | 'SELECTED' | 'REJECTED' | 'JOINED';

export function stageOf(c: Pick<CandidateFields, 'interviewDate' | 'selection' | 'joiningDate'>): CandidateStage {
  if (c.selection === 'SELECTED') return c.joiningDate ? 'JOINED' : 'SELECTED';
  if (c.selection === 'REJECTED') return 'REJECTED';
  return c.interviewDate ? 'INTERVIEWED' : 'SUBMITTED';
}

/** 13 digits in any layout → 12345-1234567-1, else null. */
export function normalizeCnic(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const d = value.replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(d)) return null;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

/** Pakistani mobile (03XX…, 923XX…, +923XX…) → 03XX-XXXXXXX; any other 10–13 digit number is kept as digits. */
export function normalizePkPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\+?[\d\s()-]+$/.test(trimmed)) return null;
  let d = trimmed.replace(/\D/g, '');
  if (/^923\d{9}$/.test(d)) d = `0${d.slice(2)}`;
  if (/^03\d{9}$/.test(d)) return `${d.slice(0, 4)}-${d.slice(4)}`;
  if (d.length < 10 || d.length > 13) return null;
  return trimmed.startsWith('+') ? `+${d}` : d;
}

/** yyyy-mm-dd → that calendar day at UTC midnight (the column is @db.Date), else null. */
export function parseDay(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCDate() === Number(m[3]) && date.getUTCMonth() === Number(m[2]) - 1 ? date : null;
}

const clear = (v: unknown) => v === null || v === '';
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const LABEL: Record<CandidateKey, string> = {
  srNo: 'SR#',
  name: 'Name',
  phone: 'Phone',
  cnic: 'CNIC',
  designation: 'Designation',
  experience: 'Experience',
  reference: 'Reference',
  submissionDate: 'Submission Date',
  interviewDate: 'Interview date',
  selection: 'Selection',
  hrFeedback: 'HR Feedback',
  joiningDate: 'Joining Date',
  appointmentDate: 'Appointment Date',
  bankName: 'Bank name',
  bankAccount: 'IBAN / account number',
};

/**
 * Picks the allowed keys present in `body` and type-checks each. Keys outside `allowed` are
 * ignored, so a Receptionist can never write an HR field by adding it to the request.
 * Required intake fields reject an empty value; optional ones (Reference, every HR field)
 * treat '' / null as "clear".
 */
export function parseCandidateInput(
  body: Record<string, unknown>,
  allowed: readonly CandidateKey[]
): { data: Partial<CandidateFields> } | { error: string } {
  const data: Partial<CandidateFields> = {};
  for (const key of allowed) {
    if (!(key in body) || body[key] === undefined) continue;
    const raw = body[key];
    switch (key) {
      case 'srNo': {
        const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
        if (!Number.isInteger(n) || n < 1) return { error: 'SR# must be a whole number above 0' };
        data.srNo = n;
        break;
      }
      case 'name':
      case 'designation': {
        if (!text(raw)) return { error: `${LABEL[key]} is required` };
        data[key] = text(raw);
        break;
      }
      case 'phone': {
        const phone = normalizePkPhone(raw);
        if (!phone) return { error: 'Phone must be a valid number, e.g. 0300-1234567' };
        data.phone = phone;
        break;
      }
      case 'cnic': {
        const cnic = normalizeCnic(raw);
        if (!cnic) return { error: 'CNIC must be 13 digits, e.g. 12345-1234567-1' };
        data.cnic = cnic;
        break;
      }
      case 'experience': {
        if (raw !== 'EXPERIENCED' && raw !== 'FRESHER') return { error: 'Experience must be Experienced or Fresher' };
        data.experience = raw;
        break;
      }
      case 'selection': {
        if (clear(raw)) data.selection = null;
        else if (raw === 'SELECTED' || raw === 'REJECTED') data.selection = raw;
        else return { error: 'Selection must be Selected or Rejected' };
        break;
      }
      case 'submissionDate': {
        const day = parseDay(raw);
        if (!day) return { error: 'Submission Date is required' };
        data.submissionDate = day;
        break;
      }
      case 'interviewDate':
      case 'joiningDate':
      case 'appointmentDate': {
        if (clear(raw)) data[key] = null;
        else {
          const day = parseDay(raw);
          if (!day) return { error: `${LABEL[key]} is not a valid date` };
          data[key] = day;
        }
        break;
      }
      case 'reference':
      case 'hrFeedback':
      case 'bankName':
      case 'bankAccount': {
        if (raw !== null && typeof raw !== 'string') return { error: `${LABEL[key]} is invalid` };
        const value = text(raw);
        data[key] = key === 'bankAccount' ? value.replace(/\s+/g, '').toUpperCase() || null : value || null;
        break;
      }
    }
  }
  return { data };
}

/** Every intake field is filled — the form can only reach HR complete. */
export function missingIntake(c: Partial<CandidateFields>): string | null {
  for (const key of INTAKE_KEYS) {
    if (key === 'reference') continue;
    if (c[key] === undefined || c[key] === null || c[key] === '') return `${LABEL[key]} is required`;
  }
  return null;
}

/** The HR-side rules, checked on the record as it would be after the write. */
export function checkHrRules(c: CandidateFields): string | null {
  if (c.selection && !c.interviewDate) return 'Record the interview date before the selection';
  if (c.selection && !c.hrFeedback) return 'HR Feedback is required with the selection';
  if (c.hrFeedback && !c.selection) return 'Mark the candidate Selected or Rejected with the feedback';
  const joinFields = c.joiningDate || c.appointmentDate || c.bankName || c.bankAccount;
  if (joinFields && c.selection !== 'SELECTED') return 'Joining, appointment and bank details are only for a selected candidate';
  if (c.appointmentDate && !c.joiningDate) return 'Enter the Joining Date before the Appointment Date';
  if ((c.bankName || c.bankAccount) && !c.joiningDate) return 'Enter the Joining Date before the bank details';
  if (!!c.bankName !== !!c.bankAccount) return 'Bank details need both the bank name and the IBAN / account number';
  return null;
}
