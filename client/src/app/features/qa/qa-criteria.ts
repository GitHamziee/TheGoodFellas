import { QaReviewLane, ScoreRow } from '../../core/models/review.model';

type Criterion = Pick<ScoreRow, 'key' | 'label' | 'hint'>;

/**
 * What QA scores on a lead, per lane. This is the one place to add, remove or reword a
 * check — the label is saved with each review, so old reviews keep their original wording.
 */
const CRITERIA: Record<QaReviewLane, Criterion[]> = {
  JUNIOR_CLOSER: [
    { key: 'contact', label: 'Contact details', hint: 'Name, phone, address and state are correct' },
    { key: 'identity', label: 'Identity details', hint: 'Date of birth, gender and marital status are complete' },
    { key: 'need-health', label: 'Need & health', hint: 'Need, conditions and medications are captured' },
    { key: 'beneficiary', label: 'Beneficiary', hint: 'Beneficiary name and relation are captured' },
  ],
  CLOSER: [
    { key: 'policy', label: 'Policy details', hint: 'Carrier, plan, coverage and premium are correct' },
    { key: 'billing', label: 'Billing details', hint: 'Bank or card details are valid and complete' },
    { key: 'identity', label: 'Identity details', hint: 'SSN, date of birth and ID are filled in and consistent' },
    { key: 'beneficiary', label: 'Beneficiary', hint: 'Beneficiary details are complete' },
  ],
  RETENTION: [
    { key: 'customer', label: 'Customer details', hint: 'Name, phone, address and state are correct' },
    { key: 'billing', label: 'Billing details', hint: 'Bank or card details are current and valid' },
    { key: 'policy', label: 'Policy & carrier', hint: 'Carrier, plan, coverage and premium match the policy' },
    { key: 'draft', label: 'Draft & dates', hint: 'Draft number and dates are correct' },
  ],
};

export function blankScorecard(lane: QaReviewLane): ScoreRow[] {
  return CRITERIA[lane].map((c) => ({ ...c, result: null, note: '' }));
}
