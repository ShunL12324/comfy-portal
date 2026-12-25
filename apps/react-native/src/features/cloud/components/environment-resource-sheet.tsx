import { StyleSheet, View } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { ItemList, ItemRow, Property, PropertyList, SheetSection } from '@/components/ui/design-system/sheet-content';
import { Box, Link, Plus, Trash2, Workflow } from '@/constants/icons';
import { NodeList, NodeListStep } from '@/features/workflow/components/node-list';
import { workflowNodeRows } from '@/features/workflow/utils/node-list';
import type { ExtensionNode } from '@/services/extension-nodes';
import { displayUrl, formatBytes, formatClock, splitModelPath } from '@/utils/format';
import type { UndoOffer } from '@/components/ui/design-system/undo-rules';
import { generateUUID } from '@/utils/uuid';
import { showToast } from '@/utils/toast';
import { hasLinkCredentials } from '@/utils/portable-link';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { useKeyEntry } from '@/features/keys/stores/key-index-store';
import { useExtensionNodes, type NodesRead } from '../hooks/use-extension-nodes';
import { useModelSize } from '../hooks/use-model-size';
import { currentModel, useEnvironmentStore } from '../stores/environment-store';
import type { Environment, EnvironmentModel, EnvironmentWorkflow } from '../types';
import { modelHost, modelHostName, modelPage, modelTitle } from '../utils/environment-resources';
import {
  extensionRepo,
  workflowLoads,
  workflowsUsingClasses,
  workflowsUsingModel,
  type WorkflowLoad,
} from '../utils/workflow-models';

import type { ResourceRow } from '../utils/resource-list';

/** Rows a details sheet previews before its "All N" step; two sections share the sheet, so fewer each. */
const PREVIEW = 3;

type Step = 'details' | 'source' | 'nodes' | 'files' | 'extension-nodes';

