import { ssh, sshCopyId, sshKeygen } from '@/features/agent/sandbox/ssh/commands';
import { setSocketOpener } from '@/features/agent/sandbox/ssh/transport';
import { generateKeyPairSync } from 'crypto';
import { Bash } from 'just-bash/browser';
import * as net from 'net';
import { Server, utils, type Connection } from 'ssh2';

const mockAppKey = (() => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const parsed = utils.parseKey(privateKey) as { getPublicSSH: () => Buffer; type: string };
  return {
    privateKeyPem: privateKey,
    publicKeyOpenSsh: `${parsed.type} ${parsed.getPublicSSH().toString('base64')} comfy-portal`,
  };
})();
jest.mock('@/services/ssh-keys', () => ({ ensureSshKeyPair: jest.fn(async () => mockAppKey) }));

interface FakeServer {
  port: number;
  close: () => void;
  commands: string[];
}

/** A real ssh2 server on localhost: key auth with the app key, password "secret", a few commands, direct-tcpip. */
function startServer(options: { acceptKey?: boolean; hostKey?: string } = {}): Promise<FakeServer> {
  const commands: string[] = [];
  const hostKey = options.hostKey ?? utils.generateKeyPairSync('ed25519').private;
  const appPublic = (utils.parseKey(mockAppKey.publicKeyOpenSsh) as { getPublicSSH: () => Buffer }).getPublicSSH();
  const server = new Server({ hostKeys: [hostKey] }, (client: Connection) => {
    let user = '';
    client.on('error', () => {});
    client.on('authentication', (ctx) => {
      user = ctx.username;
      if (ctx.method === 'publickey' && options.acceptKey !== false && ctx.key.data.equals(appPublic))
        return ctx.accept();
      if (ctx.method === 'password' && ctx.password === 'secret') return ctx.accept();
      ctx.reject(['publickey', 'password']);
    });
    client.on('ready', () => {
      client.on('session', (accept) => {
        const session = accept();
        session.on('exec', (acceptExec, _reject, info) => {
          const stream = acceptExec();
          commands.push(info.command);
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          const finish = () => {
            if (info.command === 'whoami') stream.write(`${user}\n`);
            else if (info.command === 'echo-stdin') stream.write(Buffer.concat(chunks));
            else if (info.command === 'fail') {
              stream.stderr.write('boom\n');
              return (stream.exit(3), stream.end());
            } else if (info.command.includes('authorized_keys')) stream.write('added\n');
            else stream.write(`ran: ${info.command}\n`);
            stream.exit(0);
            stream.end();
          };
          if (info.command === 'echo-stdin') stream.on('end', finish);
          else finish();
        });
      });
      client.on('tcpip', (accept, _reject, info) => {
        const upstream = net.connect(info.destPort, info.destIP, () => {
          const channel = accept();
          channel.pipe(upstream).pipe(channel);
        });
      });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close(), commands }),
    ),
  );
}

beforeAll(() =>
  setSocketOpener(
    (host, port) =>
      new Promise((resolve, reject) => {
        const socket = net.connect(port, host, () => resolve(socket as never));
        socket.once('error', reject);
      }),
  ),
);
afterAll(() => setSocketOpener(undefined));

const shell = () => new Bash({ customCommands: [ssh, sshKeygen, sshCopyId], defenseInDepth: false });

test('runs a command with the app key and pins the host key on first use', async () => {
  const server = await startServer();
  const bash = shell();
  const first = await bash.exec(`ssh -p ${server.port} root@127.0.0.1 whoami`);
  expect(first).toMatchObject({ stdout: 'root\n', exitCode: 0 });
  expect(first.stderr).toContain("Permanently added '127.0.0.1'");
  expect((await bash.exec('cat ~/.ssh/known_hosts')).stdout).toMatch(
    new RegExp(`^\\[127.0.0.1\\]:${server.port} ssh-ed25519 `),
  );
  const second = await bash.exec(`ssh -p ${server.port} root@127.0.0.1 whoami`);
  expect(second).toMatchObject({ stdout: 'root\n', stderr: '', exitCode: 0 });
  server.close();
});

test('a changed host key is refused with exit 255', async () => {
  const server = await startServer();
  const bash = shell();
  const other = utils.generateKeyPairSync('ed25519').public.split(' ')[1];
  await bash.exec(`mkdir -p ~/.ssh && echo "[127.0.0.1]:${server.port} ssh-ed25519 ${other}" > ~/.ssh/known_hosts`);
  const result = await bash.exec(`ssh -p ${server.port} root@127.0.0.1 whoami`);
  expect(result.exitCode).toBe(255);
  expect(result.stderr).toContain('REMOTE HOST IDENTIFICATION HAS CHANGED');
  expect(server.commands).toEqual([]);
  server.close();
});

