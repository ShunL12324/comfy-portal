import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { HistoryPicker } from './history-picker';
import { NodeList, NodeListStep } from './node-list';
import { CoverField } from './workflow-cover';
import { sameConnection } from '@/features/server/utils/connection-identity';
import type { Server } from '@/features/server/types';
import { formatCount } from '@/utils/format';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { pickWorkflowImage } from '@/features/workflow/services/pick-workflow-image';
import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
import { File } from 'expo-file-system';
import { Action, Copy, Field, useDesign } from '@/components/ui/design-system/primitives';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet, SheetOption, useDiscardGuard } from '@/components/ui/design-system/overlays';
import { ContentGroup, SheetLoading, SheetSection } from '@/components/ui/design-system/sheet-content';
import {
  FileJson,
  Clipboard as ClipboardIcon,
  History,
  Workflow as Branch,
  ChevronDown,
  Server as ServerIcon,
  Check,
} from '@/constants/icons';
import { displayAddress } from '@/features/server/utils/connection-form';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '../stores/workflow-store';
import { parseWorkflowTemplate } from '../utils/workflow-parser';
import type { Workflow, WorkflowAsset, WorkflowRecord } from '../types';
import { saveWorkflowDetails } from '@/features/workflow/services/save-workflow-details';
import { showToast } from '@/utils/toast';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';

/** A workflow read from a file or the clipboard, reviewed and named, ready to add. */
export interface WorkflowDraft {
  name: string;
  data: Workflow;
  method: WorkflowRecord['addMethod'];
  sourceFile?: string;
  /** Optional preview image chosen during review. */
  thumbnail?: string;
}

interface AddWorkflowSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Where the workflow goes, shown as "Into …" under the title. */
  destination?: string;
  /** Server lists omit assets they already use. Environments can choose from the full history. */
  history?: { installed: ReadonlySet<string>; serverNames: ReadonlyMap<string, string> };
  existing?: () => string[];
  /** An environment stores the graph and its source, without an editable cover. */
  environment?: boolean;
  /** A local copy starts at the same review step, with no way to change its source. */
  review?: {
    name: string;
    method: 'restored' | 'duplicate' | 'file';
    address: string;
    source?: string;
    cover?: string;
    choose?: { servers: Server[]; selected?: string; pick: (server: Server) => string };
    loading?: boolean;
    graph?: Workflow;
    error?: string;
    taken: (name: string) => boolean;
  };
  /** Adds a reviewed workflow. Throws on failure; `previewFailed` reports a lost preview image. */
  onAdd: (draft: WorkflowDraft) => Promise<{ previewFailed?: boolean } | void>;
  /** Adds the workflows picked from history. */
  onAddFromHistory?: (assets: WorkflowAsset[]) => void | Promise<void>;
}

/**
 * The one Add workflow flow: from a file, from the clipboard, or from history
 * (every workflow this device has kept). Servers and environments both use it;
 * only where the result lands differs.
 */
export function AddWorkflowSheet(props: AddWorkflowSheetProps) {
  return props.isOpen ? <AddWorkflowFlow {...props} /> : null;
}

