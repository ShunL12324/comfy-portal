import { File } from 'expo-file-system';
import { buildServerUrl } from '@/services/network';
import { uploadImage } from '@/services/comfy-api';

/** The upload task the last `createUploadTask` call returned. */
let mockTask: any;
jest.mock('expo-file-system', () => ({
  UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  File: jest.fn().mockImplementation((uri: string) => ({
    uri,
    createUploadTask: jest.fn((url: string, options: any) => {
      let settle!: { resolve: (result: unknown) => void; reject: (error: unknown) => void };
      mockTask = {
        url,
        options,
        uploadAsync: jest.fn(() => new Promise((resolve, reject) => (settle = { resolve, reject }))),
        cancel: jest.fn(() => settle.reject(new Error('Upload was cancelled'))),
        release: jest.fn(),
        respond: (status: number, body: string) => settle.resolve({ status, body, headers: {} }),
        fail: (message: string) => settle.reject(new Error(message)),
      };
      return mockTask;
    }),
  })),
}));
jest.mock('@/services/network', () => ({
  buildServerUrl: jest.fn(
    async (_ssl: unknown, host: string, port: string, path: string) => `http://${host}:${port}${path}`,
  ),
  fetchWithAuth: jest.fn(),
}));
const original = { id: 'server', host: 'comfy', port: '8188', useSSL: 'Auto', token: 'secret' };
let mockServer: (typeof original & { name?: string; tokenSlot?: string }) | undefined;
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: mockServer ? [mockServer] : [] }) },
}));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  mockTask = undefined;
  mockServer = original;
  jest.mocked(File).mockClear();
});

test('an upload posts the file as multipart with its token, reporting progress', async () => {
  const onProgress = jest.fn();
  const { promise } = uploadImage('file:///picked/photo.jpg', 'photo.jpg', 'server', 'image/jpeg', onProgress);
  await flush();

  expect(jest.mocked(File)).toHaveBeenCalledWith('file:///picked/photo.jpg');
  expect(mockTask.url).toBe('http://comfy:8188/upload/image?token=secret');
  expect(mockTask.options).toMatchObject({
    uploadType: 1,
    sessionType: 'background',
    fieldName: 'image',
    parameters: { type: 'input', overwrite: 'true' },
    headers: { Authorization: 'Bearer secret' },
    mimeType: 'image/jpeg',
    httpMethod: 'POST',
  });

  mockTask.options.onProgress({ bytesSent: 0, totalBytes: 0 });
  mockTask.options.onProgress({ bytesSent: 50, totalBytes: 200 });
  mockTask.options.onProgress({ bytesSent: 210, totalBytes: 200 }); // multipart framing
  expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([0.25, 1]);

  mockTask.respond(200, JSON.stringify({ name: 'photo.jpg', subfolder: '', type: 'input' }));
  const result = await promise;
  expect(result).toMatchObject({ name: 'photo.jpg', type: 'input' });
  const preview = new URL(result.previewUrl);
  expect(preview.pathname).toBe('/view');
  expect(preview.searchParams.get('filename')).toBe('photo.jpg');
  expect(preview.searchParams.get('token')).toBe('secret');
  expect(mockTask.release).toHaveBeenCalled();
});

test('audio keeps its type, from the picker or from the extension', async () => {
  uploadImage('file:///picked/take.m4a', 'take.m4a', 'server', 'audio/x-m4a');
  await flush();
  expect(mockTask.options.mimeType).toBe('audio/x-m4a');
  uploadImage('file:///picked/take.mp3', 'take.mp3', 'server');
  await flush();
  expect(mockTask.options.mimeType).toBe('audio/mpeg');
  uploadImage('file:///picked/take.flac', 'take.flac', 'server', 'application/octet-stream');
  await flush();
  expect(mockTask.options.mimeType).toBe('audio/flac');
});

test('an upload error keeps the short user-facing reason but logs only the status', async () => {
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { promise } = uploadImage('file:///picked/photo.jpg', 'photo.jpg', 'server');
    await flush();
    mockTask.respond(400, 'Bad request: invalid image');
    await expect(promise).rejects.toThrow('The server could not take the image (HTTP 400): Bad request: invalid image');
    expect(warning.mock.calls).toEqual([['Upload failed (400)']]);
  } finally {
    warning.mockRestore();
  }
});