test('stdin goes through byte for byte; remote stderr and exit status come back', async () => {
  const server = await startServer();
  const bash = shell();
  const echoed = await bash.exec(`printf 'a\\000b' | ssh -p ${server.port} root@127.0.0.1 echo-stdin | od -An -c`);
  expect(echoed.stdout.replace(/\s+/g, ' ').trim()).toBe('a \\0 b');
  const failed = await bash.exec(`ssh -p ${server.port} root@127.0.0.1 fail`);
  expect(failed).toMatchObject({ stdout: '', exitCode: 3 });
  expect(failed.stderr).toContain('boom');
  server.close();
});

test('falls back to SSHPASS when the key is refused, and says permission denied without it', async () => {
  const server = await startServer({ acceptKey: false });
  const bash = shell();
  const denied = await bash.exec(`ssh -p ${server.port} admin@127.0.0.1 whoami`);
  expect(denied.exitCode).toBe(255);
  expect(denied.stderr).toContain('admin@127.0.0.1: Permission denied');
  const withPassword = await bash.exec(`SSHPASS=secret ssh -p ${server.port} admin@127.0.0.1 whoami`);
  expect(withPassword).toMatchObject({ stdout: 'admin\n', exitCode: 0 });
  server.close();
});

test('-J reaches a host through a jump host', async () => {
  const jump = await startServer();
  const target = await startServer();
  const bash = shell();
  const result = await bash.exec(`ssh -J root@127.0.0.1:${jump.port} -p ${target.port} root@127.0.0.1 'echo hi'`);
  expect(result).toMatchObject({ stdout: 'ran: echo hi\n', exitCode: 0 });
  expect(target.commands).toEqual(['echo hi']);
  jump.close();
  target.close();
});

test('usage errors, ssh-keygen -y and ssh-copy-id', async () => {
  const server = await startServer({ acceptKey: false });
  const bash = shell();
  const noCommand = await bash.exec(`ssh -p ${server.port} root@127.0.0.1`);
  expect(noCommand.exitCode).toBe(255);
  expect(noCommand.stderr).toContain('no command given');
  expect((await bash.exec('ssh -L 8080:x:80 host true')).exitCode).toBe(255);
  expect((await bash.exec('ssh-keygen -y')).stdout).toBe(`${mockAppKey.publicKeyOpenSsh}\n`);
  const copied = await bash.exec(`SSHPASS=secret ssh-copy-id -p ${server.port} root@127.0.0.1`);
  expect(copied.exitCode).toBe(0);
  expect(copied.stdout).toContain('Number of key(s) added: 1');
  expect(server.commands[0]).toContain(mockAppKey.publicKeyOpenSsh);
  server.close();
});

test('a missing -i file is only a warning, and -o turns key or password auth off', async () => {
  const server = await startServer();
  const bash = shell();
  const missing = await bash.exec(`ssh -i ~/.ssh/nope -p ${server.port} root@127.0.0.1 whoami`);
  expect(missing).toMatchObject({ stdout: 'root\n', exitCode: 0 });
  expect(missing.stderr).toContain('Warning: Identity file /home/user/.ssh/nope not accessible');
  const password = await bash.exec(
    `SSHPASS=secret ssh -o PubkeyAuthentication=no -p ${server.port} admin@127.0.0.1 whoami`,
  );
  expect(password).toMatchObject({ stdout: 'admin\n', exitCode: 0 });
  const neither = await bash.exec(
    `SSHPASS=secret ssh -o PubkeyAuthentication=no -o PasswordAuthentication=no -p ${server.port} admin@127.0.0.1 whoami`,
  );
  expect(neither.exitCode).toBe(255);
  const onlyListed = await bash.exec(`ssh -o IdentitiesOnly=yes -p ${server.port} root@127.0.0.1 whoami`);
  expect(onlyListed.exitCode).toBe(255);
  expect(onlyListed.stderr).toContain('Permission denied');
  server.close();
});

test('a handshake timeout is one error, not an unhandled second one when the link drops', async () => {
  const sockets: net.Socket[] = [];
  const silent = net.createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const port = (silent.address() as net.AddressInfo).port;
  const result = await shell().exec(`ssh -o ConnectTimeout=1 -p ${port} root@127.0.0.1 true`);
  expect(result.exitCode).toBe(255);
  expect(result.stderr).toContain('Timed out while waiting for handshake');
  // The server hangs up afterwards; ssh2 reports that as a second error.
  sockets.forEach((socket) => socket.destroy());
  await new Promise((resolve) => setTimeout(resolve, 100));
  silent.close();
});
