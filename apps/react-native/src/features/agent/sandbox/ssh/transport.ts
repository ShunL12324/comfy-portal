import { Duplex } from 'readable-stream';

/**
 * The TCP socket an SSH session runs over. On a device this is
 * react-native-tcp-socket wrapped as a Node Duplex, which is what ssh2 expects
 * of a socket (it checks `writable` and `_readableState` before writing).
 * Tests swap in Node's own `net`.
 */
export type OpenSocket = (host: string, port: number, timeoutMs: number) => Promise<Duplex>;

let opener: OpenSocket | undefined;

export function setSocketOpener(open: OpenSocket | undefined) {
  opener = open;
}

export function openSocket(host: string, port: number, timeoutMs: number): Promise<Duplex> {
  return (opener ?? openTcpSocket)(host, port, timeoutMs);
}

function openTcpSocket(host: string, port: number, timeoutMs: number): Promise<Duplex> {
  // Loaded on use: a native module, and tests never reach it. It sets
  // module.exports itself, so there may be no `default` to unwrap.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = require('react-native-tcp-socket');
  const TcpSocket = (loaded.default ?? loaded) as typeof import('react-native-tcp-socket').default;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`connect to ${host} port ${port}: ${message}`));
    };
    let socket: TcpSocket;
    try {
      socket = TcpSocket.createConnection({ host, port }, () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(toDuplex(socket));
      });
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      return;
    }
    socket.once('error', (error: unknown) => fail(errorOf(error).message));
    timer = setTimeout(() => {
      if (settled) return;
      socket.destroy();
      fail('Operation timed out');
    }, timeoutMs);
  });
}

type TcpSocket = ReturnType<typeof import('react-native-tcp-socket').default.createConnection>;

/** On iOS the socket's errors are the native description as a bare string ("Connection refused"). */
function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(typeof error === 'string' ? error : String(error));
}

/** A connected react-native-tcp-socket as a Node stream, with the socket methods ssh2 calls. */
function toDuplex(socket: TcpSocket): Duplex {
  const duplex = new Duplex({
    read() {
      socket.resume();
    },
    write(chunk: Uint8Array, _encoding: string, callback: (error?: Error | null) => void) {
      socket.write(chunk, undefined, (error?: unknown) => callback(error ? errorOf(error) : null));
    },
    final(callback: (error?: Error | null) => void) {
      socket.end();
      callback();
    },
    destroy(error: Error | null, callback: (error: Error | null) => void) {
      socket.destroy();
      callback(error);
    },
  });
  socket.on('data', (data: Uint8Array | string) => {
    const chunk = typeof data === 'string' ? Buffer.from(data, 'latin1') : Buffer.from(data);
    if (!duplex.push(chunk)) socket.pause();
  });
  socket.on('end', () => duplex.push(null));
  socket.on('error', (error: unknown) => duplex.destroy(errorOf(error)));
  socket.on('close', () => duplex.destroy());
  Object.assign(duplex, {
    setNoDelay: (noDelay?: boolean) => socket.setNoDelay(noDelay),
    setKeepAlive: (enable?: boolean, delay?: number) => socket.setKeepAlive(enable, delay),
    setTimeout: (ms: number, callback?: () => void) => socket.setTimeout(ms, callback),
  });
  return duplex;
}
