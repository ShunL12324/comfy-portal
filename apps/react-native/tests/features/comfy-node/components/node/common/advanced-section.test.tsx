import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import AdvancedSection from '@/features/comfy-node/components/node/common/advanced-section';
import { useAdvancedSectionStore } from '@/features/comfy-node/stores/advanced-section-store';
import { advance, disclosure } from '../../../../../support/disclosure-motion';

jest.mock('react-native-reanimated', () => jest.requireActual('../../../../../support/disclosure-motion'));
jest.mock('@/constants/icons', () => ({ ChevronRight: 'Chevron', ChevronDown: 'ChevronDown' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/primitives', () => ({ Copy: 'Copy', Row: 'Row', useDesign: () => ({}) }));
jest.mock('@/features/comfy-node/components/node/common/schema-field-list', () => 'Fields');

test.each([false, true])('Advanced measures independently after close and reopening (restored open %s)', (restored) => {
  useAdvancedSectionStore.setState({ open: restored ? { 'w/1': true } : {} });
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(
      <AdvancedSection
        node={{ id: '1', class_type: 'Example', inputs: { size: 10 }, _meta: undefined }}
        serverId="s"
        workflowId="w"
        schema={null}
        fields={[{ inputKey: 'size', title: 'Size', fallback: { kind: 'int', default: 10 } }]}
      />,
    );
  });
  const toggle = () =>
    act(() => {
      ui.root.findByType('Press' as any).props.onPress();
    });
  try {
    if (!restored) toggle();
    const section = disclosure(ui.root.findByType(Collapsible));
    if (restored) expect(section.height()).toBeUndefined();
    section.layout(120);
    advance(1);
    expect(section.height()).toBe(120);
    toggle();
    advance(1);
    expect(section.height()).toBe(0);
    expect(section.body().position).toBe('absolute');
    section.layout(156);
    expect(section.height()).toBe(0);
    toggle();
    advance(1);
    expect(section.height()).toBe(156);
    expect(ui.root.findByType('Fields' as any).props.fields[0].inputKey).toBe('size');
  } finally {
    act(() => ui.unmount());
  }
});
