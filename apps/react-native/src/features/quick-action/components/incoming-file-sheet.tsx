import { Action, Copy, Row, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { designTokens as t } from '@/constants/design-tokens';
import {
  Check,
  ChevronRight,
  FileJson,
  ImageIcon,
  Server as ServerIcon,
  Workflow as WorkflowIcon,
  type PortalIcon,
} from '@/constants/icons';
import { AddServerModal, type AddServerModalRef } from '@/features/server/components/add-server-modal';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { displayAddress } from '@/features/server/utils/connection-form';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { ImportWorkflowModal } from '@/features/workflow/components/import-workflow-modal';
import { useStudioStore, studioConnection } from '@/features/workflow/stores/studio-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { Node, Workflow, WorkflowRecord } from '@/features/workflow/types';
import { sharedImageTarget, displayedParameter } from '@/features/workflow/utils/run-nodes';
import { nodeGroups, nodeLabels } from '@/features/workflow/utils/node-browser';
import { buildNodeTree } from '@/features/workflow/utils/node-tree';
import { parseWorkflowTemplate } from '@/features/workflow/utils/workflow-parser';
import { File } from 'expo-file-system';
import { Image } from 'expo-image';
import { useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import type { IncomingRequest } from '../hooks/use-shared-image';
import { closeFile, incomingFile, type IncomingFile } from '../services/incoming-file';

const titles = { connection: 'Connection', workflow: 'Workflow', input: 'Image input' };
type Step = keyof typeof titles;
type Selection = { server?: Server; workflow?: WorkflowRecord; input?: Node };
const unavailable = 'This input is no longer available. Choose another input.';
const expired = 'The source or connection changed. Open the file again.';
const invalid = 'Choose a workflow JSON file or an image.';

function matchesServer(server?: Server) {
  return sameConnection(
    server,
    useServersStore.getState().servers.find((s) => s.id === server?.id),
  );
}

function validSource(file: IncomingFile) {
  return incomingFile() === file && (!file.source || file.source());
}

function validTarget({ server, workflow, input }: Selection) {
  if (!server || !workflow || !input || !matchesServer(server)) return false;
  const saved = useWorkflowStore
    .getState()
    .workflow.find((record) => record.id === workflow.id && record.serverId === server.id);
  return !!saved && saved.data[input.id] === input && !!sharedImageTarget(saved.data, input.id);
}
function inputs(record: WorkflowRecord) {
  return Object.keys(record.data).filter((id) => sharedImageTarget(record.data, id));
}

function FileChoice({
  label,
  icon,
  detail,
  value,
  selected,
  press,
  keyId,
}: {
  label: string;
  icon: PortalIcon;
  detail?: string;
  value?: string;
  selected?: boolean;
  press: () => void;
  keyId: string;
}) {
  const c = useDesign();
  const contact = usePressTarget(keyId, press);
  return (
    <PressSurface
      {...contact}
      testID={'share-choice-' + keyId}
      accessibilityRole="button"
      accessibilityLabel={[label, value, detail].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      style={{
        flexDirection: 'row',
        gap: t.layout.field,
        alignItems: 'center',
        minHeight: t.height.field,
        paddingVertical: t.layout.related,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: c.line,
      }}
    >
      <StateIcon icon={icon} />
      <View style={{ flexGrow: 1, minWidth: 0, flexShrink: 1, gap: t.layout.badgeY }}>
        <Copy numberOfLines={2}>{label}</Copy>
        {detail ? (
          <Copy muted size="metadata" numberOfLines={2}>
            {detail}
          </Copy>
        ) : null}
      </View>
      {value ? (
        <Copy muted size="label" numberOfLines={2} style={{ maxWidth: '48%' }}>
          {value}
        </Copy>
      ) : null}
      {selected === undefined ? (
        <StateIcon icon={ChevronRight} size={t.icon.small} />
      ) : selected ? (
        <StateIcon icon={Check} />
      ) : null}
    </PressSurface>
  );
}

/** A manual choice never replaces or installs a shortcut. Inspect a workflow
 * only on request, then use the same review and durable save as Files. */
export function IncomingFileSheet({ file, open }: IncomingRequest) {
  const c = useDesign();
  const servers = useServersStore((s) => s.servers);
  const records = useWorkflowStore((s) => s.workflow);
  const [target, choose] = useState<Selection>(() => ({
    server: studioConnection(servers, useStudioStore.getState().selectedId),
  }));
  const [step, go] = useState<Step>();
  const [issue, report] = useState(
    file.stale ? 'The saved input is no longer available. Choose another input.' : undefined,
  );
  const [closing, close] = useState(false);
  const [reading, setReading] = useState(false);
  const [review, configure] = useState<Workflow>();
  const locked = useRef(false);
  const next = useRef<(() => void) | undefined>(undefined);
  const add = useRef<AddServerModalRef>(null);
  const { server, workflow, input } = target;
  const isImage = file.kind === 'image';
  const unsupported = file.kind === 'unsupported';
  const choices = useMemo(
    () => (isImage && server ? records.filter((r) => r.serverId === server.id && inputs(r).length) : []),
    [records, server, isImage],
  );
  const labels = useMemo(
    () =>
      workflow
        ? nodeLabels(nodeGroups(buildNodeTree(workflow.data)), { schema: () => undefined })
        : new Map<string, string>(),
    [workflow],
  );
  const portTitle = (id: string) => labels.get(id) ?? 'Image input';
  const ready = !!server && (!isImage || !!input);
  const change = (selection: Selection) => {
    if (!validSource(file) || locked.current) return;
    choose(selection);
    go(undefined);
    report(undefined);
  };
  const abandon = () => {
    locked.current = true;
    next.current = undefined;
    close(true);
  };
  const accept = async () => {
    if (unsupported) return abandon();
    if (!servers.length) return add.current?.present();
    if (!ready || locked.current || !server) return;
    if (!validSource(file) || !matchesServer(server)) return report(expired);
    locked.current = true;
    if (isImage) {
      if (!workflow || !input || !validTarget(target)) {
        locked.current = false;
        choose({ server });
        report(unavailable);
        return;
      }
      next.current = () => {
        if (
          validSource(file) &&
          validTarget(target) &&
          open({ serverId: server.id, workflowId: workflow.id, targetNodeId: input.id })
        )
          return;
        locked.current = false;
        choose({ server });
        report(unavailable);
        close(false);
      };
    } else {
      setReading(true);
      try {
        const source = new File(file.uri);
        const text = await source.text();
        if (incomingFile() !== file) return;
        if (!matchesServer(server)) throw new Error('destination changed');
        const graph = parseWorkflowTemplate(JSON.parse(text));
        if (!Object.keys(graph).length) throw new Error('empty file');
        next.current = () => configure(graph);
      } catch {
        if (incomingFile() === file) {
          report(matchesServer(server) ? invalid : expired);
          setReading(false);
          locked.current = false;
        }
        return;
      }
    }
    close(true);
  };
  const chooseConnection = (selected: Server) => {
    if (sameConnection(server, selected)) go(undefined);
    else change({ server: selected });
  };
  const fileName = file.name.replace(/\.json$/i, '').trim() || 'Workflow';
  if (review && server)
    return (
      <ImportWorkflowModal
        isOpen
        serverId={server.id}
        shared={{ name: fileName, graph: review, current: () => validSource(file) && matchesServer(server) }}
        onClose={() => closeFile(file)}
      />
    );
  const label = unsupported ? 'Close' : !servers.length ? 'Add connection' : isImage ? 'Open input' : 'Review workflow';
  return (
    <>
      <Sheet
        open={!closing}
        stackBehavior="push"
        title={step ? titles[step] : isImage ? 'Use image' : 'Open file'}
        dismissible={!reading}
        onBack={step ? () => go(undefined) : undefined}
        onClose={abandon}
        onDismiss={() => {
          const task = next.current;
          next.current = undefined;
          if (incomingFile() !== file) return;
          if (task) task();
          else closeFile(file);
        }}
      >
        {step === 'connection' ? (
          servers.map((item) => (
            <FileChoice
              key={item.id}
              keyId={item.id}
              icon={ServerIcon}
              label={item.name}
              detail={displayAddress(item)}
              selected={sameConnection(item, server)}
              press={() => chooseConnection(item)}
            />
          ))
        ) : step === 'workflow' ? (
          choices.map((record) => (
            <FileChoice
              key={record.id}
              keyId={record.id}
              icon={WorkflowIcon}
              label={record.name}
              detail={inputs(record)
                .map((key) => record.data[key]._meta?.title || record.data[key].class_type)
                .join(' · ')}
              selected={record.id === workflow?.id}
              press={() => change(record === workflow ? target : { server, workflow: record })}
            />
          ))
        ) : step === 'input' && workflow ? (
          inputs(workflow).map((key) => {
            const node = workflow.data[key];
            return (
              <FileChoice
                key={key}
                keyId={key}
                icon={ImageIcon}
                label={portTitle(key)}
                detail={
                  typeof node.inputs.image === 'string' ? displayedParameter('image', node.inputs.image) : undefined
                }
                selected={node === input}
                press={() => change({ server, workflow, input: node })}
              />
            );
          })
        ) : (
          <>
            <Row style={{ gap: t.layout.field }}>
              {isImage ? (
                <Image
                  source={{ uri: file.uri }}
                  contentFit="cover"
                  style={{
                    width: t.print.mini,
                    height: (t.print.mini * 5) / 4,
                    borderRadius: t.gallery.radius,
                    backgroundColor: c.well,
                  }}
                />
              ) : (
                <StateIcon icon={FileJson} size={t.icon.hero} />
              )}
              <View style={{ flex: 1, gap: t.layout.badgeY }}>
                <Copy numberOfLines={2} ellipsizeMode="middle" style={{ fontFamily: t.font.medium }}>
                  {file.name}
                </Copy>
                <Copy size="label" muted>
                  {file.source ? 'Gallery' : isImage ? 'Shared from Photos' : 'Shared from Files'}
                </Copy>
              </View>
            </Row>
            {(issue || unsupported) && (
              <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
                {issue || invalid}
              </Copy>
            )}
            {!unsupported &&
              (!servers.length ? (
                <Copy muted size="label">
                  Add a connection to use this file.
                </Copy>
              ) : (
                <View>
                  <FileChoice
                    keyId="connection"
                    label="Connection"
                    icon={ServerIcon}
                    value={server?.name || 'Choose'}
                    detail={server ? displayAddress(server) : undefined}
                    press={() => go('connection')}
                  />
                  {isImage && (
                    <>
                      <FileChoice
                        keyId="workflow"
                        label="Workflow"
                        icon={WorkflowIcon}
                        value={workflow?.name || 'Choose'}
                        press={() => go('workflow')}
                      />
                      {workflow ? (
                        <FileChoice
                          keyId="input"
                          label="Image input"
                          icon={ImageIcon}
                          value={input ? portTitle(input.id) : 'Choose'}
                          press={() => go('input')}
                        />
                      ) : server && !choices.length ? (
                        <Copy muted size="label">
                          No workflow here has a Load Image input. Try another connection.
                        </Copy>
                      ) : null}
                    </>
                  )}
                </View>
              ))}
            <Action
              fill
              testID="accept-shared-file"
              kind="primary"
              loading={reading}
              disabled={!!servers.length && !unsupported && !ready}
              onPress={() => void accept()}
            >
              {label}
            </Action>
          </>
        )}
      </Sheet>
      <AddServerModal
        ref={add}
        onAdded={(id) => {
          const selected = useServersStore.getState().servers.find((s) => s.id === id);
          if (selected && validSource(file)) {
            useStudioStore.getState().select(id);
            change({ server: selected });
          }
        }}
      />
    </>
  );
}
