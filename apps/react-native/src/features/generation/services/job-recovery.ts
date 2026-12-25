import { sameConnection } from '@/features/server/utils/connection-identity';
import { belongsToServer } from '@/features/generation/utils/job-identity';
import { diag } from '@/utils/diagnostics';
import { Server } from '@/features/server/types';
import { useServersStore } from '@/features/server/stores/server-store';
import { Workflow } from '@/features/workflow/types';
import { ComfyClient, classifyHistoryEntry, errorMessageFromEntry } from '@/services/comfy-client';
import { beginMediaSaveBatch, getGeneratedMedia } from '@/services/image-storage';
import { runStorageMigrations } from '@/services/storage-migration';
import { showToast } from '@/utils/toast';
import { AppState, Platform } from 'react-native';

import { isLostRunOnScreen, useLostRunsStore } from '../stores/lost-runs-store';
import { PendingJob, getPendingJobs, pendingJobStorage, usePendingJobsStore } from '../stores/pending-jobs-store';
import { secretsReady } from '@/services/secrets/startup';

/**
 * Keeps generations alive independently of the React tree.
 *
 * The run screen mounts and unmounts as the user navigates, but a generation
 * outlives it: the server keeps working and its outputs still have to reach
 * the local gallery. Everything here is deliberately module-level so nothing
 * is torn down with a component.
 *
 * The WebSocket only ever accelerates this — the server buffers nothing for a
 * disconnected client, so HTTP (`/history` + `/queue`) is the source of truth
 * for whether a job finished and what it produced.
 *
 * The central rule: a job leaves the pending registry only when we can prove
 * its media is on disk, or the server tells us it has nothing for that id.
 * Anything else (dropped socket, timeout, unreachable host) keeps it pending.
 */

// ---------------------------------------------------------------------------
// Store hydration
// ---------------------------------------------------------------------------

interface HydratableStore {
  persist: {
    hasHydrated: () => boolean;
    onFinishHydration: (cb: () => void) => () => void;
  };
}

function whenHydrated(store: HydratableStore): Promise<void> {
  if (store.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = store.persist.onFinishHydration(() => {
      unsubscribe();
      resolve();
    });
  });
}

/**
 * AsyncStorage rehydrates asynchronously. Reconciling before that finishes
 * would read an empty job list (recovering nothing) or an empty server list
 * (and conclude every job's server was deleted).
 */
async function waitForStores(): Promise<void> {
  await Promise.all([
    whenHydrated(usePendingJobsStore as unknown as HydratableStore),
    whenHydrated(useServersStore as unknown as HydratableStore),
    // Server tokens come from the vault: asking a server before they're on its connection would be refused.
    secretsReady(),
  ]);
}

// ---------------------------------------------------------------------------
// Client registry
// ---------------------------------------------------------------------------

interface CachedClient {
  client: ComfyClient;
  /** Only kept in memory. Never concatenate credentials into loggable cache keys. */
  connection: Pick<Server, 'id' | 'host' | 'port' | 'useSSL' | 'tokenSlot' | 'token'>;
}

const clients = new Map<string, CachedClient>();

function dropClient(id: string, cached: CachedClient) {
  clients.delete(id);
  consecutiveFailures.delete(id);
  cached.client.onQueueUpdate = undefined;
  cached.client.disconnect();
}

function releaseStaleClients() {
  for (const [id, cached] of clients) {
    if (!sameConnection(cached.connection, findServer(id))) dropClient(id, cached);
  }
}

/**
 * Get (or lazily create) the client for a server.
 *
 * Clients are kept per-server rather than swapped on the "current" server,
 * because a server the user navigated away from may still owe us results.
 * The cache is invalidated when the server's connection details change, so
 * editing a host or token takes effect without restarting the app.
 */
