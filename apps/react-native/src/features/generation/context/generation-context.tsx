import type { QueueTarget } from '../utils/queue-target';
import { submittedSeed } from '@/features/workflow/utils/seed-control';
import type { MediaProvenance } from '@/features/gallery/stores/media-store';
import { destinationOf, runKeyFor } from '@/features/generation/utils/job-identity';
import { diag } from '@/utils/diagnostics';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { isLostRunOnScreen, useLostRunsStore } from '../stores/lost-runs-store';
import {
  dismissRunFailure,
  rejectedNode,
  rejectedRepair,
  sameAttempt,
  uncertainAttempt,
  reportRunFailure,
  retrySnapshot,
  type RunFailure,
  type RunSnapshot,
} from '../stores/run-failure-store';

import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { Node } from '@/features/workflow/types';
import {
  ComfyClient,
  ExecutionError,
  GenerationAbortedError,
  PromptRejectedError,
  QueueResponse,
  type StopSupport,
} from '@/services/comfy-client';
import { draftKey, getRunDraft } from '@/features/workflow/stores/run-draft';
import { applyRandomSeeds, prepareRunPrompt } from '@/features/workflow/services/run-prompt';
import { showToast } from '@/utils/toast';
import { generateUUID } from '@/utils/uuid';

import { observeSubmission } from '../stores/job-activity';
import { pendingJobStorage, usePendingJobsStore } from '../stores/pending-jobs-store';
import { deleteQueuedJobs, finalizeJob, getClient, reconcileAll, watchJobOutputs } from '../services/job-recovery';
import { queueCount } from '../utils/queue-items';
import {
  RunPhase,
  RunResults,
  type SavedResults,
  openSavedRun,
  resultSaved,
  resultsFound,
  resultsSettled,
} from '../utils/run-results';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type GenerationPhase = RunPhase;

type OnAccepted = (promptId: string) => void;
// For an inline receipt. This is only an identity, never evidence of acceptance.
type OnAttempt = (target: QueueTarget & { queuedAt: number }) => void;

interface GenerationActions {
  generate: (
    workflow: Record<string, Node>,
    workflowId: string,
    serverId: string,
    onAccepted?: OnAccepted,
    retry?: RunFailure,
    reuseAssetId?: string,
    origin?: MediaProvenance,
    onAttempt?: OnAttempt,
  ) => Promise<void>;
  isSubmitting: () => boolean;
  reset: () => void;
  /** Stops this one running job; throws when it couldn't, leaving the job as it was. */
  cancel: (promptId: string) => Promise<void>;
  /**
   * Reads the server's queue count now and follows it from then on (the socket's status frames carry every
   * change, other devices' jobs included), so the count beside Generate is what the Queue sheet lists.
   */
  refreshQueueCount: () => Promise<void>;
  /** Whether the screen's server can stop a single job (old ComfyUI can only stop everything). */
  stopSupport: () => Promise<StopSupport>;
  getQueue: () => Promise<QueueResponse>;
  deleteQueueItems: (promptIds: string[]) => Promise<void>;
  clearQueue: () => Promise<void>;
  setGeneratedMedia: (next: React.SetStateAction<SavedResults>) => void;
}

// ---------------------------------------------------------------------------
// Contexts (split for render performance)
// ---------------------------------------------------------------------------

interface GenerationStatus extends RunResults {
  /** The last visible files while all slots of the next job are still empty. */
  previousResults?: SavedResults;
  activeRunId?: string;
  /** Server-assigned identity of the run displayed in the progress block. */
  activePromptId?: string;
  /** Latest accepted request that is still waiting, independent of the node executing for an older run. */
  waitingPromptId?: string;
  outstanding: number;
  status: GenerationPhase;
  currentNodeId?: string;
}

/**
 * The queue and the submit lock, in a context of their own: the count changes with every socket status frame and
 * the lock twice per press. Only the toolbar and the waiting notice need to hear about either.
 */
