import { Download, Share, Trash2 } from '@/constants/icons';
import { Platform } from 'react-native';
import type { MediaSelection } from '../hooks/use-media-selection';
import type { MediaSelectionActions } from '../hooks/use-media-selection-actions';
import { getBatchActions, selectionMenuLabel, selectionTitle } from '../utils/media-selection';
import { ViewerOverflowMenu } from './media-viewer/viewer-overflow-menu';
import type { WorkOption } from './media-viewer/work-actions';

/** Keep the same targets in the bottom row and the actions sheet. A
 * dismissal that finishes after a change of selection cannot act on it. */
export function MediaSelectionMenu({
  selection,
  actions,
}: {
  selection: MediaSelection;
  actions: MediaSelectionActions;
}) {
  const count = selection.selected.length;
  const subject = JSON.stringify(selection.selected);
  const entries = getBatchActions({ count, canShare: actions.canShare })
    .filter((entry) => entry.enabled)
    .map(({ action: key }): WorkOption => {
      if (key === 'save') return { key, label: Platform.OS === 'web' ? 'Download' : 'Save to Photos', icon: Download };
      if (key === 'share') return { key, label: 'Share', icon: Share };
      return { key, label: count === 1 ? 'Delete 1 item' : `Delete ${count} items`, destructive: true, icon: Trash2 };
    });
  return (
    <ViewerOverflowMenu
      key={subject}
      subject={subject}
      testID="selection-menu"
      label={selectionMenuLabel(count)}
      title={selectionTitle(count)}
      entries={entries}
      disabled={!count || actions.busy !== null}
      onSelect={(key) => {
        if (actions.busy !== null || !entries.some((entry) => entry.key === key)) return;
        if (key === 'save' || key === 'share' || key === 'delete') actions.run(key);
      }}
    />
  );
}
