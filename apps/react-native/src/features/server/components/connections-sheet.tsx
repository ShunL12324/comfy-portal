import { useRouter } from 'expo-router';
import { type RefObject, Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Action, Copy, StatusDot, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { ContentGroup, copyValue } from '@/components/ui/design-system/sheet-content';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import {
  Check,
  Copy as CopyIcon,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Queue,
  RotateCw,
  Trash2,
} from '@/constants/icons';
import { ServerQueueSheet } from '@/features/generation/components/queue-badge';
import { LibraryGate } from '@/features/workflow/components/library-gate';
import { studioConnection, useStudioStore } from '@/features/workflow/stores/studio-store';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { visiblePendingJobs } from '@/features/generation/utils/queue-items';
import { showToast } from '@/utils/toast';
import { useServersStore } from '../stores/server-store';
import type { Server } from '../types';
import { displayAddress } from '../utils/connection-form';
import { sameConnection } from '../utils/connection-identity';
import { serverHint, serverMenuCaption, serverModels, serverStatus } from '../utils/server-summary';
import { useServerObservations } from '../hooks/use-server-observations';
import { AddServerModal, type AddServerModalRef } from './add-server-modal';
import { EditServerModal, type EditServerModalRef } from './edit-server-modal';

type Destination = (server: Server) => void;

function valid(server: Server) {
  return sameConnection(
    server,
    useServersStore.getState().servers.find((entry) => entry.id === server.id),
  );
}

export function selectConnection(server: Server, onSelected?: (id: string) => void) {
  if (!valid(server)) return;
  useStudioStore.getState().select(server.id);
  onSelected?.(server.id);
}

/** The parent may be Settings. Wait for the portal to be removed before leaving its route. */
export function ConnectionsSheet({
  open,
  onClose,
  onSelected,
  currentId,
}: {
  open: boolean;
  onClose: () => void;
  onSelected?: (serverId: string) => void;
  currentId?: string;
}) {
  const router = useRouter();
  useServerObservations(open);
  const add = useRef<AddServerModalRef>(null);
  const longList = useServersStore((s) => s.servers.length > 4);
  const pending = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (open) pending.current = undefined;
  }, [open]);
  const closeThen = (action: () => void) => {
    if (pending.current) return;
    pending.current = action;
    onClose();
  };
  return (
    <Sheet
      open={open}
      title="Connections"
      footer={longList ? <AddConnection modal={add} /> : undefined}
      onClose={onClose}
      onDismiss={() => {
        const action = pending.current;
        pending.current = undefined;
        action?.();
      }}
    >
      <LibraryGate>
        <ConnectionList
          inSheet
          add={add}
          currentId={currentId}
          beforeRoute={closeThen}
          onChoose={(server) => closeThen(() => selectConnection(server, onSelected))}
          onAsk={(server) =>
            closeThen(() => {
              if (valid(server)) router.push({ pathname: '/agent', params: { serverId: server.id } });
            })
          }
        />
      </LibraryGate>
    </Sheet>
  );
}

function AddConnection({ modal }: { modal: RefObject<AddServerModalRef | null> }) {
  return (
    <Action kind="primary" fill testID="servers-add" onPress={() => modal.current?.present()}>
      Add connection
    </Action>
  );
}

