import { Prisma, type InterviewCandidate, type Role } from '@prisma/client';
import prisma from '../lib/prisma';
import type { ServiceResult } from '../lib/service-result';
import {
  HR_KEYS,
  INTAKE_KEYS,
  checkHrRules,
  missingIntake,
  parseCandidateInput,
  stageOf,
  type CandidateFields,
  type CandidateStage,
} from '../lib/interview-input';
import { notifyRoles } from './notification.service';

/** Roles that work the HR side of the sheet: every field, any stage. */
const HR_SIDE: readonly Role[] = ['HR', 'ADMIN', 'MANAGER'];
const isHrSide = (role: Role) => HR_SIDE.includes(role);

interface Actor {
  id: string;
  role: Role;
}

type IntakeView = Pick<
  InterviewCandidate,
  'id' | 'srNo' | 'name' | 'phone' | 'cnic' | 'designation' | 'experience' | 'reference' | 'submissionDate' | 'submittedBy' | 'createdAt'
> & { stage: CandidateStage };

/**
 * The Receptionist sees what they entered plus where the candidate stands — never HR's
 * feedback, dates or the candidate's bank details. HR, Admin and Manager see the whole row.
 */
function toView(row: InterviewCandidate, role: Role): IntakeView | (InterviewCandidate & { stage: CandidateStage }) {
  const stage = stageOf(row);
  if (isHrSide(role)) return { ...row, stage };
  const { id, srNo, name, phone, cnic, designation, experience, reference, submissionDate, submittedBy, createdAt } = row;
  return { id, srNo, name, phone, cnic, designation, experience, reference, submissionDate, submittedBy, createdAt, stage };
}

const srTaken = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** `mine` = only the forms this person submitted (the Interview History page). */
export async function listCandidates(actor: Actor, mine = false) {
  const rows = await prisma.interviewCandidate.findMany({ where: mine ? { submittedById: actor.id } : {}, orderBy: { srNo: 'desc' } });
  return { candidates: rows.map((r) => toView(r, actor.role)) };
}

export async function nextSrNo(): Promise<number> {
  const top = await prisma.interviewCandidate.aggregate({ _max: { srNo: true } });
  return (top._max.srNo ?? 0) + 1;
}

/** Receptionist submits a candidate to HR. Every intake field is required (Reference excepted). */
export async function createCandidate(body: Record<string, unknown>, actor: Actor): Promise<ServiceResult<{ candidate: unknown }>> {
  const parsed = parseCandidateInput(body, INTAKE_KEYS);
  if ('error' in parsed) return { error: parsed.error, status: 400 };
  const missing = missingIntake(parsed.data);
  if (missing) return { error: missing, status: 400 };

  const me = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true } });
  const d = parsed.data as CandidateFields;
  try {
    const row = await prisma.interviewCandidate.create({
      data: {
        srNo: d.srNo,
        name: d.name,
        phone: d.phone,
        cnic: d.cnic,
        designation: d.designation,
        experience: d.experience,
        reference: d.reference ?? null,
        submissionDate: d.submissionDate,
        submittedById: actor.id,
        submittedBy: me?.name ?? 'Unknown',
      },
    });
    void notifyRoles(
      ['HR'],
      { kind: 'info', title: 'New interview candidate', message: `${row.name} — ${row.designation}`, page: 'INTERVIEWS', leadId: row.id },
      actor.id
    );
    return { data: { candidate: toView(row, actor.role) } };
  } catch (err) {
    if (srTaken(err)) return { error: `SR# ${d.srNo} is already used`, status: 409 };
    throw err;
  }
}

/**
 * Receptionist: intake fields only, and only until HR has recorded the interview — after
 * that the row is HR's. HR / Admin / Manager: any field, any stage, with the HR rules
 * checked on the result.
 */
export async function updateCandidate(id: string, body: Record<string, unknown>, actor: Actor): Promise<ServiceResult<{ candidate: unknown }>> {
  const existing = await prisma.interviewCandidate.findUnique({ where: { id } });
  if (!existing) return { error: 'Candidate not found', status: 404 };

  const hrSide = isHrSide(actor.role);
  if (!hrSide && stageOf(existing) !== 'SUBMITTED') return { error: 'HR has already interviewed this candidate', status: 403 };

  const parsed = parseCandidateInput(body, hrSide ? [...INTAKE_KEYS, ...HR_KEYS] : INTAKE_KEYS);
  if ('error' in parsed) return { error: parsed.error, status: 400 };

  const merged: CandidateFields = { ...existing, ...parsed.data };
  const problem = missingIntake(merged) ?? checkHrRules(merged);
  if (problem) return { error: problem, status: 400 };

  try {
    const row = await prisma.interviewCandidate.update({ where: { id }, data: parsed.data });
    return { data: { candidate: toView(row, actor.role) } };
  } catch (err) {
    if (srTaken(err)) return { error: `SR# ${merged.srNo} is already used`, status: 409 };
    throw err;
  }
}

/** For an entry made by mistake. The Receptionist can only remove one HR hasn't touched yet. */
export async function deleteCandidate(id: string, actor: Actor): Promise<ServiceResult<{ id: string }>> {
  const existing = await prisma.interviewCandidate.findUnique({ where: { id } });
  if (!existing) return { error: 'Candidate not found', status: 404 };
  if (!isHrSide(actor.role) && stageOf(existing) !== 'SUBMITTED') return { error: 'HR has already interviewed this candidate', status: 403 };
  await prisma.interviewCandidate.delete({ where: { id } });
  return { data: { id } };
}
