import { describe, expect, it } from 'vitest';
import {
  HR_KEYS,
  INTAKE_KEYS,
  checkHrRules,
  missingIntake,
  normalizeCnic,
  normalizePkPhone,
  parseCandidateInput,
  parseDay,
  stageOf,
  type CandidateFields,
} from '../src/lib/interview-input';

const base: CandidateFields = {
  srNo: 1,
  name: 'Ali Khan',
  phone: '0300-1234567',
  cnic: '35202-1234567-1',
  designation: 'Closer',
  experience: 'FRESHER',
  reference: null,
  submissionDate: new Date('2026-12-01'),
  interviewDate: null,
  selection: null,
  hrFeedback: null,
  joiningDate: null,
  appointmentDate: null,
  bankName: null,
  bankAccount: null,
};
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe('normalizers', () => {
  it('formats a CNIC from any layout and rejects other lengths', () => {
    expect(normalizeCnic('3520212345671')).toBe('35202-1234567-1');
    expect(normalizeCnic('35202-1234567-1')).toBe('35202-1234567-1');
    expect(normalizeCnic('35202-123456-1')).toBeNull();
  });

  it('formats Pakistani mobiles and keeps other plausible numbers', () => {
    expect(normalizePkPhone('03001234567')).toBe('0300-1234567');
    expect(normalizePkPhone('+92 300 1234567')).toBe('0300-1234567');
    expect(normalizePkPhone('923001234567')).toBe('0300-1234567');
    expect(normalizePkPhone('0423-5761234')).toBe('04235761234');
    expect(normalizePkPhone('12345')).toBeNull();
    expect(normalizePkPhone('call me')).toBeNull();
  });

  it('parses real calendar days only', () => {
    expect(parseDay('2026-02-28')?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('')).toBeNull();
  });
});

describe('parseCandidateInput', () => {
  it('ignores HR fields when only intake keys are allowed', () => {
    const r = parseCandidateInput({ name: 'Sara', selection: 'SELECTED', bankAccount: 'PK00' }, INTAKE_KEYS);
    expect(r).toEqual({ data: { name: 'Sara' } });
  });

  it('rejects an empty required field and clears an optional one', () => {
    expect(parseCandidateInput({ designation: '  ' }, INTAKE_KEYS)).toEqual({ error: 'Designation is required' });
    expect(parseCandidateInput({ reference: '' }, INTAKE_KEYS)).toEqual({ data: { reference: null } });
    expect(parseCandidateInput({ joiningDate: '' }, HR_KEYS)).toEqual({ data: { joiningDate: null } });
  });

  it('strips spaces from the IBAN', () => {
    expect(parseCandidateInput({ bankAccount: 'pk36 scbl 0000' }, HR_KEYS)).toEqual({ data: { bankAccount: 'PK36SCBL0000' } });
  });
});

describe('missingIntake', () => {
  it('needs every field up to the Submission Date, Reference excepted', () => {
    expect(missingIntake(base)).toBeNull();
    const { cnic: _c, ...noCnic } = base;
    expect(missingIntake(noCnic)).toBe('CNIC is required');
  });
});

describe('checkHrRules + stageOf', () => {
  it('walks the full workflow', () => {
    expect(stageOf(base)).toBe('SUBMITTED');
    const interviewed = { ...base, interviewDate: d('2026-12-02') };
    expect(checkHrRules(interviewed)).toBeNull();
    expect(stageOf(interviewed)).toBe('INTERVIEWED');
    const selected = { ...interviewed, selection: 'SELECTED' as const, hrFeedback: 'Strong English' };
    expect(checkHrRules(selected)).toBeNull();
    expect(stageOf(selected)).toBe('SELECTED');
    const joined = { ...selected, joiningDate: d('2026-12-05'), appointmentDate: d('2026-12-06'), bankName: 'HBL', bankAccount: 'PK36HABB0000' };
    expect(checkHrRules(joined)).toBeNull();
    expect(stageOf(joined)).toBe('JOINED');
  });

  it('needs an interview date and feedback with the decision', () => {
    expect(checkHrRules({ ...base, selection: 'REJECTED', hrFeedback: 'x' })).toMatch(/interview date/);
    expect(checkHrRules({ ...base, interviewDate: d('2026-12-02'), selection: 'REJECTED' })).toMatch(/Feedback is required/);
    expect(checkHrRules({ ...base, interviewDate: d('2026-12-02'), hrFeedback: 'x' })).toMatch(/Selected or Rejected/);
  });

  it('keeps joining details for a selected candidate only, in order, with both bank fields', () => {
    const rejected = { ...base, interviewDate: d('2026-12-02'), selection: 'REJECTED' as const, hrFeedback: 'x' };
    expect(checkHrRules({ ...rejected, joiningDate: d('2026-12-05') })).toMatch(/only for a selected/);
    const selected = { ...rejected, selection: 'SELECTED' as const };
    expect(checkHrRules({ ...selected, appointmentDate: d('2026-12-06') })).toMatch(/Joining Date before the Appointment/);
    expect(checkHrRules({ ...selected, bankName: 'HBL', bankAccount: 'PK1' })).toMatch(/Joining Date before the bank/);
    expect(checkHrRules({ ...selected, joiningDate: d('2026-12-05'), bankName: 'HBL' })).toMatch(/both the bank name/);
  });
});
