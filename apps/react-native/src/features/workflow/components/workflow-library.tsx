import { useLayoutEffect, useCallback, useMemo, useRef, useState } from 'react';
import { type FlatList, Keyboard, View, useWindowDimensions } from 'react-native';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { RefreshFlatList } from '@/components/ui/design-system/pull-refresh';
import { useRowTransitions } from '@/components/ui/design-system/motion';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { FilterChips } from '@/components/ui/design-system/filter-chips';
import { SheetLoading } from '@/components/ui/design-system/sheet-content';
import { withOpacity } from '@/utils/color';
import { shortId } from '@/utils/format';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { EyeOff, Plus, Queue, Search, Workflow, Server as ServerIcon } from '@/constants/icons';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { ServerQueueSheet } from '@/features/generation/components/queue-badge';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { studioTask, useJobActivity } from '@/features/generation/stores/job-activity';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { useContentInsets, indicatorInsets } from '@/hooks/use-floating-insets';
import { useWorkflowLibrarySync } from '../hooks/use-workflow-library-sync';
import { useStudioStore } from '../stores/studio-store';
import { useWorkflowStore } from '../stores/workflow-store';
import { offlineContextLine, serverWorkflowView } from '../utils/server-workflow-view';
import { libraryCovers, libraryRows, type LibraryRow, type LibraryEntry } from '../utils/studio-library';
import { CoverTile } from './workflow-cover';
import { WorkspaceState } from './workspace-state';
import { WorkflowActions } from './workflow-actions';
import { WorkflowCard } from './workflow-card';
import { StudioHeader } from './studio-header';
import { ImportWorkflowModal } from './import-workflow-modal';

interface Props {
  serverId: string;
  home?: boolean;
  onSwitch: () => void;
}
const sources = [
  { value: 'all', label: 'All' },
  { value: 'imported', label: 'Imported' },
  { value: 'server', label: 'Server' },
];
const none: string[] = [];

export function WorkflowLibrary({ serverId, home, onSwitch }: Props) {
  const server = useServersStore((state) => state.servers.find((s) => s.id === serverId));
  const c = useDesign();
  const router = useRouter();
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  if (!server)
    return (
      <WorkspaceState title="Connection not found" icon={ServerIcon} message="This connection may have been removed.">
        <Action kind="primary" onPress={() => router.navigate('/servers')}>
          All connections
        </Action>
      </WorkspaceState>
    );
  return (
    <View style={{ flex: 1, backgroundColor: c.paper, paddingTop: top, paddingLeft: left, paddingRight: right }}>
      <StudioHeader server={server} onSwitch={onSwitch} back={!home} />
      <Library key={server.tokenSlot ?? server.id} server={server} bottom={bottom} />
    </View>
  );
}

