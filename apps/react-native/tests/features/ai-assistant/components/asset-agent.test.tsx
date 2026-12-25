import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AssetSource } from '@/features/ai-assistant/components/asset-source';
import { contextConversationId, conversationTarget } from '@/features/ai-assistant/agent-context';
import { savedAsset, draftTarget } from '@/features/workflow/services/reuse-source';
import { createAssetAgent, readSavedSettings } from '@/features/ai-assistant/asset-context';
import { getAssetWorkflow, type MediaAsset } from '@/features/gallery/stores/media-store';
import type { Workflow } from '@/features/workflow/types';
import { MockLanguageModelV4 } from 'ai/test';
import { createLanguageModel } from '@/features/ai-assistant/model';

const mockPush = jest.fn();
const mockToast = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/features/generation/components/reuse-settings', () => ({ ReuseSettings: 'Parameters' }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => undefined }));
jest.mock('@/features/ai-assistant/model', () => ({ createLanguageModel: jest.fn() }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/constants/icons', () => ({ Film: 'Film', ImageIcon: 'ImageIcon', ArrowUpRight: 'ArrowUpRight' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/utils/toast', () => ({ showToast: { info: (...args: unknown[]) => mockToast(...args) } }));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (algorithm: string, text: string) =>
    jest.requireActual('node:crypto').createHash(algorithm).update(text).digest('hex'),
}));

let mockServer = { id: 's', host: 'private-address', token: 'private-auth', tokenSlot: 'private-slot', name: 'Studio' };
let mockBinding = { id: 'w', serverId: 's', assetId: 'binding' };
let mockAssets: MediaAsset[] = [];
jest.mock('@/features/gallery/stores/media-store', () => {
  const getState = () => ({ assets: mockAssets });
  return {
    useMediaStore: Object.assign((pick: (s: ReturnType<typeof getState>) => unknown) => pick(getState()), { getState }),
    getAssetWorkflow: jest.fn(),
  };
});
jest.mock('@/features/server/stores/server-store', () => {
  const getState = () => ({ servers: [mockServer] });
  return {
    useServersStore: Object.assign((pick: (s: ReturnType<typeof getState>) => unknown) => pick(getState()), {
      getState,
    }),
  };
});
jest.mock('@/features/workflow/stores/workflow-store', () => {
  const getState = () => ({ bindings: [mockBinding] });
  return {
    useWorkflowStore: Object.assign((pick: (s: ReturnType<typeof getState>) => unknown) => pick(getState()), {
      getState,
    }),
  };
});

function result(id: string, seed: number): MediaAsset {
  return {
    id,
    kind: 'image',
    path: 'file:///private-path',
    serverId: 's',
    workflowId: 'w',
    metadata: {
      timestamp: '2026-12-12',
      originalUrl: 'https://private-address',
      outputNode: { id: '8', title: 'Same title' },
      producedBy: { serverId: 's', workflowBindingId: 'w', workflowAssetId: 'binding', workflowName: 'Cabin' },
      destination: 'private-slot',
      workflow: {
        '8': {
          id: '8',
          class_type: 'Sampler',
          _meta: undefined,
          inputs: { seed, api_key: 'private-key', password: 'private-pass' },
        },
      },
    },
  };
}
let tree: ReactTestRenderer;
const mount = (id: string, onOpenDraft?: (id: string) => void) => {
  act(() => {
    tree = create(<AssetSource assetId={id} onOpenDraft={onOpenDraft} />);
  });
  return tree.root.findByProps({ testID: 'assistant-source' }).props;
};
beforeEach(() => {
  mockServer = { ...mockServer, tokenSlot: 'private-slot', token: 'private-auth' };
  mockBinding = { id: 'w', serverId: 's', assetId: 'binding' };
  mockAssets = [result('first', 1), result('second', 2)];
  jest.clearAllMocks();
  jest.mocked(getAssetWorkflow).mockImplementation(async (asset) => asset.metadata.workflow);
});
afterEach(() => {
  act(() => tree?.unmount());
});

