import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WorkflowAction, type WorkflowActions } from '@/features/ai-assistant/components/agent-chat/workflow-action';
import { WorkflowReview, matchRunConnection } from '@/features/ai-assistant/tools/workflow-review';
import { Action } from '@/components/ui/design-system/primitives';
import { showToast } from '@/utils/toast';

const mockWrite = jest.fn<boolean, unknown[]>(() => true);
const mockServer = {
  name: 'Studio',
  id: 's',
  host: 'example.invalid',
  port: 8188,
  tokenSlot: 'slot-a',
  useSSL: 'Never',
} as const;
const change = { nodeId: '8:2', title: 'Sampler', inputKey: 'steps', classType: 'KSampler', before: 24, after: 40 };
const mockGraph = { '8:2': { id: '8:2', class_type: 'KSampler', inputs: { steps: 40 } } };
let mockAvailable = true;
jest.mock('@/features/server/stores/server-store', () => ({ useServersStore: () => mockServer }));
jest.mock('@/features/ai-assistant/tools/workflow-target', () => {
  const read = () => (mockAvailable ? { name: 'Cabin', data: mockGraph } : undefined);
  return { useWorkflowTarget: read, currentWorkflow: read, writeWorkflow: (...a: unknown[]) => mockWrite(...a) };
});
jest.mock('@/features/ai-assistant/components/agent-chat/assistant-receipt', () => ({ AssistantReceipt: 'Receipt' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirmation' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  ActionRow: 'ActionRow',
  Copy: 'Text',
  Row: 'Row',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ContentGroup: 'Group', ItemRow: 'ItemRow' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/components/ui/design-system/collapsible', () => ({
  Collapsible: 'Collapsible',
  DisclosureChevron: 'Chevron',
}));
jest.mock('@/constants/icons', () => ({ Undo2: 'Undo' }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

let tree: ReactTestRenderer;
let actions: WorkflowActions;
function button(label: string) {
  return tree.root.findAllByType(Action).find((item) => item.props.children === label)!.props;
}
function mount() {
  act(() => {
    tree = create(<WorkflowAction callId="edit" actions={actions} />);
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockAvailable = true;
  actions = {
    review: new WorkflowReview(),
    serverId: 's',
    workflowId: 'w',
    reuseAssetId: 'photo',
    onOpenNode: jest.fn(),
  };
});
afterEach(() => act(() => tree?.unmount()));
test('a draft is named before approval, and the applied card opens the actual node or undoes the exact field', async () => {
  const pending = actions.review.request('edit', {
    kind: 'edit',
    changes: [change],
    matches: matchRunConnection(mockServer),
    matchesWorkflow: () => true,
  });
  mount();
  expect(button('Apply to draft').disabled).toBe(false);
  expect(mockWrite).not.toHaveBeenCalled();
  act(() => button('Apply to draft').onPress());
  expect(await pending).toBe('accept');
  act(() => actions.review.history.push({ callId: 'edit', changes: [change], stillCurrent: () => true }));
  const open = button('Open draft').onPress;
  act(() => open());
  expect(actions.onOpenNode).toHaveBeenCalledWith('8:2');
  act(() => button('Undo').onPress());
  expect(mockWrite).toHaveBeenCalledWith(actions, [{ nodeId: '8:2', inputKey: 'steps', value: 24 }], mockGraph);
  act(() => open());
  expect(actions.onOpenNode).toHaveBeenCalledTimes(1);
});
test.each(['deleted', 'retargeted'])('a stale open action never opens a %s draft', (reason) => {
  let valid = true;
  actions.review.history.push({ callId: 'edit', changes: [change], stillCurrent: () => valid });
  mount();
  const open = button('Open draft').onPress;
  if (reason === 'deleted') mockAvailable = false;
  else valid = false;
  act(() => open());
  expect(actions.onOpenNode).not.toHaveBeenCalled();
  expect(showToast.info).toHaveBeenCalledTimes(1);
  expect(mockWrite).not.toHaveBeenCalled();
});
test('library edits keep their original label and never show a draft action', async () => {
  actions.reuseAssetId = undefined;
  const pending = actions.review.request('edit', {
    kind: 'edit',
    changes: [change],
    matches: matchRunConnection(mockServer),
    matchesWorkflow: () => true,
  });
  mount();
  act(() => button('Apply').onPress());
  expect(await pending).toBe('accept');
  act(() => actions.review.history.push({ callId: 'edit', changes: [change], stillCurrent: () => true }));
  expect(tree.root.findAllByType(Action).map((item) => item.props.children)).toEqual(['Undo']);
});

test('Generate needs a second deliberate confirmation. Cancelling the sheet keeps the proposal in place', async () => {
  const proposal = { kind: 'run' as const, matches: matchRunConnection(mockServer), matchesWorkflow: () => true };
  const review = actions.review;
  const pending = review.request('edit', proposal);
  mount();
  const confirmation = () => tree.root.findByType('Confirmation' as any).props;
  act(() => button('Generate').onPress());
  expect(confirmation().isOpen).toBe(true);
  expect(confirmation().description).toContain('example.invalid');
  expect(review.waiting).toBe(true);
  const old = confirmation().onConfirm;
  act(() => confirmation().onClose());
  expect(confirmation().isOpen).toBe(false);
  expect(review.waiting).toBe(true);
  act(() => button('Generate').onPress());
  const accept = confirmation().onConfirm;
  act(() => old());
  expect(review.waiting).toBe(true);
  act(() => {
    accept();
    accept();
  });
  expect(await pending).toBe('accept');
  let next!: ReturnType<typeof review.request>;
  act(() => {
    next = review.request('edit', { ...proposal });
    accept();
  });
  expect(review.waiting).toBe(true);
  act(() => button('Cancel').onPress());
  expect(await next).toBe('cancel');
});
test('the inline undo action warns and disables itself when the edited field has since changed', () => {
  actions.review.history.push({ callId: 'edit', changes: [{ ...change, after: 46 }], stillCurrent: () => true });
  mount();
  expect(button('Undo').disabled).toBe(true);
  act(() => button('Undo').onPress());
  expect(mockWrite).not.toHaveBeenCalled();
});
