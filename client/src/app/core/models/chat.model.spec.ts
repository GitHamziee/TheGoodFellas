import { ChatMessage, ChatReceipt, mentionQuery, mentionSegments, tickStatus } from './chat.model';

const message = { createdAt: '2026-01-01T10:00:00Z', sender: { id: 'me' } } as ChatMessage;
const before = '2026-01-01T09:00:00Z';
const after = '2026-01-01T11:00:00Z';

const member = (userId: string, lastReadAt: string | null, lastDeliveredAt: string | null) =>
  ({ userId, lastReadAt, lastDeliveredAt }) as ChatReceipt;

describe('tickStatus', () => {
  it('is sent while nobody has received it', () => {
    expect(tickStatus(message, [member('a', before, before), member('b', null, null)])).toBe('sent');
  });

  it('is delivered once anyone has it, even if others have not', () => {
    expect(tickStatus(message, [member('a', after, null), member('b', before, before)])).toBe('delivered');
  });

  it('is delivered once everyone has it but not everyone has read it', () => {
    expect(tickStatus(message, [member('a', after, null), member('b', before, after)])).toBe('delivered');
  });

  it('is read once every other member has read it, ignoring the sender', () => {
    expect(tickStatus(message, [member('me', null, null), member('a', after, null)])).toBe('read');
  });

  it('is sent when there is nobody else', () => {
    expect(tickStatus(message, [member('me', after, after)])).toBe('sent');
  });
});

describe('mentions', () => {
  it('highlights the longest matching name only', () => {
    expect(mentionSegments('hi @ali khan!', ['Ali', 'Ali Khan']).map((s) => s.mention)).toEqual([null, 'ali khan', null]);
  });

  it('reads the query being typed before the caret', () => {
    expect(mentionQuery('hi @al', 6)).toEqual({ start: 3, query: 'al' });
    expect(mentionQuery('mail x@al', 9)).toBeNull();
  });
});