export function EnvironmentResourceSheet({
  environmentId,
  onRemoved,
  selected,
  onClose,
}: {
  environmentId: string;
  onRemoved: (offer: UndoOffer) => void;
  /** Keep the selected record even when another entry shares its name or download link. */
  selected: ResourceRow | null;
  onClose: () => void;
}) {
  const environment = useEnvironmentStore((state) => state.environments.find((item) => item.id === environmentId));
  const c = useDesign();
  const [step, setStep] = useState<Step>('details');
  const [confirming, setConfirming] = useState(false);
  const afterConfirm = useRef<'remove' | 'close' | null>(null);
  // The row whose details show, kept while the sheet closes so its content doesn't blank mid-animation.
  const [shown, setShown] = useState(selected);
  const [opened, setOpened] = useState(selected);
  if (selected !== opened) {
    // A new row opens at its details.
    setOpened(selected);
    if (selected) {
      setConfirming(false);
      setShown(selected);
      setStep('details');
    }
  }
  const afterDismiss = useRef<(() => void) | null>(null);

  // Reversing a dismissal cancels its callback in Sheet. Its queued action must
  // never carry over to the next row, even if the user reopens the same item.
  useLayoutEffect(() => {
    if (selected) {
      afterDismiss.current = null;
      afterConfirm.current = null;
    }
  }, [selected]);

  const model = environment && shown?.model ? currentModel(environment, shown.model) : undefined;
  const extension =
    environment &&
    shown?.extension &&
    (shown.extensionIndex?.(environment.extensions) ?? environment.extensions.indexOf(shown.extension)) >= 0
      ? shown.extension
      : undefined;
  const workflow = shown?.workflow && environment?.workflows.includes(shown.workflow) ? shown.workflow : undefined;
  const found = !!(model || extension || workflow);
  // The store checks again on dismissal, including changes after the tap.
  const changed = !found || !!environment?.exampleId;

  const privateLink = !!(
    (model && (hasLinkCredentials(model.url) || (model.pageUrl && hasLinkCredentials(model.pageUrl)))) ||
    (extension && hasLinkCredentials(extension))
  );
  const { size, retry } = useModelSize(environmentId, privateLink ? undefined : model);
  const kind = shown?.model ? 'Model' : shown?.extension ? 'Extension' : 'Workflow';
  const source = useExtensionNodes(selected && extension && !privateLink ? extensionRepo(extension).name : null);
  // Let the current sheet leave before navigating to another resource or committing a removal.
  const dismissThen = (action: () => void) => {
    if (afterDismiss.current) return;
    afterDismiss.current = action;
    onClose();
  };
  const remove = () =>
    dismissThen(async () => {
      const store = useEnvironmentStore.getState();
      const latest = store.getEnvironment(environmentId);
      const entry = model && latest ? currentModel(latest, model) : (extension ?? workflow);
      const extensionIndex = latest && shown?.extensionIndex?.(latest.extensions);
      const restore = entry && (await store.removeResource(environmentId, entry, extensionIndex).catch(() => null));
      if (restore === null) {
        showToast.error('Couldn’t remove the resource', 'Try again.');
        return;
      }
      if (!restore) {
        showToast.error('Resource changed', 'Check the current list before removing this entry.');
        return;
      }
      onRemoved({
        key: generateUUID(),
        label: kind + ' removed',
        undo: async () => {
          if (!(await restore().catch(() => false)))
            showToast.error('Resource list changed', 'Check the current list before adding it again.');
        },
      });
    });
  const approveRemoval = () => {
    afterConfirm.current = 'remove';
    setConfirming(false);
  };
  const openWorkflow = (name: string) =>
    dismissThen(() => {
      router.push({
        pathname: '/environments/[id]/[resource]',
        params: { id: environmentId, resource: 'workflows', open: name },
      });
    });
  const openModel = (file: string) =>
    dismissThen(() => {
      router.push({
        pathname: '/environments/[id]/[resource]',
        params: { id: environmentId, resource: 'models', file: splitModelPath(file).base },
      });
    });

  const title = stepTitle(step, workflow, source.read);
  // A step whose list went away (its server went offline) falls back to the details.
  const inStep = step !== 'details' && found && !!title;
  return (
    <>
      <Sheet
        open={!!selected}
        onClose={onClose}
        snapPoints={inStep ? ['85%'] : undefined}
        onDismiss={() => {
          setShown(null);
          const action = afterDismiss.current;
          afterDismiss.current = null;
          action?.();
        }}
        title={inStep ? title : kind}
        onBack={inStep ? () => setStep('details') : undefined}
      >
        {!found ? (
          shown ? (
            <EmptyState title="Resource changed">
              This entry was removed or replaced. Close the sheet to see the current list.
            </EmptyState>
          ) : null
        ) : (
          <>
            {!inStep && (
              <Copy
                selectable
                size="heading"
                style={{ fontFamily: t.font.titleSemibold, marginVertical: t.layout.label }}
                accessibilityRole="header"
              >
                {shown?.name}
              </Copy>
            )}
            {privateLink ? (
              <Notice inline title="This saved link contains credentials. Remove it before sharing." />
            ) : model && environment ? (
              <ModelDetails
                environment={environment}
                model={model}
                size={size}
                retrySize={retry}
                onOpenWorkflow={openWorkflow}
                onSource={() => setStep('source')}
              />
            ) : extension && environment ? (
              <ExtensionDetails
                environment={environment}
                url={extension}
                source={source}
                step={step}
                onStep={setStep}
                onOpenWorkflow={openWorkflow}
              />
            ) : workflow && environment ? (
              <WorkflowDetails
                environment={environment}
                workflow={workflow}
                step={step}
                onStep={setStep}
                onOpenModel={openModel}
              />
            ) : null}
            {!inStep && !environment?.exampleId && (
              <View
                style={{
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderColor: c.subtle,
                  paddingTop: t.layout.label,
                  paddingBottom: t.layout.section + t.layout.related,
                }}
              >
                <View style={{ marginHorizontal: -t.layout.related }}>
                  <SheetOption
                    testID="resource-remove"
                    label="Remove resource"
                    icon={Trash2}
                    destructive
                    onPress={() => setConfirming(true)}
                  />
                </View>
              </View>
            )}
          </>
        )}
      </Sheet>
      <Sheet
        open={!!selected && step === 'source' && !privateLink && !!(model || extension)}
        title={shown?.extension ? 'Repository' : 'Source details'}
        stackBehavior="push"
        onClose={() => setStep('details')}
      >
        {!privateLink && (model || extension) && (
          <View style={{ paddingBottom: t.layout.section + t.layout.related }}>
            <SourceLinks model={model} repository={extension} />
          </View>
        )}
      </Sheet>
      <ConfirmDialog
        isOpen={confirming}
        destructive
        title={changed ? 'Item changed' : 'Remove resource?'}
        subject={shown?.name}
        description="Only this environment will change."
        error={changed ? 'This item changed. Check the list before removing it.' : undefined}
        confirmText="Remove"
        cancelText={changed ? 'Done' : 'Cancel'}
        onClose={() => {
          afterConfirm.current = changed ? 'close' : null;
          setConfirming(false);
        }}
        onConfirm={changed ? null : approveRemoval}
        onDismiss={() => {
          const next = afterConfirm.current;
          afterConfirm.current = null;
          if (next === 'remove') remove();
          if (next === 'close') onClose();
        }}
      />
    </>
  );
}

