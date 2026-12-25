import type { Workflow } from '@/features/workflow/types';
import type { NodeInputUpdate } from '@/features/workflow/stores/workflow-store';

export type InputValue = string | number | boolean;
export interface InputChange {
  nodeId: string;
  classType: string;
  title: string;
  inputKey: string;
  before: InputValue;
  after: InputValue;
}

export interface WorkflowEdit {
  callId: string;
  changes: readonly InputChange[];
  stillCurrent: () => boolean;
}

/** Only the values Agent wrote belong to undo. A snapshot of the graph would undo the user's edits too. */
export class WorkflowHistory {
  private edits: WorkflowEdit[] = [];
  private listeners = new Set<() => void>();

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };

  private notify() {
    this.listeners.forEach((notify) => notify());
  }

  peek = () => this.edits.at(-1);

  push(edit: WorkflowEdit) {
    this.edits.push(edit);
    if (this.edits.length > 50) this.edits.shift();
    this.notify();
  }

  /** Check the entire batch against the current graph before making a single write. */
  undo(current: Workflow, write: (inputs: NodeInputUpdate[], expected: Workflow) => boolean | void, callId?: string) {
    const edit = this.peek();
    if (!edit || (callId !== undefined && callId !== edit.callId)) return 'Nothing to undo.';
    const conflict = undoIssue(edit, current);
    if (conflict) return conflict;
    const restored = write(
      edit.changes.map(({ nodeId, inputKey, before }) => ({ nodeId, inputKey, value: before })),
      current,
    );
    if (restored === false) return 'The workflow changed. Your changes were kept.';
    this.edits.pop();
    this.notify();
    return undefined;
  }

  clear() {
    this.edits = [];
    this.notify();
  }
}

export function undoIssue(edit: WorkflowEdit, current: Workflow) {
  if (!edit.stillCurrent()) return 'The destination changed. Your changes were kept.';
  for (const { nodeId, classType, inputKey, after } of edit.changes) {
    const node = current[nodeId];
    if (node?.class_type !== classType || !Object.is(node.inputs?.[inputKey], after)) {
      return 'A newer edit exists. Your changes were kept. Read the workflow again.';
    }
  }
}
