import { resolveProvenance } from '@/services/media-provenance';

const mockServer = {
  id: 's',
  name: 'Studio',
  host: 'studio.local',
  port: 8188,
  token: 'private',
  tokenSlot: 'privateSlot',
};
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: [mockServer] }) },
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: {
    getState: () => ({
      bindings: [
        { serverId: 'other', id: 'w', assetId: 'otherFile' },
        { serverId: 's', id: 'w', assetId: 'first' },
      ],
      assets: [
        { id: 'first', name: 'Cabin' },
        { id: 'otherFile', name: 'Harbour' },
      ],
    }),
  },
}));

test('captures the visible connection and workflow, never another binding or a credential', () => {
  expect(resolveProvenance('s', 'w')).toEqual({
    serverId: 's',
    serverName: 'Studio',
    serverAddress: 'studio.local:8188',
    workflowBindingId: 'w',
    workflowAssetId: 'first',
    workflowName: 'Cabin',
  });
});
test.each(['user:password@example.org/path', 'bad?token=private', 'https://example.org', '../../x'])(
  'never retains a malformed host %s',
  (host) => {
    const old = mockServer.host;
    mockServer.host = host;
    try {
      expect(resolveProvenance('s', 'w')).not.toHaveProperty('serverAddress');
    } finally {
      mockServer.host = old;
    }
  },
);