export function ConnectionList({
  add,
  inSheet = false,
  currentId,
  onChoose,
  onAsk,
  beforeRoute,
}: {
  add: RefObject<AddServerModalRef | null>;
  inSheet?: boolean;
  currentId?: string;
  onChoose: Destination;
  onAsk: Destination;
  beforeRoute?: (action: () => void) => void;
}) {
  const servers = useServersStore((s) => s.servers);
  const selected = useStudioStore((s) => s.selectedId);
  const active = currentId ?? studioConnection(servers, selected)?.id;
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<Server>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [edit, setEdit] = useState<{ server: Server; confirm?: boolean }>();
  const editor = useRef<EditServerModalRef>(null);
  const queueVisit = useRef(0);
  const [queue, setQueue] = useState<{ serverId: string; visit: number }>();
  const action = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (edit && valid(edit.server)) {
      if (edit.confirm) editor.current?.confirm();
      else editor.current?.present();
    }
  }, [edit]);
  const chooseNew = (id: string) => {
    const server = useServersStore.getState().servers.find((item) => item.id === id);
    if (server) onChoose(server);
  };
  const search = (inSheet ? servers.length > 4 : servers.length > 0) || !!query;
  const needle = query.trim().toLowerCase();
  const shown = servers.filter((server) => (server.name + ' ' + displayAddress(server)).toLowerCase().includes(needle));
  const c = useDesign();
  const show = (server: Server) => {
    action.current = undefined;
    setMenu(server);
    setMenuOpen(true);
  };
  const afterMenu = (run: Destination) => {
    if (!menu || action.current) return;
    action.current = () => {
      if (valid(menu)) run(menu);
    };
    setMenuOpen(false);
  };
  // The previous queue can still be finishing its swipe when the list becomes interactive again.
  const openQueue = (server: Server) => {
    setQueue({ serverId: server.id, visit: ++queueVisit.current });
  };
  const retry = async (server: Server) => {
    try {
      await useServersStore.getState().observeServer(server.id);
      if (!valid(server)) return;
      const fresh = useServersStore.getState().servers.find((s) => s.id === server.id);
      if (fresh?.status === 'online') showToast.success('Connected to ' + fresh.name);
      else showToast.error('Couldn’t reach ' + server.name);
    } catch {
      if (valid(server)) showToast.error('Couldn’t reach ' + server.name);
    }
  };
  const currentMenu = menu && servers.find((s) => sameConnection(menu, s));
  const pending = usePendingJobsStore((state) =>
    currentMenu ? visiblePendingJobs(state.jobs, currentMenu).length : 0,
  );
  return (
    <>
      {search && (
        <SearchField label={inSheet ? 'Find connection' : 'Search connections'} value={query} onChange={setQuery} />
      )}
      <View>
        {shown.map((server, index) => {
          const status = serverStatus(server.status, server.latency);
          const hint = serverHint(status, server.status === 'online' ? serverModels(server.models) : undefined);
          const repeated = servers.filter((item) => item.name === server.name);
          const line = displayAddress(server);
          const matches = repeated.filter((item) => displayAddress(item) === line);
          const ordinal = matches.length > 1 ? ' · ' + (matches.indexOf(server) + 1) + ' of ' + matches.length : '';
          const label = server.name + (repeated.length > 1 ? ', ' + line + ordinal : '');
          return (
            <Fragment key={server.id}>
              {index > 0 && <View style={{ height: 1, backgroundColor: c.subtle }} />}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: t.layout.related,
                  marginHorizontal: -t.layout.related,
                }}
              >
                <PressSurface
                  accessibilityRole="button"
                  testID={'server-row-' + server.id}
                  accessibilityLabel={'Open ' + label}
                  accessibilityHint={hint + ', ' + line + '. Long press to edit.'}
                  accessibilityState={{ selected: server.id === active }}
                  onPress={() => onChoose(server)}
                  onLongPress={() => setEdit({ server })}
                  feedback="row"
                  outerStyle={{ flex: 1, minWidth: 0 }}
                  style={{
                    flexDirection: 'row',
                    minHeight: inSheet ? 68 : 60,
                    alignItems: 'center',
                    gap: t.layout.field,
                  }}
                >
                  <StatusDot state={status.tone} />
                  <View style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
                    <Copy size="section" numberOfLines={2} style={{ fontFamily: t.font.medium }}>
                      {server.name}
                    </Copy>
                    <Copy muted size="metadata" ellipsizeMode="middle" numberOfLines={1}>
                      {line + ordinal}
                    </Copy>
                    {!inSheet && (
                      <Copy muted size="metadata">
                        {serverMenuCaption(server)}
                      </Copy>
                    )}
                  </View>
                  {server.id === active && (
                    <Check size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.ink} />
                  )}
                </PressSurface>
                <Action
                  testID={'server-actions-' + server.id}
                  icon={MoreHorizontal}
                  iconSize={t.icon.large}
                  kind="text"
                  label={'Manage ' + label}
                  onPress={() => show(server)}
                />
              </View>
            </Fragment>
          );
        })}
        {!shown.length &&
          (query ? (
            <SearchNoMatch things="connections" query={query} onClear={() => setQuery('')} />
          ) : (
            <Copy muted style={{ textAlign: 'center', paddingVertical: t.layout.section }}>
              {inSheet ? 'No connections' : 'No connections yet'}
            </Copy>
          ))}
      </View>
      {inSheet && servers.length <= 4 && <AddConnection modal={add} />}
      <Sheet
        title={currentMenu?.name ?? 'Connection'}
        open={menuOpen}
        stackBehavior="push"
        onClose={() => setMenuOpen(false)}
        onDismiss={() => {
          const run = action.current;
          action.current = undefined;
          run?.();
        }}
      >
        {currentMenu && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.field }}>
            <StatusDot state={serverStatus(currentMenu.status).tone} />
            <View style={{ flex: 1, gap: t.layout.label }}>
              <Copy size="label" style={{ fontFamily: t.font.medium }}>
                {displayAddress(currentMenu)}
              </Copy>
              <Copy muted size="metadata">
                {serverMenuCaption(currentMenu)}
              </Copy>
            </View>
          </View>
        )}
        <ContentGroup>
          <SheetOption
            label="Edit connection"
            icon={Pencil}
            onPress={() => afterMenu((server) => setEdit({ server }))}
          />
          <SheetOption label="Retry connection" icon={RotateCw} onPress={() => afterMenu(retry)} />
          <SheetOption
            label="Copy address"
            icon={CopyIcon}
            onPress={() => afterMenu((server) => void copyValue(displayAddress(server)))}
          />
          <SheetOption label="Ask assistant" icon={MessageCircle} onPress={() => afterMenu(onAsk)} />
          <SheetOption
            label="Queue"
            value={pending ? String(pending) : undefined}
            icon={Queue}
            onPress={() => afterMenu(openQueue)}
          />
          <SheetOption
            label="Remove connection"
            destructive
            icon={Trash2}
            onPress={() => afterMenu((server) => setEdit({ server, confirm: true }))}
          />
        </ContentGroup>
      </Sheet>
      <EditServerModal serverId={edit?.server.id ?? ''} ref={editor} onRemoved={() => setQuery('')} />
      <AddServerModal ref={add} onAdded={chooseNew} />
      {/* When Connections owns this list, minimizing it also unmounts its queue. */}
      {queue && (
        <ServerQueueSheet
          key={queue.visit}
          serverId={queue.serverId}
          beforeRoute={beforeRoute}
          stackBehavior={inSheet ? 'push' : 'switch'}
          onClose={() => setQueue((current) => (current === queue ? undefined : current))}
        />
      )}
    </>
  );
}
