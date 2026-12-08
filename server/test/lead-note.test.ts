import { beforeEach, describe, expect, it, vi } from 'vitest';

const prisma = vi.hoisted(() => ({
  lead: { findUnique: vi.fn() },
  leadNote: { create: vi.fn(), findMany: vi.fn() },
}));
vi.mock('../src/lib/prisma', () => ({ default: prisma }));

import { addNote, listNotes } from '../src/services/lead-note.service';

const RM = { id: 'u1', role: 'RETENTION_MANAGER' };
const ME = { id: 'me', role: 'RETENTION' };
const HOUR = 60 * 60 * 1000;
const retentionLead = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  leadType: 'RETENTION',
  status: 'NEW',
  retentionId: 'mate',
  retentionAssignedAt: new Date(Date.now() - 5 * HOUR),
  callbackById: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  prisma.lead.findUnique.mockResolvedValue({ id: 'l1' });
});

describe('addNote', () => {
  it('rejects empty and non-string bodies without touching the DB', async () => {
    for (const body of ['', '   ', undefined, 42]) {
      expect(await addNote('l1', RM, body)).toMatchObject({ status: 400 });
    }
    expect(prisma.leadNote.create).not.toHaveBeenCalled();
  });

  it('rejects an over-long note', async () => {
    expect(await addNote('l1', RM, 'x'.repeat(2001))).toMatchObject({ status: 400 });
  });

  it('404s on an unknown lead', async () => {
    prisma.lead.findUnique.mockResolvedValue(null);
    expect(await addNote('nope', RM, 'hello')).toMatchObject({ status: 404 });
  });

  it('creates a new row each time, so a later note never replaces an earlier one', async () => {
    prisma.leadNote.create.mockResolvedValue({ id: 'n' });
    await addNote('l1', RM, '  first  ');
    await addNote('l1', RM, 'two months later');
    expect(prisma.leadNote.create).toHaveBeenCalledTimes(2);
    expect(prisma.leadNote.create.mock.calls[0][0].data).toEqual({ leadId: 'l1', authorId: 'u1', body: 'first' });
  });
});

describe('listNotes', () => {
  it('returns notes newest first', async () => {
    prisma.leadNote.findMany.mockResolvedValue([]);
    await listNotes('l1');
    expect(prisma.leadNote.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: 'desc' });
  });
});

describe('RETENTION access to notes (Comments)', () => {
  beforeEach(() => {
    prisma.leadNote.findMany.mockResolvedValue([]);
    prisma.leadNote.create.mockResolvedValue({ id: 'n' });
  });

  it("can read and add on a teammate's lead once its exclusive window has passed", async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead());
    expect(await listNotes('l1', ME)).toMatchObject({ data: { notes: [] } });
    expect(await addNote('l1', ME, 'uses Direct Express')).toMatchObject({ data: { note: { id: 'n' } } });
    expect(prisma.leadNote.create.mock.calls[0][0].data).toEqual({ leadId: 'l1', authorId: 'me', body: 'uses Direct Express' });
  });

  it('can read and add on their own freshly assigned lead', async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead({ retentionId: 'me', retentionAssignedAt: new Date() }));
    expect(await listNotes('l1', ME)).toHaveProperty('data');
    expect(await addNote('l1', ME, 'hi')).toHaveProperty('data');
  });

  it("403s inside a teammate's exclusive window", async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead({ retentionAssignedAt: new Date(Date.now() - HOUR) }));
    expect(await listNotes('l1', ME)).toMatchObject({ status: 403 });
    expect(await addNote('l1', ME, 'hi')).toMatchObject({ status: 403 });
    expect(prisma.leadNote.findMany).not.toHaveBeenCalled();
    expect(prisma.leadNote.create).not.toHaveBeenCalled();
  });

  it("403s on someone else's callback, even on their own lead", async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead({ retentionId: 'me', callbackById: 'mate' }));
    expect(await listNotes('l1', ME)).toMatchObject({ status: 403 });
    expect(await addNote('l1', ME, 'hi')).toMatchObject({ status: 403 });
  });

  it('403s on a non-RETENTION lead', async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead({ leadType: 'CPA', retentionId: 'me' }));
    expect(await listNotes('l1', ME)).toMatchObject({ status: 403 });
    expect(await addNote('l1', ME, 'hi')).toMatchObject({ status: 403 });
    expect(prisma.leadNote.create).not.toHaveBeenCalled();
  });

  it('leaves other roles unchanged on any lead', async () => {
    prisma.lead.findUnique.mockResolvedValue(retentionLead({ leadType: 'CPA', retentionAssignedAt: new Date() }));
    expect(await listNotes('l1', { id: 'a', role: 'ADMIN' })).toHaveProperty('data');
    expect(await addNote('l1', RM, 'hi')).toHaveProperty('data');
  });
});
