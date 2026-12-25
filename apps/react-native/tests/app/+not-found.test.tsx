import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ScrollView, StyleSheet } from 'react-native';
import NotFoundScreen from '@/app/+not-found';
import { designTokens as t } from '@/constants/design-tokens';

const mockDismissTo = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ dismissTo: mockDismissTo }) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('@/features/workflow/components/studio-mark', () => ({ StudioMark: 'Logo' }));
jest.mock('@/constants/icons', () => ({ Unlink: 'Unlink' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  StateIcon: 'StateIcon',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));

it('keeps a broken link centered inside both safe edges with a scrollable way home', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<NotFoundScreen />);
  });
  const scroll = tree.root.findByType(ScrollView);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    flexGrow: 1,
    justifyContent: 'center',
    paddingTop: 59 + t.layout.section,
    paddingBottom: 34 + t.layout.section,
  });
  expect(scroll.findByProps({ accessibilityRole: 'header' }).props.children).toBe('Page unavailable');
  expect(JSON.stringify(tree.toJSON())).toContain('This link is no longer available.');
  const action = scroll.findByProps({ testID: 'open-workspace' });
  expect(action.props.children).toBe('Open workspace');
  act(() => action.props.onPress());
  expect(mockDismissTo).toHaveBeenCalledTimes(1);
  expect(mockDismissTo).toHaveBeenCalledWith('/');
  act(() => tree.unmount());
});
