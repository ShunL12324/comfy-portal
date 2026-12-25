import type { Server } from '@/features/server/types';
import { sameServerAddress } from '@/features/server/utils/connection-identity';

type Target = Pick<Server, 'id' | 'host' | 'port' | 'useSSL' | 'tokenSlot'>;

// Only a pre-vault list read from disk can supply an unmigrated copy. Keep it out of
// Server.token, which clients use immediately, including while the keychain is locked.
const pending = new Map<string, Target & { token: string }>();

export function restoreLegacyServerTokens(servers: readonly Server[]) {
  pending.clear();
  for (const { id, host, port, useSSL, tokenSlot, token } of servers) {
    if (!tokenSlot && typeof token === 'string' && token.trim()) {
      pending.set(id, { id, host, port, useSSL, token });
    }
  }
}

export function legacyServerToken(server: Target) {
  const entry = pending.get(server.id);
  return entry && !server.tokenSlot && sameServerAddress(entry, server) ? entry.token : undefined;
}

export function forgetLegacyServerToken(id: string) {
  pending.delete(id);
}
