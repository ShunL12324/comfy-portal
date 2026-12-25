/* eslint-disable import/first -- the stand-ins must be declared before the modules that import them */
/**
 * A saved key's last four ("ends 7f3a") shows only on Keys & tokens (`suffix`); a form's key row leaves it out of
 * both what it shows and what it says. A token held before Add server keeps its own (sheets.md §3.10).
 */
import type { KeyEntry } from '@/features/keys/stores/key-index-store';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const SAVED: KeyEntry = {
  id: 'ai.openai',
  kind: 'ai',
  state: 'valid',
  lastFour: '7f3a',
  account: 'you@example.com',
  addedAt: 0,
};

function mockLeaf(name: string) {
  return function MockLeaf(props: any) {
    const { createElement: h } = jest.requireActual('react');
    return h(name, props, props.children);
  };
}

jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/features/ai-assistant/model', () => ({ PROVIDER_LABELS: { anthropic: 'Anthropic' } }));
jest.mock('@/features/keys/stores/key-index-store', () => ({
  useKeyEntry: (id: string) => {
    if (id === 'ai.openai') return SAVED;
    if (id === 'server.saved') return { ...SAVED, id, kind: 'server', account: undefined };
  },
}));
jest.mock('@/components/ui/design-system/overlays', () => ({ SheetOption: mockLeaf('SheetOption') }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: mockLeaf('Action'),
  Copy: mockLeaf('Copy'),
  useDesign: () => new Proxy({}, { get: () => 'colour' }),
}));
jest.mock('@/components/ui/text/native-text', () => ({ NativeText: mockLeaf('NativeText') }));
jest.mock('@/components/ui/rotating-spinner', () => ({}));
jest.mock('moti', () => ({}));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('@/utils/toast', () => ({}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: mockLeaf('PressSurface') }));

import { KeyRow } from '@/features/keys/components/key-row';
import { MetaLine } from '@/components/ui/design-system/sheet-content';
import { describeKey } from '@/features/keys/utils/describe-key';

const INFO = { service: 'OpenAI', title: 'OpenAI API key', missing: 'needed for the assistant', monogram: 'OA' } as any;

function render(props: Partial<Parameters<typeof KeyRow>[0]>) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(createElement(KeyRow, { id: 'ai.openai', info: INFO, onOpen: () => {}, ...props }));
  });
  const surface = tree.root.findByType('PressSurface' as any);
  const line = tree.root.findByType(MetaLine).findByType('Copy' as any);
  const shown = line
    .findAllByType('NativeText' as any)
    .map((span) => span.props.children)
    .join(' · ');
  const label = surface.props.accessibilityLabel as string;
  const numberOfLines = line.props.numberOfLines;
  act(() => tree.unmount());
  return { label, shown, numberOfLines };
}

test.each(['server.new', 'server.edit', 'ai.anthropic', 'hf', 'civitai', 'vast', 'runpod'] as const)(
  'the missing-key explanation for %s can wrap to its full length',
  (id) => {
    const info = describeKey(id);
    if (id.startsWith('server.')) info.service = 'Token';
    const { label, shown, numberOfLines } = render({ id, info });
    expect(shown).toBe(info.missing);
    expect(label).toBe('Add ' + info.title + '. ' + info.service + ', Not set, ' + info.missing);
    expect(numberOfLines).toBe(0);
  },
);

test('an existing server token stays compact and private in the connection form', () => {
  const id = 'server.saved';
  const { label, shown, numberOfLines } = render({ id, info: { ...describeKey(id), service: 'Token' } });
  expect({ label, shown, numberOfLines }).toEqual({ label: 'Token, Valid', shown: 'Valid', numberOfLines: 1 });
});

test('a form row leaves a saved key’s last four out of what it shows and says', () => {
  const { label, shown } = render({});
  expect(shown).toBe('Valid · you@example.com');
  expect(label).toBe('OpenAI, Valid, you@example.com');
  expect(`${label} ${shown}`).not.toMatch(/7f3a|7 f 3 a|ends/);
});

test('Keys & tokens shows and speaks the last four', () => {
  const { label, shown } = render({ suffix: true });
  expect(shown).toBe('Valid · you@example.com · ends 7f3a');
  expect(label).toBe('OpenAI, Valid, you@example.com, ends in 7 f 3 a');
});

test('a token held before Add server keeps its own last four', () => {
  const { label, shown } = render({
    held: { id: 'ai.openai', kind: 'server', state: 'untested', lastFour: '9c2e', addedAt: 0 },
  });
  expect(shown).toBe('Untested · ends 9c2e');
  expect(label).toBe('OpenAI, Untested, ends in 9 c 2 e');
});

test('a pending AI key has no visible or spoken suffix on its form', () => {
  const { label, shown } = render({ held: SAVED, tag: 'pending' });
  expect(label).toContain('pending');
  expect(label + shown).not.toMatch(/7f3a|7 f 3 a|ends/);
});

test('one accessible button covers a missing key, including its decorative Add affordance', () => {
  const onOpen = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <KeyRow
        id="server.new"
        testID="add-server-token"
        info={{ ...describeKey('server.new'), service: 'Token' }}
        onOpen={onOpen}
      />,
    );
  });
  const surface = tree.root.findByType('PressSurface' as any);
  expect(surface.props.accessibilityLabel).toBe(
    'Add Authorization token. Token, Not set, only servers behind a password need one',
  );
  expect(tree.root.findAllByType('PressSurface' as any)).toHaveLength(1);
  expect(surface.props.testID).toBe('add-server-token-add');
  expect(surface.props.accessibilityRole).toBe('button');
  expect(tree.root.findAllByType('Action' as any)).toHaveLength(0);
  act(() => surface.props.onPress());
  expect(onOpen).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});
