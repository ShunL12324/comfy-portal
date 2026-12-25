import {
  SheetBackground,
  SheetHandle,
  useDiscardGuard,
  useSheetBackdrop,
  useSheetBackHandler,
  useSheetFrame,
  useSheetLayer,
} from '@/components/ui/design-system/overlays';
import { SheetSurfaceProvider } from '@/components/ui/design-system/primitives';
import { BottomSheetModal, BottomSheetModalProps } from '@gorhom/bottom-sheet';
import { forwardRef, useCallback, useLayoutEffect, useImperativeHandle, useRef, useState } from 'react';
import { ReduceMotion } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ControlDensityProvider } from '@/components/ui/design-system/control-density';

type ThemedBottomSheetModalProps = BottomSheetModalProps & {
  /**
   * Unsaved edits: drag is off, and backdrop and Android back ask "Discard
   * changes?" first. Call `ref.dismiss()` for an explicit Cancel; it never asks.
   */
  dirty?: boolean;
};

/**
 * A ref-driven modal sheet with the same appearance, scrim, stacking, width and Android back handling
 * as `Sheet`, for sheets that need Gorhom's own props (a ref API, snap points, a list body). Content,
 * its header (`SheetHeader`) and its actions, last in the content, are the caller's; a pinned
 * `footerComponent` only on the allowlist.
 *
 * Nothing mounts until `ref.present()`, and it unmounts again once dismissed: a page with a picker on every
 * row keeps no closed modals.
 */
export const ThemedBottomSheetModal = forwardRef<BottomSheetModal, ThemedBottomSheetModalProps>((props, ref) => {
  // Each present owns its dismissal. Commit the new callback before asking the same native
  // sheet to reverse course, even if it is already mounted and closing.
  const [request, setRequest] = useState<{ data?: unknown } | null>(null);
  const active = useRef<typeof request>(null);
  const inner = useRef<BottomSheetModal>(null);
  useImperativeHandle(
    ref,
    () =>
      ({
        present: (data?: unknown) => {
          const next = { data };
          active.current = next;
          setRequest(next);
        },
        dismiss: (config) => inner.current?.dismiss(config),
        close: (config) => inner.current?.close(config),
        forceClose: (config) => inner.current?.forceClose(config),
        expand: (config) => inner.current?.expand(config),
        collapse: (config) => inner.current?.collapse(config),
        snapToIndex: (index, config) => inner.current?.snapToIndex(index, config),
        snapToPosition: (position, config) => inner.current?.snapToPosition(position, config),
      }) as BottomSheetModal,
    [],
  );
  useLayoutEffect(() => {
    if (request && active.current === request) inner.current?.present(request.data as never);
  }, [request]);
  const finishDismissal = useCallback(() => {
    if (!request || active.current !== request) return false;
    active.current = null;
    setRequest(null);
    return true;
  }, [request]);
  return request ? <ThemedBottomSheetModalHost ref={inner} {...props} finishDismissal={finishDismissal} /> : null;
});

ThemedBottomSheetModal.displayName = 'ThemedBottomSheetModal';

const ThemedBottomSheetModalHost = forwardRef<
  BottomSheetModal,
  ThemedBottomSheetModalProps & { finishDismissal: () => boolean }
>(({ dirty = false, finishDismissal, ...props }, ref) => {
  const frame = useSheetFrame();
  // An interactive keyboard can lift a tall picker all the way to its container's top.
  const insets = useSafeAreaInsets();
  const reduced = useMotionReduced();
  const inner = useRef<BottomSheetModal>(null);
  useImperativeHandle(ref, () => inner.current as BottomSheetModal);
  const [open, setOpen] = useState(false);
  const layer = useSheetLayer(props);
  const dismissible = props.enablePanDownToClose !== false;
  const close = useCallback(() => inner.current?.dismiss(), []);
  const guard = useDiscardGuard(dirty, close);
  const backdrop = useSheetBackdrop(dismissible, dirty ? guard.request : undefined);
  useSheetBackHandler(layer.id, open && dismissible && !guard.asking, guard.request);
  const { onChange, onDismiss, onAnimate, children } = props;

  return (
    <ControlDensityProvider value="default">
      <BottomSheetModal
        ref={inner}
        accessible={false}
        backdropComponent={backdrop}
        backgroundComponent={SheetBackground}
        handleComponent={SheetHandle}
        containerComponent={layer.containerComponent}
        {...props}
        animatedIndex={layer.animatedIndex}
        animatedPosition={layer.animatedPosition}
        topInset={props.topInset ?? insets.top}
        overrideReduceMotion={props.overrideReduceMotion ?? (reduced ? ReduceMotion.Always : ReduceMotion.Never)}
        enablePanDownToClose={dismissible && !dirty}
        onChange={(index, position, type) => {
          if (index >= 0) {
            setOpen(true);
            layer.enter();
          }
          onChange?.(index, position, type);
        }}
        onAnimate={(fromIndex, toIndex, fromPosition, toPosition) => {
          layer.onAnimate(fromIndex, toIndex);
          onAnimate?.(fromIndex, toIndex, fromPosition, toPosition);
        }}
        onDismiss={() => {
          if (!finishDismissal()) return;
          setOpen(false);
          layer.leave();
          onDismiss?.();
        }}
        // Sheet content is portalled; the surface context goes inside, where its actions render.
        // eslint-disable-next-line react/no-children-prop
        children={
          typeof children === 'function' ? children : <SheetSurfaceProvider value>{children}</SheetSurfaceProvider>
        }
        style={StyleSheet.flatten([frame, props.style])}
      />
      {dirty || guard.asking ? guard.confirm : null}
    </ControlDensityProvider>
  );
});

ThemedBottomSheetModalHost.displayName = 'ThemedBottomSheetModalHost';
