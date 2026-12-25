import type { Attempt, RunObserver } from '@/features/ai-assistant/tools/workflow-review';
import { usePrintRelay, workflowPlate } from '@/features/workflow/components/print-relay';
import { MediaViewer } from '@/features/gallery/components/media-viewer';
import { resolveProvenance } from '@/services/media-provenance';
import { useNodeDisplayStore, getNodeDisplay } from '@/features/workflow/stores/node-display-store';
import { StudioSidebar } from '@/components/layout/studio-sidebar';
import { AppBar } from '@/components/layout/app-bar';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { NumericDraftContext } from '@/components/self-ui/number-input/use-numeric-draft';
import { EmptyState } from '@/components/self-ui/empty-state';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField } from '@/components/ui/design-system/search-field';
import { ItemList, ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import {
  ChevronDown,
  History,
  MessageCircle,
  Queue,
  Search,
  Settings,
  RotateCw,
  Server as ServerIcon,
  ServerCrash,
  Workflow as WorkflowIcon,
} from '@/constants/icons';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { AIChatTab } from '@/features/ai-assistant/components/ai-chat-tab';
import { NodeActionsMenu } from '@/features/comfy-node/components/node-display/node-actions-menu';
import {
  createNodeForm,
  NodeFormProvider,
  type NodeForm,
} from '@/features/comfy-node/components/node/common/node-form';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import {
  NodeDisplayProvider,
  useNodeDisplayModel,
} from '@/features/comfy-node/components/node-display/node-display-provider';
import { NodeHeading, RunNodeEditor } from '@/features/comfy-node/components/node-display/run-node-editor';
import { RunNodeList } from '@/features/comfy-node/components/node-display/run-node-list';
import { createNodeListPosition } from '@/features/comfy-node/components/node-display/use-node-list-position';
import { RunPanel } from '@/features/comfy-node/components/node-display/run-panel';
import { flushPromptDrafts } from '@/features/comfy-node/utils/prompt-draft';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import { useHistoryTarget } from '@/features/generation/components/history-target';
import type { HistoryRun } from '@/features/generation/utils/run-history';
import { historySelection, selectedRun, syncIndexedResults } from '@/features/generation/utils/result-assets';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import type { ReuseSlot } from '@/features/gallery/components/media-viewer/viewer-reuse';
import { RunToolbar } from '@/features/generation/components/run-toolbar';
import { RunStage, useRunStage } from '@/features/generation/components/run-stage';
import { useReceipt } from '@/features/generation/components/run-receipt';
import { useRunEntrance } from '@/features/generation/components/run-entrance';
import { RunCreate } from '@/features/generation/components/run-create';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { queueLink, queuedRun, type QueueTarget } from '@/features/generation/utils/queue-target';
import { RunProgress } from '@/features/generation/components/run-progress';
import { QueueBadge } from '@/features/generation/components/queue-badge';
import { ReuseSettings } from '@/features/generation/components/reuse-settings';
import { runKeyFor } from '@/features/generation/utils/job-identity';
import { MediaPreview } from '@/features/generation/components/media-preview';
import { OpenRunQueue } from '@/features/generation/components/media-preview/result-placeholder';
import { LostRunNotice } from '@/features/generation/components/media-preview/result-overlays';
import { RunFeedback } from '@/features/generation/components/run-feedback';
import { useRunFailure, type RunFailure } from '@/features/generation/stores/run-failure-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useSavedSettings } from '@/features/workflow/hooks/use-saved-settings';
import { editorGraph } from '@/features/workflow/stores/editor-graph';
import { resetSeedChoices } from '@/features/workflow/stores/seed-mode-store';
import { draftKey, mountRunDraft, restoreDraft, useDraftGraph } from '@/features/workflow/stores/run-draft';
import { draftTarget, savedAsset } from '@/features/workflow/services/reuse-source';
import { WorkflowActions } from '@/features/workflow/components/workflow-actions';
import { useStudioStore } from '@/features/workflow/stores/studio-store';
import type { LibraryEntry } from '@/features/workflow/utils/studio-library';
import { LibraryGate } from '@/features/workflow/components/library-gate';
import type { WorkflowRecord, Workflow } from '@/features/workflow/types';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { showToast } from '@/utils/toast';
import {
  GenerationProvider,
  useGenerationActions,
  useGenerationQueue,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import { showLostRunsOnScreen, useLostRun } from '@/features/generation/stores/lost-runs-store';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { sharedImageTarget } from '@/features/workflow/utils/run-nodes';
import { runRefusal } from '@/features/workflow/utils/run-prompt';
import { useDeviceLayout } from '@/hooks/use-device-layout';
import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { usePerfHook } from '@/utils/perf-hooks';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, ScrollView, View, StyleSheet } from 'react-native';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useResultVisibility } from '@/features/generation/components/media-preview/use-result-visibility';

type Page =
  | { kind: 'create' }
  | { kind: 'nodes'; focus?: boolean }
  | { kind: 'editor'; id: string; form?: NodeForm; revision?: number; connection: Server }
  | { kind: 'agent'; nodeId?: string }
  | { kind: 'progress'; target?: QueueTarget }
  | { kind: 'results'; arrival?: string };
const ROOT: Page = { kind: 'create' };
const NODES: Page = { kind: 'nodes' };

// Remember only the print actually selected from a live run in this editor.
// A replaced graph and a cold launch start from the chosen cover. No image,
// URL or selection is written back to the workflow.
const sessionPrints = new WeakMap<Workflow, string>();

