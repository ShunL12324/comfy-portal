import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAssetWorkflow, useMediaStore } from '@/features/gallery/stores/media-store';
import {
  WORKFLOW_SNAPSHOT_PREFIX,
  resetWorkflowSnapshotsForTest,
} from '@/features/gallery/services/workflow-snapshots';
import { beginMediaSaveBatch, deleteGeneratedMedia, saveGeneratedMedia } from '@/services/image-storage.web';

jest.mock('@/features/workflow/stores/workflow-store', () => ({ useWorkflowStore: {} }));
jest.mock('@/services/media-provenance', () => ({ resolveProvenance: () => ({}) }));
let mockUuid = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => `uuid-${++mockUuid}` }));

const workflow = { '3': { class_type: 'KSampler', inputs: { seed: 7 } } } as any;
const options = (n: number) => ({
  serverId: 'server',
  workflowId: 'workflow',
  mediaUrl: `https://server/view?filename=out${n}.png&type=output`,
  workflow,
  promptId: 'prompt',
  sourceId: JSON.stringify([`out${n}.png`, '', 'output']),
});
const indexWrites = () => (AsyncStorage.setItem as jest.Mock).mock.calls.filter(([key]) => key === 'cp-media-v2');
const snapshots = async () =>
  (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(WORKFLOW_SNAPSHOT_PREFIX));

beforeEach(async () => {
  await useMediaStore.persist.rehydrate();
  useMediaStore.setState({ assets: [] });
  await AsyncStorage.clear();
  resetWorkflowSnapshotsForTest();
  (AsyncStorage.setItem as jest.Mock).mockClear();
});

test('web saves a job with one index write and one shared snapshot', async () => {
  const batch = beginMediaSaveBatch();
  for (let n = 0; n < 3; n++) await batch.save(options(n));
  expect(indexWrites()).toHaveLength(0);
  await batch.commit();
  expect(indexWrites()).toHaveLength(1);
  expect(await snapshots()).toHaveLength(1);
  const assets = useMediaStore.getState().assets;
  expect(assets).toHaveLength(3);
  for (const asset of assets) {
    expect(asset.metadata.workflow).toBeUndefined();
    expect(await getAssetWorkflow(asset)).toEqual(workflow);
  }
});

test('web de-duplicates by promptId and sourceId, and deletes drop unused snapshots', async () => {
  const outputNode = { id: '8', title: 'Final frame' };
  const first = await saveGeneratedMedia({ ...options(0), outputNode });
  const again = await saveGeneratedMedia(options(0));
  expect(again.path).toBe(first.path);
  expect(again.metadata.outputNode).toEqual(outputNode);
  expect(useMediaStore.getState().assets).toHaveLength(1);
  await deleteGeneratedMedia([first.path]);
  expect(useMediaStore.getState().assets).toEqual([]);
  expect(await snapshots()).toEqual([]);
});

test('web indexes matching prompt IDs and filenames separately after an address edit', async () => {
  const first = await saveGeneratedMedia(options(0));
  const next = { ...options(0), destination: 'other', mediaUrl: 'https://other/view?filename=out0.png&type=output' };
  const second = await saveGeneratedMedia(next);
  expect(second.path).toBe(next.mediaUrl);
  expect((await saveGeneratedMedia(options(0))).path).toBe(first.path);
  expect((await saveGeneratedMedia(next)).path).toBe(second.path);
  expect(useMediaStore.getState().assets).toHaveLength(2);
});

test('same URL, distinct records: exact removal and stale retries never affect the other run or its snapshot', async () => {
  const uri = options(0).mediaUrl;
  await saveGeneratedMedia(options(0));
  const older = useMediaStore.getState().assets[0];
  const otherGraph = { '3': { class_type: 'KSampler', inputs: { seed: 22 } } } as any;
  await saveGeneratedMedia({ ...options(0), destination: 'second', workflow: otherGraph });
  const newer = useMediaStore.getState().assets.find((item) => item.id !== older.id)!;
  expect(newer.path).toBe(uri);
  expect(await snapshots()).toHaveLength(2);
  await expect(deleteGeneratedMedia([uri])).rejects.toMatchObject({ failed: [uri] });
  await deleteGeneratedMedia([uri], ['not-present']);
  expect(useMediaStore.getState().assets).toHaveLength(2);
  await deleteGeneratedMedia([uri], [older.id]);
  await deleteGeneratedMedia([uri], [older.id]);
  expect(useMediaStore.getState().assets).toEqual([newer]);
  expect(await getAssetWorkflow(newer)).toEqual(otherGraph);
  expect(await snapshots()).toHaveLength(1);
  await useMediaStore.persist.rehydrate();
  expect(useMediaStore.getState().assets).toEqual([newer]);
  await deleteGeneratedMedia([uri], [newer.id]);
  expect(await snapshots()).toHaveLength(0);
});

test('pairs a batch by position, never by independent sets of addresses and ids', async () => {
  await saveGeneratedMedia(options(0));
  await saveGeneratedMedia(options(1));
  const [first, second] = useMediaStore.getState().assets;
  await deleteGeneratedMedia([first.path, second.path], [second.id, first.id]);
  expect(useMediaStore.getState().assets).toEqual([first, second]);
  await deleteGeneratedMedia([first.path, second.path], [first.id, second.id]);
  expect(useMediaStore.getState().assets).toHaveLength(0);
});

test('a record without an id can use its unique path, but a stale retry cannot delete a new id at that path', async () => {
  await saveGeneratedMedia(options(0));
  const [current] = useMediaStore.getState().assets;
  const legacy = { ...current, id: '' };
  const uri = legacy.path;
  useMediaStore.setState({ assets: [legacy, current] });
  await expect(deleteGeneratedMedia([uri], [uri])).rejects.toMatchObject({ failed: [uri] });
  expect(useMediaStore.getState().assets).toEqual([legacy, current]);
  useMediaStore.setState({ assets: [legacy] });
  await deleteGeneratedMedia([uri], [uri]);
  expect(useMediaStore.getState().assets).toEqual([]);
  await saveGeneratedMedia(options(0));
  const [replacement] = useMediaStore.getState().assets;
  await deleteGeneratedMedia([uri], [uri]);
  expect(useMediaStore.getState().assets).toEqual([replacement]);
});
