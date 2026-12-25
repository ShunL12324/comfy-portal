import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Check, Copy as CopyIcon } from '@/constants/icons';
import { CodeBlock, Property, PropertyList, ItemRow } from '@/components/ui/design-system/sheet-content';
import { Action } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { showToast } from '@/utils/toast';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/constants/icons', () => ({
  Check: () => null,
  Copy: () => null,
  ArrowUpRight: () => null,
  ExternalLink: () => null,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Copy: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: ({ children }: any) => children }));
jest.mock('@/components/ui/rotating-spinner', () => ({}));
jest.mock('moti', () => ({}));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));

let tree: ReactTestRenderer;
const url = 'https://example.com/demo';
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each(['copy', 'open'] as const)(
  'confirms a property copy at its own glyph and restarts its 1.5s timeout (%s row)',
  async (kind) => {
    jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
    act(() => {
      tree = create(<Property label="Link" value="Demo" action={{ kind, value: url, label: 'Download link' }} />);
    });
    const target = tree.root.findByType(PressSurface).props;
    const copy = kind === 'copy' ? target.onPress : target.onLongPress;
    await act(async () => copy());
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(url);
    expect(tree.root.findAllByType(Check)).toHaveLength(1);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith('Copied', { queue: true });
    act(() => jest.advanceTimersByTime(1000));
    await act(async () => copy());
    act(() => jest.advanceTimersByTime(1499));
    expect(tree.root.findAllByType(Check)).toHaveLength(1);
    act(() => jest.advanceTimersByTime(1));
    expect(tree.root.findAllByType(Check)).toHaveLength(0);
    expect(showToast.success).not.toHaveBeenCalled();
  },
);

it('keeps a failed clipboard write retryable and gives a Check only after the log is copied', async () => {
  jest
    .mocked(Clipboard.setStringAsync)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(true);
  act(() => {
    tree = create(<CodeBlock title="Log" text="log line" />);
  });
  const press = () => tree.root.findByType(Action).props.onPress();
  for (let attempt = 0; attempt < 2; attempt++) {
    await act(async () => press());
    expect(tree.root.findByType(Action).props.icon).toBe(CopyIcon);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).toHaveBeenCalledWith('Could not copy', {
      queue: true,
    });
  }
  await act(async () => press());
  expect(tree.root.findByType(Action).props.icon).toBe(Check);
  expect(showToast.error).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
});

it('puts each visible source label below a selectable value and separates opening, copying and long press', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  act(() => {
    tree = create(
      <PropertyList layout="details">
        <Property label="Model page" value={url} action={{ kind: 'open', label: 'Open model page', value: url }} />
        <Property
          label="Download"
          value={url + '/file'}
          action={{ kind: 'copy', label: 'Copy download link', value: url + '/file' }}
        />
      </PropertyList>,
    );
  });
  expect(tree.root.findAllByProps({ selectable: true }).map((x) => x.props.children)).toEqual([url, url + '/file']);
  const [link, copy] = tree.root.findAllByType(PressSurface);
  expect(link.props).toMatchObject({ accessibilityRole: 'link', accessibilityLabel: 'Open model page' });
  expect(copy.props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: 'Copy download link' });
  expect(tree.root.findAllByType(ItemRow).map((x) => x.props.title)).toEqual(['Open model page', 'Copy download link']);
  await act(async () => {
    await link.props.onPress();
  });
  expect(open).toHaveBeenCalledWith(url);
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  await act(async () => {
    await copy.props.onPress();
  });
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(url + '/file');
  expect(copy.findAllByType(Check)).toHaveLength(1);
  expect(link.findAllByType(Check)).toHaveLength(0);
  await act(async () => {
    await link.props.onLongPress();
  });
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(url);
  expect(open).toHaveBeenCalledTimes(1);
});
