import type { QueueTarget } from '@/features/generation/utils/queue-target';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import type { Workflow } from '@/features/workflow/types';
import { WorkflowHistory, type InputChange } from './workflow-history';

export type RunConnection = Pick<Server, 'id' | 'host' | 'port' | 'useSSL' | 'token' | 'tokenSlot'>;

/** The capability stays here in memory. Only a predicate, never a credential, is exposed on the proposal. */
export function matchRunConnection({ id, host, port, useSSL, token, tokenSlot }: RunConnection) {
  const destination = { id, host, port, useSSL, token, tokenSlot };
  return (next?: RunConnection) => sameConnection(destination, next);
}

export type WorkflowProposal =
  | {
      kind: 'edit';
      changes: InputChange[];
      matches: ReturnType<typeof matchRunConnection>;
      matchesWorkflow: (workflow: Workflow) => boolean;
    }
  | {
      kind: 'choose';
      nodes: string[];
      matchesWorkflow: (workflow: Workflow) => boolean;
      matches: ReturnType<typeof matchRunConnection>;
    }
  | { kind: 'run'; matchesWorkflow: (workflow: Workflow) => boolean; matches: ReturnType<typeof matchRunConnection> };
export type Decision = 'accept' | 'cancel' | 'reread' | { nodeId: string };

export function isCurrent(proposal: WorkflowProposal, data: Workflow | undefined, server?: RunConnection) {
  return !!data && proposal.matchesWorkflow(data) && proposal.matches(server);
}

export type Attempt = QueueTarget & { queuedAt: number };
export type AssistantRun = { target?: Attempt; settled: boolean };
export type RunObserver = (state: AssistantRun) => void;
export type QueueFromChat = (report: RunObserver) => void | boolean;

/** A pending call belongs to its conversation, not to a mounted editor. Stop also releases its promise. */
export class WorkflowReview {
  readonly history = new WorkflowHistory();
  private pending = new Map<string, { proposal: WorkflowProposal; finish: (decision: Decision) => void }>();
  private listeners = new Set<() => void>();
  private run?: QueueFromChat;
  private receipts = new Map<string, AssistantRun>();

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };

  bindRun(run: QueueFromChat) {
    this.run = run;
    return () => {
      if (this.run === run) this.run = undefined;
    };
  }

  // Keep the handle out of the model transcript. The local pre-submit token
  // can be replaced by a server receipt. Retired cards never absorb that update.
  generate(callId: string) {
    if (!this.run || this.receipts.has(callId)) return false;
    let state: AssistantRun = { settled: false };
    this.receipts.set(callId, state);
    const started =
      this.run((next) => {
        if (this.receipts.get(callId) !== state || state.settled) return;
        state = next;
        this.receipts.set(callId, next);
        this.listeners.forEach((notify) => notify());
      }) !== false;
    if (!started) this.receipts.delete(callId);
    this.listeners.forEach((notify) => notify());
    return started;
  }

  receipt(callId: string) {
    return this.receipts.get(callId);
  }

  get(callId: string) {
    return this.pending.get(callId)?.proposal;
  }

  get waiting() {
    return this.pending.size > 0;
  }

  request(callId: string, proposal: WorkflowProposal, signal?: AbortSignal): Promise<Decision> {
    if (signal?.aborted || this.pending.has(callId)) return Promise.resolve('cancel');
    return new Promise((resolve) => {
      const abort = () => finish('cancel');
      const finish = (decision: Decision) => {
        signal?.removeEventListener('abort', abort);
        this.pending.delete(callId);
        this.listeners.forEach((notify) => notify());
        resolve(decision);
      };
      this.pending.set(callId, { proposal, finish });
      signal?.addEventListener('abort', abort, { once: true });
      this.listeners.forEach((notify) => notify());
    });
  }

  decide(callId: string, decision: Decision) {
    const current = this.pending.get(callId);
    if (!current) return;
    if (
      typeof decision === 'object' &&
      (current.proposal.kind !== 'choose' || !current.proposal.nodes.includes(decision.nodeId))
    )
      return;
    if (decision === 'accept' && current.proposal.kind === 'choose') return;
    current.finish(decision);
  }

  clear() {
    this.pending.forEach(({ finish }) => finish('cancel'));
    this.receipts.clear();
    this.listeners.forEach((notify) => notify());
    this.history.clear();
  }
}

// Keep recent undo stacks across leaving and reopening Run. An outstanding review survives until answered or stopped.
const sessions = new Map<string, WorkflowReview>();
export function workflowReview(serverId: string, workflowId: string) {
  const key = JSON.stringify([serverId, workflowId]);
  const review = sessions.get(key) ?? new WorkflowReview();
  sessions.delete(key);
  sessions.set(key, review);
  for (const [id, session] of sessions) {
    if (sessions.size <= 20) break;
    if (!session.waiting && session !== review) sessions.delete(id);
  }
  return review;
}