test('a transport failure is passed on', async () => {
  const { promise } = uploadImage('file:///picked/photo.jpg', 'photo.jpg', 'server');
  await flush();
  mockTask.fail('Unable to upload a file: The network connection was lost.');
  await expect(promise).rejects.toThrow('network connection was lost');
});

test('cancelling rejects with the wording callers treat as a cancellation', async () => {
  const { promise, cancel } = uploadImage('file:///picked/photo.jpg', 'photo.jpg', 'server');
  await flush();
  await cancel();
  expect(mockTask.cancel).toHaveBeenCalled();
  await expect(promise).rejects.toThrow('canceled');
});

test('cancelling before the request starts uploads nothing', async () => {
  const { promise, cancel } = uploadImage('file:///picked/photo.jpg', 'photo.jpg', 'server');
  await cancel();
  await expect(promise).rejects.toThrow('canceled');
  expect(mockTask).toBeUndefined();
});

test('an unknown server is rejected', async () => {
  await expect(uploadImage('file:///a.jpg', 'a.jpg', 'missing').promise).rejects.toThrow('server not found');
});

test.each([
  ['host', { ...original, host: 'changed.invalid' }],
  ['port', { ...original, port: '8190' }],
  ['scheme', { ...original, useSSL: 'Always' }],
  ['token', { ...original, token: 'replacement' }],
  ['A → B → A', { ...original, tokenSlot: 'back-at-a' }],
  ['removed', undefined],
] as const)('no native transfer when the destination changes during resolution (%s)', async (_, next) => {
  const { promise, cancel } = uploadImage('file:///picked.wav', 'picked.wav', 'server');
  mockServer = next;
  // The mock resolves at the next microtask, after the store update.
  const rejected = expect(promise).rejects.toThrow('canceled');
  await flush();
  if (mockTask) await cancel();
  await rejected;
  expect(File).not.toHaveBeenCalled();
  expect(mockTask).toBeUndefined();
});

test('the original node is also checked after address resolution, before native task creation', async () => {
  let current = true;
  const { promise, cancel } = uploadImage(
    'file:///picked.mp4',
    'picked.mp4',
    'server',
    undefined,
    undefined,
    () => current,
  );
  current = false;
  const rejected = expect(promise).rejects.toThrow('canceled');
  await flush();
  if (mockTask) await cancel();
  await rejected;
  expect(File).not.toHaveBeenCalled();
});

test('a rename keeps the original transfer, but replacing the token drops progress and a late success', async () => {
  const report = jest.fn();
  const { promise } = uploadImage('file:///picked.mp4', 'picked.mp4', 'server', undefined, report);
  mockServer = { ...original, name: 'renamed' };
  await flush();
  expect(mockTask.url).toBe('http://comfy:8188/upload/image?token=secret');
  expect(mockTask.options.headers.Authorization).toBe('Bearer secret');
  mockTask.options.onProgress({ bytesSent: 4, totalBytes: 10 });
  mockServer = { ...original, token: 'replacement' };
  mockTask.options.onProgress({ bytesSent: 9, totalBytes: 10 });
  mockTask.respond(200, JSON.stringify({ name: 'picked.mp4' }));
  await expect(promise).rejects.toThrow('canceled');
  expect(report.mock.calls).toEqual([[0.4]]);
  expect(mockTask.release).toHaveBeenCalledTimes(1);
});

test('removing the target while the preview URL resolves drops a completed response', async () => {
  const { promise } = uploadImage('file:///picked.jpg', 'picked.jpg', 'server');
  await flush();
  jest.mocked(buildServerUrl).mockImplementationOnce(async () => {
    mockServer = undefined;
    return 'http://comfy:8188/view';
  });
  mockTask.respond(200, JSON.stringify({ name: 'picked.jpg' }));
  await expect(promise).rejects.toThrow('canceled');
  expect(mockTask.release).toHaveBeenCalledTimes(1);
});
