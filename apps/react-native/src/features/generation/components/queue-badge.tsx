import { EmptyState } from '@/components/self-ui/empty-state';
import { AdaptiveScrollView } from '@/components/self-ui/adaptive-sheet-components';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';
import { DestructiveAction, SheetHeader } from '@/components/ui/design-system/overlays';
import { sheetGutter, tallSheetHeight } from '@/components/ui/design-system/overlay-rules';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Notice } from '@/components/ui/design-system/notice';
import { SheetLoading } from '@/components/ui/design-system/sheet-content';
import { formatClock, shortId } from '@/utils/format';
import {
  GenerationProvider,
  useGenerationActions,
  useGenerationProgress,
  useGenerationQueue,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import {
  canCancelOwnJobs,
  cancelOwnJobsDescription,
  ownJobs,
  parseQueueItems,
  queueFailureCause,
  queueView,
  type ParsedQueueItem,
} from '@/features/generation/utils/queue-items';
import type { StopSupport } from '@/services/comfy-client';
import { type QueueTarget, queueRoute, queuedRun } from '../utils/queue-target';
import { QueueList } from './queue-list';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { showToast } from '@/utils/toast';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useServersStore } from '@/features/server/stores/server-store';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { getInstallId, installIdReady } from '@/store/install-id';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { Queue, RotateCw, WifiOff } from '@/constants/icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { designTokens as t } from '@/constants/design-tokens';

type ServerQueueSheetProps = {
  serverId?: string;
  onClose: () => void;
  stackBehavior?: 'push' | 'switch';
  beforeRoute?: (action: () => void) => void;
};

/** Mounted only for the server the user chose. The Run page uses its own generation provider. */
export function ServerQueueSheet(props: ServerQueueSheetProps) {
  return props.serverId ? (
    <GenerationProvider key={props.serverId} serverId={props.serverId}>
      <QueueControl {...props} />
    </GenerationProvider>
  ) : null;
}

type QueueButtonProps = { eventKey?: string; request?: number; onOpenRun?: (target: QueueTarget) => boolean };
export const QueueBadge = memo(function QueueBadge({ eventKey, request, onOpenRun }: QueueButtonProps) {
  const { serverId } = useLocalSearchParams<{ serverId?: string }>();
  return <QueueControl serverId={serverId} eventKey={eventKey} request={request} onOpenRun={onOpenRun} />;
});

type CancelSelection = { source: Server } & (
  { item: ParsedQueueItem; title: string } | { jobs: ReturnType<typeof ownJobs>; stop?: StopSupport }
);

function isCurrent(source: Server) {
  return sameConnection(
    source,
    useServersStore.getState().servers.find((item) => item.id === source.id),
  );
}

