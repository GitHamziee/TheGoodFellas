import { Role } from './user.model';

/** A built-in channel name, or `g_<id>` for an admin-created group. */
export type ChatRoomKey = string;

export interface ChatSender {
  id: string;
  name: string;
  role: Role;
}

export interface ChatAttachment {
  name: string;
  /** MIME type — drives whether the bubble shows an inline image preview or a file chip. */
  type: string | null;
  size: number | null;
  /** Relative API path — always fetched through HttpClient (so the auth header attaches),
   * never used directly as an <img>/<a> src. */
  url: string;
}

export interface ChatMessage {
  id: string;
  room: ChatRoomKey;
  /** Empty string when `deleted`, or when the message is a bare file upload with no caption. */
  body: string;
  deleted: boolean;
  edited: boolean;
  createdAt: string;
  sender: ChatSender;
  /** Null when `deleted` too — the server drops the file the same way it drops the body text. */
  attachment: ChatAttachment | null;
}

export interface ChatRoomSummary {
  room: ChatRoomKey;
  label: string;
  /** Explicit roster for custom groups; null for the built-in role-derived channels. */
  members: ChatSender[] | null;
  unread: number;
  lastMessage: ChatMessage | null;
}

/** How far one room member has got. */
export interface ChatReceipt {
  userId: string;
  name: string;
  role: Role;
  lastReadAt: string | null;
  lastDeliveredAt: string | null;
}

export type TickStatus = 'sent' | 'delivered' | 'read';

const reached = (cursor: string | null, message: ChatMessage) =>
  cursor !== null && Date.parse(cursor) >= Date.parse(message.createdAt);

/** Splits everyone but the sender by how far this message has got with them. */
export function receiptsFor(message: ChatMessage, receipts: ChatReceipt[]) {
  const others = receipts.filter((r) => r.userId !== message.sender.id);
  const read = others.filter((r) => reached(r.lastReadAt, message));
  const delivered = others.filter((r) => !read.includes(r) && reached(r.lastDeliveredAt, message));
  const pending = others.filter((r) => !read.includes(r) && !delivered.includes(r));
  return { read, delivered, pending };
}

/** Two ticks once anyone else has the message; blue only once *every* other member has read it. */
export function tickStatus(message: ChatMessage, receipts: ChatReceipt[]): TickStatus {
  const { read, delivered, pending } = receiptsFor(message, receipts);
  if (read.length + delivered.length === 0) return 'sent';
  return delivered.length + pending.length > 0 ? 'delivered' : 'read';
}

export interface MentionSegment {
  text: string;
  /** Set when this segment is an @mention — the mentioned member's name. */
  mention: string | null;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Splits a body around "@Name" for members of the room — mirrors server/src/lib/mentions.ts. */
export function mentionSegments(body: string, names: string[]): MentionSegment[] {
  if (!body.includes('@') || names.length === 0) return [{ text: body, mention: null }];

  // Longest first, so "@Ali Khan" wins over "@Ali".
  const alternatives = [...names].sort((a, b) => b.length - a.length).map(escapeRegex).join('|');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])@(${alternatives})(?![\\p{L}\\p{N}])`, 'giu');

  const segments: MentionSegment[] = [];
  let end = 0;
  for (const match of body.matchAll(pattern)) {
    if (match.index > end) segments.push({ text: body.slice(end, match.index), mention: null });
    segments.push({ text: match[0], mention: match[1] });
    end = match.index + match[0].length;
  }
  if (end < body.length) segments.push({ text: body.slice(end), mention: null });
  return segments;
}

/** The "@…" being typed right before the caret, or null if there isn't one. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf('@');
  if (start === -1 || (start > 0 && !/\s/.test(before[start - 1]))) return null;
  const query = before.slice(start + 1);
  return query.includes('\n') || query.length > 40 ? null : { start, query };
}

export interface TypingUser {
  userId: string;
  name: string;
}

// Display names only — mirrors server/src/lib/chat-rooms.ts's ROOM_LABEL. The ChatRoomKey
// values themselves stay TEAM_LEADS/RETENTION; only what's shown to the user changed.
export const CHAT_ROOM_LABEL: Record<string, string> = {
  CLOSERS: 'Closers',
  JUNIOR_CLOSERS: 'Junior Closers',
  TEAM_LEADS: 'Management',
  RETENTION: 'Retention Department',
  QA_RETENTION_STAFF: 'QA Retention',
  QA_RETENTION_MANAGERS: 'QA Retention',
  QA_RETENTION_ADMINS: 'QA Retention',
  RETENTION_MANAGEMENT: 'Retention Management',
};

/** Roles an admin cannot add to a custom group — mirrors GROUP_EXCLUDED_ROLES on the server. */
export interface GroupCandidate {
  id: string;
  name: string;
  role: Role;
}
