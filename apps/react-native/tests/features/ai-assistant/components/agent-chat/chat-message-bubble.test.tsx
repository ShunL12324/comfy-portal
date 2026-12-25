import { PortalThread } from '@/features/ai-assistant/components/agent-chat/portal-choice';
import { reviews } from '@/features/agent/tools/command-review';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import { advance, disclosure } from '../../../../support/disclosure-motion';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { Action, Copy, StateIcon } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { LiveDot } from '@/components/ui/design-system/live-dot';
import { ShimmerText } from '@/components/self-ui/shimmer-text';
import { AlertCircle, SquareTerminal } from '@/constants/icons';
import { KeyAnswerContext } from '@/features/keys/components/key-needed-card';
import { useKeySheet, type KeySheetOptions } from '@/features/keys/components/key-sheet';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { MotiView } from 'moti';
import { ChatMessageBubble } from '@/features/ai-assistant/components/agent-chat/chat-message-bubble';
import { designTokens as t } from '@/constants/design-tokens';

jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn() } }));
jest.mock('moti', () => ({ MotiView: 'Motion' }));
jest.mock('react-native-reanimated', () => jest.requireActual('../../../../support/disclosure-motion'));
jest.mock('react-native-enriched-markdown', () => ({ EnrichedMarkdownText: 'Markdown' }));
jest.mock('react-native-streamdown', () => ({ StreamdownText: 'Stream' }));
jest.mock('@/constants/font-assets', () => ({ nativeFontName: (name: string) => name }));
jest.mock('@/constants/icons', () => ({
  AlertCircle: 'AlertCircle',
  SquareTerminal: 'Terminal',
  Plus: 'Plus',
  ChevronRight: 'Chevron',
}));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/rotating-spinner', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  ActionRow: 'ActionRow',
  Row: 'Row',
  StateIcon: 'StateIcon',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/self-ui/shimmer-text', () => ({ ShimmerText: 'ShimmerText' }));
