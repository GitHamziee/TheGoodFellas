import { beforeEach, describe, expect, it, vi } from 'vitest';

// lead.service talks to Prisma and fires notifications; both are replaced so these tests
// exercise only the service's own access-control and transaction logic.
const db = vi.hoisted(() => ({
  lead: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn() },
  externalClient: { findUnique: vi.fn() },
  leadEvent: { findMany: vi.fn() },
  leadNote: { findMany: vi.fn() },
  incomePayment: { create: vi.fn() },
  chargeBack: { create: vi.fn(), createMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ default: db, prisma: db }));
vi.mock('../src/services/notification.service', () => ({
  notifyUsers: vi.fn(async () => undefined),
  notifyRoles: vi.fn(async () => undefined),
}));

import {
  batchChargeBack,
  batchMarkPaid,
  enrichAndSubmitRetentionLead,
  getLeadById,
  listRetentionManagerHistory,
  listRetentionQueue,
  editLead,
  markLeadChargedBack,
  markRetentionCallback,
  removeRetentionCallback,
  reassignRetentionPerson,
  setLeadAdminStatus,
} from '../src/services/lead.service';

const FULL_LEAD = {
  id: 'lead-1',
  customerName: 'Jane Doe',
  phone: '555-234-567',
  ssn: '123-45-6789',
  status: 'NEW',
  leadType: 'CPA',
  juniorCloserId: 'junior-1',
  closerId: 'closer-1',
  clientId: 'client-1',
};

function selectOf(call: unknown[]): Record<string, unknown> {
  return (call[0] as { select: Record<string, unknown> }).select;
}

beforeEach(() => {
  vi.resetAllMocks();
  // Interactive transactions run against the same mocked client.
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db));
});

describe('getLeadById masking', () => {
  it('returns 404 for a missing lead', async () => {
    db.lead.findUnique.mockResolvedValueOnce(null);
    expect(await getLeadById('x', { id: 'a', role: 'ADMIN' })).toEqual({ error: 'Lead not found', status: 404 });
  });

  it('gives ADMIN the full lead from a single read', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'a', role: 'ADMIN' })).toEqual({ data: { lead: FULL_LEAD } });
    expect(db.lead.findUnique).toHaveBeenCalledTimes(1);
  });

  it('forbids MANAGER from Junior-Closer leads', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'm', role: 'MANAGER' })).toEqual({ error: 'Forbidden', status: 403 });
  });

  it('forbids a JUNIOR_CLOSER from someone else’s lead', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'other', role: 'JUNIOR_CLOSER' })).toEqual({
      error: 'Forbidden',
      status: 403,
    });
  });

  it('masks a JUNIOR_CLOSER’s own lead — no phone, no SSN', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD).mockResolvedValueOnce({ id: 'lead-1' });
    await getLeadById('lead-1', { id: 'junior-1', role: 'JUNIOR_CLOSER' });
    const select = selectOf(db.lead.findUnique.mock.calls[1]);
    expect(select.customerName).toBe(true);
    expect(select).not.toHaveProperty('phone');
    expect(select).not.toHaveProperty('ssn');
  });

  it('shows a RETURNED_TO_JUNIOR lead’s intake fields but never closer-added ones', async () => {
    db.lead.findUnique
      .mockResolvedValueOnce({ ...FULL_LEAD, status: 'RETURNED_TO_JUNIOR' })
      .mockResolvedValueOnce({ id: 'lead-1' });
    await getLeadById('lead-1', { id: 'junior-1', role: 'JUNIOR_CLOSER' });
    const select = selectOf(db.lead.findUnique.mock.calls[1]);
    expect(select.phone).toBe(true);
    expect(select).not.toHaveProperty('ssn');
    expect(select).not.toHaveProperty('routingNumber');
  });

  it('gives a CLOSER full detail while NEW, masked history afterwards', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'closer-1', role: 'CLOSER' })).toEqual({ data: { lead: FULL_LEAD } });

    db.lead.findUnique.mockResolvedValueOnce({ ...FULL_LEAD, status: 'SUBMITTED' }).mockResolvedValueOnce({ id: 'lead-1' });
    await getLeadById('lead-1', { id: 'closer-1', role: 'CLOSER' });
    const select = selectOf(db.lead.findUnique.mock.calls[2]);
    expect(select).not.toHaveProperty('phone');
    expect(select).not.toHaveProperty('ssn');
  });

  it('forbids a CLIENT from a lead that is not theirs', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'client-2', role: 'CLIENT' })).toEqual({ error: 'Forbidden', status: 403 });
  });

  it('forbids RETENTION from non-retention leads', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await getLeadById('lead-1', { id: 'r', role: 'RETENTION' })).toEqual({ error: 'Forbidden', status: 403 });
  });
});

