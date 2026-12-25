import type { Server } from '@/features/server/types';

/** A destination is the opaque address revision, never the URL or the credential.
 * An original connection and its pre-upgrade jobs both have no revision. */
export interface JobDestination {
  destination?: string;
}

export function destinationOf(server: Pick<Server, 'tokenSlot'>): JobDestination {
  return server.tokenSlot ? { destination: server.tokenSlot } : {};
}

export function belongsToServer(
  record: JobDestination & { serverId: string },
  server?: Pick<Server, 'id' | 'tokenSlot'>,
): boolean {
  return !!server && record.serverId === server.id && record.destination === server.tokenSlot;
}

export function matchesJob(
  job: JobDestination & { serverId: string; promptId: string },
  serverId: string,
  promptId: string,
  destination?: string,
): boolean {
  return job.serverId === serverId && job.promptId === promptId && job.destination === destination;
}

/** A prompt ID is unique only on its original server. Never use this internal key in visible copy. */
export function runKeyFor(promptId: string, destination?: string): string {
  return destination ? JSON.stringify([destination, promptId]) : promptId;
}
