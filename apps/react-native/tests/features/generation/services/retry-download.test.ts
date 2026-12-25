import { retryDownload } from '@/features/generation/services/retry-download';
import { syncIndexedResults } from '@/features/generation/utils/result-assets';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import type { Server } from '@/features/server/types';

const server = { id: 's', host: 'studio.local', tokenSlot: 'version' } as Server;
const job = { serverId: 's', workflowId: 'w', destination: 'version', promptId: 'same', queuedAt: 100 };
let mockLive = server;
const mockPass = jest.fn();
let mockJobs = [job];
jest.mock('@/features/generation/services/job-recovery', () => ({
  finalizeJob: (...args: unknown[]) => mockPass(...args),
  reconcileAll: () => Promise.resolve(),
}));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: [mockLive] }) },
}));
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  usePendingJobsStore: { getState: () => ({ jobs: mockJobs }) },
}));

test('retry joins only the exact pending download, without submitting or changing the target', async () => {
  mockPass.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'));
  expect(await retryDownload(server, job)).toBe('checking');
  expect(await retryDownload(server, job)).toBe('failed');
  expect(mockPass).toHaveBeenCalledWith(job, { joinInFlight: true });
  expect(await retryDownload(server, { ...job })).toBe('changed');
  mockLive = { ...server, token: 'another' };
  expect(await retryDownload(server, job)).toBe('changed');
  mockLive = server;
  expect(mockPass).toHaveBeenCalledTimes(2);
  mockPass.mockImplementationOnce(() => {
    mockJobs = [];
    return Promise.resolve(['2']);
  });
  expect(await retryDownload(server, job)).toBe('done');
  expect(await retryDownload(server, job)).toBe('changed');
});
const asset = (id: string, overrides: Partial<MediaAsset> = {}): MediaAsset => ({
  id,
  serverId: 's',
  workflowId: 'w',
  path: id + '.png',
  kind: 'image',
  metadata: { promptId: 'same', destination: 'version', originalUrl: '', timestamp: '2026-01-08' },
  ...overrides,
});
test('a partial live result anchors the first image before the retry arrives. A URL is not an identity', () => {
  const first = asset('1');
  const second = asset('2');
  const prior = { resultsKey: JSON.stringify(['version', 'same']), generatedMedia: ['1.png'] };
  const restored = syncIndexedResults(
    prior,
    [first],
    [asset('3', { serverId: 'b' }), asset('4', { workflowId: 'b' }), second, first],
    's',
    'w',
  );
  expect(restored).toEqual({ ...prior, assetIds: ['1', '2'], generatedMedia: ['1.png', '2.png'] });
  expect(syncIndexedResults(prior, [asset('1', { serverId: 'b' })], [first, second], 's', 'w')).toEqual(prior);
  expect(syncIndexedResults(restored, [second, first], [second, first], 's', 'w')).toBe(restored);
});
