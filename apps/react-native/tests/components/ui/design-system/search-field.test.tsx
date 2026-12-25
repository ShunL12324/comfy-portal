/**
 * Every search field is one component that behaves like iOS's search bar: the clear (ⓧ) while there is text,
 * Cancel on iOS while the search is active (always for a search that is a mode), Cancel clears and puts the
 * keyboard away, and one no-match line everywhere.
 */
import { createElement } from 'react';
import { Keyboard } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { noMatchLine, searchChrome } from '@/components/ui/design-system/search-field-state';

jest.mock('@/components/ui/input', () => {
  const { createElement: h } = jest.requireActual('react');
  const host = (name: string) => (props: any) => h(name, props, props.children);
  return { Input: host('Input'), InputSlot: host('InputSlot'), InputField: host('InputField') };
});
jest.mock('@/components/ui/view', () => {
  const { createElement: h } = jest.requireActual('react');
  return { View: (props: any) => h('View', props, props.children) };
});
jest.mock('@/components/ui/design-system/primitives', () => {
  const { createElement: h } = jest.requireActual('react');
  return {
    Action: (props: any) => h('Action', props, props.children),
    useDesign: () => ({}),
  };
});
jest.mock('@/components/self-ui/empty-state', () => {
  const { createElement: h } = jest.requireActual('react');
  return { EmptyState: ({ action, children }: any) => h('EmptyState', null, action, children) };
});
jest.mock('@/constants/icons', () => ({ Search: () => null, CircleX: () => null }));
let mockReduced = false;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('react-native-reanimated', () => {
  const { createElement: h } = jest.requireActual('react');
  const builder: any = {
    duration: () => builder,
    easing: () => builder,
    reduceMotion: (motion: string) => ({ motion }),
  };
  return {
    __esModule: true,
    default: { View: (props: any) => h('AnimatedView', props, props.children) },
    Easing: { bezier: () => (x: number) => x },
    FadeInRight: builder,
    FadeOutRight: builder,
    LinearTransition: builder,
    ReduceMotion: { Never: 'never' },
    useReducedMotion: () => false,
  };
});

describe('search chrome', () => {
  const base = { value: '', focused: false, cancel: 'auto' as const, platform: 'ios' };

  it('shows the clear button only while there is text', () => {
    expect(searchChrome(base).showClear).toBe(false);
    expect(searchChrome({ ...base, value: 'flux' }).showClear).toBe(true);
    expect(searchChrome({ ...base, value: 'flux', disabled: true }).showClear).toBe(false);
  });

  it('shows Cancel on iOS while the search is active: focused, or holding text after the keyboard went', () => {
    expect(searchChrome(base).showCancel).toBe(false);
    expect(searchChrome({ ...base, focused: true }).showCancel).toBe(true);
    expect(searchChrome({ ...base, value: 'flux' }).showCancel).toBe(true);
  });

  it('keeps Material behaviour on Android and web: no Cancel', () => {
    for (const platform of ['android', 'web']) {
      expect(searchChrome({ ...base, platform, focused: true, value: 'flux' }).showCancel).toBe(false);
    }
  });

  it('always shows Cancel for a search that is a mode, on every platform', () => {
    for (const platform of ['ios', 'android', 'web']) {
      expect(searchChrome({ ...base, platform, cancel: 'always' }).showCancel).toBe(true);
    }
  });

  it('never shows Cancel when asked not to, or while disabled', () => {
    expect(searchChrome({ ...base, cancel: 'never', focused: true }).showCancel).toBe(false);
    expect(searchChrome({ ...base, cancel: 'always', disabled: true }).showCancel).toBe(false);
  });
});

describe('no-match line', () => {
  it('names the trimmed query', () => {
    expect(noMatchLine('servers', '  h100 ')).toBe('No servers match “h100”');
  });

  it('falls back to the filter wording without a query', () => {
    expect(noMatchLine('workflows', '   ')).toBe('No matching workflows');
  });
});

function mount(element: React.ReactElement) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  return renderer;
}

