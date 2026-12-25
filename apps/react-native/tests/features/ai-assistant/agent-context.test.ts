import {
  agentContextInstructions,
  contextConversationId,
  conversationIdeas,
  conversationTarget,
} from '@/features/ai-assistant/agent-context';

it('restores scoped objects by ID without mixing server, environment or original chats', () => {
  const server = contextConversationId({ serverId: 'a:1' })!;
  const environment = contextConversationId({ environmentId: 'a:1' })!;
  expect(conversationTarget(server)).toEqual({ kind: 'server', id: 'a:1' });
  expect(conversationTarget(environment)).toEqual({ kind: 'environment', id: 'a:1' });
  expect(conversationTarget('main')).toBeUndefined();
  expect(conversationTarget('827bf43d-55f7-42ce-98a2-7d65cda48164')).toBeUndefined();
  expect(contextConversationId({ serverId: ['fake'] })).toBeUndefined();
  expect(agentContextInstructions('main', [], [])).toBe('');
});

it('does not disclose tokens, hosts, names or unknown route data in instructions', () => {
  const servers = [{ id: 's1', name: 'private name', token: 'private value', host: 'private url' }];
  const instructions = agentContextInstructions('server:s1', servers, []);
  expect(instructions).toContain('"id":"s1"');
  expect(instructions).not.toContain('private');
  const gone = agentContextInstructions('environment:untrusted', servers, []);
  expect(gone).toContain('no longer available');
  expect(gone).not.toContain('untrusted');
});

it('opens creation guidance from an empty environment list without targeting a machine', () => {
  const conversationId = contextConversationId({ task: 'create-environment' })!;
  expect(conversationIdeas(conversationTarget(conversationId))[0]).toBe('Create an environment');
  expect(agentContextInstructions(conversationId, [], [])).toContain('reusable environment');
});

it('binds a new server discussion to its exact local revision without posting the revision or retargeting its history', () => {
  const a = contextConversationId({ serverId: 'id:1' })!;
  const b = contextConversationId({ serverId: 'id:1' }, 'revision')!;
  const target = conversationTarget('thread:fresh:' + b);
  const revised = [{ id: 'id:1', tokenSlot: 'revision' }];
  expect(b).not.toBe(a);
  expect(target).toEqual({ kind: 'server', id: 'id:1', destination: 'revision' });
  expect(agentContextInstructions(a, revised, [])).toContain('no longer available');
  expect(agentContextInstructions(b, [{ id: 'id:1' }], [])).toContain('no longer available');
  const text = agentContextInstructions(b, revised, []);
  expect(text).toContain('id:1');
  expect(text).not.toContain('revision');
});
it('opens a guide discussion without a machine or request for credentials', () => {
  const id = contextConversationId({ task: 'connect' })!;
  expect(conversationIdeas(conversationTarget(id))).toContain('Connect a local computer');
  expect(agentContextInstructions(id, [], [])).toContain('Host field');
});
