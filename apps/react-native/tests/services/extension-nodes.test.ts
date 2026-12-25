import type { Server } from '@/features/server/types';
import { readObjectInfo, extensionNodes } from '@/services/extension-nodes';
import { fetchWithAuth } from '@/services/network';

jest.mock('@/services/network', () => ({
  buildServerUrl: jest.fn(async (_ssl, host, port, path) => `https://${host}:${port}${path}`),
  fetchWithAuth: jest.fn(),
}));

describe('extensionNodes', () => {
  const info = {
    ImageResizeKJ: { display_name: 'Resize Image KJ', python_module: 'custom_nodes.ComfyUI-KJNodes' },
    GetImageSizeAndCount: { display_name: 'Get Image Size & Count', python_module: 'custom_nodes.ComfyUI-KJNodes' },
    FromSubmodule: { display_name: '', python_module: 'custom_nodes.comfyui-kjnodes.nodes' },
    Versioned: { display_name: 'Versioned', python_module: 'custom_nodes.ComfyUI-KJNodes@1.1.0' },
    Lookalike: { display_name: 'Lookalike', python_module: 'custom_nodes.ComfyUI-KJNodes-Extra' },
    KSampler: { display_name: 'KSampler', python_module: 'nodes' },
    Broken: null,
  };

  it('lists the nodes loaded from the extension folder, by title', () => {
    expect(extensionNodes(info, 'ComfyUI-KJNodes')).toEqual([
      { classType: 'FromSubmodule', title: 'FromSubmodule' },
      { classType: 'GetImageSizeAndCount', title: 'Get Image Size & Count' },
      { classType: 'ImageResizeKJ', title: 'Resize Image KJ' },
      { classType: 'Versioned', title: 'Versioned' },
    ]);
  });

  it('finds nothing for an extension the server does not have', () => {
    expect(extensionNodes(info, 'rgthree-comfy')).toEqual([]);
  });
});

describe('readObjectInfo', () => {
  const server: Server = { id: '1', name: 'Studio', host: 'a.local', port: 8188, useSSL: 'Always', status: 'online' };
  const read = jest.mocked(fetchWithAuth);
  beforeEach(() => read.mockReset());

  it('reads each chosen endpoint with the current token and a fresh timestamp, even for a reused server ID', async () => {
    const controller = new AbortController();
    const signal = controller.signal;
    read.mockResolvedValueOnce(new Response('{"A":{}}')).mockResolvedValueOnce(new Response('{"B":{}}'));
    const one = await readObjectInfo({ ...server, token: 'x&y' }, signal);
    expect(read).toHaveBeenNthCalledWith(1, 'https://a.local:8188/object_info?token=x%26y', 'x&y', { signal });
    expect(one).toEqual({ info: { A: {} }, readAt: expect.any(Number) });
    const two = await readObjectInfo({ ...server, host: 'b.local' }, signal);
    expect(read).toHaveBeenNthCalledWith(2, 'https://b.local:8188/object_info', undefined, { signal });
    expect(two.info).toEqual({ B: {} });
  });

  it('distinguishes a failed or malformed response from an empty catalogue, and allows a retry', async () => {
    const { signal } = new AbortController();
    read
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response('{}'));
    await expect(readObjectInfo(server, signal)).rejects.toThrow('403');
    await expect(readObjectInfo(server, signal)).rejects.toThrow(/catalogue/);
    await expect(readObjectInfo(server, signal)).resolves.toMatchObject({ info: {} });
  });

  it('does not request nodes when the choice is canceled during URL resolution', async () => {
    const controller = new AbortController();
    const response = readObjectInfo(server, controller.signal);
    controller.abort();
    await expect(response).rejects.toThrow(/canceled/);
    expect(read).not.toHaveBeenCalled();
  });
});
