import { useQuickActionStore } from '@/features/quick-action/stores/quick-action-store';
import type { QuickAction } from '@/features/quick-action/types';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { sharedImageTarget } from '@/features/workflow/utils/run-nodes';
import { generateUUID } from '@/utils/uuid';

export type Destination = Pick<QuickAction, 'serverId' | 'workflowId' | 'targetNodeId'>;
type SharedImage = Destination & { sharedImageId: string };

const connection = ({ serverId }: Destination) =>
  useServersStore.getState().servers.find((server) => server.id === serverId);
const graph = ({ serverId, workflowId }: Destination) =>
  useWorkflowStore.getState().workflow.find((record) => record.serverId === serverId && record.id === workflowId)?.data;

function matches(left: Destination, right: Destination) {
  return (
    left.serverId === right.serverId && left.workflowId === right.workflowId && left.targetNodeId === right.targetNodeId
  );
}

export function sameShortcut(left?: QuickAction, right?: QuickAction) {
  return !!left && !!right && left.id === right.id && left.tokenSlot === right.tokenSlot && matches(left, right);
}

export function hasSharedImageTarget(action: QuickAction) {
  const server = connection(action);
  const record = graph(action);
  return (
    !!server && server.tokenSlot === action.tokenSlot && !!record && !!sharedImageTarget(record, action.targetNodeId)
  );
}

/** Keep the route opaque and single-use. A second share invalidates both an
 * unclaimed URL and an in-flight transfer (including the same file twice). */
let pending: { id: string; uri: string; target: Destination; valid: () => boolean } | undefined;
let consumed: { id: string; valid?: () => boolean } | undefined;
export function invalidateDelivery() {
  pending = undefined;
  consumed = undefined;
}

export function wasSharedImageConsumed(id: string) {
  return consumed?.id === id;
}
export function deliveryCurrent(id: string) {
  return consumed?.id === id && !!consumed.valid?.();
}

/** Keep only a replay marker once a transfer or its last retry ends. */
export function finishDelivery(id: string) {
  if (consumed?.id === id) consumed = { id };
}

function stage(target: Destination, uri: string, allow: () => boolean) {
  invalidateDelivery();
  const server = connection(target);
  const node = graph(target)?.[target.targetNodeId];
  const id = generateUUID();
  const valid = () =>
    !!node && graph(target)?.[target.targetNodeId] === node && sameConnection(server, connection(target)) && allow();
  pending = { id, target, uri, valid };
  return id;
}

export function stageSharedImage(action: QuickAction, uri: string) {
  return stage(
    action,
    uri,
    () => hasSharedImageTarget(action) && sameShortcut(action, useQuickActionStore.getState().actions[0]),
  );
}

/** A manually chosen input is unrelated to the user's saved shortcut. */
export function stageChosenImage(target: Destination, uri: string, sourceCurrent: () => boolean) {
  return stage(target, uri, sourceCurrent);
}

export function consumeSharedImage({ sharedImageId, ...target }: SharedImage): string | undefined {
  if (!pending || pending.id !== sharedImageId) return;
  const share = pending;
  pending = undefined;
  if (!matches(share.target, target) || !share.valid()) return;
  consumed = { id: share.id, valid: share.valid };
  return share.uri;
}