/** Add workflow into a server's list. */
export function ImportWorkflowModal({
  isOpen,
  onClose,
  serverId,
  shared,
}: {
  isOpen: boolean;
  onClose: () => void;
  serverId: string;
  shared?: { name: string; graph: Workflow; current: () => boolean };
}) {
  const servers = useServersStore((state) => state.servers);
  const bindings = useWorkflowStore((state) => state.bindings);
  const server = servers.find((item) => item.id === serverId);
  const serverName = server?.name;
  const history = useMemo(() => {
    if (!isOpen) return undefined;
    const names = new Map(
      servers.map((server) => [
        server.id,
        servers.some((item) => item.id !== server.id && item.name === server.name)
          ? server.name + ' · ' + displayAddress(server)
          : server.name,
      ]),
    );
    const installed = new Set<string>();
    const serverNames = new Map<string, string>();
    for (const binding of bindings) {
      if (binding.serverId === serverId) installed.add(binding.assetId);
      const name = names.get(binding.serverId);
      if (name) serverNames.set(binding.assetId, name);
    }
    return { installed, serverNames };
  }, [bindings, servers, serverId, isOpen]);
  const opened = useRef(server);
  useLayoutEffect(() => {
    if (!isOpen || opened.current?.id !== serverId) opened.current = server;
  }, [isOpen, serverId, server]);
  const existing = () =>
    useWorkflowStore
      .getState()
      .workflow.filter((row) => row.serverId === serverId)
      .map((row) => row.name);
  const current = () =>
    !!server &&
    sameConnection(opened.current, server) &&
    (!shared || shared.current()) &&
    useServersStore.getState().servers.some((item) => sameConnection(item, server));
  const onAdd = async ({ name, data, method, thumbnail }: WorkflowDraft) => {
    const store = useWorkflowStore.getState();
    if (uniqueCopyName(name, existing()) !== name) throw new Error('Name already taken.');
    const [id] = await store.saveImports([{ serverId, name, data, addMethod: method }], current);
    if (!thumbnail) return;
    try {
      await saveWorkflowDetails({ id, serverId, name }, { thumbnail }, current);
    } catch {
      return { previewFailed: true };
    }
  };
  const onAddFromHistory = async (assets: WorkflowAsset[]) => {
    const store = useWorkflowStore.getState();
    const installed = new Set(
      store.bindings.filter((binding) => binding.serverId === serverId).map((binding) => binding.assetId),
    );
    if (assets.some((asset) => installed.has(asset.id) || !store.assets.includes(asset)))
      throw new Error('The selected workflows changed.');
    await store.saveImports(
      assets.map(({ name, data, thumbnail }) => ({ serverId, name, data, thumbnail, addMethod: 'file' })),
      () => current() && assets.every((asset) => useWorkflowStore.getState().assets.includes(asset)),
    );
  };
  return (
    <AddWorkflowSheet
      isOpen={isOpen}
      onClose={onClose}
      destination={serverName}
      history={history}
      key={serverId}
      existing={existing}
      review={
        shared && server
          ? {
              name: uniqueCopyName(shared.name, existing()),
              source: shared.name,
              method: 'file',
              address: displayAddress(server),
              graph: shared.graph,
              taken: () => false,
            }
          : undefined
      }
      onAdd={onAdd}
      onAddFromHistory={onAddFromHistory}
    />
  );
}