export function getClient(server: Server): ComfyClient {
  const { id, host, port, useSSL, tokenSlot, token } = server;
  const connection = { id, host, port, useSSL, tokenSlot, token };
  // A late caller must neither revive a removed client nor evict its replacement.
  if (!sameConnection(connection, findServer(id))) throw new Error('Server connection changed');
  const existing = clients.get(id);
  if (existing) {
    if (sameConnection(existing.connection, connection)) return existing.client;
    dropClient(id, existing);
  }

  const client = new ComfyClient({
    host,
    port: port.toString(),
    useSSL,
    token,
    isCurrent: () => clients.get(id)?.connection === connection && sameConnection(connection, findServer(id)),
  });
  clients.set(id, { client, connection });
  return client;
}

export function getExistingClient(serverId: string): ComfyClient | undefined {
  const cached = clients.get(serverId);
  if (cached && !sameConnection(cached.connection, findServer(serverId))) {
    dropClient(serverId, cached);
    return;
  }
  return cached?.client;
}

function findServer(serverId: string): Server | undefined {
  return useServersStore.getState().servers.find((s) => s.id === serverId);
}

/**
 * Close every socket when the app backgrounds — the OS tears them down anyway,
 * often without telling us. Tracked prompts stay tracked: a run screen still
 * waiting on one picks it up again in `resumeAllClients`.
 */
function suspendAllClients() {
  for (const { client } of clients.values()) {
    client.suspend();
  }
  cancelScheduledReconcile();
}

/**
 * Back in the foreground: replace each client's socket under a fresh id and
 * check tracked prompts over HTTP at once, instead of trusting a socket that
 * may have died silently while we were away.
 */
function resumeAllClients() {
  releaseStaleClients();
  for (const { client } of clients.values()) {
    client.resume().catch(() => diag('job', 'resume reconnect failed'));
  }
}

/**
 * Follow the app in and out of the foreground. Generations outlive the run
 * screen, and the server buffers nothing for a disconnected client, so coming
 * back is the moment to revive sockets and ask what finished while we were
 * away. Returns the unsubscribe.
 */
export function watchAppState(): () => void {
  // Stop sockets immediately on address or credential changes, even if Run is no longer mounted.
  const unsubscribe = useServersStore.subscribe(releaseStaleClients);
  const subscription = AppState.addEventListener('change', (nextAppState) => {
    if (nextAppState === 'active') {
      // A socket that survived the trip may be silently dead; never trust it.
      resumeAllClients();
      void reconcileAll();
    } else if (nextAppState === 'background') {
      // The OS tears these sockets down anyway; reconnect on the way back in.
      suspendAllClients();
    }
  });
  return () => {
    subscription.remove();
    unsubscribe();
  };
}

// ---------------------------------------------------------------------------
// Finalizing a job
// ---------------------------------------------------------------------------

/**
 * Guards against the live path and a reconcile pass saving the same job. Holds
 * the running pass so a caller that must not miss its outcome can wait for it.
 */
const finalizing = new Map<string, Promise<string[] | null>>();

export interface FinalizeOptions {
  workflow?: Workflow;
  onDownloadProgress?: (filename: string, progress: number) => void;
  /**
   * If another pass is already finalizing this job, wait for it to finish
   * (whatever its outcome) before returning `null`, instead of returning at once.
   */
  joinInFlight?: boolean;
}

/** Hears a job's outputs as they are saved, whichever pass saves them. */
export interface JobOutputListener {
  /** How many outputs a pass is about to download, before the first of them. */
  onResultsFound?: (count: number) => void;
  /** Overall download progress of that pass, 0-100. */
  onDownloadProgress?: (progress: number) => void;
  /** One output is in the gallery; called in history order. */
  onSaved?: (localUrl: string) => void;
}

const outputListeners = new Map<string, Set<JobOutputListener>>();

function jobKeyOf(serverId: string, promptId: string, destination?: string) {
  return JSON.stringify([serverId, destination, promptId]);
}

/**
 * Follow a job's saved outputs until the returned unsubscribe is called.
 *
 * The run screen subscribes as soon as its prompt is queued: when the app comes
 * back from the background, a reconcile pass may save the outputs before the
 * live path gets to, and the screen still has to show them.
 */
export function watchJobOutputs(
  serverId: string,
  promptId: string,
  listener: JobOutputListener,
  destination?: string,
): () => void {
  const key = jobKeyOf(serverId, promptId, destination);
  let listeners = outputListeners.get(key);
  if (!listeners) {
    listeners = new Set();
    outputListeners.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && outputListeners.get(key) === listeners) outputListeners.delete(key);
  };
}