const field = (renderer: ReactTestRenderer) => renderer.root.findByType('InputField' as any);
const clearButton = (renderer: ReactTestRenderer) =>
  renderer.root.findAll((node) => node.props.accessibilityLabel === 'Clear search' && typeof node.type === 'string');
const cancelButtons = (renderer: ReactTestRenderer) =>
  renderer.root.findAll(
    (node: ReactTestInstance) => node.props.label === 'Cancel search' && typeof node.type === 'string',
  );

describe('SearchField', () => {
  it('resumes Cancel and field layout after a reduced launch without replacing the input', () => {
    const render = () => createElement(SearchField, { label: 'Search samplers', value: 'eul', onChange: jest.fn() });
    mockReduced = true;
    const renderer = mount(render());
    const original = field(renderer);
    for (const reduced of [true, false, true]) {
      mockReduced = reduced;
      act(() => renderer.update(render()));
      const [control, cancel] = renderer.root.findAllByType('AnimatedView' as never);
      const expected = reduced ? undefined : { motion: 'never' };
      expect(control.props.layout).toEqual(expected);
      expect(cancel.props.entering).toEqual(expected);
      expect(cancel.props.exiting).toEqual(expected);
      expect(field(renderer)).toBe(original);
    }
    act(() => renderer.unmount());
    mockReduced = false;
  });

  it('is a search input with the iOS keyboard settings and its label as the placeholder', () => {
    const renderer = mount(createElement(SearchField, { label: 'Search servers', value: '', onChange: () => {} }));
    const props = field(renderer).props;
    expect(props).toMatchObject({
      accessibilityRole: 'search',
      accessibilityLabel: 'Search servers',
      placeholder: 'Search servers',
      returnKeyType: 'search',
      enablesReturnKeyAutomatically: true,
      autoCorrect: false,
      autoCapitalize: 'none',
      clearButtonMode: 'never',
    });
    expect(clearButton(renderer)).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it('clears from its own labelled button while there is text', () => {
    const onChange = jest.fn();
    const renderer = mount(createElement(SearchField, { label: 'Search servers', value: 'flux', onChange }));
    const [button] = clearButton(renderer);
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityElementsHidden).toBe(false);
    act(() => button.props.onPress());
    expect(onChange).toHaveBeenCalledWith('');
    act(() => renderer.unmount());
  });

  it('brings Cancel in on focus; Cancel clears, puts the keyboard away and ends the search', () => {
    const onChange = jest.fn();
    const onCancel = jest.fn();
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const renderer = mount(createElement(SearchField, { label: 'Search nodes', value: '', onChange, onCancel }));
    // Hidden, Cancel is not drawn at all, so it is out of the focus order.
    expect(cancelButtons(renderer)).toHaveLength(0);
    act(() => field(renderer).props.onFocus());
    const [cancel] = cancelButtons(renderer);
    expect(cancel).toBeDefined();
    act(() => cancel.props.onPress());
    expect(onChange).toHaveBeenCalledWith('');
    expect(dismiss).toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
    dismiss.mockRestore();
    act(() => renderer.unmount());
  });

  it('draws no Cancel at all when it is never wanted', () => {
    const renderer = mount(
      createElement(SearchField, { label: 'Search nodes', value: 'x', onChange: () => {}, cancel: 'never' }),
    );
    act(() => field(renderer).props.onFocus());
    expect(cancelButtons(renderer)).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it('shows Cancel from the start for a search that is a mode', () => {
    const renderer = mount(
      createElement(SearchField, { label: 'Search conversations', value: '', onChange: () => {}, cancel: 'always' }),
    );
    expect(cancelButtons(renderer)).toHaveLength(1);
    act(() => renderer.unmount());
  });
});

test('no match is one line naming the query and Clear search', () => {
  const onClear = jest.fn();
  const renderer = mount(createElement(SearchNoMatch, { things: 'nodes', query: 'vae', onClear }));
  const json = JSON.stringify(renderer.toJSON());
  expect(json).toContain('No nodes match “vae”');
  expect(json).toContain('Clear search');
  act(() => renderer.root.findByType('Action' as any).props.onPress());
  expect(onClear).toHaveBeenCalled();
  act(() => renderer.unmount());
});