jest.mock('@/components/ui/design-system/live-dot', () => ({ LiveDot: 'LiveDot' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/features/ai-assistant/components/agent-chat/attachment-tiles', () => ({}));
jest.mock('@/features/ai-assistant/components/agent-chat/workflow-action', () => ({
  WorkflowActionContext: jest.requireActual('react').createContext(null),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ MetaLine: 'MetaLine' }));
jest.mock('@/features/keys/components/key-row', () => ({ KeyTile: 'KeyTile', KeyDot: 'KeyDot' }));
jest.mock('@/features/keys/components/key-sheet', () => ({ useKeySheet: jest.fn() }));
jest.mock('@/features/ai-assistant/model', () => ({ PROVIDER_LABELS: {} }));

afterEach(() => jest.restoreAllMocks());

test('a shell run announces the latest failure once and keeps the command count and expandable output', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const summary = 'Find the portrait workflow';
  const call = {
    type: 'tool-bash',
    toolCallId: 'find',
    input: { command: 'list', short_description: summary },
  } as const;
  const failed = { ...call, state: 'output-error', errorText: 'Workflow unavailable' } as const;
  const success = { ...call, state: 'output-available', output: 'Portrait' } as const;
  const render = (parts: React.ComponentProps<typeof ChatMessageBubble>['message']['parts']) => (
    <ChatMessageBubble message={{ id: 'reply', role: 'assistant', parts }} />
  );
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(render([{ ...call, state: 'input-available' }]));
  });
  try {
    const button = () => tree.root.findByType(PressSurface);
    expect(button().findAllByType(LiveDot)).toHaveLength(1);
    expect(button().props.accessibilityLabel).toBe(summary);
    act(() => tree.update(render([failed])));
    expect(button().props.accessibilityLabel).toBe(`${summary}, Failed`);
    expect(button().findByType(StateIcon).props.icon).toBe(AlertCircle);
    expect(button().findAllByType(LiveDot)).toHaveLength(0);
    const visuals = button().findByProps({
      'aria-hidden': true,
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
    expect(visuals.findByType(ShimmerText).props).toMatchObject({ text: summary, active: false });
    act(() => tree.update(render([{ ...success, toolCallId: 'first' }, failed])));
    expect(button().props.accessibilityLabel).toBe(`${summary}, Failed, 2 commands`);
    act(() => button().props.onPress());
    expect(button().props.accessibilityState.expanded).toBe(true);
    expect(tree.root.findAllByType(Copy).map((item) => item.props.children)).toContain(failed.errorText);
    act(() => tree.update(render([failed, { ...success, toolCallId: 'retry' }])));
    expect(button().findByType(StateIcon).props.icon).toBe(SquareTerminal);
    expect(button().props.accessibilityLabel).toBe(`${summary}, 2 commands`);
  } finally {
    act(() => tree.unmount());
  }
});

test.each([false, true])(
  'restored and streaming messages stay mounted across background, motion and text changes (reduced at entry: %s)',
  async (initiallyReduced) => {
    const appInfo: { addEventListener(event: 'change', handler: (state: AppStateStatus) => void): { remove(): void } } =
      AppState;
    const app = jest.spyOn(appInfo, 'addEventListener').mockClear().mockReturnValue({ remove: jest.fn() });
    const read = jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false)
      .mockResolvedValueOnce(initiallyReduced);
    const render = (text: string, streaming = true) => (
      <>
        <ChatMessageBubble
          key="old"
          entering={false}
          message={{ id: 'old', role: 'assistant', parts: [{ type: 'text', text: 'from history' }] }}
        />
        {text && (
          <ChatMessageBubble
            key="new"
            streaming={streaming}
            message={{ id: 'new', role: 'assistant', parts: [{ type: 'text', text }] }}
          />
        )}
      </>
    );
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(render(''));
    });
    try {
      act(() => tree.update(render('First chunk')));
      const [existing, fresh] = tree.root.findAllByType(MotiView);
      const from = fresh.props.from;
      const visible = fresh.props.animate;
      expect(existing.props.from.opacity).toBe(1);
      expect(from.opacity).toBe(initiallyReduced ? 1 : 0);
      const verify = (off: boolean) => {
        const [previous, next] = tree.root.findAllByType(MotiView);
        expect(previous).toBe(existing);
        expect(next).toBe(fresh);
        expect(next.props.from).toBe(from);
        expect(next.props.animate).toBe(visible);
        expect(next.props.animate.opacity).toBe(1);
        expect(next.props.transition).toMatchObject({
          duration: off ? 0 : t.motion.fast,
          reduceMotion: off ? 'always' : 'never',
        });
      };
      verify(initiallyReduced);
      act(() => app.mock.calls[0][1]('background'));
      verify(true);
      read.mockResolvedValueOnce(true);
      await act(async () => {
        app.mock.calls[0][1]('active');
      });
      act(() => tree.update(render('First chunk and more')));
      verify(true);
      act(() => app.mock.calls[0][1]('background'));
      await act(async () => {
        app.mock.calls[0][1]('active');
      });
      act(() => tree.update(render('Complete', false)));
      verify(false);
    } finally {
      act(() => tree.unmount());
    }
  },
);

test('agent key requests speak only the service and status, and answer once per message even with a reused tool ID', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const reply = jest.fn();
  const show = jest.fn();
  jest.mocked(useKeySheet).mockReturnValue({ show, element: null });
  const keys = useKeyIndexStore.getState();
  keys.remove('hf');
  let tree!: ReactTestRenderer;
  const message = (id: string) => (
    <KeyAnswerContext.Provider value={reply}>
      <ChatMessageBubble
        message={{
          id,
          role: 'assistant',
          parts: [
            {
              type: 'tool-bash',
              toolCallId: 'same-id',
              state: 'output-available',
              input: { command: 'look up a model' },
              output: 'key needed: hf.',
            },
          ],
        }}
      />
    </KeyAnswerContext.Provider>
  );
  const action = (label: string) =>
    tree.root.findAllByType(Action).find((button) => button.props.children === label)!.props.onPress;
  const summary = () => tree.root.findByProps({ accessibilityRole: 'text' }).props.accessibilityLabel;
  const save = (state: 'valid' | 'rejected') => {
    const options: KeySheetOptions = show.mock.calls.at(-1)![1];
    act(() => {
      keys.put('hf', { state, lastFour: 'z9q8', account: 'hidden account' });
      options.onChange!({ saved: true, result: { state } });
    });
  };
  await act(async () => {
    tree = create(message('first'));
  });
  try {
    const decline = action('Not now');
    act(() => {
      decline();
      decline();
    });
    expect(reply.mock.calls).toEqual([['Hugging Face key: declined']]);
    act(() => tree.update(message('second')));
    expect(summary()).toMatch(/^Hugging Face token needed/);
    act(() => action('Add Hugging Face token')());
    expect(show).toHaveBeenCalledWith('hf', expect.objectContaining({ setup: true }));
    save('rejected');
    expect(summary()).toBe('Hugging Face token, Rejected');
    expect(reply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/z9q8|hidden account/);
    act(() => action('Replace token')());
    save('valid');
    save('valid');
    expect(summary()).toBe('Hugging Face token, Valid');
    expect(JSON.stringify(tree.toJSON())).not.toMatch(/z9q8|hidden account/);
    expect(reply.mock.calls).toEqual([['Hugging Face key: declined'], ['Hugging Face key: added']]);
    expect(tree.root.findAllByType(Action)).toHaveLength(0);
  } finally {
    act(() => tree.unmount());
    keys.remove('hf');
  }
});