function notifyListeners(jobKey: string, notify: (listener: JobOutputListener) => void) {
  const listeners = outputListeners.get(jobKey);
  if (!listeners) return;
  for (const listener of [...listeners]) {
    try {
      notify(listener);
    } catch {
      // A listener's bug must not fail the save it is being told about.
      diag('job', 'output listener failed');
    }
  }
}

/**
 * Download a finished job's media into the local gallery and retire it from
 * the pending registry.
 *
 * Shared by the live path and recovery so there is exactly one implementation
 * of "a generation finished, now make it real". Note this runs for failed and
 * interrupted prompts too: ComfyUI still records the outputs of whatever nodes
 * completed before the stop, and a cancelled batch's finished images are just
 * as worth keeping.
 *
 * Each output is reported to `watchJobOutputs` listeners as soon as it is
 * saved, so they see results even when this rejects part-way.
 *
 * @returns local paths of everything newly saved, or `null` if this call did
 *   no work — another pass owns the job, or the server has not committed the
 *   run yet. Callers must not read `null` as "the generation produced nothing".
 */
export async function finalizeJob(job: PendingJob, options: FinalizeOptions = {}): Promise<string[] | null> {
  const jobKey = jobKeyOf(job.serverId, job.promptId, job.destination);
  const running = finalizing.get(jobKey);
  if (running) {
    diag('job', 'finalize skipped: already running', { promptId: job.promptId, join: !!options.joinInFlight });
    // The owner reports its own failure; joining only waits for it.
    if (options.joinInFlight) await running.catch(() => {});
    return null;
  }

  const pass = runFinalize(job, options, jobKey);
  finalizing.set(jobKey, pass);
  try {
    return await pass;
  } finally {
    finalizing.delete(jobKey);
  }
}