function Library({ server, bottom }: { server: Server; bottom: number }) {
  const c = useDesign();
  const router = useRouter();
  const { height, width } = useWindowDimensions();
  const { top } = useContentInsets();
  const gutter = usePageGutter();
  const listOffset = useRef(0);
  const [returnOffset, setReturnOffset] = useState<{ x: number; y: number }>();
  const { id: serverId, tokenSlot } = server;
  const all = useWorkflowStore((s) => s.workflow);
  const records = useMemo(() => all.filter((record) => record.serverId === serverId), [all, serverId]);
  const hidden = useWorkflowStore((s) => s.hiddenServerWorkflows[serverId] ?? none);
  const last = useWorkflowStore((s) => s.lastServerSync[serverId]);
  const recent = useStudioStore((s) => s.recent[serverId]);
  const [displayedRecent, setDisplayedRecent] = useState(recent);
  const frame = useRef<number | undefined>(undefined);
  const holding = useRef(false);
  const pinned = useStudioStore((s) => s.pinned);
  const media = useMediaStore((s) => s.assets);
  const [dockHeight, setDockHeight] = useState(0);
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const [importing, setImporting] = useState(false);
  const [entry, setEntry] = useState<LibraryEntry>();
  const [mode, setMode] = useState<'list' | 'search' | 'hidden'>('list');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState('all');
  const searching = mode === 'search';
  const hiding = mode === 'hidden';
  const { syncState, refreshing, checking, refresh, reread, retry, restore } = useWorkflowLibrarySync(server);
  const status = serverWorkflowView({ syncState, status: server.status, cached: records.length });
  const motion = useRowTransitions();

  const covers = useMemo(
    () => libraryCovers(records, media, { id: serverId, tokenSlot }, failed),
    [records, media, serverId, tokenSlot, failed],
  );
  const rows = useMemo(
    () => libraryRows(records, covers, { query, source, search: searching, pinned, recent: displayedRecent }),
    [records, covers, query, source, searching, pinned, displayedRecent],
  );
  const [frameWidth, setFrameWidth] = useState(width);
  const small = frameWidth < t.navigation.compactWidth;
  const wide = frameWidth >= 540;
  const gap = small ? t.layout.rowY : t.studio.gap;
  const available = height - top - bottom - 108 - t.layout.field - 56 - (frameWidth - 2 * gutter - gap) / 2.24;
  const heroHeight = wide
    ? Math.min(t.sidebar.cover, height * 0.48, frameWidth * 0.52)
    : small
      ? Math.max(168, Math.min(0.41 * height, available, 355))
      : Math.max(174, Math.min(0.489 * height, 1.11 * frameWidth, 500));
  const listRef = useRef<FlatList<LibraryRow>>(null);
  const cancelFrame = useCallback(() => {
    if (frame.current !== undefined) {
      cancelAnimationFrame(frame.current);
      frame.current = undefined;
    }
  }, []);
  const syncRecent = useCallback(
    (scroll = false) => {
      cancelFrame();
      holding.current = false;
      setDisplayedRecent(useStudioStore.getState().recent[serverId]);
      if (scroll && mode === 'list') listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [cancelFrame, serverId, mode],
  );
  useLayoutEffect(() => {
    if (!holding.current && displayedRecent !== recent) setDisplayedRecent(recent);
  }, [recent, displayedRecent]);
  useFocusEffect(
    useCallback(() => {
      if (holding.current) syncRecent(true);
      return () => {
        if (!holding.current) return;
        cancelFrame();
        // Wait two frames after blur so the native push covers the shelf
        // before promoting the opened card and scrolling back to top.
        frame.current = requestAnimationFrame(() => {
          frame.current = requestAnimationFrame(() => syncRecent(true));
        });
      };
    }, [cancelFrame, syncRecent]),
  );
  useLayoutEffect(() => cancelFrame, [cancelFrame]);
  const enter = useCallback(
    ({ record }: LibraryEntry, ask = false) => {
      const live = useServersStore.getState().servers.find((s) => s.id === serverId);
      const exists = useWorkflowStore.getState().workflow.some((w) => w.id === record.id && w.serverId === serverId);
      if (!live || live.tokenSlot !== tokenSlot || !exists) return;
      holding.current = true;
      useStudioStore.getState().opened(serverId, record.id);
      if (ask)
        router.push({
          pathname: '/workflow/[serverId]/run/[workflowId]',
          params: { serverId, workflowId: record.id, ask: '1' },
        });
      else router.navigate(`/workflow/${serverId}/run/${record.id}`);
    },
    [serverId, tokenSlot, router],
  );
  const failedCover = useCallback(
    (url: string) => setFailed((old) => (old.has(url) ? old : new Set(old).add(url))),
    [],
  );
  const renderRow = useCallback(
    ({ item }: { item: LibraryRow }) => {
      const { first, second, divider, kind } = item;
      const props = { revision: tokenSlot, onOpen: enter, onManage: setEntry, onImageError: failedCover };
      if (kind === 'compact')
        return (
          <View>
            {divider && (
              <View
                style={{
                  position: 'absolute',
                  left: 48 + t.layout.inset,
                  top: 0,
                  right: 0,
                  height: 1,
                  backgroundColor: c.subtle,
                }}
              />
            )}
            <WorkflowCard entry={first} kind={kind} {...props} />
          </View>
        );
      return (
        <View
          style={{
            flexDirection: 'row',
            gap,
            alignItems: 'flex-start',
            marginBottom: small ? (kind === 'featured' ? t.layout.field : t.layout.rowY) : t.layout.inset,
          }}
        >
          <WorkflowCard entry={first} height={heroHeight} kind={kind} {...props} />
          {second ? (
            <WorkflowCard entry={second} kind={kind} {...props} />
          ) : kind === 'pair' ? (
            <View style={{ flex: 1 }} />
          ) : null}
        </View>
      );
    },
    [enter, failedCover, heroHeight, c.subtle, small, gap, tokenSlot],
  );

  const clear = () => {
    setQuery('');
    setSource('all');
  };
  const showAll = () => {
    Keyboard.dismiss();
    clear();
    setReturnOffset({ x: 0, y: listOffset.current });
    setMode('list');
  };
  const add = () => setImporting(true);
  // The list viewport ends above the home indicator even midway through a long scroll.
  // Only the queue floats over cards, so reserve its measured height within the list.
  const reserve = dockHeight ? dockHeight + t.layout.related : 0;
  const offline = server.status === 'offline' || status.unreachable;
  const issue = offline || syncState === 'error';
  const noFiles = status.empty === 'unsupported';
  const wideCovers = wide && rows.length > 0 && rows[0].kind !== 'compact';
  const featured = wideCovers && rows[0].kind === 'featured' ? rows[0].first : undefined;
  const others = wideCovers
    ? rows.flatMap((row) => (row.kind === 'featured' ? [] : row.second ? [row.first, row.second] : [row.first]))
    : [];
  const cardProps = { revision: tokenSlot, onOpen: enter, onManage: setEntry, onImageError: failedCover };
  const shelfWidth = frameWidth - 2 * gutter;
  const gridWidth = featured ? (shelfWidth - t.layout.inset) / 2 : shelfWidth;
  const columns = Math.max(2, Math.floor((gridWidth + gap) / (145 + gap)));
  const itemWidth = Math.floor((gridWidth - gap * (columns - 1)) / columns);
  const empty = records.length === 0;
  return (
    <View
      testID="studio-workflows"
      style={{ flex: 1, paddingBottom: bottom }}
      onLayout={(e) => setFrameWidth(e.nativeEvent.layout.width)}
    >
      {(!empty || mode !== 'list') && (
        <View style={{ paddingHorizontal: gutter }}>
          <View
            style={{
              flexDirection: 'row',
              minHeight: t.height.touch,
              alignItems: 'center',
              gap: t.layout.related,
              marginRight: -t.layout.rowY,
              marginBottom: height < t.navigation.shortWindow ? t.layout.label : t.layout.related,
            }}
          >
            <Copy
              accessibilityRole="header"
              size="heading"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.72}
              style={{ flex: 1, fontFamily: t.font.semibold }}
            >
              {hiding ? 'Hidden' : 'Workflows'}
            </Copy>
            {mode === 'list' ? (
              <>
                <Action
                  kind="text"
                  icon={Search}
                  iconSize={t.icon.nav}
                  testID="workflow-search"
                  label="Search workflows"
                  onPress={() => setMode('search')}
                />
                <Action
                  kind="text"
                  icon={Plus}
                  iconSize={t.icon.nav}
                  testID="studio-add-workflow"
                  label="Add workflow"
                  onPress={add}
                />
              </>
            ) : (
              <Action kind="text" onPress={showAll}>
                {searching ? 'Cancel' : 'Done'}
              </Action>
            )}
          </View>
          {searching && (
            <View style={{ gap: t.layout.related, paddingBottom: t.layout.field }}>
              <SearchField label="Search workflows" cancel="never" autoFocus value={query} onChange={setQuery} />
              <FilterChips label="Workflow sources" value={source} onChange={setSource} options={sources} />
            </View>
          )}
        </View>
      )}
      <RefreshFlatList<LibraryRow>
        listRef={listRef}
        key={mode}
        testID="server-workflow-list"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentOffset={mode === 'list' ? returnOffset : undefined}
        onScrollEndDrag={(event) => {
          if (mode === 'list') listOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
        }}
        onMomentumScrollEnd={(event) => {
          if (mode === 'list') listOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
        }}
        {...indicatorInsets({ top: 0, bottom: reserve })}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: gutter,
          paddingBottom: reserve + t.layout.inset,
        }}
        data={hiding || wideCovers ? [] : rows}
        keyExtractor={(item) => item.id}
        refreshing={refreshing}
        onRefresh={async () => {
          setFailed(new Set());
          await refresh();
        }}
        itemLayoutAnimation={mode === 'list' && !wideCovers ? motion.layout : undefined}
        renderItem={renderRow}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        ListHeaderComponent={
          <>
            {issue && (
              <View
                testID={offline ? 'server-offline-context' : 'workflows-sync-failed'}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  marginBottom: t.layout.related,
                  gap: t.layout.related,
                }}
              >
                <Copy muted size="label" style={{ flex: 1 }}>
                  {offline ? (last ? offlineContextLine(last) : 'Connection offline') : 'Couldn’t read workflows'}
                </Copy>
                <Action kind="text" loading={checking} onPress={offline ? retry : reread}>
                  Retry
                </Action>
              </View>
            )}
            {wideCovers && !hiding && (
              <View style={{ flexDirection: 'row', gap: t.layout.inset, alignItems: 'flex-start' }}>
                {featured && <WorkflowCard kind="featured" height={heroHeight} entry={featured} {...cardProps} />}
                {others.length > 0 && (
                  <View style={{ width: gridWidth, flexDirection: 'row', flexWrap: 'wrap', gap }}>
                    {others.map((item) => (
                      <View key={item.record.id} style={{ width: itemWidth }}>
                        <WorkflowCard kind="pair" entry={item} {...cardProps} />
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </>
        }
        ListEmptyComponent={
          hiding ? (
            <View style={{ gap: t.layout.related }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
                <Copy muted size="label" style={{ flex: 1 }}>
                  {hidden.length ? 'Only hidden on this device.' : 'No hidden workflows.'}
                </Copy>
                {!!hidden.length && (
                  <Action kind="text" onPress={() => restore()}>
                    Show all
                  </Action>
                )}
              </View>
              {hidden.map((name) => (
                <View
                  key={name}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: t.layout.field,
                    paddingVertical: t.layout.related,
                  }}
                >
                  <CoverTile id={name} size={t.height.search} />
                  <Copy size="section" numberOfLines={2} style={{ flex: 1 }}>
                    {name.replace(/\.json$/i, '')}
                  </Copy>
                  <Action kind="text" label={'Show ' + name} onPress={() => restore(name)}>
                    Show
                  </Action>
                </View>
              ))}
            </View>
          ) : wideCovers ? null : searching ? (
            <SearchNoMatch things="workflows" query={query} onClear={clear} actionLabel="Show all" />
          ) : empty ? (
            <View
              testID={issue ? 'workflows-offline' : noFiles ? 'workflows-unsupported' : 'workflows-empty'}
              style={{
                alignItems: 'center',
                justifyContent: 'center',
                flexGrow: 1,
                gap: t.layout.section,
                paddingVertical: t.layout.section,
              }}
            >
              {syncState === 'checking' && !offline ? (
                <SheetLoading label="Reading workflows…" />
              ) : (
                <View style={{ alignItems: 'center', gap: t.layout.related }}>
                  <Workflow size={t.icon.display} color={c.secondary} strokeWidth={iconStroke(t.icon.display)} />
                  <Copy
                    accessibilityRole="header"
                    size="title"
                    style={{ fontFamily: t.font.semibold, textAlign: 'center' }}
                  >
                    {issue || noFiles ? 'No saved workflows' : 'No workflows yet'}
                  </Copy>
                  {noFiles && (
                    <Copy muted style={{ textAlign: 'center' }}>
                      This connection can’t list files.
                    </Copy>
                  )}
                </View>
              )}
              <Action testID="server-add-workflow" kind="primary" onPress={add}>
                Add workflow
              </Action>
            </View>
          ) : null
        }
        ListFooterComponent={
          mode === 'list' && hidden.length ? (
            <Action kind="text" icon={EyeOff} onPress={() => setMode('hidden')}>
              Hidden workflows ({hidden.length})
            </Action>
          ) : null
        }
      />
      <StudioDock server={server} bottom={bottom} setDockHeight={setDockHeight} />
      {entry && (
        <WorkflowActions entry={entry} onClose={() => setEntry(undefined)} onAsk={(item) => enter(item, true)} />
      )}
      <ImportWorkflowModal isOpen={importing} onClose={() => setImporting(false)} serverId={serverId} />
    </View>
  );
}

function StudioDock({
  server,
  bottom,
  setDockHeight,
}: {
  server: Server;
  bottom: number;
  setDockHeight: (height: number) => void;
}) {
  const c = useDesign();
  const gutter = usePageGutter();
  const serverId = server.id;
  const jobs = usePendingJobsStore((state) => state.jobs);
  const active = useJobActivity();
  const task = studioTask(jobs, server, active);
  const savedName = useWorkflowStore(
    (s) => s.workflow.find((w) => w.serverId === serverId && w.id === task?.job.workflowId)?.name,
  );
  const taskName = task?.job.producedBy?.workflowName ?? savedName;
  const pending = task?.count ?? 0;
  const [queueOpen, setQueueOpen] = useState(false);

  useLayoutEffect(() => {
    if (!pending) setDockHeight(0);
  }, [pending, setDockHeight]);
  return (
    <>
      {task && (
        <View
          onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)}
          style={{
            position: 'absolute',
            bottom: bottom + t.layout.label,
            left: gutter,
            right: gutter,
            backgroundColor: c.card,
            borderRadius: t.radius.choice,
            boxShadow: '0px 2px 7px ' + withOpacity(c.ink, 0.075),
          }}
        >
          <PressSurface
            testID="server-queue"
            accessibilityRole="button"
            accessibilityLabel={'Queue, ' + pending}
            accessibilityValue={{
              text: [
                taskName,
                task.label,
                task.percent !== undefined ? task.percent + '%' : 'Job ' + shortId(task.job.promptId),
              ]
                .filter(Boolean)
                .join(', '),
            }}
            feedback="wash"
            radius={t.radius.choice}
            onPress={() => setQueueOpen(true)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.layout.related,
              minHeight: t.height.field,
              paddingHorizontal: t.layout.inset,
            }}
          >
            <Queue count={pending} size={t.icon.large} color={c.ink} />
            <Copy size="section" numberOfLines={1} style={{ flex: 1, fontFamily: t.font.medium }}>
              {[taskName, task.label].filter(Boolean).join(' · ')}
            </Copy>
            <Copy size="label" numberOfLines={1} style={{ maxWidth: '43%', fontVariant: ['tabular-nums'] }}>
              {task.percent !== undefined ? task.percent + '%' : '#' + shortId(task.job.promptId)}
            </Copy>
          </PressSurface>
        </View>
      )}
      <ServerQueueSheet serverId={queueOpen ? serverId : undefined} onClose={() => setQueueOpen(false)} />
    </>
  );
}