function RunWorkspace({
  server,
  workflowId,
  name,
  thumbnail,
  source,
  ask,
  target,
  sharedImageId,
  invalidTarget,
}: {
  server: Server;
  workflowId: string;
  name: string;
  thumbnail?: string;
  source?: MediaAsset;
  ask?: boolean;
  target?: string;
  sharedImageId?: string;
  invalidTarget: boolean;
}) {
  const router = useRouter();
  const relay = usePrintRelay();
  const navigation = useNavigation();
  const model = useNodeDisplayModel();
  const { serverId, workflowId: editorKey } = model;
  const [menu, setMenu] = useState(false);
  const [options, setOptions] = useState<LibraryEntry>();
  const afterMenu = useRef<(() => void) | undefined>(undefined);
  const choose = (action: () => void) => {
    if (!menu) return action();
    if (afterMenu.current) return;
    afterMenu.current = action;
    setMenu(false);
  };
  const finishMenu = () => {
    const action = afterMenu.current;
    afterMenu.current = undefined;
    if (navigation.isFocused()) action?.();
  };
  const [accepted, setAccepted] = useState<{ key: string; trail: Page[] }>();
  const {
    root,
    queue,
    start: startReceipt,
    reset: resetReceipt,
    post,
    landed,
    overlay,
  } = useReceipt(workflowId, source?.kind === 'image' ? source.path : thumbnail);
  const engageResults = useRef<(() => void) | undefined>(undefined);
  const bindInterruption = useCallback((callback?: () => void) => {
    engageResults.current = callback;
  }, []);
  const freezeSelection = useCallback(() => engageResults.current?.(), []);
  useFocusEffect(useCallback(() => resetReceipt, [resetReceipt]));
  const [entryPrint] = useState(() => (source ? undefined : sessionPrints.get(model.workflow)));
  const [firstDisplay, setFirstDisplay] = useState<string>();
  const liveResults = useRef(new Set<string>());
  const [queueRequest, requestQueue] = useState(0);
  const [parameters, setParameters] = useState<string>();
  const [preview, setPreview] = useState<MediaAsset>();
  const [viewer, setViewer] = useState<SharedValue<number>>();
  // The viewer's counter replaces the title at the same height. Don't
  // leave the two labels on top of one another through the fading backdrop.
  const header = useResultVisibility(viewer, 'chrome');
  const [reuseOrigin, setReuseOrigin] = useState<ReuseSlot>();
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  const c = useDesign();
  const { layout, isLandscape, width } = useDeviceLayout();
  const rail = layout === 'compact' ? 0 : t.sidebar.width;
  const workWidth = width - left - right - rail;
  // Keep the editor in the work area until a whole result and inspector can sit side by side.
  const split =
    rail > 0 && isLandscape && workWidth >= t.sidebar.content + t.sidebar.inspector + t.layout.tabletGutter * 2;
  const panelWidth = split ? Math.min(480, Math.max(t.sidebar.inspector, workWidth * 0.38)) : undefined;
  // Keep the values on entry as Reset targets for this editing session, including reuse.
  const [defaults] = useState(model.workflow);
  const entrance = useRunEntrance(
    source || ask || target ? undefined : workflowPlate(serverId, workflowId, server.tokenSlot),
    Object.keys(defaults).length > 12 || !thumbnail,
  );
  const editorPage = useCallback(
    (id: string): Extract<Page, { kind: 'editor' }> => {
      const node = model.workflow[id];
      return {
        kind: 'editor',
        id,
        connection: server,
        form: node ? createNodeForm(editorKey, node, defaults[id], server) : undefined,
      };
    },
    [model.workflow, editorKey, server, defaults],
  );
  const [trail, setTrail] = useState<Page[]>(() =>
    target ? [ROOT, editorPage(target)] : ask ? [ROOT, { kind: 'agent' }] : [ROOT],
  );
  const page = trail[trail.length - 1];
  const panelOpen = page.kind === 'nodes' || page.kind === 'editor';
  const base = trail.findLast((step) => step.kind !== 'nodes' && step.kind !== 'editor');
  const showingResults = !split && base?.kind === 'results';
  const progressPage = base?.kind === 'progress' ? base : undefined;
  const showingAgent = base?.kind === 'agent';
  const previewVisible = split || showingResults;
  const editor = trail.findLast((entry) => entry.kind === 'editor');
  const nodeId = editor?.kind === 'editor' ? editor.id : undefined;
  const editing = page.kind === 'editor';
  const form = editor?.form;
  const [editorSize, setEditorSize] = useState<{ form?: NodeForm; value: number }>();
  const [attention, setAttention] = useState<'ask' | 'discard' | 'conflict'>();
  const [query, setQuery] = useState('');
  const [nodeListPosition] = useState(createNodeListPosition);
  const [targetDismissed, setTargetDismissed] = useState(false);
  const [restore, setRestore] = useState<Workflow>();
  const [blocked, setBlocked] = useState(false);
  const issue = useRunFailure(server.id, editorKey);
  const [dismissedIssue, setDismissedIssue] = useState<RunFailure>();
  const [offline, setOffline] = useState(false);
  const { generate, isSubmitting, setGeneratedMedia } = useGenerationActions();
  const { submitting } = useGenerationQueue();
  const { status, resultsKey, generatedMedia, pendingResults, waitingPromptId, activePromptId } = useGenerationStatus();
  // A child may publish its selected output during layout, before the parent
  // layout effect. Compare inside the state update against the new owner.
  const [selected, setSelected] = useState<{ key: string; id?: string }>({ key: resultsKey });
  if (selected.key !== resultsKey) setSelected({ key: resultsKey });
  const visibleKey = useRef(resultsKey);
  useLayoutEffect(() => {
    visibleKey.current = resultsKey;
  }, [resultsKey]);
  const hasResults = generatedMedia.length > 0;
  const automatic = base?.kind === 'results' && base.arrival === resultsKey;
  const enteringNewRun = automatic || (accepted?.key === resultsKey && accepted.trail === trail && !split);
  const {
    stage,
    box: stageBox,
    retain,
    stamp,
    editorLayer,
  } = useRunStage(showingResults, !split && !showingAgent, automatic);

  const selectedId = hasResults && selected.key === resultsKey ? selected.id : undefined;
  useLayoutEffect(() => {
    if (!source && selectedId && firstDisplay === resultsKey && previewVisible) {
      sessionPrints.set(model.workflow, selectedId);
    }
  }, [source, model.workflow, selectedId, firstDisplay, resultsKey, previewVisible]);
  const onSelectionChange = useCallback(
    (id?: string) => {
      // The hidden preview releases its pager and publishes undefined. Keep
      // the last visible page as the cover until another run owns the list.
      if (!previewVisible) return;
      setSelected((previous) =>
        previous.key !== resultsKey || previous.id === id ? previous : { key: resultsKey, id },
      );
    },
    [previewVisible, resultsKey],
  );
  const onFirstDisplay = useCallback(
    (key: string) => {
      if (visibleKey.current === key && resultsKey === key && liveResults.current.delete(key)) setFirstDisplay(key);
    },
    [resultsKey],
  );
  const follow = useRef<{ key: string; pages: Page[] } | undefined>(undefined);
  useLayoutEffect(() => {
    if (!hasResults || !follow.current || follow.current.key !== resultsKey) return;
    const { pages } = follow.current;
    follow.current = undefined;
    if (!split && navigation.isFocused())
      setTrail((before) => (before === pages ? [...before, { kind: 'results', arrival: resultsKey }] : before));
  }, [resultsKey, hasResults, navigation, split]);
  const openRun = useCallback(
    (serverId: string, workflowId: string, reuseAssetId?: string, targetNodeId?: string) => {
      setParameters(undefined);
      if (!navigation.isFocused()) return;
      router.push({
        pathname: '/workflow/[serverId]/run/[workflowId]',
        params: {
          serverId,
          workflowId,
          ...(reuseAssetId ? { reuseAssetId } : {}),
          ...(targetNodeId ? { targetNodeId } : {}),
        },
      });
    },
    [navigation, router],
  );
  const startEditing = useCallback(
    (id: string, nodeId?: string) => {
      const asset = savedAsset(id);
      const target = asset && draftTarget(asset);
      if (!target || target.workflowId !== workflowId || target.serverId !== serverId) {
        setParameters(undefined);
        showToast.info('The original has changed. Choose it again in History.');
        return;
      }
      const go = () => {
        if (!asset || !draftTarget(asset)) {
          setParameters(undefined);
          showToast.info('Source changed. Reopen the saved settings.');
          return;
        }
        openRun(target.serverId, target.workflowId, id, nodeId);
      };
      if (!nodeId && asset?.kind === 'image' && relay)
        relay.enter({ place: 'result', id: asset.id, uri: asset.path }, go);
      else go();
    },
    [openRun, serverId, workflowId, relay],
  );
  const lost = useLostRun(serverId, workflowId);
  // Scope pending numeric edits to this mounted workflow. The store may have changed
  // before a reset, a sync, or an assistant edit reaches the rendered input.
  const [pendingNumbers] = useState(() => new Set<() => void>());
  const editingNode = nodeId ? model.workflow[nodeId] : undefined;
  // An assistant or an imported update can replace the live object while this
  // editor is in the trail. Refresh clean presentations only. A dirty form must
  // reach the explicit conflict check and can never replace a newer target.
  if (editing && editor && editingNode && form?.original !== editingNode && !form?.dirty() && !form?.committed()) {
    const next = { ...editorPage(editor.id), revision: (editor.revision ?? 0) + 1 };
    setTrail([...trail.slice(0, -1), next]);
  }
  // An accepted request can belong to another screen's provider. Follow the
  // immutable receipt all the way into the shared media index, even on return.
  const tracked = progressPage?.target;
  const trackedPending = usePendingJobsStore(
    (state) =>
      !!tracked &&
      state.jobs.some(
        (j) =>
          j.serverId === serverId &&
          j.workflowId === workflowId &&
          j.destination === server.tokenSlot &&
          j.promptId === tracked.promptId &&
          (tracked.queuedAt === undefined || j.queuedAt === tracked.queuedAt),
      ),
  );
  if (page.kind === 'progress') {
    const arrived = tracked && hasResults && runKeyFor(tracked.promptId, tracked.destination) === resultsKey;
    const live =
      tracked && (trackedPending || activePromptId === tracked.promptId || waitingPromptId === tracked.promptId);
    if (arrived) setTrail(split ? [ROOT] : [...trail.slice(0, -1), { kind: 'results', arrival: resultsKey }]);
    else if (!live && !submitting) setTrail(trail.slice(0, -1));
  }
  const numbers = useMemo(
    () => ({
      pending: pendingNumbers,
      stagedValue: (key?: string) => (key ? form?.read().node.inputs[key] : undefined),
      isCurrent: (inputKey?: string) => {
        if (!editingNode || !nodeId) return false;
        const live = editorGraph(editorKey, serverId)?.[nodeId];
        if (!live || live.class_type !== editingNode.class_type) return false;
        return inputKey ? Object.is(live.inputs[inputKey], editingNode.inputs[inputKey]) : live === editingNode;
      },
    }),
    [pendingNumbers, nodeId, editingNode, editorKey, serverId, form],
  );
  const finishNumbers = useCallback(() => {
    for (const flush of pendingNumbers) flush();
  }, [pendingNumbers]);
  const finishEditing = useCallback(() => {
    finishNumbers();
    flushPromptDrafts();
    Keyboard.dismiss();
  }, [finishNumbers]);
  const enter = useCallback(
    (next: Page) => {
      finishEditing();
      setTrail((pages) => [...pages, next]);
    },
    [finishEditing],
  );
  const openNode = useCallback(
    (id: string) => {
      if (trail.some((step) => step.kind === 'editor' && step.id === id)) {
        showToast.info('This input links back to an open node.');
        return;
      }
      enter(editorPage(id));
    },
    [trail, enter, editorPage],
  );
  const showList = useCallback(() => {
    finishEditing();
    setTrail([ROOT, NODES]);
  }, [finishEditing]);
  const searchNodes = () => {
    finishEditing();
    setTrail([ROOT, { kind: 'nodes', focus: true }]);
  };
  const showCreate = useCallback(() => {
    finishEditing();
    setTrail([ROOT]);
  }, [finishEditing]);
  usePerfHook(
    'runNodes',
    useMemo(() => ({ open: showList, close: showCreate }), [showList, showCreate]),
  );
  const back = useCallback(() => {
    finishEditing();
    if (trail.length > 1) setTrail((pages) => pages.slice(0, -1));
    else if (router.canGoBack()) {
      if (!relay || split) router.back();
      else
        relay.pop(
          source?.id ?? workflowPlate(serverId, workflowId, server.tokenSlot),
          source ? 'source' : 'cover',
          () => {
            if (navigation.isFocused()) router.back();
          },
        );
    } else router.replace('/');
  }, [finishEditing, trail.length, router, serverId, workflowId, server.tokenSlot, source, relay, navigation, split]);
  const allowClose = useCallback(() => {
    finishEditing();
    if (editing && form?.dirty()) {
      setAttention('discard');
      return false;
    }
    return true;
  }, [finishEditing, editing, form, setAttention]);
  const goBack = useCallback(() => {
    if (allowClose()) back();
  }, [allowClose, back]);
  const applyNode = useCallback(() => {
    finishEditing();
    if (!editing || !editor) return false;
    if (!editingNode) return true;
    if (!form || !form.valid()) return false;
    const current = useServersStore.getState().servers.find((item) => item.id === serverId);
    const live = editorGraph(editorKey, serverId)?.[editor.id];
    if (
      !sameConnection(editor.connection, current) ||
      !form.apply(live, useWorkflowStore.getState().updateNodeInputs)
    ) {
      setAttention('conflict');
      return false;
    }
    return true;
  }, [editing, editor, editingNode, editorKey, finishEditing, form, serverId, setAttention]);
  const inner = trail.length > 1;
  useFocusEffect(
    useCallback(() => {
      const release = showLostRunsOnScreen(serverId, workflowId);
      return release;
    }, [serverId, workflowId]),
  );
  useFocusEffect(
    useCallback(() => {
      if (!inner || Platform.OS === 'web') return;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => back.remove();
    }, [inner, goBack]),
  );

  const check = model.check;
  const refusal = check && runRefusal(check, model.workflow, model.schema);
  const reviewSource = check?.missing[0]?.consumer;
  const fixBypass = check?.blocking[0]?.bypass ?? check?.outputBypass;
  const submit = useCallback(
    (retry?: RunFailure, report?: RunObserver) => {
      if (!navigation.isFocused() || isSubmitting() || status === 'downloading') return false;
      const activeServer = useServersStore.getState().servers.find((s) => s.id === serverId);
      if (!activeServer || !sameConnection(server, activeServer)) return false;
      if (activeServer.status === 'offline') {
        setOffline(true);
        return false;
      }
      finishNumbers();
      flushPromptDrafts();
      const record = useWorkflowStore
        .getState()
        .workflow.find((item) => item.id === workflowId && item.serverId === serverId);
      const graph = editorGraph(editorKey, serverId);
      if (!record || !graph) return false;
      if (!retry && refusal) {
        setBlocked(true);
        return false;
      }
      Keyboard.dismiss();
      resetReceipt();
      let target: Attempt | undefined;
      void generate(
        graph,
        workflowId,
        serverId,
        (promptId) => {
          const key = runKeyFor(promptId, server.tokenSlot);
          liveResults.current.add(key);
          setAccepted({ key, trail });
          setTrail((before) => {
            const active = before.at(-1);
            if (active?.kind !== 'progress' || active.target) return before;
            return [
              ...before.slice(0, -1),
              { kind: 'progress', target: { serverId, workflowId, promptId, destination: server.tokenSlot } },
            ];
          });
          if (navigation.isFocused() && page.kind === 'create') startReceipt(key);
          if (report || split || !navigation.isFocused() || page.kind === 'results') return;
          // Leave the cover in place until the first download. A subsequent
          // tap in the editor or an explicit history selection takes priority.
          if (page.kind === 'create') follow.current = { key, pages: trail };
          else setTrail((pages) => (pages === trail ? [...pages, { kind: 'results' }] : pages));
        },
        retry,
        source?.id,
        {
          ...resolveProvenance(serverId, workflowId),
          preparation: {
            pinnedIds: [...model.pins],
            bypassed: [...getNodeDisplay(editorKey).bypassed],
            usedIds: Object.keys(graph).filter(
              (id) =>
                graph[id] !== defaults[id] && JSON.stringify(graph[id].inputs) !== JSON.stringify(defaults[id]?.inputs),
            ),
          },
        },
        report
          ? (attempt) => {
              target = attempt;
              report({ target, settled: false });
            }
          : undefined,
      ).finally(() => report?.({ target, settled: true }));
      return true;
    },
    [
      generate,
      defaults,
      model.pins,
      resetReceipt,
      startReceipt,
      navigation,
      isSubmitting,
      workflowId,
      editorKey,
      source?.id,
      serverId,
      server,
      refusal,
      status,
      split,
      trail,
      page.kind,
      finishNumbers,
      setBlocked,
      setOffline,
    ],
  );
  const submitFromChat = useCallback((report: RunObserver) => submit(undefined, report), [submit]);
  const onGenerate = useCallback(() => submit(), [submit]);

  const showHistoricalRun = useCallback(
    (run: HistoryRun, fromQueue = false) => {
      follow.current = undefined;
      const restored = fromQueue
        ? selectedRun(run)
        : historySelection(run, useMediaStore.getState().assets, serverId, workflowId);
      liveResults.current.delete(restored.resultsKey);
      setGeneratedMedia(restored);
      setTrail((pages) =>
        pages.at(-1)?.kind === 'progress'
          ? split
            ? [ROOT]
            : [ROOT, { kind: 'results' }]
          : split || pages.at(-1)?.kind === 'results'
            ? pages
            : [...pages, { kind: 'results' }],
      );
    },
    [setGeneratedMedia, serverId, workflowId, split],
  );
  // A sheet dismissal can finish after the service accepts the POST. Read
  // the live receipt here rather than the status captured when it opened.
  const progressSelection = useRef<QueueTarget | null | undefined>(undefined);
  useLayoutEffect(() => {
    const promptId = waitingPromptId ?? activePromptId;
    progressSelection.current = submitting
      ? null
      : promptId
        ? { serverId, workflowId, promptId, destination: server.tokenSlot }
        : undefined;
  }, [activePromptId, server.tokenSlot, serverId, submitting, waitingPromptId, workflowId]);
  const viewProgress = () => {
    const target = progressSelection.current;
    if (target === undefined) return;
    follow.current = undefined;
    enter({ kind: 'progress', target: target ?? undefined });
  };
  const openJob = useCallback(
    (target: QueueTarget) => {
      if (
        target.serverId !== serverId ||
        target.workflowId !== workflowId ||
        target.destination !== server.tokenSlot ||
        target.reuseAssetId !== source?.id
      )
        return false;
      const resolved = queuedRun(target, usePendingJobsStore.getState().jobs, useMediaStore.getState().assets);
      if (!resolved) {
        showToast.info('This run is no longer available.');
        return true;
      }
      follow.current = undefined;
      if (resolved.run) showHistoricalRun(resolved.run, true);
      else setTrail((pages) => [...(pages.at(-1)?.kind === 'agent' ? pages : [ROOT]), { kind: 'progress', target }]);
      return true;
    },
    [serverId, workflowId, server.tokenSlot, source?.id, showHistoricalRun],
  );
  const params = useLocalSearchParams<{ queueAt?: string; queuePrompt?: string; queueAsset?: string }>();
  const readLink = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (readLink.current || (!params.queuePrompt && !params.queueAsset)) return;
      readLink.current = true;
      const target = queueLink(
        server,
        workflowId,
        params,
        usePendingJobsStore.getState().jobs,
        useMediaStore.getState().assets,
      );
      if (!target || !openJob(target)) showToast.info('This run is no longer available.');
    }, [params, server, workflowId, openJob]),
  );

  const fromRun = useHistoryTarget(serverId, workflowId, showHistoricalRun);
  const history = () => {
    finishEditing();
    router.navigate({ pathname: '/workflow/[serverId]/run/history', params: { serverId, workflowId, fromRun } });
  };

  // An output saved by another screen or reconciliation is committed
  // before its pending record is retired. Only the selected job may take over.
  useLayoutEffect(
    () =>
      useMediaStore.subscribe(({ assets }, previous) => {
        if (assets === previous.assets) return;
        // If every write failed we have no asset to anchor syncIndexedResults.
        // Follow only this editor's unresolved receipt, until the user navigates
        // away or chooses a different run. The first indexed file takes over.
        const waiting = issue?.kind === 'save' && follow.current?.pages === trail ? issue.pending : undefined;
        const retry =
          waiting && follow.current?.key === runKeyFor(waiting.promptId, waiting.destination) ? waiting : undefined;
        const target = tracked ?? retry;
        if (target && target.promptId !== activePromptId) {
          const result = queuedRun(target, usePendingJobsStore.getState().jobs, assets);
          if (result?.run) {
            setGeneratedMedia(selectedRun(result.run));
            return;
          }
        }
        setGeneratedMedia((before) => syncIndexedResults(before, previous.assets, assets, serverId, workflowId));
      }),
    [tracked, issue, trail, activePromptId, setGeneratedMedia, serverId, workflowId],
  );
  const askAssistant = () => enter({ kind: 'agent', nodeId });
  const askNode = (id: string) => {
    finishEditing();
    if (editing && form?.dirty()) setAttention('ask');
    else enter({ kind: 'agent', nodeId: id });
  };
  const confirmEditorAction = () => {
    const pending = attention;
    setAttention(undefined);
    if (!editor || !editing) return;
    if (pending === 'discard') return back();
    if (pending === 'ask' && !applyNode()) return;
    const node = editorGraph(editorKey, serverId)?.[editor.id];
    if (!node) return showCreate();
    const fresh = {
      ...editor,
      revision: (editor.revision ?? 0) + 1,
      form: createNodeForm(editorKey, node, defaults[editor.id], server),
      connection: server,
    };
    setTrail((current) => [
      ...current.slice(0, -1),
      fresh,
      ...(pending === 'ask' ? [{ kind: 'agent' as const, nodeId: editor.id }] : []),
    ]);
  };
  const viewResults = () => enter({ kind: 'results' });
  const editWorkflow = showCreate;
  const openOptions = () => {
    const record = useWorkflowStore
      .getState()
      .workflow.find((item) => item.id === workflowId && item.serverId === serverId);
    if (record)
      setOptions({
        record,
        label: record.name,
        cover: record.thumbnail,
        pinned: useStudioStore.getState().pinned.includes(record.id),
        lastOpened: true,
      });
  };
  const mediaProps = {
    serverId,
    workflowId,
    visible: previewVisible || retain,
    onSelectionChange,
    engageResults: bindInterruption,
    onFirstDisplay,
    onViewerChange: setViewer,
    onEditWorkflow: editWorkflow,
    onReuseSettings: setParameters,
    reuseOrigin: showingResults ? reuseOrigin : undefined,
  };
  const openQueue = useCallback(() => requestQueue((n) => n + 1), []);
  const results = (
    <OpenRunQueue.Provider value={openQueue}>
      <MediaPreview {...mediaProps} />
    </OpenRunQueue.Provider>
  );
  const headerActions = (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View ref={queue} collapsable={false}>
        <QueueBadge onOpenRun={openJob} eventKey={landed} request={queueRequest} />
      </View>
      <Action testID="run-history" kind="text" icon={History} label="Run history" onPress={history} />
    </View>
  );
  return (
    <BottomSheetProvider isInSheet={false}>
      <Stack.Screen options={{ gestureEnabled: !inner }} />
      <View
        ref={root}
        collapsable={false}
        style={{ flex: 1, backgroundColor: c.paper, paddingTop: top, paddingLeft: left + rail, paddingRight: right }}
        onAccessibilityEscape={inner ? goBack : undefined}
      >
        {rail > 0 && (
          <View
            style={{ position: 'absolute', top: 0, left: 0, bottom: 0 }}
            pointerEvents={panelOpen || viewer ? 'none' : 'auto'}
            accessibilityElementsHidden={panelOpen || !!viewer}
            importantForAccessibility={panelOpen || viewer ? 'no-hide-descendants' : 'auto'}
          >
            <StudioSidebar page="run" />
          </View>
        )}
        <View
          style={{ flex: 1 }}
          pointerEvents={panelOpen && !split ? 'none' : 'auto'}
          accessibilityElementsHidden={panelOpen && !split}
          importantForAccessibility={panelOpen && !split ? 'no-hide-descendants' : 'auto'}
        >
          <Animated.View
            style={[header, showingAgent && { display: 'none' }]}
            pointerEvents={viewer || showingAgent ? 'none' : 'auto'}
            accessibilityElementsHidden={!!viewer || showingAgent}
            importantForAccessibility={viewer || showingAgent ? 'no-hide-descendants' : 'auto'}
          >
            <Animated.View style={entrance.top}>
              <AppBar
                testID={panelOpen ? 'run-background-bar' : undefined}
                showBack
                onBack={goBack}
                centerTitle={workWidth >= 360}
                title={name}
                titleElement={
                  <PressSurface
                    testID="run-title-menu"
                    accessibilityRole="button"
                    accessibilityLabel={`${name}, ${server.name}, Workflow actions`}
                    outerStyle={{ maxWidth: '100%', alignSelf: 'center' }}
                    onPress={() => setMenu(true)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: t.layout.label,
                      minHeight: t.height.touch,
                      maxWidth: '100%',
                    }}
                  >
                    <Copy size="heading" numberOfLines={1} style={{ flexShrink: 1, fontFamily: t.font.titleSemibold }}>
                      {name}
                    </Copy>
                    <ChevronDown color={c.secondary} size={t.icon.small} />
                  </PressSurface>
                }
                subtitle={server.status === 'offline' ? server.name + ' · Offline' : undefined}
                rightElement={headerActions}
              />
            </Animated.View>
          </Animated.View>
          <View style={{ flex: 1, flexDirection: 'row' }}>
            {split && <View style={{ flex: 1, backgroundColor: c.paper }}>{results}</View>}
            <View
              style={{
                ...(split
                  ? { width: panelWidth, marginLeft: t.layout.related }
                  : {
                      flex: 1,
                      maxWidth: rail ? t.sidebar.content + 2 * t.layout.tabletGutter : undefined,
                      marginHorizontal: rail ? 'auto' : undefined,
                    }),
                backgroundColor: c.paper,
              }}
            >
              {invalidTarget && !targetDismissed && (
                <Notice
                  tone="warning"
                  title="Image input unavailable"
                  action={{ label: 'Dismiss', onPress: () => setTargetDismissed(true) }}
                >
                  This workflow no longer has that image input. Choose an image node and set up the quick action again.
                </Notice>
              )}
              {lost && status === 'idle' && !showingResults && !split && (
                <LostRunNotice serverId={serverId} workflowId={workflowId} />
              )}
              <RunStage.Provider value={stage}>
                <View
                  ref={stageBox}
                  collapsable={false}
                  style={{ flex: 1, overflow: 'hidden', display: showingAgent ? 'none' : 'flex' }}
                >
                  <Animated.View
                    style={[StyleSheet.absoluteFill, editorLayer]}
                    pointerEvents={showingResults ? 'none' : 'auto'}
                    accessibilityElementsHidden={showingResults}
                    importantForAccessibility={showingResults ? 'no-hide-descendants' : 'auto'}
                  >
                    <RunCreate
                      entrance={entrance}
                      workflowId={workflowId}
                      destination={server.tokenSlot}
                      thumbnail={thumbnail}
                      source={source}
                      progress={
                        progressPage ? <RunProgress name={name} target={tracked} onQueue={openQueue} /> : undefined
                      }
                      entryPrint={entryPrint}
                      arriving={enteringNewRun}
                      hasResults={!progressPage && hasResults && !split && !enteringNewRun}
                      selectedId={selectedId}
                      active={!!progressPage || submitting || status !== 'idle'}
                      onOpen={openNode}
                      onBrowse={showList}
                      defaults={defaults}
                      onSearch={searchNodes}
                      onResults={viewResults}
                    />
                  </Animated.View>
                  {!split && (
                    <View
                      style={StyleSheet.absoluteFill}
                      pointerEvents={showingResults ? 'auto' : 'none'}
                      accessibilityElementsHidden={!showingResults}
                      importantForAccessibility={showingResults ? 'auto' : 'no-hide-descendants'}
                    >
                      {results}
                    </View>
                  )}
                  {stamp}
                </View>
              </RunStage.Provider>
              {trail.some((entry) => entry.kind === 'agent') && (
                <View style={{ flex: 1, display: showingAgent ? 'flex' : 'none' }}>
                  <AIChatTab
                    onClose={goBack}
                    reuseAssetId={source?.id}
                    workflowId={workflowId}
                    serverId={serverId}
                    nodeId={base?.kind === 'agent' ? base.nodeId : nodeId}
                    onRunWorkflow={submitFromChat}
                    onQueue={openQueue}
                    onViewRun={openJob}
                    failure={!dismissedIssue || issue !== dismissedIssue ? issue : undefined}
                    onOpenNode={openNode}
                  />
                </View>
              )}
              {!showingAgent && (
                <RunFeedback
                  server={server}
                  workflowId={editorKey}
                  offline={offline}
                  failure={
                    showingResults &&
                    issue?.kind === 'save' &&
                    issue.pending &&
                    runKeyFor(issue.pending.promptId, issue.pending.destination) !== resultsKey
                      ? undefined
                      : issue
                  }
                  dismissed={dismissedIssue}
                  dismiss={setDismissedIssue}
                  onCloseOffline={() => setOffline(false)}
                  workflow={model.workflow}
                  onQueue={openQueue}
                  onNodes={showList}
                  onOpen={openNode}
                  onRetry={submit}
                  submitting={submitting}
                >
                  <RunToolbar
                    entrance={entrance.footer}
                    onGenerate={onGenerate}
                    automatic={automatic}
                    selectedId={selectedId}
                    fromDraft={!!source}
                    onEngage={freezeSelection}
                    post={post}
                    onNodes={showList}
                    onEdit={editWorkflow}
                    onQueue={openQueue}
                    firstDisplay={firstDisplay}
                    onReuseLayout={setReuseOrigin}
                    viewer={viewer}
                    onReuse={selectedId ? () => setParameters(selectedId) : undefined}
                    progressOnly={!!progressPage}
                    results={showingResults}
                    resultsVisible={previewVisible}
                  />
                </RunFeedback>
              )}
            </View>
          </View>
        </View>
        {overlay}
      </View>
      {trail.some((step) => step.kind === 'nodes') && (
        <RunPanel
          visible={panelOpen}
          page={NODES}
          covered={editing}
          splitWidth={panelWidth}
          rail={rail}
          onClose={goBack}
          search={
            <View testID="run-node-search">
              <SearchField
                label="Search nodes"
                autoFocus={page.kind === 'nodes' && page.focus}
                placeholder="Search by name or ID"
                cancel="never"
                value={query}
                onChange={setQuery}
              />
            </View>
          }
        >
          <RunNodeList
            position={nodeListPosition}
            query={query}
            onClear={() => setQuery('')}
            onOpen={openNode}
            bottomInset={bottom}
          />
        </RunPanel>
      )}
      {nodeId && (
        <RunPanel
          visible={editing}
          page={page}
          splitWidth={panelWidth}
          rail={rail}
          onClose={editingNode ? back : showCreate}
          beforeClose={allowClose}
          contentHeight={editorSize?.form === form ? editorSize?.value : undefined}
          onApply={applyNode}
          applyLabel={
            !editingNode
              ? 'Back to workflow'
              : Object.values(editingNode.inputs ?? {}).some((x) => !isLink(x))
                ? 'Apply'
                : 'Done'
          }
          heading={<NodeHeading id={nodeId} />}
        >
          <NumericDraftContext.Provider value={numbers}>
            <NodeFormProvider value={form ?? null}>
              <RunNodeEditor
                key={nodeId + '-' + (editor?.revision ?? 0)}
                onHeight={(value) =>
                  setEditorSize((old) => (old?.form === form && old?.value === value ? old : { form, value }))
                }
                id={nodeId}
                onOpen={openNode}
                sharedImageId={nodeId === target ? sharedImageId : undefined}
                bottomInset={t.height.action + Math.max(bottom, t.layout.field) + t.layout.related}
              />
            </NodeFormProvider>
          </NumericDraftContext.Provider>
        </RunPanel>
      )}
      <NodeActionsMenu editing={editing ? nodeId : undefined} onEdit={openNode} onAsk={askNode} />
      <ConfirmDialog
        isOpen={!!attention}
        destructive={attention === 'discard'}
        title={
          attention === 'ask' ? 'Apply changes first?' : attention === 'conflict' ? 'Node changed' : 'Discard changes?'
        }
        description={
          attention === 'ask'
            ? 'The assistant will use your updated settings.'
            : attention === 'conflict'
              ? 'This node changed while you were editing.'
              : 'Your edits haven’t been saved.'
        }
        confirmText={
          attention === 'ask' ? 'Apply and ask' : attention === 'conflict' ? 'Reload current values' : 'Discard'
        }
        cancelText="Keep editing"
        onClose={() => setAttention(undefined)}
        onConfirm={confirmEditorAction}
      />
      {preview && (
        <MediaViewer
          visible
          viewOnly
          items={[{ uri: preview.path, assetId: preview.id, kind: preview.kind }]}
          initialIndex={0}
          onClose={() => setPreview(undefined)}
        />
      )}
      {parameters && (
        <ReuseSettings
          assetId={parameters}
          onClose={() => setParameters(undefined)}
          onStartEditing={startEditing}
          onOpenWorkflow={openRun}
          onPreview={(id) => setPreview(savedAsset(id))}
          onAsk={(id) => {
            setParameters(undefined);
            if (savedAsset(id) && navigation.isFocused()) router.push({ pathname: '/agent', params: { assetId: id } });
          }}
          onRestored={openRun}
        />
      )}
      {options && <WorkflowActions entry={options} onClose={() => setOptions(undefined)} onAsk={askAssistant} />}
      <Sheet open={menu} title={name} onClose={() => setMenu(false)} onDismiss={finishMenu} description={server.name}>
        <ItemList>
          <ItemRow title="All nodes" leading={{ icon: WorkflowIcon }} onPress={() => choose(showList)} />
          <ItemRow title="Search nodes" leading={{ icon: Search }} onPress={() => choose(searchNodes)} />
          {issue && issue === dismissedIssue && issue.kind !== 'save' && (
            <ItemRow
              title="Review issue"
              testID="run-menu-issue"
              onPress={() => choose(() => setDismissedIssue(undefined))}
            />
          )}
          {!split && base?.kind === 'create' && hasResults && (
            <ItemRow title="View results" testID="run-menu-results" chevron onPress={() => choose(viewResults)} />
          )}
          {!split && base?.kind === 'create' && (!!pendingResults || submitting || status !== 'idle') && (
            <ItemRow title="View progress" testID="run-menu-progress" chevron onPress={() => choose(viewProgress)} />
          )}
          {base?.kind !== 'create' && (
            <ItemRow
              title={source ? 'Edit draft' : 'Edit workflow'}
              testID="run-menu-edit"
              chevron
              onPress={() => choose(showCreate)}
            />
          )}
          {!!source && (
            <ItemRow
              title="Restore saved settings"
              testID="run-menu-restore"
              onPress={() => choose(() => setRestore(model.workflow))}
            />
          )}
          <ItemRow title="History" leading={{ icon: History }} onPress={() => choose(history)} />
          <ItemRow title="Queue" leading={{ icon: Queue }} onPress={() => choose(openQueue)} />
          <ItemRow
            title="Ask assistant"
            testID="run-menu-ask"
            leading={{ icon: MessageCircle }}
            onPress={() => choose(askAssistant)}
          />
          <ItemRow
            title="Workflow options"
            testID="run-options"
            leading={{ icon: Settings }}
            onPress={() => choose(openOptions)}
          />
        </ItemList>
      </Sheet>
      {restore && (
        <ConfirmDialog
          isOpen
          destructive
          title="Restore saved settings?"
          description="The edits in this draft will be replaced."
          confirmText="Restore"
          onClose={() => setRestore(undefined)}
          onConfirm={() => {
            setRestore(undefined);
            if (!source || !restoreDraft(editorKey, restore)) {
              showToast.info('The draft changed. Review it before restoring.');
              return;
            }
            resetSeedChoices(editorKey);
            model.restoreBypasses();
            showCreate();
            showToast.info('Settings restored');
          }}
        />
      )}
      <Sheet
        title={reviewSource ? 'Missing input' : 'Can’t queue this run'}
        open={blocked && !!refusal}
        onClose={() => setBlocked(false)}
      >
        <Copy muted>{refusal?.message}</Copy>
        {!reviewSource && !!check?.blocking.length && (
          <ItemList>
            {check?.blocking.map((link) => (
              <ItemRow
                key={`${link.consumer}:${link.input}`}
                title={model.titleOf(link.consumer)}
                meta={[`Missing ${parameterLabel(link.input)}`, model.titleOf(link.bypass)]}
                chevron
                onPress={() => {
                  setBlocked(false);
                  openNode(link.consumer);
                }}
              />
            ))}
          </ItemList>
        )}
        <SheetActions onCancel={() => setBlocked(false)} cancelLabel="Close">
          <Action
            fill
            kind="primary"
            onPress={() => {
              setBlocked(false);
              if (reviewSource) openNode(reviewSource);
              else if (fixBypass) model.runAction(fixBypass, 'enable');
              else showList();
            }}
          >
            {reviewSource ? 'Review node' : fixBypass ? `Enable ${model.titleOf(fixBypass)}` : 'Nodes'}
          </Action>
        </SheetActions>
      </Sheet>
    </BottomSheetProvider>
  );
}

