import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { UploadSheet } from '@/features/comfy-node/components/node/common/upload-sheet';
import type { PortalIcon } from '@/constants/icons';
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  StateIcon: 'StateIcon',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('react-native-reanimated', () => ({ View: 'Fill' }));
jest.mock('@/features/workflow/utils/run-nodes', () => ({ displayedParameter: (_kind: string, name: string) => name }));

test('an unreadable image never falls through to an empty Uploading heading on the way out', () => {
  const cancel = jest.fn();
  const show = (name?: string) => {
    const transfer = name
      ? { file: { name, uri: 'file:///' + name }, transfer: { cancel }, phase: 'Converting' as const, progress: 0 }
      : null;
    return (
      <UploadSheet
        icon={'Icon' as unknown as PortalIcon}
        kind="image"
        state={{ transfer, progress: transfer ? 0 : null, cancel, progressStyle: {} as never }}
      />
    );
  };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(show('lost.heic'));
  });
  const sheet = () => tree.root.findByType('Sheet' as never);
  expect(sheet().props).toMatchObject({ open: true, title: 'Converting' });
  act(() => tree.update(show()));
  expect(sheet().props).toMatchObject({ open: false, title: 'Converting' });
  expect(tree.root.findByType('Action' as never).props.disabled).toBe(true);
  const done = sheet().props.onDismiss;
  act(() => tree.update(show('next.png')));
  act(() => done());
  expect(sheet().props.open).toBe(true);
  expect(tree.root.findByType('Image' as never).props.source.uri).toBe('file:///next.png');
  act(() => tree.update(show()));
  act(() => sheet().props.onDismiss());
  expect(tree.toJSON()).toBe(null);
  act(() => tree.unmount());
});
