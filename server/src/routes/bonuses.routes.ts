import { Router } from 'express';
import { apiError, apiSuccess, sendResult } from '../lib/api-response';
import { asyncHandler } from '../lib/async-handler';
import { authenticate, requireRole } from '../middleware/auth';
import prisma from '../lib/prisma';
import * as bonusService from '../services/bonus.service';

const router = Router();
router.use(authenticate);

const SLUGS: Record<string, bonusService.BonusRole> = { retention: 'RETENTION', closer: 'CLOSER', 'junior-closer': 'JUNIOR_CLOSER' };
const slugRole = (v: unknown) => SLUGS[String(v)] ?? null;

// A salesperson sees their own bonus only; the user id and role come from the token, never the request.
router.get(
  '/:slug/mine',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role || req.user!.role !== role) return apiError(res, 'Forbidden', 403);
    const me = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { name: true } });
    return sendResult(res, await bonusService.myReport(role, req.user!.id, me?.name ?? '', req.query.month));
  })
);

router.get(
  '/:slug/mine/day',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role || req.user!.role !== role) return apiError(res, 'Forbidden', 403);
    return sendResult(res, await bonusService.myDayLeads(role, req.user!.id, req.query.day));
  })
);

// Team-wide figures (PKR): Admin, HR and Manager read them and mark payouts paid; Admin and Manager change rules; only Admin reopens a month.
router.use(requireRole('ADMIN', 'HR', 'MANAGER'));

router.get(
  '/:slug/rules',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return apiSuccess(res, { rules: await bonusService.getRules(role) });
  })
);

router.put(
  '/:slug/rules',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => sendResult(res, await bonusService.updateRules(slugRole(req.params.slug), req.body ?? {}, req.user!.id), 'Bonus rules saved'))
);

router.get(
  '/:slug/day-rules',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : undefined;
    return apiSuccess(res, { rules: await bonusService.listDayRules(role, month) });
  })
);

router.put(
  '/:slug/day-rules',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => sendResult(res, await bonusService.saveDayRule(slugRole(req.params.slug), req.body ?? {}, req.user!.id), 'Special day saved'))
);

router.delete(
  '/:slug/day-rules/:day',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return sendResult(res, await bonusService.deleteDayRule(role, req.params.day, req.user!.id, req.body?.reason), 'Special day removed');
  })
);

router.get(
  '/:slug/report',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return sendResult(res, await bonusService.monthReport(role, req.query.month));
  })
);

router.get(
  '/:slug/paid',
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return apiSuccess(res, { paid: await bonusService.listPaid(role) });
  })
);

// Marking a payout paid (or undoing it): Admin, HR and Manager.
router.post(
  '/:slug/paid',
  requireRole('ADMIN', 'HR', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return sendResult(res, await bonusService.markPaid(role, req.body?.userId, req.body?.payoutDay, req.user!.id), 'Marked paid', 201);
  })
);

router.delete(
  '/:slug/paid',
  requireRole('ADMIN', 'HR', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return sendResult(res, await bonusService.unmarkPaid(role, req.body?.userId, req.body?.payoutDay), 'Unmarked');
  })
);

// Re-run a closed month (e.g. after a correction) — drops the frozen copy so it is rebuilt.
router.delete(
  '/:slug/report',
  requireRole('ADMIN'),
  asyncHandler(async (req, res) => {
    const role = slugRole(req.params.slug);
    if (!role) return apiError(res, 'Unknown role', 404);
    return sendResult(res, await bonusService.reopenMonthReport(role, req.query.month), 'Month reopened');
  })
);

export default router;