interface WorkspaceProps {
  server: Server;
  record: WorkflowRecord;
  ask?: boolean;
  sharedImageId?: string;
  targetNodeId?: string;
}

function Workspace({
  server,
  record,
  ask,
  sharedImageId,
  targetNodeId,
  source,
  graph = record.data,
}: WorkspaceProps & {
  source?: MediaAsset;
  graph?: Workflow;
}) {
  const { id: workflowId, serverId } = record;
  const ensureModelsFresh = useServersStore((state) => state.ensureModelsFresh);
  useEffect(() => {
    void ensureModelsFresh(serverId);
  }, [ensureModelsFresh, serverId]);
  const target = sharedImageId
    ? sharedImageTarget(graph, targetNodeId)
    : targetNodeId && Object.hasOwn(graph, targetNodeId)
      ? targetNodeId
      : undefined;
  const editorKey = source ? draftKey(serverId, workflowId, source.id) : workflowId;
  return (
    <GenerationProvider key={JSON.stringify([serverId, editorKey, server.tokenSlot])} serverId={serverId}>
      <NodeDisplayProvider
        workflowId={editorKey}
        serverId={serverId}
        workflow={graph}
        originalId={source ? workflowId : undefined}
      >
        <RunWorkspace
          key={sharedImageId}
          server={server}
          workflowId={workflowId}
          name={record.name}
          thumbnail={record.thumbnail}
          source={source}
          ask={ask}
          target={target}
          sharedImageId={sharedImageId}
          invalidTarget={!!sharedImageId && !target}
        />
      </NodeDisplayProvider>
    </GenerationProvider>
  );
}

