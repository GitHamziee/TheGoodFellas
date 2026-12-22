export type CandidateExperience = 'EXPERIENCED' | 'FRESHER';
export type CandidateSelection = 'SELECTED' | 'REJECTED';
export type CandidateStage = 'SUBMITTED' | 'INTERVIEWED' | 'SELECTED' | 'REJECTED' | 'JOINED';

/**
 * One Interview Sheet row. The Receptionist's copy carries the intake fields + `stage` only;
 * the HR fields arrive for HR, Admin and Manager (masking is server-side, in interview.service.ts).
 * Dates are ISO strings of a calendar day (UTC midnight).
 */
export interface InterviewCandidate {
  id: string;
  srNo: number;
  name: string;
  phone: string;
  cnic: string;
  designation: string;
  experience: CandidateExperience;
  reference: string | null;
  submissionDate: string;
  submittedBy: string;
  createdAt: string;
  stage: CandidateStage;
  interviewDate?: string | null;
  selection?: CandidateSelection | null;
  hrFeedback?: string | null;
  joiningDate?: string | null;
  appointmentDate?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
}

export type InterviewCandidateInput = Partial<{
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
}>;
