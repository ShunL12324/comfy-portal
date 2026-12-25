/* global Buffer */
// A fake ComfyUI server for the screen audit. It answers the endpoints the app reads and never runs anything.
// Generation is driven by the audit itself: POST /prompt records the prompt id, and the runner pushes
// execution events over the WebSocket with send(). Run standalone with `node stub-server.mjs [port]`.
import http from 'node:http';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { workflow, workflow2, objectInfo, CKPTS, LORAS, UPS } from './fake-data.mjs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const WSm = require('ws');
const WebSocketServer = WSm.WebSocketServer || WSm.Server;

// Six small gradient PNGs, generated in memory so the stub needs no image files.
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(w, h, pixel) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PALETTE = [
  [
    [40, 60, 120],
    [230, 140, 60],
  ],
  [
    [20, 90, 70],
    [220, 220, 150],
  ],
  [
    [90, 30, 90],
    [250, 120, 160],
  ],
  [
    [30, 30, 30],
    [200, 200, 210],
  ],
  [
    [120, 50, 20],
    [60, 160, 220],
  ],
  [
    [10, 70, 110],
    [250, 230, 120],
  ],
];
const IMAGES = PALETTE.map(([a, b], i) =>
  png(384, 512, (x, y) => {
    const t = ((Math.sin((x + y * (i + 1)) / 40) + 1) / 2) * 0.5 + (y / 512) * 0.5;
    return [0, 1, 2].map((k) => Math.round(a[k] * (1 - t) + b[k] * t));
  }),
);

const RESULT_IMAGES = [
  { filename: 'lighthouse_00042_.png', subfolder: 'portal', type: 'output' },
  { filename: 'lighthouse_00043_.png', subfolder: 'portal', type: 'output' },
];

const FOLDERS = [
  'checkpoints',
  'loras',
  'vae',
  'upscale_models',
  'controlnet',
  'embeddings',
  'clip',
  'unet',
  'diffusion_models',
];
const MODELS = {
  checkpoints: CKPTS.filter((x) => !x.includes('/')).concat([
    'juggernautXL_v9.safetensors',
    'dreamshaper_8.safetensors',
  ]),
  loras: LORAS,
  upscale_models: UPS,
  vae: ['sdxl_vae.safetensors', 'ae.safetensors'],
  embeddings: ['easynegative.safetensors'],
  unet: ['flux1-dev-fp8.safetensors', 'flux1-schnell.safetensors'],
  diffusion_models: ['flux1-dev-fp8.safetensors', 'flux1-schnell.safetensors'],
  clip: ['t5xxl_fp8.safetensors', 'clip_l.safetensors'],
};
const SERVER_WORKFLOWS = [
  { filename: 'lighthouse-sdxl.json', age: 3600, size: 18233 },
  { filename: 'cabin-sd15.json', age: 86400 * 3, size: 6120 },
  { filename: 'video/wan-i2v-fast.json', age: 86400 * 9, size: 40120 },
  { filename: 'flux-portrait-upscale.json', age: 86400 * 20, size: 25110 },
];

export const DEFAULT_QUEUE = {
  queue_running: [[10, 'p-run-1', workflow, {}, ['9']]],
  queue_pending: [
    [11, 'p-pend-1', workflow, {}, ['9']],
    [12, 'p-pend-2', workflow2, {}, ['7']],
  ],
};

/**
 * Starts one stub on `port`. Returns controls the runner uses to drive generation. With `autoRun` (ms), every
 * queued prompt runs by itself after that delay and finishes with two images on the prompt's own output node,
 * for flows that can't drive the WebSocket (scripts/e2e).
 */
