import type { Server } from '@/features/server/types';
import type { Node } from '@/features/workflow/types';
import { useWorkflowStore, type NodeInputUpdate } from '@/features/workflow/stores/workflow-store';
import { createContext, useContext, useSyncExternalStore } from 'react';

type Effect = { current: () => boolean; save: () => void };
type Changes = Record<string, Effect | undefined>;
type Toggle = 'quick' | 'seed' | 'noise_seed';
type Pending = Partial<Record<Toggle, boolean>> & { node: Node; effects: Changes; invalid: Record<string, string> };

/** One transaction per open editor. Nested editors retain each other's fields
 * without publishing any of them to Generate, the assistant or persistent storage. */
export function createNodeForm(workflowId: string, original: Node, defaults: Node = original, connection?: Server) {
  let committed = false;
  let pending: Pending = { node: original, effects: {}, invalid: {} };
  const transfers = new Set<symbol>();
  const listeners = new Set<() => void>();
  const publish = (value: Pending) => {
    if (committed) return;
    pending = value;
    listeners.forEach((notify) => notify());
  };
  const updateNodeInputs = (id: string, batch: readonly NodeInputUpdate[]) => {
    if (id !== workflowId || batch.some((item) => item.nodeId !== original.id)) return;
    const before = pending.node;
    let inputs = before.inputs;
    for (const { inputKey, value } of batch) {
      if (Object.is(inputs[inputKey], value)) continue;
      if (inputs === before.inputs) inputs = { ...inputs };
      inputs[inputKey] = value;
    }
    if (inputs !== before.inputs) publish({ ...pending, node: { ...before, inputs } });
  };
  const changes = () =>
    Object.entries(pending.node.inputs).flatMap(([inputKey, value]) => {
      const start = original.inputs[inputKey];
      if (
        (inputKey === 'seed' || inputKey === 'noise_seed') &&
        (pending[inputKey] || pending.node.inputs.add_noise === 'disable')
      )
        return [];
      if (Object.is(value, start) || JSON.stringify(value) === JSON.stringify(start)) return [];
      return [{ nodeId: original.id, inputKey, value }];
    });
  const effects = () => Object.values(pending.effects).filter((e): e is Effect => !!e);
  return {
    original,
    defaults,
    connection,
    read: () => pending,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateNodeInputs,
    updateNodeInput: (id: string, nodeId: string, inputKey: string, value: unknown) =>
      updateNodeInputs(id, [{ nodeId, inputKey, value }]),
    invalidate: (key: string, text?: string) => {
      const invalid = { ...pending.invalid };
      if (text === undefined) delete invalid[key];
      else invalid[key] = text;
      publish({ ...pending, invalid });
    },
    beginTransfer: () => {
      const key = Symbol();
      transfers.add(key);
      publish({ ...pending });
      return () => {
        if (transfers.delete(key)) publish({ ...pending });
      };
    },
    valid: () => !transfers.size && !Object.keys(pending.invalid).length,
    stage: (key: Toggle, value: boolean | undefined, effect?: Effect) =>
      publish({ ...pending, [key]: value, effects: { ...pending.effects, [key]: effect } }),
    dirty: () =>
      !committed &&
      (!!transfers.size || !!effects().length || !!changes().length || !!Object.keys(pending.invalid).length),
    committed: () => committed,
    /** Reject the whole change on a lost target. No deferred control can outlive a cancelled Apply. */
    apply: (live: Node | undefined, write: (id: string, updates: readonly NodeInputUpdate[]) => void) => {
      const work = effects();
      if (
        committed ||
        transfers.size > 0 ||
        Object.keys(pending.invalid).length ||
        live !== original ||
        work.some((effect) => !effect.current())
      )
        return false;
      const batch = changes();
      committed = true;
      if (batch.length) write(workflowId, batch);
      work.forEach((effect) => effect.save());
      return true;
    },
  };
}
export type NodeForm = ReturnType<typeof createNodeForm>;
const Context = createContext<NodeForm | null>(null);
export const NodeFormProvider = Context.Provider;
export const useNodeForm = () => useContext(Context);
const empty = () => undefined;
const subscribe = () => () => {};
export function usePendingNode(form?: NodeForm | null) {
  const read: () => Pending | undefined = form?.read ?? empty;
  return useSyncExternalStore(form?.subscribe ?? subscribe, read, read);
}

export function useUpdateInput() {
  const form = useNodeForm();
  const direct = useWorkflowStore((state) => state.updateNodeInput);
  return form?.updateNodeInput ?? direct;
}
export function useUpdateInputs() {
  const form = useNodeForm();
  const direct = useWorkflowStore((state) => state.updateNodeInputs);
  return form?.updateNodeInputs ?? direct;
}
