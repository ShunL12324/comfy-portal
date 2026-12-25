import { useLayoutEffect, useRef, useState } from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import { Action, Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t } from '@/constants/design-tokens';
import { Copy as CopyIcon, Download, Folder, Share, Workflow, ChevronRight, type PortalIcon } from '@/constants/icons';
import { showToast } from '@/utils/toast';
import { WorkHeader } from './work-print';
import { available, shareWorkFile, sendToInput, type ShareDestination } from '../../services/share-work';
import type { ViewerSource } from './use-media-viewer-actions';

interface ShareWorkProps {
  source: ViewerSource;
  onClose: () => void;
  onLeave: (next: () => void) => void;
}

/** One immutable selection for the life of this sheet, even if the pager
 * receives more results behind it. No success message for the OS share UI. */
export function ShareWork({ source, onClose, onLeave }: ShareWorkProps) {
  const c = useDesign();
  const { asset, serverName, workflowName } = source;
  const isImage = asset.kind === 'image';
  const [busy, setBusy] = useState<ShareDestination>();
  const [issue, setIssue] = useState<string>();
  const [open, setOpen] = useState(true);
  const next = useRef<(() => void) | undefined>(undefined);
  const result = useRef<string>('');
  const active = useRef(false);
  const working = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const cancel = () => {
    active.current = false;
    setOpen(false);
  };
  const deliver = async (kind: ShareDestination) => {
    if (!active.current || working.current) return;
    if (!available(asset)) return setIssue('File unavailable.');
    working.current = true;
    setIssue(undefined);
    if (kind === 'workflow') {
      next.current = () => void sendToInput(asset);
      setOpen(false);
      return;
    }
    setBusy(kind);
    try {
      const receipt = await shareWorkFile(asset, kind, () => active.current);
      if (!active.current || receipt === null) return;
      result.current = receipt;
      setOpen(false);
      active.current = false;
    } catch {
      if (active.current) setIssue('Couldn’t share this file. Try again.');
    } finally {
      if (active.current) {
        working.current = false;
        setBusy(undefined);
      }
    }
  };
  const choice = (kind: ShareDestination, icon: PortalIcon, label: string) => (
    <PressSurface
      accessibilityRole="button"
      testID={'work-share-' + kind}
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!busy, busy: busy === kind }}
      disabled={!!busy}
      style={{
        minHeight: t.height.field,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.field,
        borderBottomColor: c.line,
        borderBottomWidth: StyleSheet.hairlineWidth,
      }}
      onPress={() => void deliver(kind)}
    >
      <StateIcon icon={icon} />
      <Copy style={{ flex: 1 }}>{label}</Copy>
      {busy === kind ? (
        <Copy size="metadata" muted>
          Working…
        </Copy>
      ) : kind === 'workflow' ? (
        <StateIcon icon={ChevronRight} size={t.icon.small} />
      ) : null}
    </PressSurface>
  );
  return (
    <Sheet
      open={open}
      onClose={cancel}
      onDismiss={() => {
        const action = next.current;
        next.current = undefined;
        active.current = false;
        if (action) onLeave(action);
        else onClose();
        if (result.current) showToast.success(result.current);
        result.current = '';
      }}
      stackBehavior="push"
      title={isImage ? 'Share image' : 'Share video'}
    >
      <WorkHeader asset={asset} server={serverName} workflow={workflowName} />
      {issue && (
        <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
          {issue}
        </Copy>
      )}
      <View>
        {isImage && Platform.OS !== 'web' && choice('copy', CopyIcon, 'Copy image')}
        {Platform.OS === 'web' ? choice('download', Download, 'Download') : choice('files', Folder, 'Save to Files')}
        {isImage && choice('workflow', Workflow, 'Use in workflow')}
        {choice('system', Share, 'Share…')}
      </View>
      <Action kind="text" label="Cancel" onPress={cancel} fill>
        Cancel
      </Action>
    </Sheet>
  );
}
