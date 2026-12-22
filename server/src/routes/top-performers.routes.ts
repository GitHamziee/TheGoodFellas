import { Router } from 'express';
import { apiError, apiSuccess } from '../lib/api-response';
import { asyncHandler } from '../lib/async-handler';
import { authenticate } from '../middleware/auth';
import * as svc from '../services/top-performers.service';

const router = Router();
router.use(authenticate);

// Everyone sees only their own role's board — the role comes from the token. Admin and
// Manager (who have no board of their own) choose one with ?role=.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const role = req.user!.role;
    const target = svc.ownBoardRole(role) ?? (role === 'ADMIN' || role === 'MANAGER' ? req.query.role : null);
    if (!svc.isPerformerRole(target)) return apiError(res, 'Forbidden', 403);
    return apiSuccess(res, await svc.topPerformers(target));
  })
);

export default router;
