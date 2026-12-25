import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GeneratedInputPicker } from '@/features/comfy-node/components/node/common/generated-input-picker';

const mockFile = { id: 'own', kind: 'image', path: 'file:///doc/media-v2/one.jpg' };
let mockAll = [mockFile];
const mockError = jest.fn();
jest.mock('@/components/common/selectors/bottom-sheet', () => ({ SearchableBottomSheet: 'Sheet' }));
jest.mock('@/features/gallery/components/media-tile', () => ({ MediaTile: 'Tile' }));
jest.mock('@/components/ui/design-system/primitives', () => ({ Copy: 'Copy' }));
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: Object.assign((read: any) => read({ assets: mockAll }), { getState: () => ({ assets: mockAll }) }),
}));
jest.mock('expo-file-system', () => ({
  Paths: { document: 'file:///doc' },
  Directory: class {
    uri: string;
    constructor(root: string, leaf: string) {
      this.uri = root + '/' + leaf;
    }
  },
  File: class {
    uri: string;
    constructor(path: string | { uri: string }, name?: string) {
      this.uri = typeof path === 'string' ? path : path.uri + '/' + name;
    }
    get exists() {
      return !this.uri.includes('absent');
    }
    get name() {
      return this.uri.split('/').pop();
    }
    type = 'image/jpeg';
  },
}));
jest.mock('@/utils/toast', () => ({ showToast: { error: (...args: unknown[]) => mockError(...args) } }));
function picker(item = mockFile) {
  mockAll = [item, { ...mockFile, id: 'film', kind: 'video' }];
  const pick = jest.fn(),
    close = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<GeneratedInputPicker media="image" visible onPick={pick} onClose={close} />);
  });
  const sheet = tree.root.findByProps({ title: 'Gallery' });
  expect(sheet.props.options).toEqual([{ label: 'image 1', value: 'own' }]);
  return {
    pick,
    close,
    tap: () =>
      act(() => {
        sheet.props.onSelect('own');
      }),
    end: () => act(() => tree.unmount()),
  };
}
test('only the chosen gallery item is passed to the uploader, once', () => {
  const { pick, close, tap, end } = picker();
  tap();
  tap();
  expect(pick.mock.calls).toEqual([[{ uri: mockFile.path, name: 'one.jpg', mimeType: 'image/jpeg' }]]);
  expect(close).toHaveBeenCalledTimes(1);
  end();
});
test.each([
  'replaced',
  'removed',
  'file:///doc/media-v2/absent.png',
  'file:///doc/secret.jpg',
  'https://wrong.invalid/file.jpg',
])('rejects a stale or non-gallery target (%s)', (path) => {
  mockError.mockClear();
  const { pick, close, tap, end } = picker(path.includes('/') ? { ...mockFile, path } : mockFile);
  if (path === 'removed') mockAll = [];
  if (path === 'replaced') mockAll = [{ ...mockFile }];
  tap();
  expect(pick).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(mockError).toHaveBeenCalledTimes(1);
  end();
});
