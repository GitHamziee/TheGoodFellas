import { QaReviewLane } from '../../core/models/review.model';
import { Role } from '../../core/models/user.model';

/** The people a QA reviewer's role reviews — drives every lane-by-role QA page. */
export function qaReviewLane(role: Role | null): QaReviewLane {
  switch (role) {
    case 'QA_JUNIOR_CLOSER':
      return 'JUNIOR_CLOSER';
    case 'QA_RETENTION':
      return 'RETENTION';
    default:
      return 'CLOSER';
  }
}
