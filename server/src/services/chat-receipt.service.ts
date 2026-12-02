import prisma from "../lib/prisma";
import { canAccessRoom, type RoomKey } from "../lib/chat-rooms";
import { roomRoster } from "../lib/chat-roster";
import type { ServiceResult } from "../lib/service-result";
import type { Requester } from "./chat.service";

/** Where each member of a room has got to. The client turns these cursors into ticks. */
export async function listReceipts(room: RoomKey, requester: Requester) {
  if (!(await canAccessRoom(requester, room))) {
    return { error: "You do not have access to this channel", status: 403 };
  }
  const members = await roomRoster(room);
  const cursors = await prisma.chatRead.findMany({
    where: { room, userId: { in: members.map((m) => m.id) } },
  });
  const byUser = new Map(cursors.map((c) => [c.userId, c]));

  const receipts = members.map((m) => {
    const cursor = byUser.get(m.id);
    return {
      userId: m.id,
      name: m.name,
      role: m.role,
      // The epoch marks a delivery-only row: never read.
      lastReadAt: cursor && cursor.lastReadAt.getTime() > 0 ? cursor.lastReadAt : null,
      lastDeliveredAt: cursor?.lastDeliveredAt ?? null,
    };
  });
  return { data: { receipts } } satisfies ServiceResult<{ receipts: unknown[] }>;
}

/**
 * Records that these people's apps are reachable for a room. Callers pass ids taken from live
 * sockets already joined to the room, so membership has been checked.
 */
export async function markDelivered(room: RoomKey, userIds: string[], at: Date) {
  if (userIds.length === 0) return;
  await prisma.chatRead.createMany({
    data: userIds.map((userId) => ({ userId, room, lastReadAt: new Date(0) })),
    skipDuplicates: true,
  });
  await prisma.chatRead.updateMany({ where: { room, userId: { in: userIds } }, data: { lastDeliveredAt: at } });
}
