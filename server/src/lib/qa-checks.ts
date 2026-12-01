export type QaCheckResult = 'PASS' | 'FAIL' | 'NA';

// A type alias (not an interface) so it is assignable to Prisma's Json input.
export type QaCheck = {
  key: string;
  label: string;
  result: QaCheckResult;
  note: string | null;
};

const MAX_CHECKS = 20;

/**
 * Validates a QA scorecard from an untrusted request body. Every check needs a result;
 * a FAIL needs a note saying what was wrong; at least one check must be scored (an
 * all-N/A scorecard says nothing). The overall verdict is derived here, never trusted
 * from the client: any FAIL fails the review.
 */
export function parseQaChecks(
  raw: unknown
): { checks: QaCheck[]; outcome: 'PASS' | 'FAIL' } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CHECKS) {
    return { error: 'Scorecard is required' };
  }

  const checks: QaCheck[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return { error: 'Invalid scorecard' };
    const { key, label, result, note } = item as Record<string, unknown>;
    if (typeof key !== 'string' || !key.trim() || key.length > 60) return { error: 'Invalid scorecard' };
    if (typeof label !== 'string' || !label.trim() || label.length > 120) return { error: 'Invalid scorecard' };
    if (result !== 'PASS' && result !== 'FAIL' && result !== 'NA') return { error: 'Every check needs a result' };
    if (note !== undefined && note !== null && typeof note !== 'string') return { error: 'Invalid scorecard' };

    const trimmed = typeof note === 'string' ? note.trim() : '';
    if (trimmed.length > 500) return { error: 'Notes can be at most 500 characters' };
    if (result === 'FAIL' && !trimmed) return { error: `Say what was wrong with "${label.trim()}"` };

    checks.push({ key: key.trim(), label: label.trim(), result, note: result === 'FAIL' ? trimmed : null });
  }

  if (checks.every((c) => c.result === 'NA')) return { error: 'Score at least one check' };
  return { checks, outcome: checks.some((c) => c.result === 'FAIL') ? 'FAIL' : 'PASS' };
}
