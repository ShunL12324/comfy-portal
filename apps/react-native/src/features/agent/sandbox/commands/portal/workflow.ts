import { z } from 'zod';
import { pendingJobStorage, usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { prepareRunPrompt } from '@/features/workflow/services/run-prompt';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { WorkflowRecord } from '@/features/workflow/types';
import { parseWorkflowTemplate } from '@/features/workflow/utils/workflow-parser';
import { scrubText } from '@/utils/sentry-scrub';
import type { Server } from '@/features/server/types';
import { generateUUID } from '@/utils/uuid';
import { installIdReady } from '@/store/install-id';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { destinationOf, matchesJob } from '@/features/generation/utils/job-identity';
import { numberFlag, pick, PortalError, stringFlag, type Subcommand } from './core';
import { findServer } from './server';

type JobRecovery = typeof import('@/features/generation/services/job-recovery');
type Gallery = typeof import('@/features/gallery/stores/media-store');

const workflows = () => useWorkflowStore.getState();

export function findWorkflow(query: string, serverId?: string): WorkflowRecord {
  return pick(
    workflows().workflow.filter((record) => !serverId || record.serverId === serverId),
    query,
    'workflow',
    (record) => record.id,
    (record) => record.name,
  );
}

function graph(record: WorkflowRecord) {
  return Object.fromEntries(
    Object.entries(record.data).map(([id, node]) => [
      id,
      { class_type: node.class_type, inputs: node.inputs, ...(node._meta ? { _meta: node._meta } : {}) },
    ]),
  );
}

const isLink = (value: unknown) =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';

interface HistoryEntry {
  status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] };
  outputs?: Record<string, Record<string, unknown>>;
}

function outputsOf(entry: HistoryEntry) {
  return Object.entries(entry.outputs ?? {}).flatMap(([nodeId, output]) =>
    Object.entries(output).flatMap(([kind, items]) =>
      Array.isArray(items)
        ? items
            .filter((item): item is { filename: string; subfolder?: string; type?: string } => !!item?.filename)
            .map((item) => ({
              nodeId,
              kind,
              filename: item.filename,
              subfolder: item.subfolder || undefined,
              type: item.type,
            }))
        : [],
    ),
  );
}