/** The title of an "All N" step. */
function stepTitle(step: Step, workflow: EnvironmentWorkflow | undefined, read: NodesRead) {
  if (step === 'nodes' && workflow) return 'Nodes';
  if (step === 'files' && workflow) return 'Model files';
  if (step === 'extension-nodes' && read.state === 'ready') return 'Nodes';
  return '';
}

function SourceLinks({ model, repository }: { model?: EnvironmentModel; repository?: string }) {
  const page = model ? modelPage(model) : repository;
  return (
    <PropertyList layout="details">
      {page && (
        <Property
          testID="resource-open"
          label={repository ? 'GitHub' : 'Model page'}
          value={page}
          action={{ kind: 'open', label: repository ? 'Open repository' : 'Open model page', value: page }}
        />
      )}
      {model && (
        <Property
          testID="resource-copy"
          label="Download"
          value={model.url}
          action={{ kind: 'copy', label: 'Copy download link', value: model.url }}
        />
      )}
    </PropertyList>
  );
}

function ModelDetails({
  environment,
  model,
  size,
  retrySize,
  onSource,
  onOpenWorkflow,
}: {
  environment: Environment;
  model: EnvironmentModel;
  size: ReturnType<typeof useModelSize>['size'];
  retrySize: () => void;
  onSource: () => void;
  onOpenWorkflow: (name: string) => void;
}) {
  const uses = workflowsUsingModel(environment.workflows, model);
  const page = modelPage(model);
  const { title, isFile } = modelTitle(model);
  const failure = size.state === 'unknown' ? size.failure : undefined;
  // The token door: the Hugging Face key sheet, pushed over this one; a saved token reads the size again.
  const keySheet = useKeySheet();
  const token = useKeyEntry('hf');
  return (
    <>
      <PropertyList layout="details">
        <Property label="Source" value={modelHostName(model)} />
        {page && modelHost(page) === 'huggingface' && (
          <Property label="Repository" value={displayUrl(page).short} mono />
        )}
        <Property label="Destination" value={`models/${model.type}`} mono />
        {!isFile && <Property label="File" value={model.filename || title} mono truncate="middle" />}
        {!failure && (
          <Property
            label="Size"
            value={
              size.state === 'known' ? formatBytes(size.bytes) : size.state === 'unknown' ? 'Not reported' : undefined
            }
            mono
            loading={size.state === 'loading'}
          />
        )}
        {failure && (
          <Notice
            inline
            beside
            title={
              failure.action === 'token'
                ? token
                  ? 'Hugging Face refused the token for this repository.'
                  : 'A token is needed to read the file size.'
                : failure.reason === 'not reported'
                  ? 'Couldn’t read the file size.'
                  : failure.title
            }
            action={
              failure.action === 'token'
                ? {
                    label: token ? 'Check token' : 'Add token',
                    onPress: () =>
                      keySheet.show('hf', {
                        setup: true,
                        stackBehavior: 'push',
                        onChange: ({ saved }) => saved && retrySize(),
                      }),
                  }
                : { label: 'Retry', onPress: retrySize }
            }
          >
            {failure.reason === 'not found' || (failure.action === 'token' && token) ? failure.body : undefined}
          </Notice>
        )}
        <ItemRow
          testID="resource-source"
          flat
          quiet
          title="Source details"
          leading={{ icon: Link }}
          chevron
          onPress={onSource}
        />
      </PropertyList>
      {keySheet.element}
      <RelatedWorkflows uses={uses} onOpen={onOpenWorkflow} />
    </>
  );
}