async function runFinalize(job: PendingJob, options: FinalizeOptions, jobKey: string): Promise<string[] | null> {
  const { promptId, serverId, workflowId } = job;
  const server = findServer(serverId);
  if (!server) {
    // The server record is gone, so this job can never be resolved.
    usePendingJobsStore.getState().removeJob(serverId, promptId, job.destination);
    return null;
  }

  if (!belongsToServer(job, server)) return null;
  const current = () => sameConnection(server, findServer(serverId));

  // Which of this job's outputs are already on disk. Populated even on the
  // live path: a reconcile pass may have saved some of them, and a crash
  // between saving and retiring the job would otherwise duplicate the rest.
  const existing = await getGeneratedMedia(serverId, workflowId);
  if (!current()) return null;
  const alreadySaved = new Set(
    existing
      .filter((item) => item.metadata?.promptId === promptId && item.metadata.destination === job.destination)
      .map((item) => item.metadata?.sourceId ?? item.metadata?.originalUrl)
      .filter(Boolean),
  );

  const client = getClient(server);
  const workflow = job.workflowSnapshot ?? options.workflow ?? {};
  const savedPaths: string[] = [];
  // One gallery index write for all of the job's outputs, committed before
  // the job can leave the pending registry below. Each save is visible (and
  // announced to listeners) as soon as it lands; the commit only persists.
  const batch = beginMediaSaveBatch();
  let found: boolean;
  try {
    ({ found } = await client.fetchAndDownloadResults(
      promptId,
      {
        onResultsFound: (count) => {
          if (current()) notifyListeners(jobKey, (listener) => listener.onResultsFound?.(count));
        },
        onDownloadProgress: (filename, progress) => {
          if (!current()) return;
          options.onDownloadProgress?.(filename, progress);
          notifyListeners(jobKey, (listener) => listener.onDownloadProgress?.(progress));
        },
      },
      alreadySaved,
      async (mediaUrl, sourceId, nodeId) => {
        if (!current()) throw new Error('Server connection changed');
        // Keep the job’s own title. A workflow can be edited or removed before its downloads finish.
        const node = nodeId && Object.prototype.hasOwnProperty.call(workflow, nodeId) ? workflow[nodeId] : undefined;
        const title = typeof node?._meta?.title === 'string' ? node._meta.title.trim() : '';
        const outputNode = nodeId ? { id: nodeId, title: title || node?.class_type } : undefined;
        const result = await batch.save({
          serverId,
          workflowId,
          mediaUrl,
          sourceId,
          outputNode,
          ...(job.producedBy ? { producedBy: job.producedBy } : {}),
          destination: job.destination,
          workflow,
          promptId,
        });
        if (result && current()) {
          const localUrl =
            Platform.OS === 'web' || result.path.startsWith('file://') ? result.path : 'file://' + result.path;
          savedPaths.push(localUrl);
          notifyListeners(jobKey, (listener) => listener.onSaved?.(localUrl));
        }
      },
    ));
  } finally {
    await batch.commit();
  }
  if (!current()) return null;
  diag('job', 'finalize', { promptId, found, saved: savedPaths.length, skipped: alreadySaved.size });
  if (!found) return null;

  // Everything the server had for this prompt is now on disk.
  usePendingJobsStore.getState().removeJob(serverId, promptId, job.destination);
  // Nothing new, but an earlier pass saved it all: no work done here, and
  // certainly not "the generation produced nothing".
  if (savedPaths.length === 0 && alreadySaved.size > 0) return null;
  return savedPaths;
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

/**
 * How long a job may stay invisible to the server before we give up on it.
 * Covers a server restart (history is in-memory) or the entry being evicted.
 */
const LOST_JOB_GRACE_MS = 60_000;

/**
 * Stop polling a server after this many consecutive unreachable passes. The
 * jobs stay pending — they are retried on the next foreground — we just don't
 * keep a timer alive against a host that is switched off.
 */
const MAX_CONSECUTIVE_FAILURES = 5;

const RECONCILE_MIN_DELAY_MS = 5_000;
const RECONCILE_MAX_DELAY_MS = 30_000;

let reconcileTimer: ReturnType<typeof setTimeout> | null = null;
let reconcileDelay = RECONCILE_MIN_DELAY_MS;
const consecutiveFailures = new Map<string, number>();

function cancelScheduledReconcile() {
  if (reconcileTimer) {
    clearTimeout(reconcileTimer);
    reconcileTimer = null;
  }
  reconcileDelay = RECONCILE_MIN_DELAY_MS;
  consecutiveFailures.clear();
}

/**
 * Poll again while work is outstanding.
 *
 * This is what covers a job that is still running after the user left the run
 * screen, and a WebSocket that dropped without us noticing — in both cases no
 * completion message is coming, so we have to go and ask.
 */
function scheduleReconcile() {
  if (reconcileTimer) return;
  reconcileTimer = setTimeout(() => {
    reconcileTimer = null;
    reconcileDelay = Math.min(reconcileDelay * 1.5, RECONCILE_MAX_DELAY_MS);
    void reconcileAll();
  }, reconcileDelay);
}

// A recovery pass can reach its final absence check before POST /queue replies.
// Hold its verdict for those exact records only. A failed request changes no persisted state.
const deleting = new Map<PendingJob, number>();

export async function deleteQueuedJobs(server: Server, promptIds: string[]): Promise<void> {
  if (!promptIds.length) return;
  const client = getClient(server);
  const ids = new Set(promptIds);
  const targets = getPendingJobs(server.id).filter((job) => belongsToServer(job, server) && ids.has(job.promptId));
  for (const job of targets) deleting.set(job, (deleting.get(job) ?? 0) + 1);
  try {
    await client.deleteQueueItems([...ids]);
    if (!targets.length) return;
    usePendingJobsStore.getState().updateQueueRemovals(new Map(targets.map((job) => [job, 'requested'])));
  } finally {
    for (const job of targets) {
      const remaining = (deleting.get(job) ?? 1) - 1;
      if (remaining) deleting.set(job, remaining);
      else deleting.delete(job);
    }
  }
  // An older snapshot cannot verify this deletion. Follow it with a fresh pass
  // without making bulk cancellation wait for unrelated downloads.
  if (inFlight) void inFlight.then(reconcileAll);
  else void reconcileAll();
  await pendingJobStorage.flush();
}

/**
 * Bring one server's pending jobs back in line with reality.
 *
 * @returns true if this server still needs to be polled
 */
async function reconcileServer(serverId: string): Promise<boolean> {
  const pending = getPendingJobs(serverId);
  if (pending.length === 0) return false;

  const server = findServer(serverId);
  if (!server) {
    for (const job of pending) usePendingJobsStore.getState().removeJob(job.serverId, job.promptId, job.destination);
    return false;
  }

  // Jobs from an older destination stay dormant. A credential rotation at the
  // same address keeps its destination, so the next pass can use the new token.
  const jobs = pending.filter((job) => belongsToServer(job, server));
  if (!jobs.length) return false;
  const active = () => sameConnection(server, findServer(serverId));
  const retryCurrent = () => getPendingJobs(serverId).some((job) => belongsToServer(job, findServer(serverId)));
  const client = getClient(server);

  // An in-flight save or a server-assigned ID can retire or replace a job
  // between lookups. Only this exact pending record can be declared lost.
  const registered = (job: PendingJob) => getPendingJobs(serverId).includes(job);
  let needsAnotherPass = false;

  // undefined = no trustworthy answer, null = successful lookup with no entry.
  type Entry = { prompt?: [unknown, unknown, Workflow] };
  const lookup = async (job: PendingJob): Promise<Entry | null | undefined> => {
    try {
      const history = await client.getHistory(job.promptId);
      if (!history || typeof history !== 'object' || Array.isArray(history)) return;
      if (!Object.prototype.hasOwnProperty.call(history, job.promptId)) return null;
      const entry = history[job.promptId];
      if (entry && typeof entry === 'object' && !Array.isArray(entry)) return entry;
    } catch {
      // A successful lookup for a sibling says nothing about this prompt.
    }
    return undefined;
  };
  const settle = async (job: PendingJob, entry: Entry) => {
    // A live Run reports its own execution failure after the shared save finishes.
    const delivered = job.queueRemoval && client.reconcileQueueRemoval(job.promptId, 'finished', entry);
    // Even a cancelled run may have outputs from nodes that finished first.
    try {
      await finalizeJob(job, { workflow: entry.prompt?.[2] });
    } catch {
      if (active()) console.warn('Failed to save recovered outputs. Will retry.');
      needsAnotherPass = true;
      return;
    }
    // Another finalize pass (possibly with an old credential) may still own it.
    if (registered(job)) {
      needsAnotherPass = true;
      return;
    }
    if (!delivered && active() && classifyHistoryEntry(entry) === 'error') {
      showToast.error('Generation failed', errorMessageFromEntry(entry));
    }
  };

  const unresolved: { job: PendingJob; historyRead: boolean; confirmLost: () => boolean }[] = [];
  for (const job of jobs) {
    if (!active()) return retryCurrent();
    if (!registered(job)) continue;
    const confirmLost = client.lossCheck(job.promptId);
    const entry = await lookup(job);
    if (!active()) return retryCurrent();
    if (!registered(job)) continue;
    if (entry) await settle(job, entry);
    else unresolved.push({ job, historyRead: entry === null, confirmLost });
  }

  if (!active()) return retryCurrent();
  if (unresolved.length === 0) {
    consecutiveFailures.delete(serverId);
    return needsAnotherPass;
  }

  try {
    const queue = await client.getQueue();
    if (!active()) return retryCurrent();
    consecutiveFailures.delete(serverId);
    const running = new Set(queue.queue_running.map((item) => item[1]));
    const queued = new Set([...running, ...queue.queue_pending.map((item) => item[1])]);

    const changes = new Map<PendingJob, PendingJob['queueRemoval']>();
    for (const { job } of unresolved) {
      if (!job.queueRemoval || !registered(job)) continue;
      if (running.has(job.promptId)) {
        // It won the race with deletion. Its eventual result or loss is a normal run.
        client.reconcileQueueRemoval(job.promptId, 'running');
        changes.set(job, undefined);
      } else if (!queued.has(job.promptId)) {
        // Release Run now, but keep a durable recovery window in case a newly
        // completed job's history has not been committed yet.
        client.reconcileQueueRemoval(job.promptId, 'absent');
        if (job.queueRemoval === 'requested') changes.set(job, { absentAt: Date.now() });
      } else if (job.queueRemoval !== 'requested') {
        changes.set(job, 'requested');
      }
    }
    if (changes.size) {
      usePendingJobsStore.getState().updateQueueRemovals(changes);
      needsAnotherPass = true;
    }

    for (const { job, historyRead, confirmLost } of unresolved) {
      if (!active()) return retryCurrent();
      if (!registered(job)) continue;
      const since = typeof job.queueRemoval === 'object' ? job.queueRemoval.absentAt : job.queuedAt;
      if (!historyRead || queued.has(job.promptId) || deleting.has(job) || Date.now() - since <= LOST_JOB_GRACE_MS) {
        needsAnotherPass = true;
        continue;
      }
      // A long-running job can finish just after the first history read. Its age
      // cannot rule this out. Only a second successful absence confirms a loss.
      const entry = await lookup(job);
      if (!active()) return retryCurrent();
      if (!registered(job)) continue;
      if (entry === undefined) {
        needsAnotherPass = true;
      } else if (entry) {
        await settle(job, entry);
      } else if (deleting.has(job) || (!job.queueRemoval && !confirmLost())) {
        needsAnotherPass = true;
      } else {
        usePendingJobsStore.getState().removeJob(job.serverId, job.promptId, job.destination);
        if (job.queueRemoval) continue;
        useLostRunsStore
          .getState()
          .markLost(job.serverId, job.workflowId, { promptId: job.promptId, lostAt: Date.now() });
        if (!isLostRunOnScreen(job.serverId, job.workflowId))
          showToast.error('Generation lost', 'The server no longer has this generation.');
      }
    }
    return needsAnotherPass;
  } catch {
    if (!active()) return retryCurrent();
    // Couldn't reach the server. Keep the jobs, but stop re-arming the timer
    // once it's clear the host isn't coming back this session.
    const failures = (consecutiveFailures.get(serverId) ?? 0) + 1;
    consecutiveFailures.set(serverId, failures);
    return failures < MAX_CONSECUTIVE_FAILURES;
  }
}

/** Serializes overlapping callers onto one pass. */
let inFlight: Promise<void> | null = null;

/**
 * Reconcile every server that has outstanding jobs, then keep polling if
 * needed. Safe to call from anywhere; concurrent callers join the same pass
 * rather than racing (which duplicated toasts and cancelled the poll timer).
 */
export function reconcileAll(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = runReconcile().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runReconcile(): Promise<void> {
  // Before the stores, and before anything reads the media index: recovery
  // decides what to download by checking which of a prompt's outputs are
  // already saved. Media still sitting in the pre-migration layout is invisible
  // to that check, so reconciling first would download every old job's results
  // a second time. Awaited rather than merely ordered — see the test.
  await runStorageMigrations();
  await waitForStores();

  const pending = getPendingJobs();
  const serverIds = [...new Set(pending.map((job) => job.serverId))];
  diag('job', 'reconcile', { pending: pending.map((job) => job.promptId), servers: serverIds.length });
  if (serverIds.length === 0) {
    cancelScheduledReconcile();
    return;
  }

  let keepPolling = false;
  for (const serverId of serverIds) {
    try {
      if (await reconcileServer(serverId)) keepPolling = true;
    } catch {
      diag('job', 'reconcile failed', { serverId });
      keepPolling = true;
    }
  }

  // A submission may have lost its reply after this pass took its snapshot.
  // Its recovery request joined us, so leave a check scheduled for that new ID.
  if (!keepPolling) {
    const initial = new Set(pending);
    keepPolling = getPendingJobs().some((job) => !initial.has(job) && belongsToServer(job, findServer(job.serverId)));
  }
  diag('job', 'reconcile done', { keepPolling });
  if (keepPolling) scheduleReconcile();
  else cancelScheduledReconcile();
}
