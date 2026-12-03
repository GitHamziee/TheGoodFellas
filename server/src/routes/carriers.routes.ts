import { Router } from 'express';
import { apiSuccess, sendResult } from '../lib/api-response';
import { asyncHandler } from '../lib/async-handler';
import { authenticate, requireRole } from '../middleware/auth';
import * as carrierService from '../services/carrier.service';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requireRole('ADMIN', 'MANAGER', 'CLOSER', 'RETENTION', 'RETENTION_MANAGER'),
  asyncHandler(async (_req, res) => apiSuccess(res, { carriers: await carrierService.listCarriers() })),
);

router.use(requireRole('ADMIN', 'MANAGER'));

router.post(
  '/',
  asyncHandler(async (req, res) =>
    sendResult(res, await carrierService.createCarrier(req.body ?? {}), 'Carrier created', 201),
  ),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) =>
    sendResult(res, await carrierService.updateCarrier(req.params.id, req.body ?? {}), 'Carrier updated'),
  ),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) =>
    sendResult(res, await carrierService.deleteCarrier(req.params.id), 'Carrier deleted'),
  ),
);

export default router;