function RelatedWorkflows({ uses, onOpen }: { uses: { workflow: string }[]; onOpen: (name: string) => void }) {
  if (!uses.length) return null;
  return (
    <SheetSection title="Related workflows">
      <ItemList>
        {uses.map(({ workflow }, index) => (
          <ItemRow
            key={index + '-' + workflow}
            flat
            quiet
            title={workflow}
            leading={{ icon: Workflow }}
            chevron
            onPress={() => onOpen(workflow)}
          />
        ))}
      </ItemList>
    </SheetSection>
  );
}

function ExtensionNodeRow({ node, showType = true }: { node: ExtensionNode; showType?: boolean }) {
  const identity = (text: string) => text.toLowerCase().replace(/[\s_.-]+/g, '');
  return (
    <ItemRow
      title={node.title}
      meta={showType && identity(node.title) !== identity(node.classType) ? [node.classType] : undefined}
    />
  );
}

function ExtensionDetails({
  environment,
  url,
  source,
  step,
  onStep,
  onOpenWorkflow,
}: {
  environment: Environment;
  url: string;
  source: ReturnType<typeof useExtensionNodes>;
  step: Step;
  onStep: (step: Step) => void;
  onOpenWorkflow: (name: string) => void;
}) {
  const { read, selected, servers, choose } = source;
  const repo = extensionRepo(url);
  const stamp =
    read.state === 'ready' && selected ? (
      <Copy muted size="metadata">
        {`${selected.name} · ${formatClock(new Date(read.readAt))}`}
      </Copy>
    ) : null;
  const [query, setQuery] = useState('');
  if (step === 'extension-nodes' && read.state === 'ready') {
    const needle = query.trim().toLowerCase();
    const shown = needle
      ? read.nodes.filter((node) => `${node.title} ${node.classType}`.toLowerCase().includes(needle))
      : read.nodes;
    const label = 'Search nodes';
    return (
      <>
        <SearchField label={label} value={query} onChange={setQuery} />
        {shown.length ? (
          <ItemList>
            {shown.map((node) => (
              <ExtensionNodeRow key={node.classType} node={node} />
            ))}
          </ItemList>
        ) : (
          <SearchNoMatch things="nodes" query={query} onClear={() => setQuery('')} />
        )}
      </>
    );
  }
  const uses =
    read.state === 'ready'
      ? workflowsUsingClasses(environment.workflows, new Set(read.nodes.map((node) => node.classType)))
      : [];
  return (
    <>
      <PropertyList layout="details">
        <ItemRow
          testID="resource-source"
          flat
          quiet
          title="Repository"
          titleLines={0}
          accessibilityLabel={`Repository, ${displayUrl(url).short}`}
          trailing={
            <Copy muted size="label" style={{ maxWidth: '57%', flexShrink: 1, textAlign: 'right' }}>
              {displayUrl(url).short}
            </Copy>
          }
          chevron
          onPress={() => onStep('source')}
        />
        <Property label="Installs to" value={repo.folder} mono truncate="middle" />
        <Property label="Version" value="Default branch" />
      </PropertyList>
      {servers.length > 0 ? (
        <OptionSelector
          value={selected?.id ?? 'Choose'}
          title="Read nodes from"
          showSearch
          inline
          panelTitle="Connections"
          searchNoun="connections"
          options={servers.map((server) => ({
            value: server.id,
            label: server.name,
            description: `${server.host}:${server.port}`,
          }))}
          onChange={choose}
        />
      ) : (
        <Copy muted size="label">
          Add a connection to read its nodes.
        </Copy>
      )}
      {read.state === 'loading' && (
        <SheetSection title="Nodes">
          <ItemList loading={PREVIEW} />
        </SheetSection>
      )}
      {read.state === 'failed' && selected && (
        <Notice
          inline
          beside
          title={`Couldn’t read nodes from ${selected.name}.`}
          action={{ label: 'Retry', onPress: () => choose(selected.id) }}
        />
      )}
      {read.state === 'ready' && (
        <>
          {stamp}
          {read.nodes.length ? (
            <ItemList limit={PREVIEW} moreLabel="All nodes" onMore={() => onStep('extension-nodes')}>
              {read.nodes.slice(0, PREVIEW + 1).map((node) => (
                <ExtensionNodeRow
                  key={node.classType}
                  node={node}
                  showType={read.nodes.some((other) => other !== node && other.title === node.title)}
                />
              ))}
            </ItemList>
          ) : (
            <Notice
              inline
              tone="info"
              beside
              title="No nodes from this extension."
              action={selected ? { label: 'Retry', onPress: () => choose(selected.id) } : undefined}
            />
          )}
          <RelatedWorkflows uses={uses} onOpen={onOpenWorkflow} />
        </>
      )}
    </>
  );
}

