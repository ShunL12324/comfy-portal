import { useContext, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Sheet } from '@/components/ui/design-system/overlays';
import { DisclosureChevron, Collapsible } from '@/components/ui/design-system/collapsible';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField } from '@/components/ui/design-system/search-field';
import { designTokens as t } from '@/constants/design-tokens';
import { ArrowUpRight } from '@/constants/icons';
import type { Node, Workflow } from '@/features/workflow/types';
import { SavedNodeFields } from '@/features/workflow/components/saved-node-fields';
import { useSavedSettings } from '@/features/workflow/hooks/use-saved-settings';
import { nodeLabels, nodeGroups } from '@/features/workflow/utils/node-browser';
import { buildNodeTree } from '@/features/workflow/utils/node-tree';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import { currentWorkflow, useWorkflowTarget } from '@/features/ai-assistant/tools/workflow-target';
import { showToast } from '@/utils/toast';
import { ActivePrint } from './active-print';
import type { WorkflowActions } from './workflow-action';

interface Inspection {
  actions: WorkflowActions | null;
  title: string;
  initial?: string;
  close: () => void;
}

// The transcript's raw tool JSON is never rendered. A saved result and the open
// editor each supply their own data. Neither may fall back to the other.
export function WorkflowInspection(props: Inspection) {
  const id = useContext(ActivePrint);
  return id ? <SavedInspection key={id} {...props} id={id} /> : <LiveInspection {...props} />;
}

function LiveInspection(props: Inspection) {
  const record = useWorkflowTarget(props.actions);
  const live = props.actions && (!props.actions.current || props.actions.current());
  return <InspectionSheet {...props} graph={live ? record?.data : undefined} />;
}

function SavedInspection({ id, ...props }: Inspection & { id: string }) {
  const { graph, source, loading } = useSavedSettings(id);
  return <InspectionSheet {...props} actions={null} graph={source ? graph : undefined} loading={loading} />;
}

function InspectionSheet({
  actions,
  graph,
  loading,
  initial,
  title,
  close,
}: Inspection & { graph?: Workflow; loading?: boolean }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<string | undefined>(initial);
  const navigate = useRef<(() => void) | undefined>(undefined);
  const c = useDesign();
  const names = useMemo(() => nodeLabels(nodeGroups(buildNodeTree(graph ?? {})), { schema: () => undefined }), [graph]);
  const term = query.trim().toLowerCase();
  const nodes = Object.values(graph ?? {}).filter(
    (n) =>
      !term ||
      [names.get(n.id), n.class_type, n.id, ...Object.keys(n.inputs).map((k) => parameterLabel(k))].some((value) =>
        value?.toLowerCase().includes(term),
      ),
  );
  const named = (n: Node) => names.get(n.id) ?? n.class_type;
  const go = (node: Node, key?: string) => {
    if (!actions?.onOpenNode || navigate.current || !open) return;
    const link = key && node.inputs[key];
    const target = key && isLink(link) ? link[0] : node.id;
    const destination = graph?.[target];
    navigate.current = () => {
      const data = currentWorkflow(actions)?.data;
      if (!destination || data?.[node.id] !== node || data?.[target] !== destination) {
        showToast.info('The connection changed. Read the workflow again.');
        return;
      }
      actions.onOpenNode?.(target);
    };
    setOpen(false);
  };
  return (
    <Sheet
      title={title}
      open={open}
      onClose={() => setOpen(false)}
      onDismiss={() => {
        const next = navigate.current;
        navigate.current = undefined;
        close();
        next?.();
      }}
      stackBehavior="push"
    >
      {graph && <SearchField label="Search nodes" value={query} onChange={setQuery} />}
      {!graph ? (
        <Copy muted>{loading ? 'Reading settings…' : 'These settings are no longer available.'}</Copy>
      ) : !nodes.length ? (
        <Copy muted>No matches</Copy>
      ) : (
        <View>
          {nodes.map((n, index) => {
            const active = expanded === n.id;
            const connections = Object.entries(n.inputs).filter(([, v]) => isLink(v));
            return (
              <View key={n.id} style={{ borderTopWidth: index ? 1 : 0, borderColor: c.line }}>
                <PressSurface
                  accessibilityRole="button"
                  testID={'assistant-read-' + n.id}
                  accessibilityLabel={named(n)}
                  accessibilityState={{ expanded: active }}
                  feedback="row"
                  onPress={() => setExpanded(active ? undefined : n.id)}
                  style={{
                    flexDirection: 'row',
                    minHeight: t.height.action,
                    alignItems: 'center',
                    gap: t.layout.related,
                  }}
                >
                  <Copy style={{ flex: 1, fontFamily: t.font.medium }}>{named(n)}</Copy>
                  <DisclosureChevron open={active} />
                </PressSurface>
                <Collapsible open={active}>
                  <View style={{ gap: t.layout.related, paddingBottom: t.layout.field }}>
                    <SavedNodeFields node={n} names={names} flat />
                    {!!actions?.onOpenNode && (
                      <View style={{ alignItems: 'flex-start' }}>
                        <Action kind="text" icon={ArrowUpRight} onPress={() => go(n)}>
                          Open node
                        </Action>
                        {connections.map(([key, v]) =>
                          graph[v[0]] ? (
                            <Action key={key} kind="text" onPress={() => go(n, key)}>
                              {parameterLabel(key) + ' · ' + named(graph[v[0]])}
                            </Action>
                          ) : null,
                        )}
                      </View>
                    )}
                  </View>
                </Collapsible>
              </View>
            );
          })}
        </View>
      )}
    </Sheet>
  );
}
