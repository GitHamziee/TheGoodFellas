import type { ChatRoom } from "@prisma/client";
import prisma from "./prisma";
import { groupIdOf, isGroupRoom, rolesWithRoom, type RoomKey } from "./chat-rooms";

const PERSON = { id: true, name: true, role: true } as const;

/** Everyone who can currently open a room: group rows, or the role rule adjusted by overrides. */
export async function roomRoster(room: RoomKey) {
  if (isGroupRoom(room)) {
    return prisma.user.findMany({
      where: { chatGroupMemberships: { some: { groupId: groupIdOf(room) } } },
      select: PERSON,
      orderBy: { name: "asc" },
    });
  }
  const overrides = await prisma.chatRoomOverride.findMany({ where: { room } });
  const denied = overrides.filter((o) => !o.allowed).map((o) => o.userId);
  const added = overrides.filter((o) => o.allowed).map((o) => o.userId);
  return prisma.user.findMany({
    where: {
      OR: [{ role: { in: rolesWithRoom(room as ChatRoom) }, id: { notIn: denied } }, { id: { in: added } }],
    },
    select: PERSON,
    orderBy: { name: "asc" },
  });
}
