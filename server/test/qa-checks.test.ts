import { describe, expect, it } from 'vitest';
import { parseQaChecks } from '../src/lib/qa-checks';

const check = (result: unknown, note?: unknown) => ({ key: 'k', label: 'Billing verified', result, note });

describe('parseQaChecks', () => {
  it('passes when nothing failed and derives PASS', () => {
    const r = parseQaChecks([check('PASS'), check('NA')]);
    expect(r).toMatchObject({ outcome: 'PASS' });
  });

  it('derives FAIL from any failed check and keeps its note', () => {
    const r = parseQaChecks([check('PASS'), check('FAIL', '  wrong routing number ')]);
    expect(r).toMatchObject({ outcome: 'FAIL' });
    if ('checks' in r) expect(r.checks[1].note).toBe('wrong routing number');
  });

  it('requires a note on a failed check', () => {
    expect(parseQaChecks([check('FAIL', ' ')])).toHaveProperty('error');
  });

  it('rejects an all-N/A scorecard', () => {
    expect(parseQaChecks([check('NA'), check('NA')])).toHaveProperty('error');
  });

  it('rejects malformed input', () => {
    expect(parseQaChecks(undefined)).toHaveProperty('error');
    expect(parseQaChecks([])).toHaveProperty('error');
    expect(parseQaChecks([check('MAYBE')])).toHaveProperty('error');
    expect(parseQaChecks(['x'])).toHaveProperty('error');
  });

  it('drops notes on non-failed checks', () => {
    const r = parseQaChecks([check('PASS', 'fine')]);
    if ('checks' in r) expect(r.checks[0].note).toBeNull();
  });
});