function AddWorkflowFlow({
  isOpen,
  onClose,
  destination,
  history,
  existing,
  environment = false,
  review,
  onAdd,
  onAddFromHistory,
}: AddWorkflowSheetProps) {
  const c = useDesign();
  const all = useWorkflowStore((state) => state.assets);
  const assets = useMemo(
    () => (history ? all.filter((asset) => !history.installed.has(asset.id)) : all),
    [all, history],
  );
  const [step, setStep] = useState<'source' | 'clipboard' | 'configure' | 'library'>(review ? 'configure' : 'source');
  const [showNodes, setShowNodes] = useState(false);
  const [sourceName, setSourceName] = useState(review?.source ?? review?.name ?? '');
  const [allNodes, setAllNodes] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [manual, setManual] = useState('');
  const [name, setName] = useState(review?.name ?? '');
  const [initialName, setInitialName] = useState(review?.name ?? '');
  const [nameError, setNameError] = useState<string>();
  const [parsed, setData] = useState<Workflow>();
  const data = review?.graph ?? parsed;
  const restoring = review?.method === 'restored';
  const submitLabel = restoring ? 'Restore here' : review?.method === 'duplicate' ? 'Duplicate' : 'Add workflow';
  const [closing, setClosing] = useState(false);
  const [method, setMethod] = useState<WorkflowRecord['addMethod']>(review?.method ?? 'file');
  const [thumbnail, setThumbnail] = useState(review?.cover ?? '');
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<{ source: 'file' | 'clipboard'; title: string; message: string }>();
  const [saveFailed, setSaveFailed] = useState(false);
  const [added, setAdded] = useState<{ title: string; previewFailed?: boolean }>();
  const [dismissed, setDismissed] = useState(false);
  const [reading, setReading] = useState(false);
  const readLock = useRef(false);
  const closed = useRef(false);
  const submitting = useRef(false);
  useLayoutEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  // The native portal can start closing with a callback from before submission.
  // Record the dismissal separately and read this opening's final result here,
  // even if the preview copy finishes after the sheet has already gone away.
  useEffect(() => {
    if (!dismissed || busy || closed.current) return;
    closed.current = true;
    onClose();
    if (!added) return;
    if (added.previewFailed) showToast.info(added.title, 'Preview image could not be saved.');
    else showToast.success(added.title);
  }, [dismissed, busy, added, onClose]);
  const read = async (operation: () => Promise<void>) => {
    if (closed.current || readLock.current || submitting.current) return;
    readLock.current = true;
    setReading(true);
    try {
      await operation();
    } finally {
      readLock.current = false;
      setReading(false);
    }
  };
  const back = () => {
    if (submitting.current || readLock.current) return;
    if (review) {
      setClosing(true);
      return;
    }
    const returnToText = step === 'configure' && method === 'clipboard';
    setStep(returnToText ? 'clipboard' : 'source');
    setReadError(undefined);
    setShowNodes(false);
    setAllNodes(false);
    if (!returnToText) setManual('');
    setData(undefined);
    setThumbnail('');
    setNameError(undefined);
    setSaveFailed(false);
  };
  const dirty =
    (step === 'configure' && (name !== initialName || thumbnail !== (review?.cover ?? ''))) ||
    (step === 'clipboard' && !!manual);
  const guard = useDiscardGuard(dirty, back);
  const parse = (text: string, source: WorkflowRecord['addMethod'], title: string) => {
    const workflow = parseWorkflowTemplate(JSON.parse(text));
    if (!Object.keys(workflow).length) throw new Error('Workflow has no nodes.');
    setData(workflow);
    const suggestion = existing ? uniqueCopyName(title, existing()) : title;
    setSourceName(source === 'file' ? title + '.json' : 'Clipboard');
    setReadError(undefined);
    setName(suggestion);
    setInitialName(suggestion);
    setMethod(source);
    setStep('configure');
  };
  const readFile = () =>
    read(async () => {
      setReadError(undefined);
      try {
        const result = await DocumentPicker.getDocumentAsync({
          type: ['application/json', '*/*'],
          copyToCacheDirectory: true,
        });
        if (result.canceled) return;
        const asset = result.assets[0];
        const text = Platform.OS === 'web' ? await (await fetch(asset.uri)).text() : await new File(asset.uri).text();
        parse(text, 'file', asset.name.replace(/\.json$/i, ''));
      } catch {
        setReadError({
          source: 'file',
          title: 'Could not load workflow',
          message: 'Choose a valid ComfyUI workflow JSON file.',
        });
      }
    });
  const paste = () =>
    read(async () => {
      setReadError(undefined);
      let text: string;
      try {
        text = await Clipboard.getStringAsync();
      } catch {
        setReadError({
          source: 'clipboard',
          title: 'Could not read clipboard',
          message: 'Allow clipboard access and try again.',
        });
        return;
      }
      if (!text.trim()) {
        setReadError({
          source: 'clipboard',
          title: 'Clipboard is empty',
          message: 'Copy a ComfyUI workflow JSON first.',
        });
        return;
      }
      setManual(text);
    });
  const pickImage = () =>
    read(async () => {
      const uri = await pickWorkflowImage();
      if (uri && !closed.current) setThumbnail(uri);
    });
  const save = async () => {
    if (submitting.current || readLock.current || closed.current || !data) return;
    if (!name.trim()) {
      setNameError('Enter a workflow name');
      return;
    }
    if (review?.taken(name.trim()) || (existing && uniqueCopyName(name.trim(), existing()) !== name.trim())) {
      setNameError('This name is already in use. Choose another name.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setSaveFailed(false);
    try {
      const result = await onAdd({
        name: name.trim(),
        data,
        method,
        ...(method === 'file' && sourceName && !/[\\/?#]/.test(sourceName) && { sourceFile: sourceName }),
        thumbnail: thumbnail || undefined,
      });
      setAdded({ title: restoring ? 'Workflow restored' : 'Workflow added', previewFailed: result?.previewFailed });
    } catch {
      submitting.current = false;
      setDismissed(false);
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const importSelected = async (picked: WorkflowAsset[]) => {
    if (submitting.current || closed.current) return;
    if (!picked.length || !onAddFromHistory) return;
    submitting.current = true;
    setBusy(true);
    setSaveFailed(false);
    try {
      const write = onAddFromHistory(picked);
      if (write) await write;
      setAdded({ title: `${picked.length} workflow${picked.length === 1 ? '' : 's'} added` });
    } catch {
      submitting.current = false;
      setDismissed(false);
      setSaveFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Sheet
        open={isOpen && !added && !dismissed && !closing}
        stackBehavior={review ? 'push' : undefined}
        onClose={() => (review ? setClosing(true) : setDismissed(true))}
        onDismiss={() => setDismissed(true)}
        dismissible={!busy && !guard.asking && step !== 'library'}
        dirty={dirty && !busy}
        title={
          step === 'clipboard'
            ? 'From clipboard'
            : restoring
              ? 'Restore workflow'
              : review?.method === 'duplicate'
                ? 'Duplicate workflow'
                : 'Add workflow'
        }
        onBack={
          !review && (step === 'configure' || step === 'clipboard') && !busy && !reading ? guard.request : undefined
        }
      >
        {(step === 'source' || step === 'library') && (
          <ContentGroup>
            <SheetOption
              disabled={reading}
              icon={FileJson}
              navigates
              label="From a file"
              accessibilityLabel="Choose JSON file"
              onPress={readFile}
            />
            <SheetOption
              disabled={reading}
              icon={ClipboardIcon}
              navigates
              label="From clipboard"
              accessibilityLabel="Paste from clipboard"
              onPress={() => {
                if (readLock.current) return;
                setReadError(undefined);
                setStep('clipboard');
              }}
            />
            {!!onAddFromHistory && (
              <SheetOption
                disabled={reading}
                icon={History}
                label="From history"
                accessibilityLabel="From history workflows"
                navigates
                onPress={() => {
                  if (readLock.current) return;
                  setReadError(undefined);
                  setStep('library');
                }}
              />
            )}
          </ContentGroup>
        )}
        {step === 'source' && readError?.source === 'file' && (
          <Notice title={readError.title} action={{ label: 'Retry', onPress: readFile }}>
            {readError.message}
          </Notice>
        )}
        {step === 'clipboard' && (
          <>
            <Field
              label="Workflow JSON"
              value={manual}
              onChange={(value) => {
                setManual(value);
                setReadError(undefined);
              }}
              multiline
              disabled={reading}
              placeholder="Paste workflow JSON"
            />
            <Action kind="text" testID="workflow-paste-json" disabled={reading} onPress={paste}>
              Paste JSON
            </Action>
            {readError?.source === 'clipboard' && <Notice title={readError.title}>{readError.message}</Notice>}
            <Action
              testID="workflow-review-json"
              kind="primary"
              fill
              disabled={reading || !manual.trim()}
              onPress={() => {
                try {
                  if (readLock.current || !manual.trim()) return;
                  parse(manual, 'clipboard', 'Imported workflow');
                } catch {
                  setReadError({
                    source: 'clipboard',
                    title: 'Could not load workflow',
                    message: 'Check the JSON and try again.',
                  });
                }
              }}
            >
              Review workflow
            </Action>
          </>
        )}
        {review && destination && (
          <View style={{ gap: t.layout.label }}>
            {restoring && (
              <Copy size="label" muted>
                Save a new copy to
              </Copy>
            )}
            <Pressable
              accessibilityRole={review.choose ? 'button' : undefined}
              testID="restore-destination"
              onPress={review.choose ? () => setChoosing(true) : undefined}
              disabled={busy || reading || !review.choose}
              style={{ minHeight: t.height.action, flexDirection: 'row', gap: t.layout.field, alignItems: 'center' }}
            >
              <ServerIcon color={c.secondary} size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} />
              <View style={{ flex: 1, gap: t.layout.badgeY }}>
                <Copy style={{ fontFamily: t.font.medium }}>{destination}</Copy>
                <Copy muted size="metadata">
                  {review.address}
                </Copy>
              </View>
              {review.choose && (
                <ChevronDown color={c.secondary} size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} />
              )}
            </Pressable>
          </View>
        )}
        {review?.loading && <SheetLoading label="Reading saved workflow…" />}
        {review?.error && <Notice title="Workflow unavailable">{review.error}</Notice>}
        {review && !data && (
          <Action fill kind="tonal" onPress={back}>
            Cancel
          </Action>
        )}
        {step === 'configure' && data && (
          <>
            {!environment && (
              <View style={{ gap: t.layout.related }}>
                <Pressable
                  testID="workflow-preview-nodes"
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showNodes }}
                  onPress={() => setShowNodes((value) => !value)}
                  style={{
                    minHeight: t.height.action + t.layout.status,
                    paddingHorizontal: t.layout.field,
                    borderRadius: t.radius.control,
                    backgroundColor: c.well,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: t.layout.field,
                  }}
                >
                  <Branch color={c.secondary} size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} />
                  <Copy numberOfLines={2} style={{ flex: 1, fontFamily: t.font.medium }}>
                    {sourceName}
                  </Copy>
                  <Copy size="metadata" muted>
                    {formatCount(Object.keys(data).length, 'node')}
                  </Copy>
                  <View style={{ transform: [{ rotate: showNodes ? '180deg' : '0deg' }] }}>
                    <ChevronDown color={c.secondary} size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} />
                  </View>
                </Pressable>
                {showNodes && <NodeList workflow={data} limit={5} onShowAll={() => setAllNodes(true)} />}
              </View>
            )}
            <Field
              label={review && review.method !== 'file' ? 'New name' : 'Name'}
              value={name}
              disabled={busy}
              error={nameError}
              onChange={(value) => {
                setName(value);
                setNameError(undefined);
              }}
              placeholder="Workflow name"
            />
            {environment ? (
              <View>
                <SheetSection title="Source" caption>
                  <Copy numberOfLines={3}>{sourceName}</Copy>
                </SheetSection>
                <SheetSection title="Nodes" testID="workflow-node-outline">
                  <NodeList workflow={data} limit={6} preview="graph" onShowAll={() => setAllNodes(true)} />
                </SheetSection>
              </View>
            ) : (
              <CoverField
                uri={thumbnail || undefined}
                onPick={pickImage}
                disabled={busy || reading}
                onClear={() => setThumbnail('')}
              />
            )}
            {saveFailed && (
              <Notice title={restoring ? 'Could not restore workflow' : 'Could not add workflow'}>
                Check the destination and try again.
              </Notice>
            )}
            <Action
              kind="primary"
              fill
              disabled={reading}
              loading={busy}
              reserve={['Adding…', submitLabel]}
              onPress={save}
            >
              {busy ? 'Adding…' : submitLabel}
            </Action>
          </>
        )}
      </Sheet>
      {step === 'library' && !added && !closing && (
        <HistoryPicker
          assets={assets}
          sources={history?.serverNames}
          busy={busy}
          failed={saveFailed}
          onSubmit={importSelected}
          onBack={back}
        />
      )}
      {allNodes && data && (
        <Sheet title="Saved nodes" open onClose={() => setAllNodes(false)} stackBehavior="push" snapPoints={['85%']}>
          <NodeListStep workflow={data} preview={environment ? 'graph' : 'values'} />
        </Sheet>
      )}
      {choosing && review?.choose && (
        <Sheet open title="Connections" onClose={() => setChoosing(false)} stackBehavior="push">
          <ContentGroup>
            {review.choose.servers.map((server) => (
              <SheetOption
                key={server.id}
                label={server.name}
                description={displayAddress(server)}
                icon={review.choose?.selected === server.id ? Check : ServerIcon}
                onPress={() => {
                  const next = review.choose!.pick(server);
                  if (name === initialName) setName(next);
                  setInitialName(next);
                  setNameError(undefined);
                  setSaveFailed(false);
                  setChoosing(false);
                }}
              />
            ))}
          </ContentGroup>
        </Sheet>
      )}
      {(dirty || guard.asking) && guard.confirm}
    </>
  );
}
