import { Router, type Request } from 'express';
import { apiSuccess, sendResult } from '../lib/api-response';
import { asyncHandler } from '../lib/async-handler';
import { authenticate, requireRole } from '../middleware/auth';
import * as interviews from '../services/interview.service';

const router = Router();
router.use(authenticate);
// The Interview Sheet. What each role may write is decided in interview.service.ts.
router.use(requireRole('RECEPTIONIST', 'HR', 'ADMIN', 'MANAGER'));

const actor = (req: Request) => ({ id: req.user!.id, role: req.user!.role });

router.get('/', asyncHandler(async (req, res) => apiSuccess(res, await interviews.listCandidates(actor(req)))));

router.get('/mine', asyncHandler(async (req, res) => apiSuccess(res, await interviews.listCandidates(actor(req), true))));

router.get('/next-sr', asyncHandler(async (_req, res) => apiSuccess(res, { srNo: await interviews.nextSrNo() })));

router.post(
  '/',
  asyncHandler(async (req, res) => sendResult(res, await interviews.createCandidate(req.body ?? {}, actor(req)), 'Submitted to HR', 201))
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => sendResult(res, await interviews.updateCandidate(String(req.params.id), req.body ?? {}, actor(req)), 'Saved'))
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => sendResult(res, await interviews.deleteCandidate(String(req.params.id), actor(req)), 'Removed'))
);

export default router;