describe('retention exclusive window', () => {
  const HOUR = 60 * 60 * 1000;
  const retentionLead = (assignedAgoMs: number | null, callbackById: string | null = null) => ({
    ...FULL_LEAD,
    leadType: 'RETENTION',
    juniorCloserId: null,
    closerId: null,
    retentionId: 'r-1',
    retentionAssignedAt: assignedAgoMs === null ? null : new Date(Date.now() - assignedAgoMs),
    callbackById,
  });

  it('shares a declined / charged-back lead (RETURNED_TO_RETENTION) with teammates inside the window', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...retentionLead(1 * HOUR), status: 'RETURNED_TO_RETENTION' });
    expect(await getLeadById('lead-1', { id: 'r-2', role: 'RETENTION' })).toHaveProperty('data');
  });

  it('hides a freshly assigned lead from teammates', async () => {
    db.lead.findUnique.mockResolvedValueOnce(retentionLead(1 * HOUR));
    expect(await getLeadById('lead-1', { id: 'r-2', role: 'RETENTION' })).toEqual({ error: 'Lead not found', status: 404 });
  });

  it('shows a freshly assigned lead to its assignee', async () => {
    const lead = retentionLead(1 * HOUR);
    db.lead.findUnique.mockResolvedValueOnce(lead);
    expect(await getLeadById('lead-1', { id: 'r-1', role: 'RETENTION' })).toEqual({ data: { lead } });
  });

  it('opens the lead to teammates after 4 hours, and when never admin-assigned', async () => {
    for (const lead of [retentionLead(5 * HOUR), retentionLead(null)]) {
      db.lead.findUnique.mockResolvedValueOnce(lead);
      expect(await getLeadById('lead-1', { id: 'r-2', role: 'RETENTION' })).toEqual({ data: { lead } });
    }
  });

  it('blocks a teammate from submitting inside the window', async () => {
    db.lead.findUnique.mockResolvedValueOnce(retentionLead(1 * HOUR));
    expect(await enrichAndSubmitRetentionLead('lead-1', 'r-2', {})).toEqual({ error: 'Lead not found', status: 404 });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
  });

  it('scopes the queue to the caller or leads past the window', async () => {
    db.lead.findMany.mockResolvedValueOnce([]);
    await listRetentionQueue('r-2');
    const where = (db.lead.findMany.mock.calls[0][0] as { where: { OR: unknown[] } }).where;
    expect(where.OR).toEqual([
      { callbackById: 'r-2' },
      {
        callbackById: null,
        OR: [
          { retentionId: 'r-2' },
          { status: 'RETURNED_TO_RETENTION' },
          { retentionAssignedAt: null },
          { retentionAssignedAt: { lte: expect.any(Date) } },
        ],
      },
    ]);
  });
});

describe('retention callback', () => {
  const callbackLead = (callbackById: string | null) => ({
    ...FULL_LEAD,
    leadType: 'RETENTION',
    juniorCloserId: null,
    closerId: null,
    retentionId: 'r-1',
    retentionAssignedAt: null,
    callbackById,
  });

  it('hides a callback from everyone but whoever marked it, the assignee included', async () => {
    db.lead.findUnique.mockResolvedValueOnce(callbackLead('r-2'));
    expect(await getLeadById('lead-1', { id: 'r-1', role: 'RETENTION' })).toEqual({ error: 'Lead not found', status: 404 });
    const lead = callbackLead('r-2');
    db.lead.findUnique.mockResolvedValueOnce(lead);
    expect(await getLeadById('lead-1', { id: 'r-2', role: 'RETENTION' })).toEqual({ data: { lead } });
  });

  it('marks a DRAFT lead without touching its status', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...callbackLead(null), status: 'DRAFT' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({});
    await markRetentionCallback('lead-1', 'r-2');
    const { data } = db.lead.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data).toEqual({ callbackById: 'r-2', callbackAt: expect.any(Date) });
  });

  it('saves the form fields typed before marking it, clearing blanked ones', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...callbackLead(null), status: 'NEW' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({});
    await markRetentionCallback('lead-1', 'r-2', { email: 'a@b.com', doctorName: '', customerName: null, carrierName: undefined });
    const { data } = db.lead.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data).toEqual({ email: 'a@b.com', doctorName: null, callbackById: 'r-2', callbackAt: expect.any(Date) });
  });

  it('saves the form fields when removing it', async () => {
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({});
    await removeRetentionCallback('lead-1', 'r-1', { medications: 'None', suggestedClientId: null });
    const { data } = db.lead.updateMany.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(data).toEqual({ medications: 'None', suggestedClientId: null, callbackById: null, callbackAt: null });
  });

  it('refuses a lead that already left the queue', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...callbackLead(null), status: 'SUBMITTED' });
    expect(await markRetentionCallback('lead-1', 'r-2')).toMatchObject({ status: 400 });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
  });

  it('only lets whoever marked it remove it', async () => {
    db.lead.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await removeRetentionCallback('lead-1', 'r-1')).toEqual({ error: 'Lead not found', status: 404 });
    expect((db.lead.updateMany.mock.calls[0][0] as { where: unknown }).where).toMatchObject({ callbackById: 'r-1' });
  });
});

