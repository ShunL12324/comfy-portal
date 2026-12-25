import { useMemo, useState } from 'react';
import { Sheet } from '@/components/ui/design-system/overlays';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { ItemList, ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { formatCount } from '@/utils/format';
import type { Workflow } from '../types';
import { filterNodeRows, workflowNodeRows } from '../utils/node-list';
import { nodeGroups, nodeLabels } from '../utils/node-browser';
import { buildNodeTree } from '../utils/node-tree';
import { runNodeSummary } from '../utils/run-nodes';
import { SavedNodeFields } from './saved-node-fields';

/** Preview the saved graph in place. Server schemas, random seed policy and
 * today's pins must not reinterpret a snapshot in history or a file import. */
export function NodeList({
  workflow,
  limit = t.sheetContent.previewRows,
  onShowAll,
  searchable = false,
  preview = 'values',
}: {
  workflow: Workflow;
  limit?: number;
  onShowAll?: () => void;
  searchable?: boolean;
  /** Environment requirements identify the graph. A file preview also shows its saved values. */
  preview?: 'values' | 'graph';
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string>();
  const { names, rows } = useMemo(() => {
    const names = nodeLabels(nodeGroups(buildNodeTree(workflow)), { schema: () => undefined });
    const rows = workflowNodeRows(workflow).map((row) => ({ ...row, title: names.get(row.id) || row.title }));
    return { names, rows };
  }, [workflow]);
  const shown = filterNodeRows(rows, query);
  const active = open && Object.hasOwn(workflow, open) ? workflow[open] : undefined;
  return (
    <>
      {searchable && <SearchField label="Search nodes" value={query} onChange={setQuery} />}
      {!shown.length ? (
        <SearchNoMatch things="nodes" query={query} onClear={() => setQuery('')} />
      ) : (
        <ItemList
          limit={limit}
          moreLabel={preview === 'graph' ? 'All nodes' : `See all ${formatCount(rows.length, 'node')}`}
          onMore={onShowAll}
        >
          {shown.slice(0, onShowAll ? limit + 1 : shown.length).map(({ id, title, classLabel }) => {
            const summary =
              preview === 'graph'
                ? searchable
                  ? classLabel
                  : undefined
                : runNodeSummary(workflow[id], { brief: true, title }) || classLabel;
            return (
              <ItemRow
                key={id}
                testID={`saved-node-${id}`}
                title={title}
                meta={[summary || undefined]}
                metaLines={2}
                chevron
                onPress={() => setOpen(id)}
              />
            );
          })}
        </ItemList>
      )}
      {active && open && (
        <Sheet
          open
          stackBehavior="push"
          title={names.get(open) || active.class_type}
          onClose={() => setOpen(undefined)}
        >
          <SavedNodeFields node={active} names={names} />
        </Sheet>
      )}
    </>
  );
}

/** Search accepts an exact ID as well as the visible name and node type. */
export function NodeListStep({ workflow, preview }: { workflow: Workflow; preview?: 'values' | 'graph' }) {
  return <NodeList workflow={workflow} preview={preview} searchable />;
}
