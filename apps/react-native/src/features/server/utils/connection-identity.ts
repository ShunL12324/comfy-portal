import type { Server } from '@/features/server/types';

type Address = Pick<Server, 'host' | 'port' | 'useSSL'>;
type Endpoint = Address & Pick<Server, 'id' | 'token' | 'tokenSlot'>;

export function sameServerAddress(a: Address, b: Address): boolean {
  return a.host === b.host && a.port === b.port && a.useSSL === b.useSSL;
}

/** Compare in memory. A name edit or a metric update doesn't change where a request goes. */
export function sameConnection(a?: Endpoint, b?: Endpoint): boolean {
  return !!a && !!b && a.id === b.id && sameServerAddress(a, b) && a.tokenSlot === b.tokenSlot && a.token === b.token;
}
