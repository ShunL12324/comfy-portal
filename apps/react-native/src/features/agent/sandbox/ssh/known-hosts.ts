/**
 * OpenSSH known_hosts, kept in the sandbox (~/.ssh/known_hosts): one line per
 * host, `host type base64` or `[host]:port type base64` for other ports.
 * Hashed (`|1|`) entries from a real known_hosts are skipped, not misread.
 */
export type HostCheck = 'known' | 'unknown' | 'changed';

export function hostPattern(host: string, port: number) {
  return port === 22 ? host : `[${host}]:${port}`;
}

/** The key's type and base64 from the raw blob ssh2 hands the host verifier. */
export function describeHostKey(blob: Uint8Array) {
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const length = view.getUint32(0);
  const type = new TextDecoder().decode(blob.subarray(4, 4 + length));
  return { type, base64: Buffer.from(blob).toString('base64') };
}

export function checkHost(knownHosts: string, host: string, port: number, base64: string, type: string): HostCheck {
  const pattern = hostPattern(host, port);
  let sawHost = false;
  for (const line of knownHosts.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('|')) continue;
    const [hosts, keyType, key] = trimmed.split(/\s+/);
    if (!hosts?.split(',').includes(pattern)) continue;
    if (keyType === type && key === base64) return 'known';
    if (keyType === type) sawHost = true;
  }
  return sawHost ? 'changed' : 'unknown';
}

export function hostLine(host: string, port: number, type: string, base64: string) {
  return `${hostPattern(host, port)} ${type} ${base64}\n`;
}
