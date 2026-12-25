import { useNodeForm, usePendingNode } from '@/features/comfy-node/components/node/common/node-form';
import KSampler from '@/features/comfy-node/components/node/types/base/k-sampler';
import SeedControl from '@/features/comfy-node/components/node/common/seed-control';
import { useNodeDisplayModel } from '@/features/comfy-node/components/node-display/node-display-provider';

// Use the Run inputs themselves. The host exposes their text events without automatically
// producing a native blur on keyboard dismissal or when a keyed editor disappears.
jest.mock('@/features/comfy-node/components/node/common/node-disclosure', () => ({ AdvancedInputs: 'Advanced' }));
jest.mock('@/components/ui/input', () => ({ Input: 'Input', InputField: 'InputField' }));
jest.mock('@/components/ui/view', () => ({ View: 'FieldView' }));
jest.mock('@/components/ui/design-system/control-density', () => ({ useCompactControls: () => false }));
jest.mock('@/components/ui/design-system/field-chrome', () => ({
  FieldWell: 'FieldWell',
  FieldDivider: 'FieldDivider',
  FIELD_EDGE: 1,
  fieldEdge: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-feedback', () => ({ usePressFeedback: () => ({}) }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/native-controls', () => ({ NativeSegments: 'Mode' }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ SheetAwareTextInput: 'Readout' }));
jest.mock('@react-native-community/slider', () => 'Track');
jest.mock('@/components/common/selectors/model', () => ({ ModelSelector: 'Model' }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: 'Option' }));
jest.mock('@/components/common/selectors/sampler', () => ({ SamplerSelector: 'Sampler' }));
jest.mock('@/components/common/selectors/scheduler', () => ({ SchedulerSelector: 'Scheduler' }));
jest.mock('@/features/comfy-node/components/node/common/base-node', () => 'Base');
jest.mock(
  '@/features/comfy-node/components/node/common/sub-item',
  () => (props: any) =>
    jest.requireActual('react').createElement('SubItem', props, props.rightComponent, props.children),
);
jest.mock('@/features/comfy-node/components/node/common/color-field', () => 'Color');
jest.mock('@/features/comfy-node/components/node/common/prompt-field', () => 'Prompt');
jest.mock('@/services/node-schema', () => ({ resolveInputSpec: () => undefined }));
jest.mock('@/hooks/use-node-schema', () => ({ useNodeSchema: () => null }));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/features/workflow/utils/random-seed', () => ({ generateRandomSeed: () => 654 }));

export function NumericEditor({ id }: { id: string }) {
  const { workflow, workflowId, serverId } = useNodeDisplayModel();
  const node = usePendingNode(useNodeForm())?.node ?? workflow[id];
  if (node.class_type === 'KSampler') return <KSampler node={node} workflowId={workflowId} serverId={serverId} />;
  return <SeedControl node={node} workflowId={workflowId} inputKey="noise_seed" title="Noise seed" max={4095} />;
}
