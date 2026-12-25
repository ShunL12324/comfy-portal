import { useContext, useState } from 'react';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ContentGroup, ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { KeyRound, Layers, Server, Workflow } from '@/constants/icons';
import { type LibraryItem, type LibraryCard } from '@/features/agent/tools/sections';
import { agentSourceAvailable, conversationTarget } from '@/features/ai-assistant/agent-context';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { ImportWorkflowModal } from '@/features/workflow/components/import-workflow-modal';
import { ServerQueueSheet } from '@/features/generation/components/queue-badge';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { EnvironmentMenu } from '@/features/cloud/components/environment-menu';
import { ExportEnvironmentSheet } from '@/features/cloud/components/export-environment-sheet';
import type { Environment } from '@/features/cloud/types';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { SERVICE_KEYS } from '@/services/secrets/catalog';
import { showToast } from '@/utils/toast';
import { PortalThread } from './portal-choice';

export default function PortalLinks({ card: { section, items } }: { card: LibraryCard }) {
  const thread = useContext(PortalThread);
  const router = useRouter();
  const { show, element } = useKeySheet();
  const [selected, select] = useState<LibraryItem>();
  const [exporting, showExport] = useState<Environment>();
  const [adding, add] = useState(false);
  const [more, expand] = useState(false);
  const entries = useKeyIndexStore((s) => s.entries);
  const serverId = useServersStore((s) =>
    selected
      ? s.servers.find((item) => item.id === selected.id && item.tokenSlot === selected.destination)?.id
      : undefined,
  );
  const lost = () => showToast.info('This item is no longer available.');
  const environment = (id: string) => router.push({ pathname: '/templates/[id]', params: { id } });
  const open = (item: LibraryItem) => {
    const servers = useServersStore.getState().servers;
    const environments = useEnvironmentStore.getState().environments;
    if (!thread || !agentSourceAvailable(conversationTarget(thread), servers, environments)) return lost();
    if (section === 'accounts') {
      const service = SERVICE_KEYS.find((key) => key.id === item.id);
      if (service) show(service.id);
      return;
    }
    if (section === 'export environment' || section === 'environments' || section === 'add resources') {
      const record = environments.find((entry) => entry.id === item.id);
      if (!record) return lost();
      if (section === 'export environment') showExport(record);
      else environment(record.id);
      return;
    }
    const server = servers.find((s) => s.id === (item.serverId ?? item.id) && s.tokenSlot === item.destination);
    if (!server) return lost();
    if (section === 'workflows') {
      if (!useWorkflowStore.getState().workflow.some((entry) => entry.id === item.id && entry.serverId === server.id))
        return lost();
      return router.push({
        pathname: '/workflow/[serverId]/run/[workflowId]',
        params: { serverId: server.id, workflowId: item.id },
      });
    }
    if (section === 'queue' || section === 'import workflow') return select(item);
    router.push({ pathname: '/workflow/[serverId]', params: { serverId: server.id } });
  };
  if (!thread) return null;
  const environmentList = section === 'environments' || section === 'add resources' || section === 'export environment';
  const icon =
    section === 'workflows' ? Workflow : environmentList ? Layers : section === 'accounts' ? KeyRound : Server;
  const single =
    items.length === 1 &&
    (section === 'queue'
      ? 'Open queue'
      : section === 'import workflow'
        ? 'Import workflow'
        : section === 'export environment'
          ? 'Export to file'
          : section === 'add resources'
            ? 'Add resources'
            : undefined);
  return (
    <View style={{ width: '100%', gap: t.layout.related }}>
      {section === 'help' ? (
        <>
          <Copy>
            I can inspect saved workflows, list model files and help prepare an environment. You choose which changes to
            apply.
          </Copy>
          <Action kind="text" onPress={() => router.push('/settings/guide')}>
            Connection guide
          </Action>
        </>
      ) : section === 'import environment' ? (
        <Action kind="text" onPress={() => add(true)}>
          Import environment
        </Action>
      ) : single ? (
        <Action kind="text" onPress={() => open(items[0])}>
          {single}
        </Action>
      ) : items.length ? (
        <ContentGroup>
          {items.slice(0, more ? undefined : 6).map((item) => {
            const service = section === 'accounts' && SERVICE_KEYS.find((key) => key.id === item.id);
            const state = service && entries[service.id];
            return (
              <ItemRow
                key={item.id}
                testID={'assistant-link-' + item.id}
                title={item.name}
                leading={{ icon }}
                meta={service ? undefined : [item.detail]}
                trailing={
                  service ? (
                    <Copy size="metadata" muted>
                      {state ? (state.state === 'rejected' ? 'Rejected' : 'Saved') : 'Add key'}
                    </Copy>
                  ) : undefined
                }
                chevron={!service}
                onPress={() => open(item)}
              />
            );
          })}
          {!more && items.length > 6 && <ItemRow title="Show all" onPress={() => expand(true)} />}
        </ContentGroup>
      ) : (
        <Copy muted>
          No saved {section === 'workflows' ? 'workflows' : environmentList ? 'environments' : 'connections'}.
        </Copy>
      )}
      {section === 'connections' && (
        <Action kind="text" onPress={() => router.push('/servers')}>
          Connections
        </Action>
      )}
      {section === 'environments' && (
        <Action kind="text" onPress={() => router.push('/explore')}>
          Environments
        </Action>
      )}
      {element}
      {exporting && <ExportEnvironmentSheet original={exporting} onClose={() => showExport(undefined)} />}
      {serverId && section === 'queue' && <ServerQueueSheet serverId={serverId} onClose={() => select(undefined)} />}
      {serverId && section === 'import workflow' && (
        <ImportWorkflowModal serverId={serverId} isOpen onClose={() => select(undefined)} />
      )}
      {adding && <EnvironmentMenu onClose={() => add(false)} onCreated={environment} />}
    </View>
  );
}