function QueueControl({
  serverId,
  onClose,
  stackBehavior,
  eventKey,
  request,
  onOpenRun,
  beforeRoute,
}: QueueButtonProps & Partial<ServerQueueSheetProps>) {
  const { queueRemaining } = useGenerationQueue();
  const { activePromptId, status } = useGenerationStatus();
  const c = useDesign();
  const { getQueue, deleteQueueItems, cancel, stopSupport, refreshQueueCount } = useGenerationActions();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { height, width } = useWindowDimensions();
  const gutter = sheetGutter(width);
  const detents = useMemo(() => [tallSheetHeight(height, insets.top)], [height, insets.top]);
  const afterClose = useRef<{ target: QueueTarget; owner: Server } | undefined>(undefined);
  const standalone = !!onClose;
  const server = useServersStore((state) => state.servers.find((s) => s.id === serverId));

  const sheetRef = useRef<BottomSheetModal>(null);
  const [snapshot, setSnapshot] = useState<{
    source: Server;
    items: ParsedQueueItem[];
    stop?: StopSupport;
    receivedAt: number;
  }>();
  const current = snapshot && sameConnection(snapshot.source, server) ? snapshot : undefined;
  const { items = [], stop, receivedAt } = current ?? {};
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  // Capture the IDs at the time of the tap. New jobs can arrive while the confirmation is open.
  const [selection, setSelection] = useState<CancelSelection>();
  if (selection && (!sameConnection(selection.source, server) || !!error)) setSelection(undefined);
  const cancelling = useRef<CancelSelection | undefined>(undefined);
  const [inFlight, setInFlight] = useState<CancelSelection>();
  const readId = useRef(0);
  // The first read may still be in flight (or have failed), with no snapshot yet.
  const openedFor = useRef<Server | undefined>(undefined);

  const fetchQueue = useCallback(async () => {
    if (!server || !isCurrent(server)) return;
    const id = ++readId.current;
    setLoading(true);
    try {
      const [data] = await Promise.all([getQueue(), installIdReady]);
      if (id !== readId.current || !isCurrent(server)) return;
      const parsed = parseQueueItems(data, getInstallId());
      const support = parsed.some((item) => item.isOwn && item.isRunning) ? await stopSupport() : undefined;
      if (readId.current !== id || !isCurrent(server)) return;
      setSnapshot({ source: server, items: parsed, stop: support, receivedAt: Date.now() });
      setError('');
    } catch (cause) {
      if (readId.current === id && isCurrent(server)) {
        setError(queueFailureCause(cause, server));
        setSelection(undefined);
      }
    } finally {
      if (readId.current === id) setLoading(false);
    }
  }, [getQueue, stopSupport, server]);

  const handleOpen = useCallback(() => {
    if (!server) return;
    const present = !openedFor.current;
    openedFor.current = server;
    afterClose.current = undefined;
    // A queue read on an earlier opening is not what the server holds now.
    setSnapshot(undefined);
    setError('');
    setActionError('');
    if (present) sheetRef.current?.present();
    void fetchQueue();
  }, [server, fetchQueue]);

  useEffect(() => {
    if (standalone && server && !sameConnection(openedFor.current, server)) handleOpen();
  }, [standalone, handleOpen, server]);

  const lastRequest = useRef(request);
  useEffect(() => {
    if (lastRequest.current === request) return;
    lastRequest.current = request;
    handleOpen();
  }, [request, handleOpen]);

  const handleDismiss = useCallback(() => {
    openedFor.current = undefined;
    readId.current += 1;
    setSnapshot(undefined);
    setSelection(undefined);
    const link = afterClose.current;
    afterClose.current = undefined;
    onClose?.();
    if (!link) return;
    const navigate = () => {
      const { owner, target } = link;
      if (!isCurrent(owner)) return showToast.info('The connection changed.');
      const result = queuedRun(target, usePendingJobsStore.getState().jobs, useMediaStore.getState().assets);
      if (
        !result ||
        !useWorkflowStore
          .getState()
          .workflow.some((item) => item.id === target.workflowId && item.serverId === target.serverId)
      )
        return showToast.info('This run is no longer available.');
      if (onOpenRun?.(target)) return;
      const saved = result.run?.items.at(-1)?.assetId;
      router.push(queueRoute(saved ? { ...target, assetId: saved } : target));
    };
    if (beforeRoute) beforeRoute(navigate);
    else navigate();
  }, [onClose, beforeRoute, router, onOpenRun]);

  const own = ownJobs(items);
  const confirmCancel = async () => {
    if (!selection || error || !isCurrent(selection.source)) return;
    if (cancelling.current && isCurrent(cancelling.current.source)) return;
    cancelling.current = selection;
    setActionError('');
    setInFlight(selection);
    try {
      // A pending job can start, finish, or even change owner while the user
      // reads the question. Never turn Remove into Stop after confirmation.
      const [live] = await Promise.all([getQueue(), installIdReady]);
      if (!isCurrent(selection.source)) return;
      const now = ownJobs(parseQueueItems(live, getInstallId()));
      const requested = 'item' in selection ? ownJobs([selection.item]) : selection.jobs;
      const removals = requested.pendingIds.filter((id) => now.pendingIds.includes(id));
      const running = requested.runningId;
      const supported = 'item' in selection ? selection.item.isRunning : selection.stop?.ok;
      const stopId = supported && running && running === now.runningId ? running : undefined;
      if (removals.length) await deleteQueueItems(removals);
      if (stopId && isCurrent(selection.source)) await cancel(stopId);
      if (
        isCurrent(selection.source) &&
        (removals.length < requested.pendingIds.length || (running && supported && !stopId))
      ) {
        setActionError(
          requested.pendingIds.includes(now.runningId ?? '')
            ? 'A queued job has started. Check it before stopping.'
            : 'The queue changed. Check the remaining jobs.',
        );
      }
    } catch {
      if (isCurrent(selection.source))
        setActionError('Couldn’t cancel every selected job. Check the queue and try again.');
    } finally {
      // A bulk action may have completed only part of the work.
      if (isCurrent(selection.source)) await fetchQueue();
      if (cancelling.current === selection) {
        cancelling.current = undefined;
        setInFlight(undefined);
        setSelection((before) => (before === selection ? undefined : before));
      }
    }
  };

  // The count reads the server on entry and on every return to the page, then follows its status frames:
  // never a 0 written locally while the sheet below lists jobs.
  useFocusEffect(
    useCallback(() => {
      if (!standalone) void refreshQueueCount();
    }, [standalone, refreshQueueCount]),
  );

  // Auto-refresh when sheet is open and queueRemaining changes
  useEffect(() => {
    if (!standalone && openedFor.current) {
      void fetchQueue();
    }
  }, [queueRemaining, fetchQueue, standalone, status, activePromptId]);

  const single = selection && 'item' in selection ? selection.item : undefined;
  const verb = single?.isRunning ? 'Stop' : 'Remove';
  const view = queueView({ receivedAt, error, items });
  const eligible = own.pendingIds.length + (own.running && stop?.ok ? 1 : 0);
  const stale = !!error;
  // The modal host renders outside this server's GenerationProvider. Read
  // the live run here so every row keeps the correct connection and phase.
  const runningId =
    !stale &&
    status === 'generating' &&
    activePromptId &&
    items.some((item) => item.isOwn && item.promptId === activePromptId)
      ? activePromptId
      : undefined;
  const { progress } = useGenerationProgress(!!runningId);
  return (
    <>
      {!standalone && (
        <PressSurface
          testID="run-queue"
          accessibilityRole="button"
          accessibilityLabel={`Open queue, ${queueRemaining} ${queueRemaining === 1 ? 'job' : 'jobs'}`}
          onPress={handleOpen}
          style={{ width: t.height.touch, height: t.height.touch, alignItems: 'center', justifyContent: 'center' }}
        >
          <Queue color={c.ink} size={t.icon.large} count={queueRemaining} eventKey={eventKey} />
          {queueRemaining > 0 && (
            <View
              testID="queue-surface"
              style={{
                position: 'absolute',
                right: 3,
                top: 3,
                borderWidth: 1.5,
                borderColor: c.paper,
                backgroundColor: c.solid,
                borderRadius: t.radius.pill,
                minWidth: t.icon.small,
                minHeight: t.icon.small,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: t.layout.badgeY,
              }}
            >
              <Copy size="micro" style={{ color: c.onSolid, fontFamily: t.font.semibold }}>
                {queueRemaining > 99 ? '99+' : queueRemaining}
              </Copy>
            </View>
          )}
        </PressSurface>
      )}

      <ThemedBottomSheetModal
        ref={sheetRef}
        stackBehavior={stackBehavior}
        index={0}
        enableDynamicSizing={false}
        snapPoints={detents}
        topInset={insets.top}
        enablePanDownToClose
        onDismiss={handleDismiss}
      >
        <View style={{ paddingHorizontal: gutter, paddingBottom: t.layout.related }}>
          <SheetHeader
            title={standalone && server ? `Queue · ${server.name}` : 'Queue'}
            onClose={() => sheetRef.current?.dismiss()}
            trailing={
              <Action
                kind="text"
                testID="queue-refresh"
                icon={RotateCw}
                label="Refresh queue"
                loading={loading}
                loadingAnimation="rotate-icon"
                disabled={loading || !!inFlight}
                onPress={fetchQueue}
              />
            }
          />
        </View>
        <AdaptiveScrollView
          contentContainerStyle={{
            paddingHorizontal: gutter,
            paddingBottom: insets.bottom + t.layout.inset,
          }}
        >
          <View style={{ gap: t.layout.field }}>
            {view.kind === 'loading' ? (
              <View style={{ minHeight: t.message.height, justifyContent: 'center' }}>
                <SheetLoading label="Reading the queue…" testID="queue-loading" />
              </View>
            ) : view.kind === 'unreachable' ? (
              <EmptyState
                align="message"
                testID="queue-unreachable"
                icon={WifiOff}
                title="Couldn’t read the queue"
                action={
                  <Action compact kind="primary" testID="queue-retry" onPress={fetchQueue}>
                    Retry
                  </Action>
                }
              >
                {view.cause}
              </EmptyState>
            ) : (
              <>
                {view.refreshFailed && (
                  <Notice
                    title="Couldn’t refresh"
                    testID="queue-stale"
                    action={{ label: 'Retry', onPress: fetchQueue }}
                  >
                    Read only · Last updated {formatClock(new Date(view.refreshFailed.receivedAt))}
                  </Notice>
                )}
                {!!actionError && <Notice title={actionError} />}
                {current && (
                  <QueueList
                    server={current.source}
                    items={items}
                    downloadingId={status === 'downloading' ? activePromptId : undefined}
                    currentRun={runningId ? { id: runningId, progress } : undefined}
                    stop={stop}
                    stale={stale}
                    busy={!!inFlight}
                    onSelect={(item, title) => {
                      if (!stale && item.isOwn) setSelection({ source: current.source, item, title });
                    }}
                    onOpen={(target) => {
                      if (stale || afterClose.current || !isCurrent(current.source)) return;
                      afterClose.current = { owner: current.source, target };
                      sheetRef.current?.dismiss();
                    }}
                  />
                )}
              </>
            )}
            {view.kind === 'items' && !stale && eligible > 1 && canCancelOwnJobs(own, stop) && (
              <DestructiveAction onPress={() => current && setSelection({ source: current.source, jobs: own, stop })}>
                {`Cancel my ${eligible} jobs`}
              </DestructiveAction>
            )}
          </View>
        </AdaptiveScrollView>
      </ThemedBottomSheetModal>
      <ConfirmDialog
        isOpen={!!selection}
        loading={!!selection && inFlight === selection}
        onClose={() => setSelection(undefined)}
        onConfirm={confirmCancel}
        destructive
        title={single ? (single.isRunning ? 'Stop this run?' : 'Remove queued job?') : 'Cancel your jobs?'}
        description={
          selection && 'item' in selection
            ? `${selection.title} (${shortId(selection.item.promptId)}). Your edits and earlier results will stay available.`
            : selection && 'jobs' in selection
              ? cancelOwnJobsDescription(selection.jobs, selection.stop)
              : ''
        }
        confirmText={single ? verb : "Cancel this device's jobs"}
      />
    </>
  );
}
