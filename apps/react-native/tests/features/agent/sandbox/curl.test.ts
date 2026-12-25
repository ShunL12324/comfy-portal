import { curl } from '@/features/agent/sandbox/commands/curl';
import { Bash, type BashOptions } from 'just-bash/browser';

type SecureFetch = NonNullable<BashOptions['fetch']>;
type Request = { url: string; method: string; headers: Record<string, string>; body?: string; follow?: boolean };

const encode = (text: string) => new TextEncoder().encode(text);

function setup(respond: (request: Request) => Awaited<ReturnType<SecureFetch>> | Promise<never>) {
  const requests: Request[] = [];
  const fetch: SecureFetch = async (url, options = {}) => {
    const request: Request = {
      url,
      method: options.method ?? 'GET',
      headers: Object.fromEntries(
        Object.entries((options.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]),
      ),
      body:
        options.body === undefined
          ? undefined
          : typeof options.body === 'string'
            ? options.body
            : new TextDecoder().decode(options.body),
      follow: options.followRedirects,
    };
    requests.push(request);
    return respond(request);
  };
  const bash = new Bash({ fetch, customCommands: [curl], defenseInDepth: false });
  return { requests, run: (command: string) => bash.exec(command) };
}

const ok = (body = 'ok', headers: Record<string, string> = { 'content-type': 'text/plain' }, status = 200) => ({
  status,
  statusText: status === 200 ? 'OK' : '',
  headers,
  body: encode(body),
  url: 'https://api.test/x',
});

