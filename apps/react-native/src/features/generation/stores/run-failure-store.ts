import type { MediaProvenance } from '@/features/gallery/stores/media-store';
import type { PendingJob } from './pending-jobs-store';
import { create } from 'zustand';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import type { Workflow } from '@/features/workflow/types';

export type RunFailure = {
  kind: 'rejected' | 'failed' | 'uncertain' | 'save';
  message: string;
  nodeId?: string;
  retryable?: boolean;
  repair?: 'checkpoint' | 'size' | 'outputs' | 'sampler';
  /** A read-only link to the unconfirmed request or partially saved output.
   * Never a reason to submit another prompt. */
  pending?: Pick<PendingJob, 'promptId' | 'queuedAt' | 'serverId' | 'workflowId' | 'destination'>;
};

export interface RunSnapshot {
  producedBy?: MediaProvenance;
  server: Server;
  workflowId: string;
  workflow: Workflow;
  prompt: Workflow;
}

// Only the public failure description belongs in the UI. The exact request and the connection
// it targeted live in memory until dismissed, retried, or superseded, never in an error log.
const owners = new WeakMap<RunFailure, Server>();
const submissions = new WeakMap<RunFailure, RunSnapshot>();
const byWorkflow = create<Record<string, RunFailure>>(() => ({}));
const keyOf = (serverId: string, workflowId: string) => JSON.stringify([serverId, workflowId]);

export function reportRunFailure(
  serverId: string,
  workflowId: string,
  failure: RunFailure,
  snapshot?: RunSnapshot,
  source?: Server,
) {
  const display = { ...failure, retryable: !!snapshot };
  if (source) owners.set(display, source);
  if (snapshot) submissions.set(display, snapshot);
  byWorkflow.setState({ [keyOf(serverId, workflowId)]: display });
}

export function useRunFailure(serverId: string, workflowId: string) {
  return byWorkflow((state) => state[keyOf(serverId, workflowId)] as RunFailure | undefined);
}

export function currentFailure(server: Server, workflowId: string, failure: RunFailure) {
  if (byWorkflow.getState()[keyOf(server.id, workflowId)] !== failure) return false;
  const original = owners.get(failure);
  return !original || sameConnection(original, server);
}

/** A server can reuse a prompt ID. Keep the original submission time, too. */
export function sameAttempt(job: PendingJob, pending: RunFailure['pending']) {
  return (
    !!pending &&
    job.promptId === pending.promptId &&
    job.serverId === pending.serverId &&
    job.workflowId === pending.workflowId &&
    job.destination === pending.destination &&
    job.queuedAt === pending.queuedAt
  );
}

export function uncertainAttempt(server: Server, key: string) {
  const issue = byWorkflow.getState()[keyOf(server.id, key)];
  return issue?.kind === 'uncertain' && currentFailure(server, key, issue) ? issue.pending : undefined;
}

export function dismissRunFailure(serverId: string, workflowId: string, expected?: RunFailure) {
  const key = keyOf(serverId, workflowId);
  byWorkflow.setState((state) => {
    if (!state[key] || (expected && state[key] !== expected)) return state;
    const { [key]: _removed, ...rest } = state;
    return rest;
  }, true);
}

/** Don't reroute an earlier request to a new connection with the same logical server ID. */
export function retrySnapshot(server: Server, workflowId: string, failure: RunFailure) {
  if (byWorkflow.getState()[keyOf(server.id, workflowId)] !== failure) return;
  const snapshot = submissions.get(failure);
  if (snapshot?.workflowId === workflowId && sameConnection(snapshot.server, server)) return snapshot;
}

/** Use the same first failing node as promptRejectionMessage. Never guess from the node type. */
export function rejectedNode(body?: string): string | undefined {
  if (!body) return;
  try {
    const errors: unknown = JSON.parse(body)?.node_errors;
    if (!errors || typeof errors !== 'object') return;
    return Object.keys(errors).find((key) => {
      const issue = (errors as Record<string, { errors?: unknown }>)[key];
      return Array.isArray(issue?.errors) && issue.errors.length > 0;
    });
  } catch {
    return;
  }
}

/** Only classify the field on the first failing node. Other entries may be
 * downstream and their server-provided descriptions can contain private values. */
export function rejectedRepair(body: string | undefined, id: string | undefined, workflow: Workflow) {
  if (!body || !id) return;
  const node = workflow[id];
  if (!node) return;
  try {
    const first = JSON.parse(body)?.node_errors?.[id]?.errors?.[0];
    const input =
      first?.extra_info?.input_name ??
      (typeof first?.details === 'string' ? first.details.trim().split(/[\s:]/, 1)[0] : undefined);
    if (input === 'ckpt_name' && typeof node.inputs.ckpt_name === 'string') return 'checkpoint' as const;
    if (/sampler/i.test(node.class_type)) return 'sampler' as const;
  } catch {
    return;
  }
}