test('the same name and URL keep separate conversations and saved graphs, including tool output', async () => {
  const id = contextConversationId({ assetId: 'second', serverId: 's' })!;
  expect(conversationTarget(id)).toEqual({ kind: 'asset', id: 'second' });
  expect(id).not.toEqual(contextConversationId({ assetId: 'first' }));
  const asset = savedAsset('second');
  const source = mount('second');
  expect(getAssetWorkflow).not.toHaveBeenCalled();
  const summary = await readSavedSettings(asset);
  const node = await readSavedSettings(asset, '8');
  expect(summary).toContain('Output node: #8');
  expect(JSON.parse(node).inputs).toEqual({ seed: 2 });
  expect(summary + node).not.toMatch(/private/);
  source.onPress();
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/workflow/[serverId]/run/[workflowId]',
    params: {
      serverId: 's',
      workflowId: 'w',
      reuseAssetId: 'second',
      ask: '1',
    },
  });
  expect(mockAssets.map((item) => item.metadata.workflow?.['8'].inputs.seed)).toEqual([1, 2]);
});
test('only the snapshot reader is advertised to the model, without a write or shell tool', () => {
  jest.mocked(createLanguageModel).mockReturnValue(new MockLanguageModelV4());
  const agent = createAssetAgent(
    { id: 'test', type: 'openai', modelName: 'sample', name: 'Test', temperature: 0 },
    { prepareStep: () => undefined },
    { scope: 'agent', id: 'asset:second' },
  );
  expect(Object.keys((agent as { tools: object }).tools)).toEqual(['read_workflow']);
});
test('Assistant, viewer and gallery name the same saved file even for a generic Save node', () => {
  const meta = mockAssets[1].metadata;
  meta.sourceId = JSON.stringify(['Blue hour.webp', 'output', 'folder']);
  meta.outputNode = { id: '8', title: 'Save' };
  expect(mount('second').accessibilityLabel).toBe('Blue hour, Cabin · Seed 2, Edit a copy');
});

test('an overlay hands off only the selected ID and a stale press is harmless after deletion', () => {
  const open = jest.fn();
  const source = mount('second', open);
  source.onPress();
  mockAssets.pop();
  source.onPress();
  expect(open.mock.calls).toEqual([['second']]);
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockToast).toHaveBeenCalledTimes(1);
  act(() => tree.update(<AssetSource assetId="second" onOpenDraft={open} />));
  expect(tree.root.findAllByProps({ testID: 'assistant-source' })).toHaveLength(0);
});
test.each(['address', 'token', 'workflow', 'server', 'binding', 'snapshot'])(
  'stale or missing %s cannot launch the draft',
  (change) => {
    const open = jest.fn();
    const source = mount('second', open);
    if (change === 'address') mockServer = { ...mockServer, tokenSlot: 'next' };
    if (change === 'token') mockServer = { ...mockServer, token: 'next' };
    if (change === 'workflow') mockBinding = { ...mockBinding, id: 'w2' };
    if (change === 'server') mockBinding = { ...mockBinding, serverId: 'other' };
    if (change === 'binding') mockBinding = { ...mockBinding, assetId: 'new' };
    if (change === 'snapshot') mockAssets[1].metadata.workflow = undefined;
    source.onPress();
    expect(open).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  },
);
test('a stale read cannot expose a deleted result, even if another item now has its ID', async () => {
  const original = mockAssets[1];
  let done!: (data: Workflow) => void;
  jest.mocked(getAssetWorkflow).mockReturnValueOnce(
    new Promise((resolve) => {
      done = resolve;
    }),
  );
  const reading = readSavedSettings(original, '8');
  mockAssets = [mockAssets[0], result('second', 3)];
  done(original.metadata.workflow!);
  expect(await reading).toMatch(/unavailable/);
  expect(draftTarget(original)).toBeUndefined();
});
test('unreadable snapshots and missing IDs never fall back to another graph or leak failure details', async () => {
  jest.mocked(getAssetWorkflow).mockRejectedValueOnce(new Error('private-address'));
  const reply = await readSavedSettings(mockAssets[0]);
  expect(reply).toMatch(/unavailable/);
  expect(reply).not.toContain('private');
  expect(await readSavedSettings(savedAsset('none'))).toMatch(/unavailable/);
  expect(await readSavedSettings(mockAssets[0], '__proto__')).toMatch(/not in/);
});

test('a result shows its own seed. Without a binding it can still show parameters but cannot edit', () => {
  mockBinding = { ...mockBinding, id: 'other' };
  const open = jest.fn();
  const source = mount('second', open);
  expect(source.accessibilityLabel).toContain('Seed 2');
  expect(source.accessibilityLabel).toContain('View parameters');
  act(() => source.onPress());
  const sheet = tree.root.findByType('Parameters' as any).props;
  expect(sheet.assetId).toBe('second');
  expect(sheet.onStartEditing).toBeUndefined();
  expect(open).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});