function MissingRun({ connection }: { connection: boolean }) {
  const router = useRouter();
  const c = useDesign();
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: c.paper }}>
      <AppBar title="" showBack onBack={leave} />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          paddingBottom: bottom,
          paddingLeft: left,
          paddingRight: right,
        }}
      >
        <EmptyState
          align="message"
          icon={connection ? ServerIcon : WorkflowIcon}
          title={connection ? 'Connection unavailable' : 'Workflow unavailable'}
          action={
            <Action
              kind="primary"
              compact
              testID="missing-run-leave"
              onPress={connection ? () => router.replace('/gallery') : leave}
            >
              {connection ? 'Open Gallery' : 'Go back'}
            </Action>
          }
        >
          {connection
            ? 'This connection was removed. Saved work is still in Gallery.'
            : 'This workflow may have moved or been removed.'}
        </EmptyState>
      </ScrollView>
    </View>
  );
}

function Unavailable({ title, detail, retry }: { title: string; detail: string; retry?: () => void }) {
  const c = useDesign();
  const { top } = useContentInsets();
  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: c.paper }}>
      <AppBar showBack title={title} />
      <EmptyState
        align="center"
        icon={ServerCrash}
        title={title}
        action={
          retry && (
            <Action kind="secondary" icon={RotateCw} onPress={retry}>
              Retry
            </Action>
          )
        }
      >
        {detail}
      </EmptyState>
    </View>
  );
}

