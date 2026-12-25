import { usePageGutter } from '@/hooks/use-device-layout';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { Action, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { Download, Share, Trash2 } from '@/constants/icons';
import { Platform, View, StyleSheet } from 'react-native';
import type { MediaSelectionActions } from '../hooks/use-media-selection-actions';

interface Props {
  actions: MediaSelectionActions;
  selected: string[];
  bottomInset: number;
}

/** Keep selection operations reachable after a long scroll. The native
 * share sheet accepts a single file, including one outside the active filter. */
export function GalleryActions({ actions, selected, bottomInset }: Props) {
  const { busy, run, canShare } = actions;
  const gutter = usePageGutter();
  const c = useDesign();
  const count = selected.length;
  const subject = JSON.stringify(selected);
  const disabled = !count || !!busy;
  const save = Platform.OS === 'web' ? 'Download' : 'Save';
  const remove = usePressTarget(subject, disabled ? undefined : () => run('delete'));
  const exportWorks = usePressTarget(subject, disabled ? undefined : () => run('save'));
  const share = usePressTarget(subject, canShare && !disabled && count === 1 ? () => run('share') : undefined);
  return (
    <View
      style={{
        borderTopWidth: StyleSheet.hairlineWidth,
        borderColor: c.line,
        paddingHorizontal: gutter - t.navigation.backOutset,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: t.layout.related,
        paddingTop: t.layout.related,
        paddingBottom: bottomInset + t.layout.related,
      }}
    >
      <Action
        testID="gallery-delete"
        kind="text"
        destructive
        icon={Trash2}
        label="Delete selected"
        disabled={disabled}
        {...remove}
      />
      <View style={{ minWidth: t.gallery.actionWidth, maxWidth: '62%', flexShrink: 1 }}>
        <Action
          testID="gallery-save"
          fill
          compact
          kind="secondary"
          icon={Download}
          disabled={disabled}
          loading={busy === 'save'}
          {...exportWorks}
        >
          {count ? save + ' ' + count : save}
        </Action>
      </View>
      {canShare ? (
        <Action
          testID="gallery-share"
          kind="text"
          icon={Share}
          label={count === 1 ? 'Share' : 'Select one item to share'}
          disabled={disabled || count !== 1}
          loading={busy === 'share'}
          {...share}
        />
      ) : (
        <View style={{ width: t.height.touch }} />
      )}
    </View>
  );
}
