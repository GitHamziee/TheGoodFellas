import { Router } from 'express';
import { apiSuccess, sendResult } from '../lib/api-response';
import { asyncHandler } from '../lib/async-handler';
import { authenticate, requireRole } from '../middleware/auth';
import * as payroll from '../services/payroll.service';

const router = Router();
router.use(authenticate);
// Attendance marking — HR, Manager, Admin and the Receptionist. Nothing in this block returns
// a salary or deduction figure: the roster replaces the salary report as the grid's employee list.
const attendance = requireRole('ADMIN', 'MANAGER', 'HR', 'RECEPTIONIST');
router.get('/roster', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.attendanceRoster(req.query.month))));
router.get('/calendar', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.listCalendar(req.query.month))));
router.get('/attendance/mine', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.myAttendanceActivity(req.user!.id, req.query.month))));
router.get('/attendance', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.listRecords(req.query.month))));
router.put('/attendance', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.saveRecord(req.body ?? {}, req.user!.id), 'Attendance saved')));
router.delete('/attendance/:id', attendance, asyncHandler(async (req, res) => sendResult(res, await payroll.deleteRecord(String(req.params.id), req.user!.id, req.body?.reason))));

// A salesperson's own pay statement, for their Bonus and Salary page — always the caller's row, never anyone else's.
router.get('/mine', requireRole('RETENTION', 'CLOSER', 'JUNIOR_CLOSER'), asyncHandler(async (req, res) => sendResult(res, await payroll.mySalary(req.user!.id, req.query.month))));

// Everything below is management only — HR, Manager and Admin. The salary figures never reach any other role.
router.use(requireRole('ADMIN', 'MANAGER', 'HR'));

router.get('/policy', asyncHandler(async (_req, res) => apiSuccess(res, { policy: await payroll.getPolicy() })));
router.put('/policy', asyncHandler(async (req, res) => sendResult(res, await payroll.updatePolicy(req.body ?? {}, req.user!.id), 'Policy saved')));

router.put('/calendar', asyncHandler(async (req, res) => sendResult(res, await payroll.setCalendarDay(req.body ?? {}, req.user!.id), 'Calendar saved')));

router.get('/report', asyncHandler(async (req, res) => sendResult(res, await payroll.monthReport(req.query.month))));

router.get('/sheet', asyncHandler(async (req, res) => sendResult(res, await payroll.salarySheet(req.query.month))));

router.delete('/report', requireRole('ADMIN'), asyncHandler(async (req, res) => sendResult(res, await payroll.reopenMonthReport(req.query.month), 'Month reopened')));


// HR, Manager and Admin set the basic salary.
router.patch(
  '/salary/:userId',
  asyncHandler(async (req, res) => sendResult(res, await payroll.setBasicSalary(String(req.params.userId), req.body?.basicSalary, req.user!.id, req.body?.reason), 'Salary saved'))
);

router.post('/adjustments', asyncHandler(async (req, res) => sendResult(res, await payroll.addAdjustment(req.body ?? {}, req.user!.id), 'Adjustment saved', 201)));
router.delete('/adjustments/:id', asyncHandler(async (req, res) => sendResult(res, await payroll.deleteAdjustment(String(req.params.id), req.user!.id, req.body?.reason), 'Adjustment removed')));

router.get('/activity', asyncHandler(async (req, res) => sendResult(res, await payroll.listActivity(req.query))));

export default router;