describe('payment writes never record money twice', () => {
  it('batchMarkPaid records one IncomePayment when every lead updates', async () => {
    db.lead.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 2 });
    expect(await batchMarkPaid(['a', 'b'], 5000, undefined)).toEqual({ data: { count: 2 } });
    expect(db.incomePayment.create).toHaveBeenCalledTimes(1);
    expect(db.lead.updateMany.mock.calls[0][0].where).toMatchObject({ paymentStatus: 'UNPAID' });
  });

  it('batchMarkPaid rolls back without income when another batch paid a lead first', async () => {
    db.lead.findMany.mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    const result = await batchMarkPaid(['a', 'b'], 5000, undefined);
    expect(result).toMatchObject({ status: 409 });
    expect(db.incomePayment.create).not.toHaveBeenCalled();
  });

  it('markLeadChargedBack writes no ChargeBack row when the lead had already moved', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...FULL_LEAD, status: 'ACCEPTED', paymentStatus: 'PAID' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 0 });
    const result = await markLeadChargedBack('lead-1', 100, 'refund', 1);
    expect(result).toMatchObject({ status: 409 });
    expect(db.chargeBack.create).not.toHaveBeenCalled();
  });

  it('batchChargeBack splits the total and writes rows only after the guarded update', async () => {
    db.lead.findMany.mockResolvedValueOnce([
      { id: 'a', clientId: 'c', customerName: 'A' },
      { id: 'b', clientId: 'c', customerName: 'B' },
    ]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 2 });
    expect(await batchChargeBack(['a', 'b'], 101, 'refund', 2)).toEqual({ data: { count: 2 } });
    const rows = db.chargeBack.createMany.mock.calls[0][0].data as { pkrAmount: number }[];
    expect(rows.map((r) => r.pkrAmount)).toEqual([51, 50]);
  });

  it('batchChargeBack rolls back when any lead had already moved', async () => {
    db.lead.findMany.mockResolvedValueOnce([
      { id: 'a', clientId: 'c', customerName: 'A' },
      { id: 'b', clientId: 'c', customerName: 'B' },
    ]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    expect(await batchChargeBack(['a', 'b'], 100, 'refund', 2)).toMatchObject({ status: 409 });
    expect(db.chargeBack.createMany).not.toHaveBeenCalled();
  });

  it('a 1st-draft charge-back sends a retention lead back to its retention person', async () => {
    db.lead.findUnique.mockResolvedValueOnce({
      id: 'r1', customerName: 'R', status: 'ACCEPTED', paymentStatus: 'PAID', clientId: 'c', leadType: 'RETENTION', retentionId: 'ret-1',
    });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({ id: 'r1' });
    await markLeadChargedBack('r1', 100, 'Invalid Account', 1);
    expect(db.lead.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'RETURNED_TO_RETENTION', returnReason: 'Invalid Account', clientId: null });
  });

  it('a later-draft charge-back stays CHARGED_BACK for the Retention Manager', async () => {
    db.lead.findUnique.mockResolvedValueOnce({
      id: 'r1', customerName: 'R', status: 'ACCEPTED', paymentStatus: 'PAID', clientId: 'c', leadType: 'RETENTION', retentionId: 'ret-1',
    });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({ id: 'r1' });
    await markLeadChargedBack('r1', 100, 'Invalid Account', 2);
    expect(db.lead.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'CHARGED_BACK' });
  });

  it('batchChargeBack splits a 1st-draft batch between retention people and the manager', async () => {
    db.lead.findMany.mockResolvedValueOnce([
      { id: 'a', clientId: 'c', customerName: 'A', leadType: 'RETENTION', retentionId: 'ret-1' },
      { id: 'b', clientId: 'c', customerName: 'B', leadType: 'RETENTION', retentionId: null },
    ]);
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });
    expect(await batchChargeBack(['a', 'b'], 100, 'refund', 1)).toEqual({ data: { count: 2 } });
    expect(db.lead.updateMany.mock.calls[0][0].data.status).toBe('RETURNED_TO_RETENTION');
    expect(db.lead.updateMany.mock.calls[1][0].data.status).toBe('CHARGED_BACK');
  });

  it('a Retention Manager can edit a retention lead in any status', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ id: 'r1', status: 'ACCEPTED', leadType: 'RETENTION', phone: '555-111-2222' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    db.lead.findUnique.mockResolvedValueOnce({ id: 'r1' });
    const res = await editLead('r1', { state: 'Texas' }, { id: 'rm-1', role: 'RETENTION_MANAGER' });
    expect('error' in res).toBe(false);
  });

  it('an Admin still cannot edit a lead that is out with a client', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ id: 'r1', status: 'ACCEPTED', leadType: 'RETENTION' });
    expect(await editLead('r1', { state: 'Texas' }, { id: 'a-1', role: 'ADMIN' })).toMatchObject({ status: 400 });
  });
});