// Server diagnostics can carry private inputs, a traceback, or the authenticated
// URL. Keep only the fields the Agent can use to fix the offending node.
function diagnosticText(server: Server) {
  return z.string().transform((value) => {
    const text = value.replace(/\bhttps?:\/\/[^\s"'<>]+/gi, '[redacted]');
    return scrubText(text, [server.host, server.token ?? '']).slice(0, 1000);
  });
}

function rejectionMessage(body: string | undefined, server: Server) {
  const fallback = 'The server rejected the workflow.';
  if (!body) return fallback;
  const text = diagnosticText(server);
  const problem = z.object({ type: text.optional(), message: text.optional() });
  const node = z.object({ class_type: text.optional(), errors: z.array(problem) });
  const rejection = z.object({
    error: z.union([text, z.object({ message: text.optional() })]).optional(),
    node_errors: z.record(text, node).optional(),
  });
  try {
    const { error, node_errors } = rejection.parse(JSON.parse(body));
    const reason = (typeof error === 'string' ? error : error?.message) || fallback;
    return node_errors ? reason + '\n' + JSON.stringify({ node_errors }).slice(0, 4000) : reason;
  } catch {
    return fallback;
  }
}

function executionFailure(failure: unknown, server: Server) {
  const text = diagnosticText(server);
  const detail = z
    .object({
      node_id: z.union([text, z.number()]).optional(),
      node_type: text.optional(),
      exception_type: text.optional(),
      exception_message: text.optional(),
    })
    .safeParse(failure);
  return detail.success && Object.keys(detail.data).length ? detail.data : 'execution failed';
}

// The Agent can stop waiting without cancelling a generation the server accepted.
// Race only the read, never the save. A late response has no side effects.
async function waitWithin<T>(
  ms: number,
  signal: AbortSignal | undefined,
  stopWaiting: () => boolean,
  read?: () => Promise<T>,
): Promise<T | undefined> {
  const interrupted = () => new PortalError(5, 'Stopped waiting. Check the queue before generating again.');
  if (signal?.aborted) throw interrupted();
  if (ms <= 0 || stopWaiting()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort!: () => void;
  let wake!: () => void;
  const deadline = new Promise<undefined>((resolve, reject) => {
    timer = setTimeout(() => resolve(undefined), ms);
    abort = () => reject(interrupted());
    wake = () => {
      if (stopWaiting()) resolve(undefined);
    };
    signal?.addEventListener('abort', abort, { once: true });
  });
  // A history request can outlive the whole wait. The queue and connection
  // can settle it independently, including during the interval between reads.
  const unsubscribeJobs = usePendingJobsStore.subscribe(wake);
  const unsubscribeServers = useServersStore.subscribe(wake);
  try {
    return await (read ? Promise.race([read(), deadline]) : deadline);
  } finally {
    unsubscribeJobs();
    unsubscribeServers();
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function resumePending(recovery: JobRecovery) {
  void recovery.reconcileAll().catch(() => {
    // The durable record remains available on the next foreground pass.
  });
}

export const workflowCommands: Subcommand[] = [
  {
    path: ['workflow', 'list'],
    usage: '[--server S]',
    summary: "workflows in the app's server lists",
    values: ['server'],
    max: 0,
    run: async ({ flags }) => {
      const server = stringFlag(flags, 'server');
      const serverId = server ? findServer(server).id : undefined;
      return workflows()
        .workflow.filter((record) => !serverId || record.serverId === serverId)
        .map((record) => ({
          id: record.id,
          name: record.name,
          serverId: record.serverId,
          nodes: Object.keys(record.data).length,
          lastUsed: record.lastUsed ? new Date(record.lastUsed).toISOString() : undefined,
        }));
    },
  },
  {
    path: ['workflow', 'get'],
    usage: '<workflow>',
    summary: 'a workflow graph (API format)',
    min: 1,
    max: 1,
    run: async ({ positional }) => graph(findWorkflow(positional[0])),
  },
  {
    path: ['workflow', 'add'],
    usage: '<server> <name> < api.json',
    summary: "add an API-format workflow to a server's list",
    min: 2,
    max: 2,
    run: async ({ positional, json }) => {
      const server = findServer(positional[0]);
      let data;
      try {
        data = parseWorkflowTemplate(json() as Record<string, unknown>);
      } catch (error) {
        if (error instanceof PortalError) throw error;
        throw new PortalError(4, error instanceof Error ? error.message : 'not an API-format workflow');
      }
      const id = workflows().addWorkflow({ name: positional[1], serverId: server.id, data, addMethod: 'clipboard' });
      return { id, name: positional[1], serverId: server.id, nodes: Object.keys(data).length };
    },
  },
  {
    path: ['workflow', 'set'],
    usage: '<workflow> <nodeId>.<input>=<json> …',
    summary: 'change node inputs (a value that is not JSON is taken as a string)',
    min: 2,
    run: async ({ positional }) => {
      const [query, ...assignments] = positional;
      const record = findWorkflow(query);
      const changes = assignments.map((assignment) => {
        const match = /^([^.=]+)\.([^=]+)=(.*)$/s.exec(assignment);
        if (!match) throw new PortalError(2, `"${assignment}" is not <nodeId>.<input>=<value>`);
        const [, nodeId, input, raw] = match;
        const node = record.data[nodeId];
        if (!node) throw new PortalError(3, `no node ${nodeId} in ${record.name}`);
        if (!(input in node.inputs))
          throw new PortalError(4, `node ${nodeId} (${node.class_type}) has no input "${input}"`);
        if (isLink(node.inputs[input]))
          throw new PortalError(
            4,
            `${nodeId}.${input} is wired to node ${(node.inputs[input] as [string, number])[0]}`,
          );
        let value: unknown = raw;
        try {
          value = JSON.parse(raw);
        } catch {
          // A bare word or sentence is a string input.
        }
        return { nodeId, input, from: node.inputs[input], to: value };
      });
      for (const change of changes) workflows().updateNodeInput(record.id, change.nodeId, change.input, change.to);
      return { workflow: record.name, changes };
    },
  },
  {
    path: ['workflow', 'run'],
    usage: '<workflow> [--wait] [--timeout 600]',
    summary: 'queue it like Generate; --wait returns the outputs, saved to the gallery',
    values: ['timeout'],
    booleans: ['wait'],
    min: 1,
    max: 1,
    run: async ({ positional, flags, signal }) => {
      // Validate before sending. An invalid wait argument must never create a job.
      const timeout = Math.min(numberFlag(flags, 'timeout') ?? 600, 3600) * 1000;
      const record = findWorkflow(positional[0]);
      const server = findServer(record.serverId);
      // Loaded on use: the generation pipeline pulls in the run screen's modules.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const recovery = require('@/features/generation/services/job-recovery') as JobRecovery;
      const workflow = record.data;
      const connected = () =>
        sameConnection(
          server,
          useServersStore.getState().servers.find((entry) => entry.id === server.id),
        );
      const requireConnection = () => {
        if (!connected())
          throw new PortalError(4, 'Server connection changed. Check the queue on the original server.');
      };
      const requireTarget = () => {
        if (signal?.aborted) throw new PortalError(5, 'Stopped before submission.');
        requireConnection();
        const source = workflows().workflow.find((entry) => entry.id === record.id && entry.serverId === server.id);
        if (source?.data !== workflow) throw new PortalError(4, 'Workflow changed. Read it again before generating.');
      };
      // The phone's bypasses apply here as they do on Generate.
      requireTarget();
      const { prompt, refusal } = await prepareRunPrompt(server.id, record.id, workflow);
      requireTarget();
      if (refusal) throw new PortalError(4, refusal.message);
      const client = recovery.getClient(server);
      // Recorded before the request, as Generate does, so the app's recovery
      // saves the results even if this call is interrupted.
      const localId = generateUUID();
      const queuedAt = Date.now();
      usePendingJobsStore.getState().addJob({
        promptId: localId,
        ...destinationOf(server),
        serverId: server.id,
        workflowId: record.id,
        queuedAt,
        workflowSnapshot: workflow,
      });
      try {
        await Promise.all([pendingJobStorage.flush(), installIdReady]);
        requireTarget();
      } catch (error) {
        usePendingJobsStore.getState().removeJob(server.id, localId, server.tokenSlot);
        if (error instanceof PortalError) throw error;
        throw new PortalError(1, 'Could not save the run before submission. Nothing was queued.');
      }
      let promptId: string;
      try {
        promptId = await client.queuePrompt(prompt, localId);
        if (!promptId || typeof promptId !== 'string') throw new Error('Missing prompt ID');
      } catch (error) {
        // Keep the native client lazy with the rest of the generation pipeline.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const errors = require('@/services/comfy-client') as typeof import('@/services/comfy-client');
        if (error instanceof errors.GenerationAbortedError || error instanceof errors.PromptRejectedError) {
          usePendingJobsStore.getState().removeJob(server.id, localId, server.tokenSlot);
          if (error instanceof errors.GenerationAbortedError)
            throw new PortalError(4, 'Server connection changed before submission. Review the connection first.');
          throw new PortalError(1, rejectionMessage(error.body, server));
        }

        // A lost response can still mean the server started the job. Only look
        // up the original ID. Recovery never sends another POST.
        resumePending(recovery);
        throw new PortalError(
          1,
          'This run may already be queued. Check the queue before generating again. Do not resubmit automatically.',
        );
      }
      const pending = () =>
        usePendingJobsStore
          .getState()
          .jobs.find(
            (item) =>
              matchesJob(item, server.id, promptId, server.tokenSlot) &&
              item.workflowId === record.id &&
              item.queuedAt === queuedAt,
          );
      try {
        if (promptId !== localId) {
          usePendingJobsStore.getState().replaceJobId(server.id, localId, promptId, server.tokenSlot);
          await pendingJobStorage.flush();
        }
        requireConnection();
        workflows().updateUsage(record.id);
        if (!flags.wait) return { promptId, server: server.name, status: 'queued' };

        // An accepted delete is not proof: the prompt may already be running.
        // Only recovery's successful queue read can record an absence.
        const removed = () => typeof pending()?.queueRemoval === 'object';
        const stopWaiting = () => !connected() || removed();
        const deadline = Date.now() + timeout;
        let entry: HistoryEntry | undefined;
        while (Date.now() < deadline && !stopWaiting()) {
          const history = await waitWithin<Record<string, HistoryEntry> | null>(
            deadline - Date.now(),
            signal,
            stopWaiting,
            () => client.getHistory(promptId),
          );
          requireConnection();
          if (Date.now() >= deadline) break;
          entry = history?.[promptId];
          if (entry?.status?.completed || entry?.status?.status_str === 'error') break;
          await waitWithin(Math.min(2000, deadline - Date.now()), signal, stopWaiting);
        }
        requireConnection();
        if (!entry?.status?.completed && entry?.status?.status_str !== 'error') {
          if (removed())
            return {
              promptId,
              server: server.name,
              status: 'removed',
              message:
                'Removed from the queue. Background recovery will check for late outputs. Do not resubmit automatically.',
            };
          return { promptId, server: server.name, status: 'running', waited: 'timed out' };
        }
        if (entry.status?.status_str === 'error') {
          const failure = entry.status.messages?.find(([kind]) => kind === 'execution_error')?.[1];
          return { promptId, server: server.name, status: 'error', error: executionFailure(failure, server) };
        }
        const job = pending();
        if (job) await recovery.finalizeJob(job, { workflow, joinInFlight: true });
        requireConnection();

        // A concurrent recovery can own the save or have finished earlier outputs.
        // The index includes both those outputs and the ones saved by this caller.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { useMediaStore } = require('@/features/gallery/stores/media-store') as Gallery;
        const indexed = useMediaStore
          .getState()
          .assets.filter(
            (asset) =>
              asset.serverId === server.id &&
              asset.workflowId === record.id &&
              asset.metadata?.promptId === promptId &&
              asset.metadata.destination === server.tokenSlot,
          ).length;
        return {
          promptId,
          server: server.name,
          status: 'success',
          outputs: outputsOf(entry),
          savedToGallery: indexed,
        };
      } catch (error) {
        if (error instanceof PortalError) throw error;
        requireConnection();
        // Transport errors can include the entire authenticated request URL.
        throw new PortalError(
          1,
          'Could not verify this run. Check the queue before generating again. Do not resubmit automatically.',
        );
      } finally {
        // This also covers non-waiting runs, timeouts and incomplete downloads.
        // Reconciliation owns further polling and never submits another prompt.
        if (pending()) resumePending(recovery);
      }
    },
  },
];