interface GenerationQueue {
  queueRemaining: number;
  /**
   * The submit lock is held: from the preflight until the server accepts or refuses the prompt. Generate shows
   * "Submitting" and ignores presses meanwhile; once accepted another run may be queued without waiting for this
   * one's images.
   */
  submitting: boolean;
}

/** What a node card shows of the run: the phase and the node executing. Changes only when one of them does. */
interface GenerationNodeRun {
  status: GenerationPhase;
  currentNodeId?: string;
}

interface GenerationProgress {
  progress: { value: number; max: number };
  nodeProgress: { completed: number; total: number };
  downloadProgress: number;
  files?: { saved: number; total: number };
}

interface LiveRun {
  activity: ReturnType<typeof observeSubmission>;
  id: string;
  promptId?: string;
  status: Exclude<RunPhase, 'idle'>;
  client: ComfyClient;
  currentNodeId?: string;
  progress: GenerationProgress;
  lastPercent: number;
}

const GenerationStatusContext = createContext<GenerationStatus | null>(null);
const GenerationQueueContext = createContext<GenerationQueue | null>(null);
const GenerationNodeRunContext = createContext<GenerationNodeRun | null>(null);
const GenerationProgressContext = createContext<GenerationProgress | null>(null);
const GenerationActionsContext = createContext<GenerationActions | null>(null);

const INITIAL_PROGRESS: GenerationProgress = {
  progress: { value: 0, max: 0 },
  nodeProgress: { completed: 0, total: 0 },
  downloadProgress: 0,
};