describe('listRetentionManagerHistory', () => {
  beforeEach(() => vi.clearAllMocks());

  it('merges his events and notes per lead, newest action first', async () => {
    db.leadEvent.findMany.mockResolvedValue([
      { leadId: 'a', type: 'SUBMITTED', createdAt: new Date('2026-01-02') },
      { leadId: 'b', type: 'EDITED', createdAt: new Date('2026-01-05') },
    ]);
    db.leadNote.findMany.mockResolvedValue([{ leadId: 'a', createdAt: new Date('2026-01-03') }]);
    db.lead.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);

    const rows = await listRetentionManagerHistory('mgr-1');

    expect(db.leadEvent.findMany.mock.calls[0][0].where.actorId).toBe('mgr-1');
    expect(db.leadNote.findMany.mock.calls[0][0].where.authorId).toBe('mgr-1');
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(rows[1].managerActions.sort()).toEqual(['NOTED', 'SUBMITTED']);
  });

  it('returns nothing, without querying leads, when he has done nothing', async () => {
    db.leadEvent.findMany.mockResolvedValue([]);
    db.leadNote.findMany.mockResolvedValue([]);
    expect(await listRetentionManagerHistory('mgr-1')).toEqual([]);
    expect(db.lead.findMany).not.toHaveBeenCalled();
  });
});

describe('reassigning a retention lead to another retention person', () => {
  const RET = { ...FULL_LEAD, leadType: 'RETENTION', retentionId: 'ret-1' };

  it('moves a queued lead, restarts its window and clears a callback', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...RET, status: 'RETURNED_TO_RETENTION' }).mockResolvedValueOnce({ id: 'lead-1' });
    db.user.findUnique.mockResolvedValueOnce({ id: 'ret-2', role: 'RETENTION', name: 'Ret Two' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });

    expect(await reassignRetentionPerson('lead-1', 'ret-2', 'admin-1')).toEqual({ data: { lead: { id: 'lead-1' } } });
    const { where, data } = db.lead.updateMany.mock.calls[0][0];
    expect(where).toEqual({ id: 'lead-1', status: 'RETURNED_TO_RETENTION', retentionId: 'ret-1' });
    expect(data).toMatchObject({ retentionId: 'ret-2', callbackById: null, callbackAt: null });
    expect(data.retentionAssignedAt).toBeInstanceOf(Date);
  });

  it('only changes the attribution once the lead has left the queue', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...RET, status: 'ACCEPTED' }).mockResolvedValueOnce({ id: 'lead-1' });
    db.user.findUnique.mockResolvedValueOnce({ id: 'ret-2', role: 'RETENTION', name: 'Ret Two' });
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });

    await reassignRetentionPerson('lead-1', 'ret-2');
    expect(db.lead.updateMany.mock.calls[0][0].data).toEqual({ retentionId: 'ret-2' });
  });

  it('refuses a non-retention lead, an unassigned one, the same person and a wrong role', async () => {
    db.lead.findUnique.mockResolvedValueOnce(FULL_LEAD);
    expect(await reassignRetentionPerson('lead-1', 'ret-2')).toEqual({ error: 'Not a retention lead', status: 400 });
    db.lead.findUnique.mockResolvedValueOnce({ ...RET, retentionId: null });
    expect(await reassignRetentionPerson('lead-1', 'ret-2')).toEqual({ error: 'Lead is not assigned yet', status: 400 });
    db.lead.findUnique.mockResolvedValueOnce(RET);
    expect(await reassignRetentionPerson('lead-1', 'ret-1')).toEqual({ error: 'Lead is already with this retention person', status: 400 });
    db.lead.findUnique.mockResolvedValueOnce(RET);
    db.user.findUnique.mockResolvedValueOnce({ id: 'closer-2', role: 'CLOSER', name: 'C' });
    expect(await reassignRetentionPerson('lead-1', 'closer-2')).toEqual({ error: 'Selected retention person is invalid', status: 400 });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
  });
});

