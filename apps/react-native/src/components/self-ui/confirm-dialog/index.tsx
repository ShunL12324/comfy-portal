import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { confirmRow, sheetDismissible } from '@/components/ui/design-system/overlay-rules';
import { Notice } from '@/components/ui/design-system/notice';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ProgressLine, type MetaPart } from '@/components/ui/design-system/sheet-content';
import { View } from '@/components/ui/view';
import { designTokens as t } from '@/constants/design-tokens';
interface ConfirmDialogProps {
  isOpen: boolean;
  /** An irreversible or costly action: its button is the app's one red fill. */
  destructive?: boolean;
  loading?: boolean;
  /**
   * The action has run: the content reports the result (a ready line reading `confirmText`) and the row
   * is one primary, `cancelText`, that leaves.
   */
  completed?: boolean;
  /** Facts beside the result line, e.g. the provider and the instance id. */
  resultDetail?: MetaPart[];
  error?: string;
  onClose: () => void;
  /** After the sheet has gone, e.g. to dismiss a parent sheet without unmounting both in one event. */
  onDismiss?: () => void;
  /** Pass null when the selected item changed and only dismissal is safe. */
  onConfirm: (() => void) | null;
  title: string;
  subject?: string;
  description: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
}
/**
 * The Confirm overlay: a question about one action, presented as a sheet. It
 * is pushed onto the sheet stack, so confirming from inside another sheet keeps that sheet underneath
 * and returns to it on Cancel. It cannot be dismissed while the action runs.
 */
export function ConfirmDialog({
  isOpen,
  destructive = false,
  loading = false,
  completed = false,
  resultDetail,
  error,
  onClose,
  onDismiss,
  onConfirm,
  title,
  subject,
  description,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
}: ConfirmDialogProps) {
  const handleClose = () => {
    if (!loading) onClose();
  };
  const row = confirmRow({ destructive, completed });
  return (
    <Sheet
      open={isOpen}
      onClose={handleClose}
      onDismiss={onDismiss}
      title={title}
      stackBehavior="push"
      dismissible={sheetDismissible({ busy: loading })}
    >
      {row.result && <ProgressLine state="ready" label={confirmText} detail={resultDetail} />}
      {!!subject && <Copy size="section">{subject}</Copy>}
      <Copy muted style={{ ...t.studio.compact, lineHeight: t.leading.section }}>
        {description}
      </Copy>
      {!!error && <Notice inline title={error} />}
      <View style={{ paddingTop: t.layout.related }}>
        {row.result ? (
          <SheetActions>
            <Action fill kind="primary" onPress={handleClose}>
              {cancelText}
            </Action>
          </SheetActions>
        ) : (
          <SheetActions confirmation onCancel={handleClose} cancelLabel={cancelText} cancelDisabled={loading}>
            {onConfirm && (
              <Action
                testID="confirm-dialog-confirm"
                fill
                kind="primary"
                destructive={row.destructive}
                loading={loading}
                disabled={loading}
                onPress={onConfirm}
              >
                {confirmText}
              </Action>
            )}
          </SheetActions>
        )}
      </View>
    </Sheet>
  );
}