test('an Agent tool result can grow while open, close and reopen with its full output', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const message = (output: string) => (
    <ChatMessageBubble
      message={{
        id: 'task',
        role: 'assistant',
        parts: [
          {
            type: 'tool-bash',
            toolCallId: 'call',
            state: 'output-available',
            input: { command: 'portal env list' },
            output,
          },
        ],
      }}
    />
  );
  let ui!: ReactTestRenderer;
  await act(async () => {
    ui = create(message('One result'));
  });
  const toggle = () => act(() => ui.root.findByProps({ accessibilityLabel: '$ portal env list' }).props.onPress());
  try {
    toggle();
    const body = disclosure(ui.root.findByType(Collapsible));
    body.layout(64);
    expect(body.body().position).toBe('absolute');
    advance(1);
    expect(body.height()).toBe(64);
    act(() => ui.update(message('One result\nAnother result')));
    body.layout(88);
    expect(body.height()).toBe(88);
    toggle();
    advance(1);
    expect(body.height()).toBe(0);
    toggle();
    advance(1);
    expect(body.height()).toBe(88);
  } finally {
    act(() => ui.unmount());
  }
});

test('only the live assistant conversation can grant one shell command', async () => {
  const display = (id: string) => (
    <PortalThread.Provider value={id}>
      <ChatMessageBubble
        message={{
          id: 'reply',
          role: 'assistant',
          parts: [
            {
              type: 'tool-bash',
              toolCallId: 'request',
              state: 'input-available',
              input: { command: 'portal env copy abc', short_description: 'Save your own copy' },
            },
          ],
        }}
      />
    </PortalThread.Provider>
  );
  let tree!: ReactTestRenderer;
  const request = reviews.request('alpha', 'request', { title: 'Save a copy' }, () => true);
  await act(async () => {
    tree = create(display('beta'));
  });
  const row = () => tree.root.findAllByType(Action).filter((b) => b.props.testID === 'assistant-allow');
  expect(row()).toHaveLength(0);
  act(() => tree.update(display('alpha')));
  const allow = row()[0].props.onPress;
  act(() => allow());
  await expect(request).resolves.toBe('allow');
  expect(row()).toHaveLength(0);
  let next!: ReturnType<typeof reviews.request>;
  act(() => {
    next = reviews.request('alpha', 'request', { title: 'Remove' }, () => true);
  });
  act(() => allow());
  expect(row()).toHaveLength(1);
  act(() =>
    tree.root
      .findAllByType(Action)
      .find((b) => b.props.testID === 'assistant-deny')!
      .props.onPress(),
  );
  await expect(next).resolves.toBe('deny');
  act(() => tree.unmount());
});

test.each([
  ['tool-update_node_input', 'The user cancelled. Nothing was changed. Do not repeat the request.', 'Cancelled'],
  ['tool-run_workflow', 'The user cancelled. Nothing was changed. Do not repeat the request.', 'Cancelled'],
  ['tool-undo', 'Changes undone. Read again before editing.', 'Changes undone'],
] as const)('renders the outcome without instructions to the model for %s', async (type, output, label) => {
  let ui!: ReactTestRenderer;
  await act(async () => {
    ui = create(
      <ChatMessageBubble
        message={{
          id: 'note',
          role: 'assistant',
          parts: [{ type, toolCallId: 'shared', state: 'output-available', input: {}, output }],
        }}
      />,
    );
  });
  try {
    expect(ui.root.findAllByType(Copy).map((c) => c.props.children)).toEqual([label]);
  } finally {
    act(() => ui.unmount());
  }
});
