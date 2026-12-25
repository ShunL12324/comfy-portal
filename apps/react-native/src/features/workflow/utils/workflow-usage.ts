import type { WorkflowRecord } from '@/features/workflow/types';
import { formatDay } from '@/utils/format';

function timestamp(date: Date | undefined): number {
  const value = date?.getTime();
  return value !== undefined && Number.isFinite(value) ? value : 0;
}

/** Used workflows first; new, unused workflows follow without changing store order. */
export function compareWorkflowUsage(a: WorkflowRecord, b: WorkflowRecord): number {
  return timestamp(b.lastUsed) - timestamp(a.lastUsed) || timestamp(b.createdAt) - timestamp(a.createdAt);
}

export function workflowUsageLabel(lastUsed?: Date, now = new Date()): string {
  if (!timestamp(lastUsed) || !lastUsed) return 'Not run yet';
  return `Used ${formatDay(lastUsed, now)}`;
}

/** The workflow row's spoken hint: origin, usage, the source notice when there is one, then what the row does. */
export function workflowRowHint(origin: string, lastUsed: Date | undefined, notice?: string, now = new Date()): string {
  return [origin, workflowUsageLabel(lastUsed, now), notice, 'Open workflow', 'Long press to manage']
    .filter(Boolean)
    .map((part) => `${part}.`)
    .join(' ');
}
