import { currentActivity, describeBash } from '@/features/ai-assistant/turn-activity';
import type { UIMessage } from 'ai';

const bash = (input: object, state = 'input-available') =>
  ({ type: 'tool-bash', toolCallId: 'call-1', state, input }) as unknown as UIMessage['parts'][number];
const reply = (...parts: UIMessage['parts']): UIMessage => ({ id: 'a', role: 'assistant', parts });
const ask: UIMessage = { id: 'u', role: 'user', parts: [{ type: 'text', text: 'Rent a 4090' }] };

describe('describeBash', () => {
  it('prefers the short description, then the first line of the command', () => {
    const described = (input: object) => describeBash(bash(input) as never).summary;
    expect(described({ command: 'portal hardware', short_description: ' Searching offers ' })).toBe('Searching offers');
    expect(described({ command: 'portal server list\n| jq .' })).toBe('$ portal server list');
    expect(described({})).toBe('Running a command');
  });
});

describe('currentActivity', () => {
  it('is null when no turn is running', () => {
    expect(currentActivity({ messages: [ask], busy: false })).toBeNull();
  });

  it('says what the turn is doing: compacting, thinking, a command, or writing', () => {
    expect(currentActivity({ messages: [ask], busy: true, compacting: true })).toBe('Compacting context…');
    expect(currentActivity({ messages: [ask], busy: true })).toBe('Thinking…');
    expect(
      currentActivity({
        messages: [ask, reply({ type: 'text', text: 'Looking.' }, bash({ short_description: 'Searching offers' }))],
        busy: true,
      }),
    ).toBe('Searching offers');
    expect(
      currentActivity({
        messages: [
          ask,
          reply(bash({ short_description: 'Searching offers' }, 'output-available'), {
            type: 'text',
            text: 'Found 14.',
          }),
        ],
        busy: true,
      }),
    ).toBe('Writing…');
  });
});
