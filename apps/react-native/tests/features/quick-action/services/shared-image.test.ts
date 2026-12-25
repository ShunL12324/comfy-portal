import {
  consumeSharedImage,
  stageChosenImage,
  deliveryCurrent,
  finishDelivery,
  stageSharedImage,
  wasSharedImageConsumed,
} from '@/features/quick-action/services/shared-image';

const target = { id: 'action', createdAt: 1, name: 'Input', serverId: 'A', workflowId: 'workflow', targetNodeId: '10' };
const server = { id: 'A', host: 'localhost', port: 8188, token: 'demo', useSSL: 'Auto' };
const node = { id: '10', class_type: 'LoadImage', inputs: { image: 'old.png' } };
const record = { id: 'workflow', serverId: 'A', data: { '10': node } };
let mockServer = server;
let mockRecord = record;
let mockActions = [target];
let mockId = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'id-' + ++mockId }));
jest.mock('@/features/quick-action/stores/quick-action-store', () => ({
  useQuickActionStore: { getState: () => ({ actions: mockActions }) },
}));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: [mockServer] }) },
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: { getState: () => ({ workflow: [mockRecord] }) },
}));

const uri = 'file:///shared/photo%20A.png';
beforeEach(() => {
  mockServer = server;
  mockRecord = record;
  mockActions = [target];
});

test('each actual share can upload the same file once, even after remount', () => {
  const uploads: string[] = [];
  const mount = (sharedImageId: string) => {
    const value = consumeSharedImage({ ...target, sharedImageId });
    if (value) uploads.push(value);
  };
  for (let i = 0; i < 2; i++) {
    const id = stageSharedImage(target, uri);
    expect(wasSharedImageConsumed(id)).toBe(false);
    mount(id);
    mount(id);
    expect(wasSharedImageConsumed(id)).toBe(true);
  }
  expect(uploads).toEqual([uri, uri]);
});

test('a stale ID or arbitrary URI cannot consume the latest delivery', () => {
  const stale = stageSharedImage(target, 'file:///stale.png');
  const latest = stageSharedImage(target, uri);
  expect(consumeSharedImage({ ...target, sharedImageId: stale })).toBeUndefined();
  expect(consumeSharedImage({ ...target, sharedImageId: uri })).toBeUndefined();
  expect(consumeSharedImage({ ...target, sharedImageId: latest })).toBe(uri);
});

test.each(['serverId', 'workflowId', 'targetNodeId'])('an incorrect %s invalidates the handoff', (field) => {
  const sharedImageId = stageSharedImage(target, uri);
  expect(consumeSharedImage({ ...target, sharedImageId, [field]: 'other' })).toBeUndefined();
  expect(wasSharedImageConsumed(sharedImageId)).toBe(false);
  expect(consumeSharedImage({ ...target, sharedImageId })).toBeUndefined();
});

test.each(['shortcut', 'server', 'token', 'binding', 'node'])(
  'a changed %s prevents delivery before upload',
  (change) => {
    const sharedImageId = stageSharedImage(target, uri);
    if (change === 'shortcut') mockActions = [];
    if (change === 'server') mockServer = { ...server, host: 'other' };
    if (change === 'token') mockServer = { ...server, token: 'replacement' };
    if (change === 'binding') mockRecord = { ...record, serverId: 'B' };
    if (change === 'node') mockRecord = { ...record, data: { '10': { ...node, inputs: { image: 'picked.png' } } } };
    expect(consumeSharedImage({ ...target, sharedImageId })).toBeUndefined();
    expect(wasSharedImageConsumed(sharedImageId)).toBe(false);
  },
);

test('unrelated record and observation updates keep the current input eligible', () => {
  const sharedImageId = stageSharedImage(target, uri);
  mockServer = { ...server };
  mockRecord = { ...record, data: { ...record.data } };
  expect(consumeSharedImage({ ...target, sharedImageId })).toBe(uri);
});

test('a manual choice is independent of Quick action and cannot follow a deleted source or superseded delivery', () => {
  mockActions = [];
  let owned = true;
  const id = stageChosenImage(target, uri, () => owned);
  expect(consumeSharedImage({ ...target, sharedImageId: id })).toBe(uri);
  expect(deliveryCurrent(id)).toBe(true);
  owned = false;
  expect(deliveryCurrent(id)).toBe(false);
  const next = stageChosenImage(target, uri, () => true);
  expect(consumeSharedImage({ ...target, sharedImageId: next })).toBe(uri);
  finishDelivery(id);
  expect(deliveryCurrent(next)).toBe(true);
  mockRecord = { ...record, data: { '10': { ...node } } };
  expect(deliveryCurrent(next)).toBe(false);
  finishDelivery(next);
  expect(wasSharedImageConsumed(next)).toBe(true);
  expect(deliveryCurrent(next)).toBe(false);
});

test('a shortcut saved before a server address change cannot deliver to the new address', () => {
  mockServer = { ...server, ...{ tokenSlot: 'changed' } };
  const sharedImageId = stageSharedImage(target, uri);
  expect(consumeSharedImage({ ...target, sharedImageId })).toBeUndefined();
  const updated = { ...target, tokenSlot: 'changed' };
  mockActions = [updated];
  const next = stageSharedImage(updated, uri);
  expect(consumeSharedImage({ ...updated, sharedImageId: next })).toBe(uri);
  mockServer = { ...mockServer, ...{ tokenSlot: 'changed-again' } };
  expect(deliveryCurrent(next)).toBe(false);
});
