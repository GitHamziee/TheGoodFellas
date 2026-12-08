import type { LeadStatus } from '@prisma/client';

// For the first RETENTION_EXCLUSIVE_HOURS after Admin hands a Retention lead to someone, only
// that person can see or work it — teammates were calling each other's freshly assigned
// customers. After the window it rejoins the shared queue.
export const RETENTION_EXCLUSIVE_HOURS = 4;

export function retentionWindowStart(): Date {
  return new Date(Date.now() - RETENTION_EXCLUSIVE_HOURS * 60 * 60 * 1000);
}

/** True when `requesterId` may not see the lead: someone else marked it as a Callback (only
 * they see it, even over the assignee), or it is still inside its assignee's exclusive window. */
export function isHiddenFromRetentionTeammate(
  lead: { retentionId: string | null; retentionAssignedAt: Date | null; callbackById: string | null; status?: LeadStatus },
  requesterId: string
): boolean {
  if (lead.callbackById) return lead.callbackById !== requesterId;
  // Declined / charged-back leads come back as RETURNED_TO_RETENTION and are shared with the
  // whole team straight away — the exclusive window only covers a freshly handed-out lead.
  if (lead.status === 'RETURNED_TO_RETENTION') return false;
  return (
    lead.retentionId !== requesterId &&
    lead.retentionAssignedAt !== null &&
    lead.retentionAssignedAt > retentionWindowStart()
  );
}
