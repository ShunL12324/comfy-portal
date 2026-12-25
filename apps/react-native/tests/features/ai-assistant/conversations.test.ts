import {
  conversationTitle,
  filterConversations,
  groupConversations,
  listConversations,
} from '@/features/ai-assistant/conversations';
import type { ChatSessionData } from '@/features/ai-assistant/stores/chat-session-store';
import type { UIMessage } from 'ai';

const user = (text: string, id = text): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const assistant = (text: string): UIMessage => ({
  id: `a-${text}`,
  role: 'assistant',
  parts: [{ type: 'text', text }],
});
const session = (messages: UIMessage[], lastUpdated: number): ChatSessionData => ({ messages, lastUpdated });

describe('conversationTitle', () => {
  it('names a conversation by the first line of its first message', () => {
    expect(conversationTitle([user('\n  Rent a 4090   for Flux Dev\nand keep it cheap'), assistant('Sure')])).toBe(
      'Rent a 4090 for Flux Dev',
    );
  });

  it('skips assistant messages and empty text', () => {
    expect(conversationTitle([assistant('Hello'), user('   '), user('Second ask')])).toBe('Second ask');
    expect(conversationTitle([assistant('Hello')])).toBeUndefined();
  });

  it('shortens a long first line with an ellipsis', () => {
    const title = conversationTitle([user('x'.repeat(300))])!;
    expect(title).toHaveLength(120);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('listConversations', () => {
  it('lists saved agent sessions newest first, leaving out other scopes and empty sessions', () => {
    const list = listConversations({
      'agent:main': session([user('Old one')], 100),
      'agent:b': session([user('Newer one')], 300),
      'agent:empty': session([], 500),
      'server-1:workflow-1': session([user('Workflow chat')], 900),
    });
    expect(list).toEqual([
      { id: 'b', title: 'Newer one', updatedAt: 300 },
      { id: 'main', title: 'Old one', updatedAt: 100 },
    ]);
  });

  it('falls back to a placeholder when no message has text', () => {
    expect(listConversations({ 'agent:x': session([assistant('Only me')], 1) })[0].title).toBe('Untitled conversation');
  });
});

describe('filterConversations', () => {
  const list = [
    { id: 'a', title: 'Rent a 4090', updatedAt: 2 },
    { id: 'b', title: 'Destroy idle rentals', updatedAt: 1 },
  ];
  it('matches titles case-insensitively and keeps everything for an empty query', () => {
    expect(filterConversations(list, ' RENT ').map((item) => item.id)).toEqual(['a', 'b']);
    expect(filterConversations(list, 'idle').map((item) => item.id)).toEqual(['b']);
    expect(filterConversations(list, '')).toBe(list);
  });
});

describe('groupConversations', () => {
  it('groups by local calendar day and leaves out empty groups', () => {
    const now = new Date(2026, 9, 15, 10, 0).getTime();
    const at = (day: number, hour = 12) => new Date(2026, 9, day, hour).getTime();
    const groups = groupConversations(
      [
        { id: 'today', title: 'a', updatedAt: at(15, 0) },
        { id: 'yesterday', title: 'b', updatedAt: at(14, 23) },
        { id: 'week', title: 'c', updatedAt: at(9) },
        { id: 'earlier', title: 'd', updatedAt: at(7) },
      ],
      now,
    );
    expect(groups.map((group) => [group.label, group.conversations.map((item) => item.id)])).toEqual([
      ['Today', ['today']],
      ['Yesterday', ['yesterday']],
      ['Previous 7 days', ['week']],
      ['Earlier', ['earlier']],
    ]);
  });
});
