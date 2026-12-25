import { useMemo, useRef, useState } from 'react';
import { Keyboard, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useNavigation } from 'expo-router/react-navigation';
import { showToast } from '@/utils/toast';
import Animated from 'react-native-reanimated';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { EmptyState } from '@/components/self-ui/empty-state';
import { FilterChips } from '@/components/ui/design-system/filter-chips';
import { useRowTransitions } from '@/components/ui/design-system/motion';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Copy, StateIcon } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { UndoBar } from '@/components/ui/design-system/undo-bar';
import { useUndo } from '@/components/ui/design-system/use-undo';
import { ContentGroup, ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { Box, Layers, MoreHorizontal, Plus, Search, SquareTerminal, Workflow, X } from '@/constants/icons';
import { AddWorkflowSheet } from '@/features/workflow/components/import-workflow-modal';
import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
import { indicatorInsets } from '@/hooks/use-floating-insets';
import { useEnvironmentStore, useEnvironmentsHydrated } from '../stores/environment-store';
import type { Environment, EnvironmentWorkflow } from '../types';
import {
  filterResources,
  modelFilters,
  resourceLabels,
  resourceRows,
  resourceStart,
  type EnvironmentResource,
  type ResourceRow,
} from '../utils/resource-list';
import { useEnvironmentList } from '../hooks/use-environment-list';
import { AddResourceSheet } from './add-resource-sheet';
import { EnvironmentMenu, copyFailure } from './environment-menu';
import { EnvironmentReadState } from './environment-read-state';
import { EnvironmentResourceSheet } from './environment-resource-sheet';
import { EnvironmentRow, grouped } from './environment-row';

const kinds = {
  models: { title: 'Models', label: 'Model', icon: Box },
  extensions: { title: 'Extensions', label: 'Extension', icon: SquareTerminal },
  workflows: { title: 'Workflows', label: 'Workflow', icon: Workflow },
};
const sections = Object.keys(kinds) as EnvironmentResource[];
const filters = [{ value: 'all', label: 'All' }, ...sections.map((value) => ({ value, label: kinds[value].title }))];

export type ResourceLink = { resource: string; open?: string; add?: string; file?: string };
type Addition = { resource: EnvironmentResource; expected?: string };
const viewAll = () => router.dismissTo('/explore');
const back = () => (router.canGoBack() ? router.back() : viewAll());

export function EnvironmentPage({ id, link }: { id: string; link?: ResourceLink }) {
  const frame = useFloatingBar();
  const hydrated = useEnvironmentsHydrated();
  // An optimistic deletion may roll back. Keep this route and its decision
  // alive over the reviewed identity until storage acknowledges the removal.
  const [menuItem, setMenuItem] = useState<Environment>();
  const held = menuItem?.id === id ? menuItem : undefined;
  const environment = useEnvironmentStore((state) => state.getEnvironment(id)) ?? held;
  const scope = sections.find((key) => key === link?.resource);
  if (!hydrated || !environment || (link && !scope))
    return (
      <FloatingBarPage frame={frame} bar={<AppBar title="Environment" showBack onBack={back} />}>
        <View
          style={{
            flex: 1,
            paddingHorizontal: t.layout.gutter,
            paddingTop: frame.insets.top,
            paddingBottom: frame.insets.bottom,
          }}
        >
          {!hydrated ? (
            <EnvironmentReadState />
          ) : (
            <EmptyState
              align="center"
              icon={Layers}
              title={environment ? 'Resources unavailable' : 'Environment not found'}
              action={
                <Action kind="text" onPress={viewAll}>
                  View environments
                </Action>
              }
            >
              {environment ? 'Choose a resource in Environments.' : 'It may have been deleted.'}
            </EmptyState>
          )}
        </View>
      </FloatingBarPage>
    );
  return (
    <EnvironmentContent
      key={JSON.stringify([id, scope, link?.file, link?.open, link?.add])}
      environment={environment}
      menu={!!held}
      setMenu={(open) => setMenuItem(open ? environment : undefined)}
      scope={scope}
      link={link}
    />
  );
}

function EnvironmentContent({
  menu,
  setMenu,
  environment,
  scope,
  link,
}: {
  environment: Environment;
  menu: boolean;
  setMenu: (open: boolean) => void;
  scope?: EnvironmentResource;
  link?: ResourceLink;
}) {
  const { id, exampleId } = environment;
  const navigation = useNavigation();
  const frame = useFloatingBar();
  const { width, height, fontScale } = useWindowDimensions();
  const { layout } = useRowTransitions();
  const undo = useUndo();
  const groups = useMemo(
    () =>
      (scope ? [scope] : sections).map((resource) => {
        const rows = resourceRows(environment, resource);
        const labels = new Map(resourceLabels(rows).map(({ row, label }) => [row, label]));
        return { resource, rows, labels };
      }),
    [environment, scope],
  );
  const [initial] = useState(() => (scope && link ? resourceStart(groups[0].rows, scope, link) : null));
  const [search, setSearch] = useState<'linked' | 'focused' | null>(scope ? 'linked' : null);
  const [query, setQuery] = useState(initial?.query ?? '');
  const [kind, setKind] = useState<string>(scope ?? 'all');
  const [modelType, setModelType] = useState('all');
  const [selected, setSelected] = useState<ResourceRow | null>(initial?.selected ?? null);
  const [addition, setAddition] = useState<Addition | null>(
    scope && initial && initial.add !== null && !exampleId ? { resource: scope, expected: initial.add } : null,
  );
  const [showPicker, setShowPicker] = useState(false);
  const types = useMemo(() => modelFilters(environment.models), [environment.models]);
  const activeType = kind === 'models' && types.some((item) => item.value === modelType) ? modelType : 'all';
  const visible = useMemo(
    () =>
      groups.flatMap(({ resource, rows, labels }) => {
        if (kind !== 'all' && kind !== resource) return [];
        const shown = filterResources(rows, query, activeType);
        return grouped(kinds[resource].title, shown).map((row) => ({
          ...row,
          resource,
          name: labels.get(row.item)!,
        }));
      }),
    [groups, kind, query, activeType],
  );

  const list = useEnvironmentList<(typeof visible)[number]>(!!search, kind + ' ' + activeType + ' ' + query);
  const resetFilters = () => {
    setQuery('');
    setKind(scope ?? 'all');
    setModelType('all');
  };
  const closeSearch = () => {
    Keyboard.dismiss();
    resetFilters();
    setSearch(null);
  };
  const addTo = sections.find((section) => section === kind);
  const add = () => {
    Keyboard.dismiss();
    if (addTo) setAddition({ resource: addTo });
    else setShowPicker(true);
  };
  const created = (nextId: string) => {
    if (navigation.isFocused()) router.replace({ pathname: '/templates/[id]', params: { id: nextId } });
  };
  const submitting = useRef(false);
  const [copying, setCopying] = useState(false);
  const copy = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setCopying(true);
    try {
      const copyId = await useEnvironmentStore.getState().duplicateEnvironment(id);
      if (!copyId) return showToast.error('Environment removed');
      created(copyId);
      showToast.success('Copy saved');
    } catch (failure) {
      showToast.error(copyFailure(failure));
    } finally {
      submitting.current = false;
      setCopying(false);
    }
  };

  const addWorkflows = async (incoming: EnvironmentWorkflow[]) => {
    const store = useEnvironmentStore.getState();
    const current = store.getEnvironment(id);
    if (!current) throw new Error('This environment has been deleted.');
    const workflows = [...current.workflows];
    const names = workflows.map((item) => item.name);
    for (const item of incoming) {
      const name = uniqueCopyName(item.name, names);
      workflows.push({ ...item, name });
      names.push(name);
    }
    await store.updateEnvironment(id, { workflows });
    resetFilters();
  };

  const hasResources = groups.some((group) => group.rows.length);
  const action = (
    <Action
      kind={hasResources || exampleId ? 'primary' : 'text'}
      testID={exampleId ? 'environment-save-copy' : 'environment-add-resource'}
      icon={exampleId || !hasResources ? undefined : Plus}
      iconSize={t.icon.medium}
      loading={copying}
      onPress={exampleId ? copy : add}
    >
      {exampleId ? 'Save a copy' : addTo ? 'Add ' + kinds[addTo].label.toLowerCase() : 'Add resource'}
    </Action>
  );
  // In short windows keep all controls reachable by scrolling, including with the keyboard up.
  const compact = height / fontScale < 450;
  const docked = !compact && (hasResources || !!exampleId);
  const title = scope ? kinds[scope].title : exampleId ? 'Example' : 'Environment';
  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          title={title}
          centerTitle={width / fontScale >= t.navigation.compactWidth}
          showBack
          onBack={back}
          rightElement={
            <View style={{ flexDirection: 'row', gap: t.layout.related }}>
              {!scope && (
                <Action
                  testID="environment-resource-search"
                  icon={search ? X : Search}
                  label={search ? 'Close search' : 'Find resources'}
                  onPress={search ? closeSearch : () => setSearch('focused')}
                />
              )}
              <Action
                testID="environment-menu"
                icon={MoreHorizontal}
                label="Environment options"
                onPress={() => {
                  Keyboard.dismiss();
                  setMenu(true);
                }}
              />
            </View>
          }
          bottomElement={
            search ? (
              <SearchField
                autoFocus={search === 'focused'}
                label="Search resources"
                value={query}
                onChange={setQuery}
                cancel="never"
                onCancel={closeSearch}
              />
            ) : undefined
          }
        />
      }
    >
      <Animated.FlatList
        {...list}
        testID="environment-resource-list"
        style={{ flex: 1 }}
        data={visible}
        keyExtractor={({ item, resource }) => resource + '/' + item.key}
        itemLayoutAnimation={search ? undefined : layout}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        {...indicatorInsets({ top: frame.insets.top, bottom: docked ? 0 : frame.insets.bottom })}
        contentContainerStyle={{
          paddingHorizontal: t.layout.gutter,
          paddingTop: frame.insets.top,
          paddingBottom: docked ? 0 : frame.insets.bottom + t.layout.inset,
          flexGrow: 1,
        }}
        ListHeaderComponent={
          search ? (
            <View style={{ gap: t.layout.related, marginBottom: t.layout.field }}>
              {!scope && (
                <FilterChips
                  label="Resource type"
                  value={kind}
                  options={filters}
                  onChange={(value) => {
                    setKind(value);
                    setModelType('all');
                  }}
                />
              )}
              {kind === 'models' && types.length > 1 && (
                <OptionSelector
                  inline
                  title="Model type"
                  panelTitle="Model types"
                  showSearch
                  searchNoun="model types"
                  value={activeType}
                  options={types}
                  onChange={setModelType}
                />
              )}
            </View>
          ) : (
            <View style={{ gap: t.layout.related, marginBottom: t.layout.inset }}>
              <Copy
                accessibilityRole="header"
                size="title"
                textBreakStrategy="balanced"
                lineBreakStrategyIOS="standard"
                style={{ fontFamily: t.font.titleSemibold }}
              >
                {environment.name}
              </Copy>
              {!!environment.description.trim() && (
                <Copy muted size="label">
                  {environment.description.trim()}
                </Copy>
              )}
            </View>
          )
        }
        renderItem={({ item: { item, resource, heading, last, name } }) => {
          return (
            <EnvironmentRow
              testID={'environment-' + resource + '-row'}
              heading={heading}
              last={last}
              icon={kinds[resource].icon}
              name={
                resource === 'models'
                  ? name.replace(/(\.(?:safetensors|sft|gguf|ckpt|pt|pth|bin|onnx))$/i, '\u200b$1')
                  : name
              }
              label={'Open ' + name}
              onPress={() => {
                Keyboard.dismiss();
                setSelected(item);
              }}
            />
          );
        }}
        ListEmptyComponent={
          hasResources ? (
            <SearchNoMatch
              centered
              actionLabel="Show all"
              testID="resources-no-match"
              things="resources"
              query={query}
              onClear={resetFilters}
            />
          ) : (
            <EmptyState
              testID="environment-resource-empty"
              align="message"
              icon={Layers}
              title={scope ? 'No ' + scope + ' yet' : 'No resources yet'}
              action={!exampleId ? action : undefined}
            >
              {exampleId ? 'Save a copy to add resources.' : null}
            </EmptyState>
          )
        }
        ListFooterComponent={!docked && (hasResources || !!exampleId) ? action : undefined}
      />
      {undo.current && (
        <View
          style={{ paddingHorizontal: t.layout.gutter, paddingBottom: docked ? t.layout.related : frame.insets.bottom }}
        >
          <UndoBar testID="environment-undo" offer={undo.current} onUndo={undo.undo} />
        </View>
      )}
      {docked && (
        <View
          style={{
            paddingHorizontal: t.layout.gutter,
            paddingTop: t.layout.related,
            paddingBottom: Math.max(frame.insets.bottom, t.layout.field),
          }}
        >
          {action}
        </View>
      )}

      {menu && (
        <EnvironmentMenu
          id={id}
          onClose={() => setMenu(false)}
          onCreated={created}
          onDeleted={() => {
            if (navigation.isFocused()) viewAll();
          }}
        />
      )}
      {showPicker && (
        <ResourcePicker
          onDismiss={(resource) => {
            setShowPicker(false);
            if (resource) setAddition({ resource });
          }}
        />
      )}
      <EnvironmentResourceSheet
        environmentId={id}
        onRemoved={undo.offer}
        selected={selected}
        onClose={() => setSelected(null)}
      />
      {(scope === 'workflows' || addition?.resource === 'workflows') && (
        <AddWorkflowSheet
          isOpen={addition?.resource === 'workflows'}
          onClose={() => setAddition(null)}
          destination={environment.name}
          environment
          existing={() =>
            useEnvironmentStore
              .getState()
              .getEnvironment(id)
              ?.workflows.map((item) => item.name) ?? []
          }
          onAdd={async ({ name, data, method, sourceFile }) =>
            addWorkflows([
              {
                name,
                data,
                ...(method === 'file' && sourceFile && { sourceFile }),
                source: method === 'file' || method === 'clipboard' ? method : undefined,
              },
            ])
          }
          onAddFromHistory={(assets) =>
            addWorkflows(assets.map(({ name, data }) => ({ name, data, source: 'history' })))
          }
        />
      )}
      {addition && addition.resource !== 'workflows' && (
        <AddResourceSheet
          environmentId={id}
          model={addition.resource === 'models'}
          expected={addition.expected}
          onClose={() => setAddition(null)}
          onSaved={resetFilters}
        />
      )}
    </FloatingBarPage>
  );
}

function ResourcePicker({ onDismiss }: { onDismiss: (resource?: EnvironmentResource) => void }) {
  const [open, setOpen] = useState(true);
  const onClose = () => setOpen(false);
  const chosen = useRef<EnvironmentResource | undefined>(undefined);
  return (
    <Sheet
      title="Add resource"
      open={open}
      onClose={onClose}
      onDismiss={() => {
        const resource = chosen.current;
        chosen.current = undefined;
        onDismiss(resource);
      }}
    >
      <ContentGroup>
        {sections.map((key) => (
          <ItemRow
            key={key}
            title={kinds[key].label}
            leading={<StateIcon icon={kinds[key].icon} />}
            testID={'environment-add-' + key}
            onPress={() => {
              chosen.current ??= key;
              onClose();
            }}
          />
        ))}
      </ContentGroup>
    </Sheet>
  );
}
