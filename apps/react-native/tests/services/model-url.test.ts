import {
  chooseModelFile,
  listModelFiles,
  huggingFaceFileSize,
  isHuggingFaceUrl,
  ModelUrlError,
  resolveModelUrl,
  sizeFailure,
} from '@/services/model-url';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

function respond(status: number, body: unknown) {
  global.fetch = jest.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }) as any;
}

describe('huggingFaceFileSize', () => {
  it('reads the linked file from the folder listing', async () => {
    respond(200, [
      { type: 'file', path: 'split/flux1-dev-fp8.safetensors', lfs: { size: 12_779_456_320 } },
      { type: 'file', path: 'split/other.safetensors', size: 10 },
      { type: 'directory', path: 'split/nested' },
    ]);
    await expect(
      huggingFaceFileSize('https://huggingface.co/acme/flux/resolve/main/split/flux1-dev-fp8.safetensors', 'hf_x'),
    ).resolves.toBe(12_779_456_320);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://huggingface.co/api/models/acme/flux/tree/main/split?recursive=true',
      { headers: { Authorization: 'Bearer hf_x' }, signal: expect.any(AbortSignal) },
    );
  });

  it('keeps a linked file with an identical basename in a nested folder distinct for review and size reads', async () => {
    const address = 'https://huggingface.co/acme/flux/blob/main/split/winter%20light.safetensors';
    const nested = { type: 'file', path: 'split/old/winter light.safetensors', size: 9 };
    respond(200, [nested, { type: 'file', path: 'split/winter light.safetensors', size: 42 }]);
    expect(chooseModelFile(await listModelFiles(address)).sizeBytes).toBe(42);
    await expect(huggingFaceFileSize(address)).resolves.toBe(42);
    respond(200, [nested]);
    const listing = await listModelFiles(address);
    expect(() => chooseModelFile(listing)).toThrow(/no longer listed/);
    await expect(huggingFaceFileSize(address)).resolves.toBeUndefined();
  });

  it('honours a Civitai file id when two files have the same name and rejects a missing id', async () => {
    respond(200, {
      files: [
        { id: 1, name: 'm.sft', primary: true },
        { id: 2, name: 'm.sft' },
      ],
    });
    const version = 'https://civitai.com/api/download/models/100?fileId=';
    expect(chooseModelFile(await listModelFiles(version + '2')).fileId).toBe(2);
    const missing = await listModelFiles(version + '3');
    expect(() => chooseModelFile(missing)).toThrow(/no longer listed/);
  });

  it('reports a gated repository with its status', async () => {
    respond(401, {});
    const failure = await huggingFaceFileSize('https://huggingface.co/acme/gated/resolve/main/a.safetensors').catch(
      (error) => error,
    );
    expect(failure).toBeInstanceOf(ModelUrlError);
    expect(failure.status).toBe(401);
    expect(sizeFailure(failure)).toMatchObject({ reason: 'gated repository', action: 'token' });
  });
});

describe('sizeFailure', () => {
  it('names a missing file and an unreachable host', () => {
    expect(sizeFailure(new ModelUrlError('gone', 404)).reason).toBe('not found');
    expect(sizeFailure(new TypeError('Network request failed'))).toMatchObject({ reason: 'offline', action: 'retry' });
  });
});

describe('isHuggingFaceUrl', () => {
  it('recognises Hugging Face links only', () => {
    expect(isHuggingFaceUrl('https://huggingface.co/a/b/resolve/main/c.safetensors')).toBe(true);
    expect(isHuggingFaceUrl('https://civitai.com/api/download/models/1')).toBe(false);
    expect(isHuggingFaceUrl('nonsense')).toBe(false);
  });
});

test('a stalled model host times out and frees the Add form', async () => {
  jest.useFakeTimers();
  try {
    global.fetch = jest.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const pending = expect(resolveModelUrl('https://civitai.com/api/download/models/1')).rejects.toThrow(/timed out/);
    await jest.advanceTimersByTimeAsync(20000);
    await pending;
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  'https://civitai.com/api/download/models/1?token=private',
  'https://huggingface.co/a/b/resolve/main/c.safetensors?access_token=private',
  'https://name:private@example.com/a.sft',
])('model links with embedded credentials are rejected before any request or save', async (url) => {
  global.fetch = jest.fn();
  await expect(resolveModelUrl(url)).rejects.toThrow(/Keys & tokens/);
  expect(global.fetch).not.toHaveBeenCalled();
});