export function startStub({
  port = 8188,
  gpu = 'NVIDIA GeForce RTX 4090',
  log = () => {},
  autoRun = 0,
  emptyDirectoryHost,
} = {}) {
  const now = Date.now() / 1000;
  const history = {};
  const done = new Set();
  /** The output node each auto-run prompt finished on; the rest answer on the big workflow's SaveImage ('9'). */
  const outputNode = {};
  let lastPromptId = null;
  let queue = DEFAULT_QUEUE;
  let workflowListFails = false;
  for (let i = 1; i <= 5; i++) {
    history[`p-hist-${i}`] = {
      prompt: [i, `p-hist-${i}`, workflow, { client_id: 'x' }, ['9']],
      outputs: { 9: { images: [{ filename: `lighthouse_0000${i}_.png`, subfolder: 'portal', type: 'output' }] } },
      status: {
        status_str: i === 3 ? 'error' : 'success',
        completed: i !== 3,
        messages: [
          ['execution_start', { timestamp: (now - i * 900) * 1000 }],
          ['execution_success', { timestamp: (now - i * 900 + 42) * 1000 }],
        ],
      },
      meta: {},
    };
  }
  const json = (res, body, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://stub');
    const p = url.pathname.replace(/^\/api(?=\/)/, '');
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      log(`${port} ${req.method} ${req.url}`);
      if (p === '/system_stats')
        return json(res, {
          system: {
            os: 'posix',
            ram_total: 68719476736,
            ram_free: 30000000000,
            comfyui_version: '0.3.68',
            python_version: '3.12.3',
            pytorch_version: '2.7.1+cu128',
            embedded_python: false,
            argv: ['main.py'],
          },
          devices: [
            {
              name: `cuda:0 ${gpu} : cudaMallocAsync`,
              type: 'cuda',
              index: 0,
              vram_total: 25757220864,
              vram_free: 9757220864,
              torch_vram_total: 0,
              torch_vram_free: 0,
            },
          ],
        });
      if (p === '/object_info') return json(res, objectInfo);
      if (p.startsWith('/object_info/')) {
        const k = decodeURIComponent(p.slice(13));
        return json(res, objectInfo[k] ? { [k]: objectInfo[k] } : {});
      }
      if (p === '/experiment/models')
        return json(
          res,
          FOLDERS.map((name) => ({ name, folders: [`/workspace/ComfyUI/models/${name}`] })),
        );
      if (p.startsWith('/experiment/models/preview/')) {
        res.writeHead(404);
        return res.end();
      }
      if (p.startsWith('/experiment/models/'))
        return json(
          res,
          (MODELS[p.split('/')[3]] || []).map((name) => ({ name, pathIndex: 0 })),
        );
      if (p.startsWith('/models/')) return json(res, MODELS[p.split('/')[2]] || []);
      if (p === '/models') return json(res, FOLDERS);
      if (p === '/extensions')
        return json(res, ['/extensions/core/clipspace.js', '/extensions/comfy-portal-endpoint/main.js']);
      if (p === '/embeddings') return json(res, ['easynegative']);
      if (p === '/queue' && req.method === 'GET') return json(res, queue);
      if (p === '/queue' || p === '/interrupt') return json(res, {});
      if (p.startsWith('/history')) {
        const id = p.split('/')[2];
        if (id && !history[id] && done.has(id))
          history[id] = {
            prompt: [1, id, workflow, {}, [outputNode[id] ?? '9']],
            outputs: { [outputNode[id] ?? '9']: { images: RESULT_IMAGES } },
            status: { status_str: 'success', completed: true, messages: [] },
            meta: {},
          };
        return json(res, id ? (history[id] ? { [id]: history[id] } : {}) : history);
      }
      if (p === '/prompt' && req.method === 'POST') {
        let id = 'p-new-' + Date.now();
        let prompt = {};
        try {
          const posted = JSON.parse(body);
          id = posted.prompt_id || id;
          prompt = posted.prompt || {};
        } catch {}
        lastPromptId = id;
        if (autoRun) setTimeout(() => run(id, prompt), autoRun);
        return json(res, { prompt_id: id, number: 20, node_errors: {} });
      }
      if (p === '/prompt') return json(res, { exec_info: { queue_remaining: 2 } });
      if (p === '/view') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(IMAGES[(url.searchParams.get('filename') || '').length % IMAGES.length]);
      }
      if (p === '/upload/image') return json(res, { name: 'upload.png', subfolder: '', type: 'input' });
      if (p === '/cpe/system/storage')
        return json(res, {
          status: 'success',
          storage: { total: 1000204886016, used: 612204886016, free: 388000000000, path: '/workspace' },
        });
      // E2E can give a temporary connection its own empty directory. Detaching a
      // populated connection deliberately preserves its local workflow history.
      if (p === '/cpe/workflow/list' && emptyDirectoryHost && req.headers.host?.split(':')[0] === emptyDirectoryHost)
        return json(res, { status: 'success', workflows: [] });
      if (p === '/cpe/workflow/list' && workflowListFails)
        return json(res, { status: 'error', message: 'Stub: listing failed on purpose' }, 500);
      if (p === '/cpe/workflow/list')
        return json(res, {
          status: 'success',
          workflows: SERVER_WORKFLOWS.map((w) => ({ filename: w.filename, modified: now - w.age, size: w.size })),
        });
      if (p === '/cpe/workflow/get-and-convert') {
        const f = url.searchParams.get('filename') || '';
        return json(res, {
          status: 'success',
          message: 'ok',
          filename: f,
          data: { workflow: f.includes('cabin') ? workflow2 : workflow },
        });
      }
      if (p === '/cpe/workflow/save') return json(res, { status: 'success' });
      if (p === '/settings' || p.startsWith('/settings/')) return json(res, {});
      if (p === '/features') return json(res, { supports_preview_metadata: true });
      res.writeHead(404);
      res.end('not found');
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, sock, head) => {
    wss.handleUpgrade(req, sock, head, (ws) => {
      // ComfyUI greets a socket with its own clientId as `sid`; the app trusts a socket only after that greeting.
      const sid = new URL(req.url, 'http://stub').searchParams.get('clientId') ?? 'stub-sid';
      ws.send(JSON.stringify({ type: 'status', data: { status: { exec_info: { queue_remaining: 3 } }, sid } }));
    });
  });
  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const send = (message) => {
    const text = JSON.stringify(message);
    for (const c of wss.clients) c.send(text);
    return wss.clients.size;
  };
  /** What a real server reports for one short run: start, a step of progress, the images, success. */
  const run = (id, prompt) => {
    const node = Object.keys(prompt).find((k) => /^(SaveImage|PreviewImage)$/.test(prompt[k]?.class_type)) ?? '9';
    outputNode[id] = node;
    done.add(id);
    send({ type: 'execution_start', data: { prompt_id: id } });
    send({ type: 'executing', data: { node, prompt_id: id } });
    send({ type: 'progress', data: { value: 1, max: 1, node, prompt_id: id } });
    send({ type: 'executed', data: { node, prompt_id: id, output: { images: RESULT_IMAGES } } });
    send({ type: 'execution_success', data: { prompt_id: id } });
    send({ type: 'executing', data: { node: null, prompt_id: id } });
  };
  return {
    port,
    ready,
    /** Broadcast one ComfyUI WebSocket message to every connected client. */
    send,
    clients: () => wss.clients.size,
    setQueue(q) {
      queue = q;
    },
    /** Makes /history/<id> answer with two finished images. */
    markDone(id) {
      done.add(id);
    },
    lastPromptId: () => lastPromptId,
    /** Makes the endpoint's workflow listing fail with HTTP 500 (the server still answers everything else). */
    failWorkflowList(on = true) {
      workflowListFails = on;
    },
    close() {
      for (const c of wss.clients) c.terminate();
      wss.close();
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/** Starts one stub per spec (`startStub`'s options) and waits for them all; returns them keyed by port. */
export async function startStubs(specs) {
  const stubs = {};
  for (const spec of specs) {
    const stub = startStub(spec);
    try {
      await stub.ready;
    } catch (e) {
      await stopStubs(stubs);
      throw new Error(
        `port ${spec.port} is busy (${e.code}). Stop whatever listens there, or pick other ports (the stubs never touch a real ComfyUI).`,
      );
    }
    stubs[spec.port] = stub;
  }
  return stubs;
}

export async function stopStubs(stubs) {
  for (const s of Object.values(stubs)) await s.close().catch(() => {});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 8188);
  const stub = startStub({ port, log: (l) => console.log(l), autoRun: process.argv.includes('--auto-run') ? 800 : 0 });
  await stub.ready;
  console.log(`stub ComfyUI listening on ${port}`);
}
