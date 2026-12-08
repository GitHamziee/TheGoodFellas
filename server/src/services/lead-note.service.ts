import prisma from '../lib/prisma';
import type { ServiceResult } from '../lib/service-result';
import { isHiddenFromRetentionTeammate } from '../lib/retention-access';

const MAX_NOTE_LENGTH = 2000;

const NOTE_SELECT = {
  id: true,
  leadId: true,
  body: true,
  createdAt: true,
  editedAt: true,
  author: { select: { id: true, name: true } },
} as const;

type Actor = { id: string; role: string };

/**
 * A Retention person may read and add notes ("Comments") on any Retention lead they can see in
 * the shared team queue — the same rule as the list: not inside a teammate's exclusive window,
 * not someone else's Callback. Other roles are gated by the route alone.
 */
async function checkLeadAccess(leadId: string, actor?: Actor): Promise<ServiceResult<null>> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, leadType: true, retentionId: true, retentionAssignedAt: true, callbackById: true, status: true },
  });
  if (!lead) return { error: 'Lead not found', status: 404 };
  if (actor?.role === 'RETENTION' && (lead.leadType !== 'RETENTION' || isHiddenFromRetentionTeammate(lead, actor.id))) {
    return { error: 'Not available to you', status: 403 };
  }
  return { data: null };
}

/** Newest first — the latest follow-up is the one the Retention Manager wants to see. */
export async function listNotes(
  leadId: string,
  viewer?: Actor
): Promise<ServiceResult<{ notes: unknown[] }>> {
  const access = await checkLeadAccess(leadId, viewer);
  if ('error' in access) return access;

  const notes = await prisma.leadNote.findMany({
    where: { leadId },
    select: NOTE_SELECT,
    orderBy: { createdAt: 'desc' },
  });
  return { data: { notes } };
}

function parseBody(body: unknown): ServiceResult<string> {
  if (typeof body !== 'string' || !body.trim()) return { error: 'Note cannot be empty', status: 400 };
  const text = body.trim();
  if (text.length > MAX_NOTE_LENGTH) {
    return { error: `Note must be ${MAX_NOTE_LENGTH} characters or fewer`, status: 400 };
  }
  return { data: text };
}

/** Always creates a new row — a second note months later never touches the first. */
export async function addNote(
  leadId: string,
  author: Actor,
  body: unknown
): Promise<ServiceResult<{ note: unknown }>> {
  const parsed = parseBody(body);
  if ('error' in parsed) return parsed;
  const text = parsed.data;

  const access = await checkLeadAccess(leadId, author);
  if ('error' in access) return access;

  const note = await prisma.leadNote.create({
    data: { leadId, authorId: author.id, body: text },
    select: NOTE_SELECT,
  });
  return { data: { note } };
}

/** Only the author may change a note's text, and only while they can still see the lead.
 * There is no delete; the note keeps its original createdAt and gets editedAt. */
export async function editNote(
  leadId: string,
  noteId: string,
  actor: Actor,
  body: unknown
): Promise<ServiceResult<{ note: unknown }>> {
  const parsed = parseBody(body);
  if ('error' in parsed) return parsed;

  const access = await checkLeadAccess(leadId, actor);
  if ('error' in access) return access;

  const existing = await prisma.leadNote.findUnique({ where: { id: noteId }, select: { leadId: true, authorId: true } });
  if (!existing || existing.leadId !== leadId) return { error: 'Note not found', status: 404 };
  if (existing.authorId !== actor.id) return { error: 'You can only edit your own comments', status: 403 };

  const note = await prisma.leadNote.update({
    where: { id: noteId },
    data: { body: parsed.data, editedAt: new Date() },
    select: NOTE_SELECT,
  });
  return { data: { note } };
}