describe('tracking label drives the status of a lead with a buyer', () => {
  const base = { paymentStatus: 'UNPAID', adminStatus: null, leadType: 'RETENTION' };
  const statusMoves = () =>
    db.lead.updateMany.mock.calls
      .map((c) => c[0] as { where: Record<string, unknown>; data: Record<string, unknown> })
      .filter((c) => 'status' in c.data);

  it.each(['APPROVED', 'APPROVAL_CONFIRMED'])('%s accepts a lead awaiting its buyer', async (label) => {
    db.lead.findUnique.mockResolvedValueOnce({ ...base, status: 'ASSIGNED' }).mockResolvedValueOnce({ id: 'lead-1' });
    db.lead.findFirst.mockResolvedValueOnce({ id: 'lead-1' });
    db.lead.findMany.mockResolvedValueOnce([
      { id: 'lead-1', leadType: 'RETENTION', closerId: null, juniorCloserId: null, retentionId: 'ret-1', customerName: 'Jane Doe' },
    ]);
    db.lead.updateMany.mockResolvedValue({ count: 1 });

    const result = await setLeadAdminStatus('lead-1', label, 'admin-1');

    expect('error' in result).toBe(false);
    expect(statusMoves()).toEqual([
      { where: { id: { in: ['lead-1'] }, status: { in: ['ASSIGNED', 'ASSIGNED_EXTERNAL'] } }, data: { status: 'ACCEPTED' } },
    ]);
    expect(db.lead.updateMany).toHaveBeenCalledWith({ where: { id: 'lead-1' }, data: { adminStatus: label } });
  });

  it('Pending takes an accepted lead back to awaiting its buyer, client or external', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...base, status: 'ACCEPTED', adminStatus: 'APPROVED' }).mockResolvedValueOnce({ id: 'lead-1' });
    db.lead.updateMany.mockResolvedValue({ count: 1 });

    expect('error' in (await setLeadAdminStatus('lead-1', 'PENDING', 'admin-1'))).toBe(false);
    expect(statusMoves()).toEqual([
      { where: { id: 'lead-1', status: 'ACCEPTED', clientId: { not: null } }, data: { status: 'ASSIGNED' } },
      { where: { id: 'lead-1', status: 'ACCEPTED', externalClientId: { not: null } }, data: { status: 'ASSIGNED_EXTERNAL' } },
    ]);
  });

  it.each(['CLIENT_PAID', 'CLIENT_UNPAID'])('%s is only a label', async (label) => {
    db.lead.findUnique.mockResolvedValueOnce({ ...base, status: 'ACCEPTED' }).mockResolvedValueOnce({ id: 'lead-1' });
    db.lead.updateMany.mockResolvedValue({ count: 1 });

    await setLeadAdminStatus('lead-1', label, 'admin-1');

    expect(statusMoves()).toEqual([]);
    expect(db.lead.findFirst).not.toHaveBeenCalled();
  });

  it('Pending is still refused on a CPA lead', async () => {
    db.lead.findUnique.mockResolvedValueOnce({ ...base, status: 'ACCEPTED', leadType: 'CPA' });

    expect(await setLeadAdminStatus('lead-1', 'PENDING', 'admin-1')).toEqual({ error: 'Pending is only available on Retention leads', status: 400 });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
  });
});
