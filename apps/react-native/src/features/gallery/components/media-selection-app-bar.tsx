import { AppBar } from '@/components/layout/app-bar';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { BarIcon, BarText } from '@/components/ui/design-system/bar-actions';
import { Title } from '@/components/ui/design-system/primitives';
import { Search, X } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';

import type { MediaSelection } from '../hooks/use-media-selection';
import type { MediaSelectionActions } from '../hooks/use-media-selection-actions';
import { selectionTitle } from '../utils/media-selection';
import { MediaSelectionMenu } from './media-selection-menu';

const actionsRow = { flexDirection: 'row', alignItems: 'center', gap: t.layout.joined } as const;
const secondLine = { ...actionsRow, justifyContent: 'space-between' } as const;

interface MediaSelectionAppBarProps extends Pick<ComponentProps<typeof AppBar>, 'title' | 'subtitle'> {
  onBack?: () => void;
  layout?: 'regular' | 'count' | 'stacked';
  searching?: boolean;
  selection: MediaSelection;
  actions: MediaSelectionActions;
  /** Trailing content outside selection mode, e.g. Select. */
  idleRightElement?: ReactNode;
  onSearch?: () => void;
}

/**
 * The grid's app bar, which becomes the selection bar while selecting:
 * "Select all" (or "Deselect all") at the leading edge, "N selected" as the
 * title, and the batch actions' ⋯ menu beside "Done" at the trailing edge.
 * Delete's confirmation stays mounted outside the bars, so it can close after
 * the selection ends.
 */
export function MediaSelectionAppBar({
  title,
  subtitle,
  layout = 'regular',
  onBack,
  searching,
  selection,
  actions,
  idleRightElement,
  onSearch,
}: MediaSelectionAppBarProps) {
  const { busy, confirming } = actions;
  const count = selection.selected.length;
  const selectedTitle = selectionTitle(count);
  const stacked = layout === 'stacked';
  const moveSelect = stacked && !!idleRightElement;
  const toggle = (
    <BarText disabled={busy !== null || !selection.hasVisibleItems} onPress={selection.toggleAll}>
      {selection.allSelected ? 'Deselect all' : 'Select all'}
    </BarText>
  );
  const menu = <MediaSelectionMenu selection={selection} actions={actions} />;
  return (
    <>
      {selection.active ? (
        <AppBar
          title={selectedTitle}
          titleElement={
            layout !== 'regular' ? (
              <Title
                compact
                accessibilityRole="header"
                accessibilityLabel={selectedTitle}
                adjustsFontSizeToFit
                numberOfLines={stacked ? 2 : 1}
              >
                {stacked ? selectedTitle : count}
              </Title>
            ) : undefined
          }
          leadingElement={stacked ? undefined : toggle}
          bottomElement={
            stacked && (
              <View style={secondLine}>
                {toggle}
                {menu}
              </View>
            )
          }
          rightElement={
            <View style={actionsRow}>
              {!stacked && menu}
              {/* A save ends selection when it finishes; Done waits for it. */}
              <BarText strong disabled={busy !== null} onPress={selection.end}>
                Done
              </BarText>
            </View>
          }
        />
      ) : (
        <AppBar
          showBack
          onBack={onBack}
          centerTitle
          title={title}
          titleElement={
            subtitle ? (
              <Title
                compact
                accessibilityRole="header"
                accessibilityLabel={title + ', ' + subtitle}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {title}
              </Title>
            ) : undefined
          }
          bottomElement={moveSelect && <View style={{ alignItems: 'flex-end' }}>{idleRightElement}</View>}
          rightElement={
            onSearch ? (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <BarIcon
                  testID="gallery-search"
                  label={searching ? 'Close search' : 'Search works'}
                  icon={searching ? X : Search}
                  onPress={onSearch}
                />
                {!moveSelect && idleRightElement}
              </View>
            ) : moveSelect ? undefined : (
              idleRightElement
            )
          }
        />
      )}
      <ConfirmDialog
        isOpen={confirming !== null}
        destructive
        loading={busy === 'delete'}
        error={actions.deleteError}
        onClose={actions.closeConfirm}
        onConfirm={actions.confirmDelete}
        title={confirming === 1 ? 'Delete 1 item?' : `Delete ${confirming ?? 0} items?`}
        description={`${confirming === 1 ? 'It is' : 'They are'} removed from Comfy Portal. This cannot be undone.`}
        confirmText={
          actions.deleteError ? 'Try again' : confirming === 1 ? 'Delete 1 item' : `Delete ${confirming ?? 0} items`
        }
      />
    </>
  );
}