function LoadRow({ load, onOpen, example }: { load: WorkflowLoad; onOpen: (file: string) => void; example: boolean }) {
  const missing = !load.inEnvironment;
  const add = missing && !example;
  const split = splitModelPath(load.file);
  const status = add ? 'Add model' : missing ? 'Missing' : load.ambiguous ? 'Choose a file' : 'In environment';
  return (
    <ItemRow
      title={split.base}
      leading={{ icon: Box }}
      trailing={add ? <StateIcon icon={Plus} size={t.icon.control} /> : undefined}
      chevron={!missing}
      onPress={missing && !add ? undefined : () => onOpen(load.file)}
      meta={[load.nodeTitle, split.folder || undefined, status]}
    />
  );
}

function WorkflowDetails({
  environment,
  workflow,
  step,
  onStep,
  onOpenModel,
}: {
  environment: Environment;
  workflow: EnvironmentWorkflow;
  step: Step;
  onStep: (step: Step) => void;
  onOpenModel: (file: string) => void;
}) {
  // A file the environment lacks comes first, so the preview shows what needs action.
  const loads = useMemo(
    () =>
      workflowLoads(workflow.data, environment.models).sort(
        (a, b) => Number(a.inEnvironment) - Number(b.inEnvironment),
      ),
    [workflow, environment.models],
  );
  const nodes = useMemo(() => workflowNodeRows(workflow.data).length, [workflow]);
  const [query, setQuery] = useState('');
  if (step === 'nodes') return <NodeListStep preview="graph" workflow={workflow.data} />;
  if (step === 'files') {
    const needle = query.trim().toLowerCase();
    const shown = loads.filter((load) =>
      `${load.file} ${load.classType} ${load.nodeTitle} #${load.nodeId}`.toLowerCase().includes(needle),
    );
    return (
      <>
        <SearchField label="Search files" value={query} onChange={setQuery} />
        {shown.length ? (
          <ItemList>
            {shown.map((load) => (
              <LoadRow example={!!environment.exampleId} key={load.file} load={load} onOpen={onOpenModel} />
            ))}
          </ItemList>
        ) : (
          <SearchNoMatch things="files" query={query} onClear={() => setQuery('')} />
        )}
      </>
    );
  }
  return (
    <>
      {workflow.source && (
        <PropertyList layout="details">
          <Property
            label="Source"
            value={{ file: workflow.sourceFile || 'File', history: 'History', clipboard: 'Clipboard' }[workflow.source]}
          />
        </PropertyList>
      )}
      <SheetSection title="Model files" empty="No model files required.">
        {loads.length > 0 && (
          <ItemList limit={PREVIEW} moreLabel="All files" onMore={() => onStep('files')}>
            {loads.map((load) => (
              <LoadRow example={!!environment.exampleId} key={load.file} load={load} onOpen={onOpenModel} />
            ))}
          </ItemList>
        )}
      </SheetSection>
      <SheetSection title="Nodes" empty="It has no nodes.">
        {nodes > 0 && (
          <NodeList workflow={workflow.data} preview="graph" limit={PREVIEW} onShowAll={() => onStep('nodes')} />
        )}
      </SheetSection>
    </>
  );
}