// Minimum percentage change to trigger a sampler progress re-render
const PROGRESS_THRESHOLD_PERCENT = 5;

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function GenerationProvider({
  children,
  serverId,
}: {
  children: React.ReactNode;
  /** The screen's server: the queue reads it before this screen has generated anything. */
  serverId?: string;
}) {
  const [status, setStatus] = useState<GenerationStatus>({
    status: 'idle',
    outstanding: 0,
    resultsKey: '',
    generatedMedia: [],
    pendingResults: 0,
  });
  const [progress, setProgress] = useState<GenerationProgress>(INITIAL_PROGRESS);
  const [queue, setQueue] = useState<GenerationQueue>({ queueRemaining: 0, submitting: false });

  const lastServerIdRef = useRef<string | null>(null);
  // The synchronous guard covers taps in the same render, including the Agent's approval card.
  const submittingRef = useRef<object | null>(null);
  const isSubmitting = useCallback(() => !!submittingRef.current, []);
  // A queued sibling must not clear a running node's progress. Each callback below owns just
  // its run. Removing the run also invalidates late socket and native download callbacks.
  const runs = useRef(new Map<string, LiveRun>());
  const publish = useCallback((run: LiveRun) => {
    if (runs.current.get(run.id) !== run) return;
    run.activity.report(run);
    // A newer queued request must not take the header away from a job
    // that is already executing, even before we know its first node.
    const live = [...runs.current.values()];
    const waiting = live.findLast((item) => item.status === 'queued');
    const active = run.status !== 'queued' ? run : (live.find((item) => item.status !== 'queued') ?? waiting ?? run);
    const { id, promptId, status, currentNodeId, progress } = active;
    const outstanding = live.length;
    const waitingPromptId = waiting?.promptId;
    setStatus((prev) =>
      prev.activeRunId === id &&
      prev.status === status &&
      prev.currentNodeId === currentNodeId &&
      prev.waitingPromptId === waitingPromptId &&
      prev.outstanding === outstanding
        ? prev
        : {
            ...prev,
            activeRunId: id,
            activePromptId: promptId,
            waitingPromptId,
            status,
            currentNodeId,
            outstanding,
          },
    );
    setProgress(progress);
  }, []);

  const reset = useCallback(() => {
    runs.current.clear();
    setStatus((prev) => ({
      ...prev,
      status: 'idle',
      activeRunId: undefined,
      activePromptId: undefined,
      waitingPromptId: undefined,
      currentNodeId: undefined,
      outstanding: 0,
      pendingResults: 0,
    }));
    setProgress(INITIAL_PROGRESS);
  }, []);

  // ---------------------------------------------------------------------------
  // Queue operations
  // ---------------------------------------------------------------------------

  // The count beside Generate. One setter for both sources, the socket and `/queue`, so they can't disagree;
  // an unchanged count keeps the state object.
  const setQueueRemaining = useCallback((queueRemaining: number) => {
    setQueue((prev) => (prev.queueRemaining === queueRemaining ? prev : { ...prev, queueRemaining }));
  }, []);
  // The client whose status frames feed the count, so unmounting releases only its own listener.
  const queueClientRef = useRef<ComfyClient | null>(null);
  const followQueue = useCallback(
    (client: ComfyClient) => {
      client.onQueueUpdate = setQueueRemaining;
      queueClientRef.current = client;
    },
    [setQueueRemaining],
  );

  const screenServerIdRef = useRef(serverId);
  useEffect(() => {
    screenServerIdRef.current = serverId;
  }, [serverId]);

  /** Client for the server this screen is generating against, else the screen's own server. */
  const currentServer = useCallback(() => {
    const id = lastServerIdRef.current ?? screenServerIdRef.current;
    if (!id) return undefined;
    return useServersStore.getState().servers.find((s) => s.id === id);
  }, []);
  const currentClient = useCallback(() => {
    const server = currentServer();
    return server ? getClient(server) : undefined;
  }, [currentServer]);

  // Only the job named: a global interrupt would stop whatever runs, possibly another device's job.
  // No reset here: the run this screen awaits, if it was this one, ends as aborted and resets itself.
  const cancel = useCallback(
    async (promptId: string) => {
      const client = currentClient();
      if (!client) throw new Error('No server to stop the job on');
      await client.interrupt(promptId);
      // Retire the interrupted job from the pending registry rather than leaving
      // it for the next foreground pass.
      void reconcileAll();
    },
    [currentClient],
  );

  const stopSupport = useCallback(async (): Promise<StopSupport> => {
    const client = currentClient();
    return client ? client.stopSupport() : { ok: false, reason: 'No server is selected for this workflow' };
  }, [currentClient]);

  // Reuse queue reads made by Results and the queue sheet. A snapshot may
  // confirm execution, but cannot undo a later socket event or change jobs.
  const readQueue = useCallback(
    async (client: ComfyClient) => {
      const waiting = [...runs.current.values()].filter((run) => run.client === client && run.status === 'queued');
      const queue = await client.getQueue();
      if (currentClient() !== client) throw new Error('Server connection changed');
      setQueueRemaining(queueCount(queue));
      for (const run of waiting) {
        if (run.status !== 'queued' || runs.current.get(run.id) !== run) continue;
        if (queue.queue_running.some((item) => item[1] === run.promptId)) {
          run.status = 'generating';
          publish(run);
        }
      }
      return queue;
    },
    [currentClient, publish, setQueueRemaining],
  );

  const getQueue = useCallback(async (): Promise<QueueResponse> => {
    const client = currentClient();
    // No client is not an empty queue: the sheet must not claim "empty" for a server it never asked.
    if (!client) throw new Error('No server to read the queue from');
    return readQueue(client);
  }, [currentClient, readQueue]);

  const refreshQueueCount = useCallback(async () => {
    const client = currentClient();
    if (!client) return;
    followQueue(client);
    // Best effort: the socket only keeps the count current; the read below sets it either way.
    client.connect().catch(() => diag('gen', 'queue socket failed'));
    try {
      await readQueue(client);
    } catch {
      // Unreachable: keep the last count rather than claim an empty queue.
      diag('gen', 'queue count read failed');
    }
  }, [currentClient, followQueue, readQueue]);

  const deleteQueueItems = useCallback(
    async (promptIds: string[]) => {
      const server = currentServer();
      if (!server) throw new Error('No server to remove jobs from');
      await deleteQueuedJobs(server, promptIds);
    },
    [currentServer],
  );

  const clearQueue = useCallback(async () => {
    await currentClient()?.clearQueue();
  }, [currentClient]);

  // ---------------------------------------------------------------------------
  // Media
  // ---------------------------------------------------------------------------

  const setGeneratedMedia = useCallback((change: React.SetStateAction<SavedResults>) => {
    setStatus((prev) => {
      if (typeof change !== 'function') {
        const selected = openSavedRun(prev, change);
        return { ...prev, ...selected, assetIds: selected.assetIds, previousResults: undefined };
      }
      // A delete may target an older batch while a new batch is still downloading.
      const next = change(prev);
      const previous = prev.previousResults && change(prev.previousResults);
      if (next === prev && previous === prev.previousResults) return prev;
      return {
        ...prev,
        ...next,
        previousResults: previous?.generatedMedia.length ? previous : undefined,
      };
    });
  }, []);

  /** Apply a run-results transition, keeping the state object when nothing changed. */
  const updateResults = useCallback((transition: (prev: RunResults) => RunResults) => {
    setStatus((prev) => {
      const next = transition(prev);
      if (next === prev) return prev;
      if (next.generatedMedia.length) return { ...prev, ...next, assetIds: next.assetIds, previousResults: undefined };
      // Slot discovery precedes actual file writes. If every download fails, return
      // to the last saved batch. Never replace even one successfully saved file.
      if (next.pendingResults && prev.generatedMedia.length) {
        const { resultsKey, generatedMedia, assetIds } = prev;
        return { ...prev, ...next, assetIds: next.assetIds, previousResults: { resultsKey, generatedMedia, assetIds } };
      }
      if (!next.pendingResults && prev.previousResults) {
        return { ...prev, ...next, ...prev.previousResults, previousResults: undefined };
      }
      return { ...prev, ...next, assetIds: next.assetIds };
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Client management
  // ---------------------------------------------------------------------------
  //
  // Clients live in the job-recovery registry, not here. Tying them to this
  // provider meant navigating away from the run screen disconnected mid-flight
  // generations and their results never reached the gallery.

  const attachClient = useCallback(
    (serverId: string) => {
      const server = useServersStore.getState().servers.find((s) => s.id === serverId);
      if (!server) return undefined;
      const client = getClient(server);
      followQueue(client);
      lastServerIdRef.current = serverId;
      return client;
    },
    [followQueue],
  );

  // Catch up on anything that finished while this screen wasn't mounted, and
  // release our queue-update closure so the module-level client doesn't retain
  // a dead provider's setState.
  useEffect(() => {
    void reconcileAll();
    return () => {
      // Another screen on the same server may have taken the listener since; leave its own alone.
      const client = queueClientRef.current;
      if (client?.onQueueUpdate === setQueueRemaining) client.onQueueUpdate = undefined;
    };
  }, [setQueueRemaining]);

  // ---------------------------------------------------------------------------
  // Generate
  // ---------------------------------------------------------------------------

  const generate = useCallback(
    async (
      workflow: Record<string, Node>,
      workflowId: string,
      serverId: string,
      onAccepted?: OnAccepted,
      retry?: RunFailure,
      reuseAssetId?: string,
      origin?: MediaProvenance,
      onAttempt?: OnAttempt,
    ) => {
      if (submittingRef.current) {
        diag('gen', 'ignored: submit in flight', { workflowId });
        return;
      }
      const findServer = () => useServersStore.getState().servers.find((s) => s.id === serverId);
      const server = findServer();
      const client = attachClient(serverId);
      if (!client || !server) {
        showToast.error('Error', 'Server not found');
        return;
      }

      // Server, pending jobs and saved outputs use the real binding. Editing,
      // seed choices, bypasses and a retry belong only to this particular copy.
      const editorKey = reuseAssetId === undefined ? workflowId : draftKey(serverId, workflowId, reuseAssetId);
      const pendingAttempt = uncertainAttempt(server, editorKey);
      if (pendingAttempt && usePendingJobsStore.getState().jobs.some((job) => sameAttempt(job, pendingAttempt))) {
        showToast.info('Check the queue before submitting again.');
        void reconcileAll();
        return;
      }
      const previous = retry && retrySnapshot(server, editorKey, retry);
      if (retry && !previous) {
        dismissRunFailure(serverId, editorKey, retry);
        showToast.error('Run changed', 'Check the connection and workflow before generating again.');
        return;
      }
      const record = () =>
        useWorkflowStore.getState().workflow.find((p) => p.id === workflowId && p.serverId === serverId);
      const initial = record();
      const current = () => sameConnection(server, findServer()) && (!initial || !!record());
      let expected = workflow;
      const canSubmit = () => {
        if (
          current() &&
          (reuseAssetId === undefined || (initial && getRunDraft(serverId, workflowId, reuseAssetId) === expected))
        )
          return true;
        showToast.error('Run changed', 'Check the connection and workflow before generating again.');
        return false;
      };
      if (!canSubmit()) return;
      // Chosen up front so the job can be recorded before the request goes
      // out — a lost response must not orphan a running generation.
      const localPromptId = generateUUID();
      let promptId = localPromptId;
      let queuedAt = 0;
      const pending = () => ({ promptId, serverId, workflowId, queuedAt, ...destinationOf(server) });

      // Set once the prompt is queued: this run's outputs reach the result
      // list from whichever finalize pass saves them, one by one.
      let runKey: string | undefined;
      let unwatchOutputs: (() => void) | undefined;

      const submit = {};
      submittingRef.current = submit;
      setQueue((prev) => (prev.submitting ? prev : { ...prev, submitting: true }));
      const endSubmit = () => {
        if (submittingRef.current !== submit) return;
        submittingRef.current = null;
        setQueue((prev) => (prev.submitting ? { ...prev, submitting: false } : prev));
      };
      const run: LiveRun = {
        activity: observeSubmission(pending),
        id: localPromptId,
        client,
        status: 'queued',
        progress: INITIAL_PROGRESS,
        lastPercent: 0,
      };
      let snapshot: RunSnapshot | undefined;
      let executionError: unknown;
      let sent = false;
      const fail = (failure: RunFailure, retry?: RunSnapshot) => {
        if (!current()) return;
        reportRunFailure(serverId, editorKey, failure, retry, server);
        if (!isLostRunOnScreen(serverId, workflowId)) {
          showToast.error(initial?.name ? `Generation failed · ${initial.name}` : 'Generation failed', failure.message);
        }
      };
      try {
        if (!previous) {
          const { refusal } = await prepareRunPrompt(serverId, editorKey, workflow);
          if (!canSubmit()) return;
          if (refusal) {
            showToast.error(refusal.title, refusal.message);
            return;
          }
          applyRandomSeeds(editorKey);
          if (reuseAssetId !== undefined) {
            const edited = getRunDraft(serverId, workflowId, reuseAssetId);
            if (!edited) return;
            expected = edited;
          }
        }

        // An explicit retry resubmits the exact graph and seeds, without overwriting later edits.
        const workflowForExecution =
          previous?.workflow ?? (reuseAssetId !== undefined ? expected : (record()?.data ?? workflow));
        const prepared = previous
          ? { prompt: previous.prompt, refusal: null }
          : await prepareRunPrompt(serverId, editorKey, workflowForExecution);
        if (!canSubmit()) return;
        if (prepared.refusal) {
          showToast.error(prepared.refusal.title, prepared.refusal.message);
          return;
        }
        const promptForQueue = prepared.prompt;
        const seed = submittedSeed(promptForQueue);
        const producedBy = previous?.producedBy ?? (seed === undefined ? origin : { ...origin, seed });
        snapshot = {
          producedBy,
          workflow: workflowForExecution,
          prompt: promptForQueue,
          workflowId: editorKey,
          server,
        };
        dismissRunFailure(serverId, editorKey);
        useLostRunsStore.getState().clear(serverId, workflowId);
        // Best-effort: the socket only carries live progress. If it can't be
        // proven live (proxy that won't upgrade /ws, flaky network) the prompt
        // still queues over HTTP and the client's watchdog finishes it —
        // better than refusing to generate at all.
        const live = await client.ensureLive();

        if (!canSubmit()) return;
        queuedAt = Date.now();
        run.activity.report();
        usePendingJobsStore.getState().addJob({
          ...destinationOf(server),
          promptId: localPromptId,
          serverId,
          workflowId,
          queuedAt,
          ...(reuseAssetId ? { reuseAssetId } : {}),
          ...(producedBy ? { producedBy } : {}),
          workflowSnapshot: workflowForExecution,
        });

        try {
          await pendingJobStorage.flush();
        } catch (error) {
          // No request has been sent. An uncommitted placeholder cannot become a lost run.
          usePendingJobsStore.getState().removeJob(serverId, localPromptId, server.tokenSlot);
          throw error;
        }
        if (!canSubmit()) {
          usePendingJobsStore.getState().removeJob(serverId, localPromptId, server.tokenSlot);
          return;
        }
        let completion: Promise<void>;
        try {
          onAttempt?.({ ...pending(), reuseAssetId });
          sent = true;
          ({ promptId, completion } = await client.submitPrompt(promptForQueue, localPromptId, {
            onExecutionStart: () => {
              if (!current() || run.status !== 'queued') return;
              run.status = 'generating';
              publish(run);
            },
            onProgress: (value, max) => {
              if (!current() || run.status === 'downloading' || !max) return;
              const percent = (value / max) * 100;
              if (
                run.status === 'generating' &&
                value !== 1 &&
                value !== max &&
                Math.abs(percent - run.lastPercent) < PROGRESS_THRESHOLD_PERCENT
              )
                return;
              run.status = 'generating';
              run.lastPercent = percent;
              run.progress = { ...run.progress, progress: { value, max } };
              publish(run);
            },
            onNodeStart: (nodeId) => {
              // ComfyUI may repeat progress_state for the same running node.
              if (!current() || run.status === 'downloading' || run.currentNodeId === nodeId) return;
              run.status = 'generating';
              run.currentNodeId = nodeId;
              run.lastPercent = 0;
              run.progress = { ...run.progress, progress: INITIAL_PROGRESS.progress };
              publish(run);
            },
            onNodeComplete: (_nodeId, total, completed) => {
              if (!current() || run.status === 'downloading') return;
              run.status = 'generating';
              run.progress = { ...run.progress, nodeProgress: { completed, total } };
              publish(run);
            },
          }));
          diag('gen', 'queued', { promptId, requested: localPromptId, live, socket: client.isConnected() });
        } catch (error) {
          diag('gen', 'queue failed', { promptId: localPromptId, rejected: error instanceof PromptRejectedError });
          // Only an explicit refusal proves nothing was queued. A transport
          // error may have been delivered anyway, so keep that job pending and
          // let reconciliation find out.
          if (error instanceof PromptRejectedError || error instanceof GenerationAbortedError) {
            usePendingJobsStore.getState().removeJob(serverId, localPromptId, server.tokenSlot);
          }
          throw error;
        } finally {
          endSubmit();
        }
        // A disconnect can reject completion while the server-assigned ID is still being persisted.
        // Observe it now. The await below still handles the original outcome.
        void completion.catch(() => {});
        run.activity.report(run);
        // Match a late acceptance to its original destination even if it is no longer visible.
        if (promptId !== localPromptId) {
          usePendingJobsStore.getState().replaceJobId(serverId, localPromptId, promptId, server.tokenSlot);
          onAttempt?.({ ...pending(), reuseAssetId });
        }
        if (!current()) {
          if (promptId !== localPromptId) await pendingJobStorage.flush();
          void reconcileAll();
          return;
        }
        // The pending registry protects the POST. The progress UI represents accepted
        // jobs only, so a refusal cannot replace an earlier job's progress or its result.
        run.promptId = promptId;
        runs.current.set(run.id, run);
        publish(run);
        onAccepted?.(promptId);
        // Some proxies never open a socket. Read the queue once after acceptance in that case.
        if (!live) void refreshQueueCount();
        // Before awaiting completion: back from the background, a reconcile
        // pass can save the outputs before this path gets to them.
        const key = runKeyFor(promptId, server.tokenSlot);
        runKey = key;
        unwatchOutputs = watchJobOutputs(
          serverId,
          promptId,
          {
            onResultsFound: (count) => {
              if (!current()) return;
              if (count > 0) {
                run.status = 'downloading';
                run.currentNodeId = undefined;
                run.progress = { ...run.progress, downloadProgress: 0, files: { saved: 0, total: count } };
                publish(run);
              }
              updateResults((prev) => resultsFound(prev, key, count));
            },
            onDownloadProgress: (dlProgress) => {
              if (!current()) return;
              run.status = 'downloading';
              run.currentNodeId = undefined;
              run.progress = { ...run.progress, downloadProgress: dlProgress };
              publish(run);
            },
            onSaved: (uri) => {
              if (!current()) return;
              const files = run.progress.files;
              if (files && files.saved < files.total) {
                run.progress = { ...run.progress, files: { ...files, saved: files.saved + 1 } };
                publish(run);
              }
              updateResults((prev) => resultSaved(prev, key, uri));
            },
          },
          server.tokenSlot,
        );
        if (promptId !== localPromptId) await pendingJobStorage.flush();

        // A server-reported failure still has to go through finalize: nodes
        // that completed before the error wrote real outputs.
        try {
          await completion;
          diag('gen', 'completed', { promptId });
        } catch (error) {
          diag('gen', 'await ended', {
            promptId,
            aborted: error instanceof GenerationAbortedError,
          });
          // An abort means we stopped listening, not that the run stopped —
          // hand the job to reconciliation rather than chasing it here.
          if (error instanceof GenerationAbortedError) throw error;
          executionError = error;
        }

        if (!current()) {
          void reconcileAll();
          return;
        }
        if (reuseAssetId === undefined) useWorkflowStore.getState().updateUsage(workflowId);

        // Results already reached the list as they were saved. If a reconcile
        // pass owns the job, wait for it so the run stays "saving" until done.
        const savedPaths = await finalizeJob(
          { promptId, serverId, workflowId, queuedAt, ...(producedBy ? { producedBy } : {}), ...destinationOf(server) },
          { workflow: workflowForExecution, joinInFlight: true },
        );

        diag('gen', 'finalized', { promptId, saved: savedPaths === null ? null : savedPaths.length });
        if (executionError) throw executionError;
        // null means the run isn't committed yet or another pass owns it —
        // reconciliation will finish the job, so don't report failure.
        if (savedPaths && savedPaths.length === 0) {
          fail({ kind: 'failed', repair: 'outputs', message: 'No media were generated.' });
        }
      } catch (error) {
        if (!(error instanceof GenerationAbortedError)) {
          if (error instanceof PromptRejectedError) {
            const nodeId = rejectedNode(error.body);
            fail({
              kind: 'rejected',
              message: error.message,
              nodeId,
              repair: rejectedRepair(error.body, nodeId, workflow),
            });
          } else if (executionError) {
            const memory =
              executionError instanceof Error &&
              /(?:out of memory|\bOOM\b|OutOfMemoryError|not enough (?:GPU |video )?memory)/i.test(
                executionError.message,
              );
            fail(
              {
                kind: 'failed',
                repair: memory ? 'size' : undefined,
                message: memory ? 'Not enough memory.' : 'The server stopped the run.',
                nodeId: executionError instanceof ExecutionError ? executionError.nodeId : run.currentNodeId,
              },
              memory ? undefined : snapshot,
            );
          } else if (runKey) {
            fail({
              kind: 'save',
              pending: pending(),
              message: 'Some outputs could not be saved. The app will check again when you return.',
            });
            void reconcileAll();
          } else if (sent) {
            fail({
              kind: 'uncertain',
              pending: pending(),
              message: 'The server did not confirm the request. Check the queue before generating again.',
            });
            void reconcileAll();
          } else {
            fail({ kind: 'rejected', message: 'Could not prepare the request. Check this connection and try again.' });
          }
        } else {
          // We stopped listening, so make sure someone keeps asking.
          void reconcileAll();
        }
        // Aborts (dropped socket, interrupt) and download failures leave the
        // job in the registry on purpose — reconciliation can still recover
        // the outputs, or retire it once the server's verdict is known.
      } finally {
        endSubmit();
        unwatchOutputs?.();
        // Pages still waiting belong to downloads that failed: drop them, keep
        // the results that did arrive.
        if (runKey !== undefined) {
          const key = runKey;
          updateResults((prev) => resultsSettled(prev, key));
        }
        run.activity.finish();
        if (runs.current.delete(run.id)) {
          const next = runs.current.values().next().value;
          if (next) publish(next);
          else reset();
        }
      }
    },
    [publish, reset, attachClient, updateResults, refreshQueueCount],
  );

  // ---------------------------------------------------------------------------
  // Context values
  // ---------------------------------------------------------------------------

  const actions = React.useMemo(
    () => ({
      generate,
      isSubmitting,
      reset,
      cancel,
      stopSupport,
      refreshQueueCount,
      getQueue,
      deleteQueueItems,
      clearQueue,
      setGeneratedMedia,
    }),
    [
      generate,
      isSubmitting,
      reset,
      cancel,
      stopSupport,
      refreshQueueCount,
      getQueue,
      deleteQueueItems,
      clearQueue,
      setGeneratedMedia,
    ],
  );

  const nodeRun = React.useMemo(
    () => ({ status: status.status, currentNodeId: status.currentNodeId }),
    [status.status, status.currentNodeId],
  );

  return (
    <GenerationActionsContext.Provider value={actions}>
      <GenerationQueueContext.Provider value={queue}>
        <GenerationNodeRunContext.Provider value={nodeRun}>
          <GenerationStatusContext.Provider value={status}>
            <GenerationProgressContext.Provider value={progress}>{children}</GenerationProgressContext.Provider>
          </GenerationStatusContext.Provider>
        </GenerationNodeRunContext.Provider>
      </GenerationQueueContext.Provider>
    </GenerationActionsContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export function useGenerationStatus() {
  const context = useContext(GenerationStatusContext);
  if (!context) {
    throw new Error('useGenerationStatus must be used within a GenerationProvider');
  }
  return context;
}

/** A closed queue should not redraw the navigation bar with every sampler tick. */
export function useGenerationProgress(listen = true) {
  const context = listen ? React.use(GenerationProgressContext) : INITIAL_PROGRESS;
  if (!context) {
    throw new Error('useGenerationProgress must be used within a GenerationProvider');
  }
  return context;
}

export function useGenerationActions() {
  const context = useContext(GenerationActionsContext);
  if (!context) {
    throw new Error('useGenerationActions must be used within a GenerationProvider');
  }
  return context;
}

/** The queue count and the submit lock (Queue badge, Generate). */
export function useGenerationQueue() {
  const context = useContext(GenerationQueueContext);
  if (!context) {
    throw new Error('useGenerationQueue must be used within a GenerationProvider');
  }
  return context;
}

/** The run's phase and executing node, for node and subgraph cards: nothing else re-renders them. */
export function useGenerationNodeRun() {
  const context = useContext(GenerationNodeRunContext);
  if (!context) {
    throw new Error('useGenerationNodeRun must be used within a GenerationProvider');
  }
  return context;
}

export function useGenerationNodeState(nodeId: string) {
  const run = useGenerationNodeRun();
  return {
    isCurrentNode: run.currentNodeId === nodeId,
    isGenerating: run.status === 'generating',
  };
}