test('combined short flags, POST data joined with &, and curl’s default headers', async () => {
  const { requests, run } = setup(() => ok('done'));
  const result = await run(`curl -sSfL -XPOST -d a=1 -d 'b=two words' https://api.test/x`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe('done');
  expect(requests[0]).toMatchObject({ method: 'POST', body: 'a=1&b=two words', follow: true });
  expect(requests[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
  expect(requests[0].headers['user-agent']).toMatch(/^curl\//);
});

test('--json, -G, --data-urlencode, -u and --oauth2-bearer build the request curl would', async () => {
  const { requests, run } = setup(() => ok());
  await run(`curl -s --json '{"a":1}' https://api.test/x`);
  expect(requests[0]).toMatchObject({ method: 'POST', body: '{"a":1}' });
  expect(requests[0].headers).toMatchObject({ 'content-type': 'application/json', accept: 'application/json' });
  await run(`curl -s -G -d limit=5 --data-urlencode 'query=flux lora' https://api.test/models`);
  expect(requests[1].url).toBe('https://api.test/models?limit=5&query=flux%20lora');
  expect(requests[1].method).toBe('GET');
  await run('curl -s -u user:pass https://api.test/x');
  expect(requests[2].headers.authorization).toBe(`Basic ${btoa('user:pass')}`);
  await run('curl -s --oauth2-bearer tok https://api.test/x');
  expect(requests[3].headers.authorization).toBe('Bearer tok');
});

test('redirects are not followed without -L, as in real curl', async () => {
  const { requests, run } = setup(() => ({ ...ok('', { location: '/y' }, 302) }));
  const result = await run(`curl -s -o /dev/null -w '%{http_code} %{redirect_url}' https://api.test/x`);
  expect(requests[0].follow).toBe(false);
  expect(result.stdout).toBe('302 https://api.test/y');
});

test('-f fails with 22 and no body; --fail-with-body keeps it; -S shows the error', async () => {
  const { run } = setup(() => ok('missing', {}, 404));
  const failed = await run('curl -sSf https://api.test/x');
  expect(failed).toMatchObject({ exitCode: 22, stdout: '' });
  expect(failed.stderr).toContain('curl: (22) The requested URL returned error: 404');
  expect((await run('curl -s --fail-with-body https://api.test/x')).stdout).toBe('missing');
  expect((await run('curl -s https://api.test/x')).exitCode).toBe(0);
});

test('-w knows timing, sizes, JSON and single headers', async () => {
  const { run } = setup(() => ok('12345', { 'content-type': 'application/json', 'x-request-id': 'r1' }));
  const result = await run(
    `curl -s -o /dev/null -w '%{http_code}|%{size_download}|%{content_type}|%header{x-request-id}|%{time_total}\\n' https://api.test/x`,
  );
  expect(result.stdout).toMatch(/^200\|5\|application\/json\|r1\|\d+\.\d{6}\n$/);
  const json = await run(`curl -s -o /dev/null -w '%{json}' https://api.test/x`);
  expect(JSON.parse(json.stdout)).toMatchObject({ http_code: '200', size_download: '5' });
});

test('-i, -I and -D - print the header block', async () => {
  const { requests, run } = setup(() => ok('body', { 'content-type': 'text/plain' }));
  expect((await run('curl -si https://api.test/x')).stdout).toBe(
    'HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n\r\nbody',
  );
  const head = await run('curl -sI https://api.test/x');
  expect(requests[1].method).toBe('HEAD');
  expect(head.stdout).toBe('HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\n\r\n');
  expect((await run('curl -s -D - -o /dev/null https://api.test/x')).stdout).toContain('HTTP/1.1 200 OK');
});

test('-o, -O, --create-dirs and -F with a file upload', async () => {
  const { requests, run } = setup(() => ok('file-bytes'));
  await run('curl -s --create-dirs -o /tmp/a/b/out.txt https://api.test/x && cat /tmp/a/b/out.txt');
  expect((await run('cat /tmp/a/b/out.txt')).stdout).toBe('file-bytes');
  await run('cd /tmp && curl -sO https://api.test/files/model.json');
  expect((await run('cat /tmp/model.json')).stdout).toBe('file-bytes');
  await run(`echo hello > /tmp/up.txt && curl -s -F 'file=@/tmp/up.txt;type=text/plain' -F name=x https://api.test/x`);
  const form = requests[2];
  expect(form.method).toBe('POST');
  expect(form.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/);
  expect(form.body).toContain('name="file"; filename="up.txt"\r\nContent-Type: text/plain\r\n\r\nhello\n');
  expect(form.body).toContain('name="name"\r\n\r\nx\r\n');
});

test('--retry retries transient statuses', async () => {
  let calls = 0;
  const { run } = setup(() => (++calls < 3 ? ok('busy', {}, 503) : ok('finally')));
  const result = await run('curl -s --retry 3 --retry-delay 0 https://api.test/x');
  expect(calls).toBe(3);
  expect(result.stdout).toBe('finally');
});

test('network failures map to curl exit codes', async () => {
  const timeout = setup(() => Promise.reject(new Error('Operation timed out after 1000 ms')));
  expect((await timeout.run('curl -s https://api.test/x')).exitCode).toBe(28);
  const down = setup(() => Promise.reject(new TypeError('Network request failed')));
  const result = await down.run('curl -sS https://api.test/x');
  expect(result.exitCode).toBe(7);
  expect(result.stderr).toContain('curl: (7)');
});

test('unknown and impossible options say so; transport-only ones are accepted', async () => {
  const { run } = setup(() => ok());
  expect((await run('curl --frobnicate https://api.test/x')).exitCode).toBe(2);
  const proxy = await run('curl -x http://proxy:8080 https://api.test/x');
  expect(proxy.exitCode).toBe(2);
  expect(proxy.stderr).toContain('not supported in this sandbox');
  expect((await run('curl -sk --compressed --http2 https://api.test/x')).stdout).toBe('ok');
});

test('binary bodies stay byte-exact through pipes', async () => {
  const { run } = setup(() => ({
    status: 200,
    statusText: 'OK',
    headers: {},
    body: new Uint8Array([0xff, 0x00, 0x41]),
    url: 'x',
  }));
  expect((await run('curl -s https://api.test/x | wc -c')).stdout.trim()).toBe('3');
  expect((await run('curl -s https://api.test/x | od -An -c')).stdout.trim()).toBe('377  \\0   A');
});