function SavedWorkspace({ assetId, ...props }: WorkspaceProps & { assetId: string }) {
  const { server, record } = props;
  const { source, graph, loading, current, retry } = useSavedSettings(assetId);
  const [original] = useState(() => current);
  const key = draftKey(server.id, record.id, assetId);
  const copy = useDraftGraph(key);
  const matches = source?.serverId === server.id && source.workflowId === record.id && original();
  useEffect(() => {
    if (!source || !graph || !matches) return;
    const release = mountRunDraft(server.id, record.id, source, graph, original);
    const setup = source.metadata.producedBy?.preparation;
    const store = useNodeDisplayStore.getState();
    // Start a private copy with the pins and bypasses the author used. Once
    // edited, its own ordering and explicit unpins survive closing the draft.
    if (release && setup && !store.displays[key])
      store.updateBypasses(key, () => ({
        pinnedIds: [...new Set([...setup.pinnedIds, ...setup.usedIds])].filter((id) => Object.hasOwn(graph, id)),
        bypassed: [...setup.bypassed],
      }));
    return release;
  }, [server.id, record.id, source, graph, original, matches, key]);
  if (!matches)
    return (
      <Unavailable
        title="Settings unavailable"
        detail="The result, connection or workflow has changed. Return to the original in Gallery to review its settings."
      />
    );
  if (loading || (graph && !copy)) return <Unavailable title="Reading settings" detail="Opening the saved result…" />;
  if (!graph || !copy)
    return (
      <Unavailable
        title="Saved settings unavailable"
        detail="Try reading the original again or return to Gallery."
        retry={retry}
      />
    );
  return <Workspace {...props} source={source} graph={copy} />;
}

function RunRoute() {
  const { serverId, workflowId, sharedImageId, targetNodeId, reuseAssetId, ask } = useLocalSearchParams<{
    serverId: string;
    workflowId: string;
    sharedImageId?: string;
    targetNodeId?: string;
    reuseAssetId?: string;
    ask?: string;
  }>();
  const server = useServersStore((state) => state.servers.find((item) => item.id === serverId));
  const record = useWorkflowStore((state) =>
    state.workflow.find((item) => item.id === workflowId && item.serverId === serverId),
  );
  if (!record || !server) return <MissingRun connection={!server} />;
  if (reuseAssetId !== undefined)
    return (
      <SavedWorkspace
        key={JSON.stringify([serverId, workflowId, reuseAssetId])}
        server={server}
        record={record}
        ask={ask === '1'}
        assetId={reuseAssetId}
        targetNodeId={targetNodeId}
      />
    );
  return (
    <Workspace
      server={server}
      record={record}
      ask={ask === '1'}
      sharedImageId={sharedImageId}
      targetNodeId={targetNodeId}
    />
  );
}

export default function RunWorkflowScreen() {
  return (
    <LibraryGate>
      <RunRoute />
    </LibraryGate>
  );
}
