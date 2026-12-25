import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Copy } from '@/components/ui/design-system/primitives';
import { Sheet } from '@/components/ui/design-system/overlays';
import { MenuAction } from '@/components/ui/design-system/popover-menu';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { ChatInput, type ChatInputHandle } from '@/features/ai-assistant/components/agent-chat/chat-input';
import { GalleryPickerSheet } from '@/features/ai-assistant/components/agent-chat/gallery-picker-sheet';
import { MAX_ATTACHMENTS } from '@/features/ai-assistant/attachments';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ AdaptiveTextInput: 'Input' }));
jest.mock('@/components/ui/design-system/glass', () => ({ GlassSurface: 'GlassSurface' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/popover-menu', () => ({
  AnchoredMenu: 'Menu',
  MenuAction: 'MenuAction',
  MenuSeparator: 'Separator',
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/constants/icons', () => ({ AlertCircle: 'AlertCircle', Plus: 'Plus', ArrowUp: 'ArrowUp', X: 'X' }));
jest.mock('@/features/ai-assistant/stores/chat-inbox-store', () => ({
  useChatInboxStore: () => [],
  selectPending: jest.fn(),
}));
jest.mock('@/features/gallery/stores/media-store', () => ({ useMediaStore: () => 6 }));
jest.mock('@/features/ai-assistant/components/agent-chat/gallery-picker-sheet', () => ({
  GalleryPickerSheet: 'Picker',
}));
jest.mock('@/features/ai-assistant/attachments', () => ({
  MAX_ATTACHMENTS: 6,
  fromGallery: async (files: unknown[]) => files,
  isImage: () => true,
}));
jest.mock('@/utils/toast', () => ({}));

test('the tray keeps one remove control per photo and only the add button speaks the total, including at capacity', async () => {
  const files = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => ({
    id: String(i),
    name: `Photo ${i}.jpg`,
    uri: `file:///${i}.jpg`,
    mediaType: 'image/jpeg',
  }));
  const showIdeas = jest.fn();
  const send = jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ChatInput attachments onShowIdeas={showIdeas} onSend={send} />);
  });
  try {
    const picker = () => tree.root.findByType(GalleryPickerSheet).props;
    const open = () => {
      act(() => add().props.onPress());
      return tree.root.findByType(Sheet).props;
    };
    const choose = (label: string) =>
      act(() =>
        tree.root
          .findAllByType(MenuAction)
          .find((item) => item.props.label === label)!
          .props.onPress(),
      );
    const finish = () => act(() => tree.root.findByType(Sheet).props.onDismiss());
    const remove = () =>
      tree.root.findAll(
        ({ props }) => props.accessibilityRole === 'button' && props.accessibilityLabel?.startsWith('Remove '),
        { deep: false },
      );
    const add = () =>
      tree.root.findAllByType(PressSurface).find((button) => button.props.accessibilityLabel.startsWith('Add photos'))!;
    const submit = () => tree.root.findByProps({ accessibilityLabel: 'Send message' }).props.onPress();
    expect(add().props.accessibilityLabel).toBe('Add photos or files');
    expect(open()).toMatchObject({ title: 'Attach', open: true });
    choose('Try a request');
    expect(showIdeas).not.toHaveBeenCalled();
    finish();
    expect(showIdeas).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    open();
    choose('From Gallery');
    expect(picker().open).toBe(false);
    finish();
    expect(picker().open).toBe(true);
    await act(async () => {
      picker().onPick([files[0]]);
      picker().onClose();
    });
    expect(add().props.accessibilityLabel).toBe('Add photos or files, 1 attached');
    expect(add().findAllByType(Copy)).toHaveLength(0);
    expect(remove().map((button) => button.props.accessibilityLabel)).toEqual(['Remove Photo 0.jpg']);
    expect(picker().limit).toBe(MAX_ATTACHMENTS - 1);
    open();
    choose('From Gallery');
    expect(picker().open).toBe(false);
    finish();
    await act(async () => {
      picker().onPick(files.slice(1));
      picker().onClose();
    });
    expect(remove()).toHaveLength(MAX_ATTACHMENTS);
    expect(picker().limit).toBe(0);
    expect(add().props).toMatchObject({ accessibilityLabel: 'Add photos or files, 6 attached', disabled: true });
    expect(add().findAllByType(Copy)).toHaveLength(0);
    act(() => remove()[0].props.onPress());
    expect(add().props.accessibilityLabel).toBe('Add photos or files, 5 attached');
    await act(submit);
    expect(send).toHaveBeenCalledWith('', files.slice(1));
    expect(add().props.accessibilityLabel).toBe('Add photos or files, 5 attached');
    await act(async () => {
      tree.root.findByProps({ label: 'Retry attachments' }).props.onPress();
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(tree.root.findAllByProps({ label: 'Retry attachments' })).toHaveLength(0);
    expect(remove()).toHaveLength(0);
    expect(add().props.accessibilityLabel).toBe('Add photos or files');
  } finally {
    act(() => tree.unmount());
  }
});

test('an old Attach action cannot repopulate a cleared draft, and stopping a turn invalidates deferred sending options', () => {
  const ref = createRef<ChatInputHandle>();
  const queue = jest.fn();
  const props = { onSend: jest.fn(), onQueue: queue, onShowIdeas: jest.fn(), inboxKey: 'x', attachments: true };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<ChatInput ref={ref} {...props} />);
  });
  const sheet = () => tree.root.findByType(Sheet).props;
  const item = (label: string) => tree.root.findAllByType(MenuAction).find((x) => x.props.label === label)!;
  act(() => tree.root.findByProps({ accessibilityLabel: 'Add photos or files' }).props.onPress());
  act(() => item('From Gallery').props.onPress());
  const stale = sheet().onDismiss;
  act(() => ref.current!.discardAttachments());
  act(() => stale());
  expect(tree.root.findByType(GalleryPickerSheet).props.open).toBe(false);
  act(() => tree.update(<ChatInput ref={ref} {...props} isBusy />));
  const input = () => tree.root.findByProps({ testID: 'agent-message-input' }).props;
  act(() => input().onChangeText('Hold this note'));
  act(() => tree.root.findByProps({ label: 'Sending options' }).props.onPress());
  act(() => item('Send after this turn').props.onPress());
  act(() => tree.update(<ChatInput ref={ref} {...props} />));
  act(() => sheet().onDismiss());
  expect(queue).not.toHaveBeenCalled();
  expect(input().value).toBe('Hold this note');
  act(() => tree.unmount());
});
