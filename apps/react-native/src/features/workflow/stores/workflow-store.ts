import {
  Workflow,
  WorkflowRecord,
  WorkflowAsset,
  WorkflowBinding,
  ServerWorkflowSnapshot,
} from '@/features/workflow/types';
import { libraryStorage, useLibraryRead } from '@/features/workflow/stores/library-storage';
import { generateUUID } from '@/utils/uuid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { editDraft, isDraftKey } from './run-draft';
import { uniqueCopyName } from '../utils/copy-name';
import { contentKey, hasLocalWorkflowChanges, serverWorkflowFilename } from '../utils/workflow-source';

type ImportRecord = Omit<WorkflowRecord, 'id' | 'createdAt'>;
interface WorkflowStoreState {
  assets: WorkflowAsset[];
  bindings: WorkflowBinding[];
  hiddenServerWorkflows: Record<string, string[]>;
  lastServerSync: Record<string, string>;
  /** Stable materialized view for existing node/rendering consumers; never persisted. */
  workflow: WorkflowRecord[];
  addWorkflow: (record: ImportRecord) => string;
  saveImports: (records: readonly ImportRecord[], current?: () => boolean) => Promise<string[]>;
  detachServer: (serverId: string) => Promise<void>;
  removeWorkflow: (id: string) => Promise<void>;
  /** Deletes a workflow from history: the kept asset and every server list it is on. */
  removeAsset: (assetId: string) => Promise<void>;
  saveDetails: (id: string, changes: Partial<Pick<WorkflowAsset, 'name' | 'thumbnail'>>) => Promise<void>;
  updateWorkflow: (id: string, updates: Partial<Omit<WorkflowRecord, 'id'>>) => void;
  updateUsage: (id: string) => void;
  updateNodeInput: (workflowId: string, nodeId: string, inputKey: string, value: unknown) => void;
  /** Several inputs in one commit, as queueing a run with random seeds does. */
  updateNodeInputs: (workflowId: string, updates: readonly NodeInputUpdate[]) => void;
  restoreWorkflowData: (workflowId: string, data: Workflow) => void;
  receiveServerWorkflow: (serverId: string, filename: string, snapshot: ServerWorkflowSnapshot) => void;
  reconcileServerWorkflows: (serverId: string, filenames: string[], syncedAt?: string) => void;
  applyServerUpdate: (id: string, keepLocalCopy?: boolean) => Promise<void>;
  keepAsImported: (id: string) => Promise<void>;
  restoreHiddenServerWorkflow: (serverId: string, filename?: string) => Promise<void>;
  clearServerSyncedWorkflows: (serverId: string) => void;
}

export interface NodeInputUpdate {
  nodeId: string;
  inputKey: string;
  value: unknown;
}

/** The asset and binding each record was made from, so an untouched record is reused rather than rebuilt. */
const recordSources = new WeakMap<WorkflowRecord, { asset: WorkflowAsset; binding: WorkflowBinding }>();

/**
 * The records the app reads, one per binding. A record whose asset and binding are the objects it was made
 * from is `previous`'s, and when none changed the previous list itself comes back: a commit that touches one
 * workflow (or nothing) doesn't re-render screens reading the others.
 */
export function materializeWorkflows(
  assets: WorkflowAsset[],
  bindings: WorkflowBinding[],
  previous: readonly WorkflowRecord[] = [],
): WorkflowRecord[] {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const before = new Map(previous.map((record) => [record.id, record]));
  let reused = 0;
  const records = bindings.flatMap((binding) => {
    const asset = byId.get(binding.assetId);
    if (!asset) return [];
    const old = before.get(binding.id);
    const source = old && recordSources.get(old);
    if (old && source && source.asset === asset && source.binding === binding) {
      reused += 1;
      return [old];
    }
    const record: WorkflowRecord = {
      id: binding.id,
      serverId: binding.serverId,
      name: asset.name,
      data: asset.data,
      thumbnail: asset.thumbnail,
      createdAt: new Date(asset.createdAt),
      lastUsed: binding.lastUsed ? new Date(binding.lastUsed) : undefined,
      addMethod: binding.addMethod,
      metadata: binding.metadata,
      serverSync: binding.serverSync,
    };
    recordSources.set(record, { asset, binding });
    return [record];
  });
  const unchanged =
    reused === records.length && records.length === previous.length && records.every((r, i) => r === previous[i]);
  return unchanged ? (previous as WorkflowRecord[]) : records;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

function imported(record: ImportRecord, taken: readonly string[]) {
  const now = new Date().toISOString();
  const asset: WorkflowAsset = {
    id: generateUUID(),
    name: uniqueCopyName(record.name, taken),
    data: clone(record.data),
    thumbnail: record.thumbnail,
    createdAt: now,
    updatedAt: now,
  };
  const binding: WorkflowBinding = {
    id: generateUUID(),
    assetId: asset.id,
    serverId: record.serverId,
    addMethod: record.addMethod,
    metadata: record.metadata ? clone(record.metadata) : undefined,
    serverSync: record.serverSync
      ? clone({
          ...record.serverSync,
          base: record.serverSync.base ? { ...record.serverSync.base, name: asset.name } : undefined,
        })
      : undefined,
    lastUsed: record.lastUsed ? new Date(record.lastUsed).toISOString() : undefined,
  };
  return { asset, binding };
}

// Restore only rows still owned by a rejected write. A node edit, a new import,
// or a second connection's sync can finish while the storage operation is pending.
function restoreRows<T extends { id: string }>(before: T[], sent: T[], latest: T[]) {
  if (before === sent) return latest;
  if (sent === latest) return before;
  const prior = new Map(before.map((item) => [item.id, item]));
  const changes = new Map(sent.map((item) => [item.id, item]));
  const recovered = latest.flatMap((item) => {
    if (changes.get(item.id) !== item) return [item];
    const previous = prior.get(item.id);
    return previous ? [previous] : [];
  });
  const retained = new Set(latest.map((item) => item.id));
  before.forEach((item, index) => {
    if (!changes.has(item.id) && !retained.has(item.id)) recovered.splice(index, 0, item);
  });
  return recovered;
}

function hideSources(state: WorkflowStoreState, ids: Set<string>) {
  const hidden = { ...state.hiddenServerWorkflows };
  for (const record of state.workflow) {
    if (!ids.has(record.id)) continue;
    const filename = serverWorkflowFilename(record);
    if (filename) hidden[record.serverId] = [...new Set([...(hidden[record.serverId] ?? []), filename])];
  }
  return hidden;
}

export const useWorkflowStore = create<WorkflowStoreState>()(
  persist(
    (set, get) => {
      const commit = (assets: WorkflowAsset[], bindings: WorkflowBinding[], extras: Partial<WorkflowStoreState> = {}) =>
        set({ ...extras, assets, bindings, workflow: materializeWorkflows(assets, bindings, get().workflow) });
      const saveChange = async (
        assets: WorkflowAsset[],
        bindings: WorkflowBinding[],
        hidden = get().hiddenServerWorkflows,
      ) => {
        if (useLibraryRead.getState().workflows !== 'ready') throw new Error('Workflow library is unavailable.');
        const before = get();
        try {
          await commit(assets, bindings, { hiddenServerWorkflows: hidden });
        } catch (reason) {
          const live = get();
          const restored = { ...live.hiddenServerWorkflows };
          for (const id of Object.keys(hidden)) {
            if (restored[id] !== hidden[id]) continue;
            if (before.hiddenServerWorkflows[id]) restored[id] = before.hiddenServerWorkflows[id];
            else delete restored[id];
          }
          try {
            await commit(
              restoreRows(before.assets, assets, live.assets),
              restoreRows(before.bindings, bindings, live.bindings),
              { hiddenServerWorkflows: restored },
            );
          } catch {
            /* Zustand has restored the visible state before retrying the write. */
          }
          throw reason;
        }
      };
      return {
        assets: [],
        bindings: [],
        workflow: [],
        hiddenServerWorkflows: {},
        lastServerSync: {},
        addWorkflow: (record) => {
          const state = get();
          const { asset, binding } = imported(
            record,
            state.workflow.filter((w) => w.serverId === record.serverId).map((w) => w.name),
          );
          commit([...state.assets, asset], [...state.bindings, binding]);
          return binding.id;
        },
        // One confirmation creates one library write, including a multi-select.
        // Keep the exact ids so a failed write never rolls back someone else's edit.
        saveImports: async (records, current) => {
          if (!records.length) return [];
          const state = get();
          const serverId = records[0].serverId;
          const available = () => useLibraryRead.getState().workflows === 'ready' && (!current || current());
          if (!available() || records.some((entry) => entry.serverId !== serverId))
            throw new Error('Check the destination.');
          const taken = state.workflow.filter((item) => item.serverId === serverId).map((item) => item.name);
          const copies = records.map((record) => {
            const copy = imported(record, taken);
            taken.push(copy.asset.name);
            return copy;
          });
          const assets = copies.map((copy) => copy.asset);
          const bindings = copies.map((copy) => copy.binding);
          const pendingAssets = new Set(assets.map((item) => item.id));
          const pendingBindings = new Set(bindings.map((item) => item.id));
          try {
            await commit([...state.assets, ...assets], [...state.bindings, ...bindings]);
            const live = get();
            if (
              !available() ||
              bindings.some((binding) => !live.bindings.includes(binding)) ||
              assets.some((asset) => !live.assets.includes(asset))
            )
              throw new Error('The new workflow changed.');
            return bindings.map((entry) => entry.id);
          } catch (error) {
            const live = get();
            await commit(
              live.assets.filter((a) => !pendingAssets.has(a.id)),
              live.bindings.filter((b) => !pendingBindings.has(b.id)),
            );
            throw error;
          }
        },
        detachServer: async (serverId) => {
          const state = get();
          const bindings = state.bindings.filter((item) => item.serverId !== serverId);
          if (bindings.length !== state.bindings.length) await saveChange(state.assets, bindings);
        },
        removeWorkflow: async (id) => {
          const state = get();
          await saveChange(
            state.assets,
            state.bindings.filter((item) => item.id !== id),
            hideSources(state, new Set([id])),
          );
        },
        removeAsset: async (assetId) => {
          // A multi-server history item is one deletion, including the hidden source files.
          const state = get();
          const ids = new Set(state.bindings.filter((item) => item.assetId === assetId).map((item) => item.id));
          await saveChange(
            state.assets.filter((asset) => asset.id !== assetId),
            state.bindings.filter((item) => !ids.has(item.id)),
            hideSources(state, ids),
          );
        },
        saveDetails: async (id, changes) => {
          const state = get();
          const binding = state.bindings.find((item) => item.id === id);
          if (!binding) throw new Error('Workflow is unavailable.');
          const assets = state.assets.map((asset) =>
            asset.id === binding.assetId ? { ...asset, ...changes, updatedAt: new Date().toISOString() } : asset,
          );
          await saveChange(assets, state.bindings);
        },
        updateWorkflow: (id, updates) => {
          const state = get();
          const binding = state.bindings.find((item) => item.id === id);
          if (!binding) return;
          const assets = state.assets.map((asset) =>
            asset.id !== binding.assetId
              ? asset
              : {
                  ...asset,
                  ...(updates.name !== undefined ? { name: updates.name } : {}),
                  ...(updates.data !== undefined ? { data: clone(updates.data) } : {}),
                  ...(updates.thumbnail !== undefined ? { thumbnail: updates.thumbnail } : {}),
                  updatedAt: new Date().toISOString(),
                },
          );
          const bindings = state.bindings.map((item) =>
            item.id !== id
              ? item
              : {
                  ...item,
                  ...(updates.serverId !== undefined ? { serverId: updates.serverId } : {}),
                  ...(updates.addMethod !== undefined ? { addMethod: updates.addMethod } : {}),
                  ...(updates.metadata !== undefined ? { metadata: clone(updates.metadata) } : {}),
                  ...(updates.serverSync !== undefined ? { serverSync: clone(updates.serverSync) } : {}),
                  ...(updates.lastUsed !== undefined ? { lastUsed: new Date(updates.lastUsed).toISOString() } : {}),
                },
          );
          commit(assets, bindings);
        },
        updateUsage: (id) => get().updateWorkflow(id, { lastUsed: new Date() }),
        updateNodeInput: (workflowId, nodeId, inputKey, value) =>
          get().updateNodeInputs(workflowId, [{ nodeId, inputKey, value }]),
        updateNodeInputs: (workflowId, updates) => {
          if (isDraftKey(workflowId)) {
            editDraft(workflowId, updates);
            return;
          }
          const record = get().workflow.find((item) => item.id === workflowId);
          if (!record) return;
          const state = get();
          const binding = state.bindings.find((item) => item.id === workflowId);
          if (!binding) return;
          // Keep untouched node identities stable so memoized node controls do
          // not remount/re-render for a single input edit. Own the incoming value
          // without cloning the entire graph on every initialization/keystroke.
          let data: Workflow | undefined;
          for (const { nodeId, inputKey, value } of updates) {
            const node = (data ?? record.data)[nodeId];
            if (!node || Object.is(node.inputs[inputKey], value)) continue;
            data ??= { ...record.data };
            data[nodeId] = {
              ...node,
              inputs: { ...node.inputs, [inputKey]: value === undefined ? value : clone(value) },
            };
          }
          if (!data) return;
          const changed = data;
          const assets = state.assets.map((asset) =>
            asset.id !== binding.assetId ? asset : { ...asset, data: changed, updatedAt: new Date().toISOString() },
          );
          commit(assets, state.bindings);
        },
        restoreWorkflowData: (id, data) => get().updateWorkflow(id, { data }),
        receiveServerWorkflow: (serverId, filename, snapshot) => {
          const state = get();
          if (state.hiddenServerWorkflows[serverId]?.includes(filename)) return;
          const record = state.workflow.find(
            (item) => item.serverId === serverId && serverWorkflowFilename(item) === filename,
          );
          const metadata = {
            originalFilename: filename,
            serverFileModified: snapshot.modified,
            serverFileSize: snapshot.size,
            raw_content: snapshot.rawContent,
            lastSyncedAt: new Date().toISOString(),
          };
          if (!record) {
            state.addWorkflow({
              serverId,
              name: snapshot.name,
              data: snapshot.data,
              addMethod: 'server-sync',
              metadata,
              serverSync: { filename, base: snapshot },
            });
            return;
          }
          const base = record.serverSync?.base;
          const dirty = hasLocalWorkflowChanges(record);
          // No baseline in legacy storage: preserve everything, adopt the
          // observed original and offer an explicit update if they differ.
          if (!base || dirty) {
            const differs = record.name !== snapshot.name || contentKey(record.data) !== contentKey(snapshot.data);
            const changed = !base || contentKey(base.data) !== contentKey(snapshot.data);
            state.updateWorkflow(record.id, {
              metadata: { ...record.metadata, ...metadata },
              serverSync: {
                filename,
                base: base ?? snapshot,
                incoming: changed && differs ? snapshot : undefined,
                sourceMissing: false,
              },
            });
            return;
          }
          const name = uniqueCopyName(
            snapshot.name,
            state.workflow
              .filter((item) => item.serverId === serverId && item.id !== record.id)
              .map((item) => item.name),
          );
          state.updateWorkflow(record.id, {
            name,
            data: snapshot.data,
            metadata: { ...record.metadata, ...metadata },
            serverSync: { filename, base: { ...snapshot, name }, sourceMissing: false },
          });
        },
        reconcileServerWorkflows: (serverId, filenames, syncedAt) => {
          const state = get();
          const present = new Set(filenames);
          let changed = false;
          const bindings = state.bindings.map((binding) => {
            if (binding.serverId !== serverId || binding.addMethod !== 'server-sync') return binding;
            const filename = binding.serverSync?.filename ?? binding.metadata?.originalFilename;
            if (!filename) return binding;
            const sourceMissing = !present.has(filename);
            const incoming = sourceMissing ? undefined : binding.serverSync?.incoming;
            const sync = binding.serverSync;
            // A listing that changes nothing keeps the binding, so its record and the screens reading it stay put.
            if (
              sync &&
              sync.filename === filename &&
              sync.sourceMissing === sourceMissing &&
              sync.incoming === incoming
            )
              return binding;
            changed = true;
            return {
              ...binding,
              serverSync: { ...sync, filename, sourceMissing, incoming },
            };
          });
          const extras = syncedAt ? { lastServerSync: { ...state.lastServerSync, [serverId]: syncedAt } } : {};
          if (changed) commit(state.assets, bindings, extras);
          else if (syncedAt) set(extras);
        },
        applyServerUpdate: async (id, keepLocalCopy = false) => {
          const state = get();
          const record = state.workflow.find((item) => item.id === id);
          const incoming = record?.serverSync?.incoming;
          const binding = state.bindings.find((item) => item.id === id);
          if (!record || !binding || !incoming || record.serverSync?.sourceMissing) return;
          let assets = [...state.assets];
          let bindings = [...state.bindings];
          if (keepLocalCopy) {
            const now = new Date().toISOString();
            const asset: WorkflowAsset = {
              id: generateUUID(),
              name: uniqueCopyName(
                `${record.name} (local copy)`,
                state.workflow.filter((item) => item.serverId === record.serverId).map((item) => item.name),
              ),
              data: clone(record.data),
              thumbnail: record.thumbnail,
              createdAt: now,
              updatedAt: now,
            };
            assets.push(asset);
            bindings.push({ id: generateUUID(), assetId: asset.id, serverId: record.serverId, addMethod: 'file' });
          }
          const name = uniqueCopyName(
            incoming.name,
            materializeWorkflows(assets, bindings)
              .filter((item) => item.serverId === record.serverId && item.id !== id)
              .map((item) => item.name),
          );
          assets = assets.map((asset) =>
            asset.id === binding.assetId
              ? { ...asset, name, data: clone(incoming.data), updatedAt: new Date().toISOString() }
              : asset,
          );
          bindings = bindings.map((item) =>
            item.id === id
              ? {
                  ...item,
                  serverSync: {
                    filename: record.serverSync!.filename,
                    base: clone({ ...incoming, name }),
                    sourceMissing: false,
                  },
                }
              : item,
          );
          await saveChange(assets, bindings);
        },
        keepAsImported: async (id) => {
          const state = get();
          const record = state.workflow.find((item) => item.id === id);
          const filename = record && serverWorkflowFilename(record);
          if (!record || !filename) return;
          await saveChange(
            state.assets,
            state.bindings.map((item) =>
              item.id === id
                ? { ...item, addMethod: 'file' as const, serverSync: undefined, metadata: undefined }
                : item,
            ),
            hideSources(state, new Set([id])),
          );
        },
        restoreHiddenServerWorkflow: async (serverId, filename) => {
          const state = get();
          const remaining =
            filename === undefined
              ? []
              : (state.hiddenServerWorkflows[serverId] ?? []).filter((item) => item !== filename);
          await saveChange(state.assets, state.bindings, { ...state.hiddenServerWorkflows, [serverId]: remaining });
        },
        clearServerSyncedWorkflows: (serverId) =>
          commit(
            get().assets,
            get().bindings.filter((item) => item.serverId !== serverId || item.addMethod !== 'server-sync'),
          ),
      };
    },
    {
      name: 'cp-workflows-v2',
      ...libraryStorage<
        WorkflowStoreState,
        Pick<WorkflowStoreState, 'assets' | 'bindings' | 'hiddenServerWorkflows' | 'lastServerSync'>
      >('workflows'),
      partialize: ({ assets, bindings, hiddenServerWorkflows, lastServerSync }) => ({
        assets,
        bindings,
        hiddenServerWorkflows,
        lastServerSync,
      }),
      merge: (saved, current) => {
        const data = saved as Pick<
          WorkflowStoreState,
          'assets' | 'bindings' | 'hiddenServerWorkflows' | 'lastServerSync'
        >;
        if (data !== undefined && (!Array.isArray(data.assets) || !Array.isArray(data.bindings))) {
          throw new Error('Cannot read saved workflows');
        }
        const assets = data?.assets ?? [];
        const bindings = data?.bindings ?? [];
        return {
          ...current,
          assets,
          bindings,
          hiddenServerWorkflows: data?.hiddenServerWorkflows ?? {},
          lastServerSync: data?.lastServerSync ?? {},
          workflow: materializeWorkflows(assets, bindings),
        };
      },
    },
  ),
);
