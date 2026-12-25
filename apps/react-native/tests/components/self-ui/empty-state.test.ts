/**
 * An empty page shows its glyph in the identity tile; an empty result, a new conversation and a sheet are text
 * only. Either way the copy reads title, line, hint, action.
 */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

// Text primitives return their children joined; see gallery.test.ts for why they avoid `createElement`.
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: ({ children }: any) => ([] as any[]).concat(children).join(''),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ IdentityTile: () => 'tile' }));

import { EmptyState } from '@/components/self-ui/empty-state';
import type { PortalIcon } from '@/constants/icons';

const Glyph = (() => null) as unknown as PortalIcon;

function render(props: Parameters<typeof EmptyState>[0]) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(EmptyState, props));
  });
  const shown = renderer.toJSON();
  act(() => renderer.unmount());
  return JSON.stringify(shown);
}

const order = (json: string, ...parts: string[]) => parts.map((part) => json.indexOf(part));

test('an empty page leads with its tile, then title, line, hint and action', () => {
  const json = render({
    align: 'center',
    icon: Glyph,
    title: 'No servers yet',
    children: 'Add one by its address.',
    hint: 'Hint',
    action: 'Action',
  });
  const at = order(json, 'tile', 'No servers yet', 'Add one by its address.', 'Hint', 'Action');
  expect(at.every((index) => index >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
});

test('a result with no matches is text only: one line and its action', () => {
  const json = render({ children: 'No matching servers', action: 'Clear search' });
  expect(json).not.toContain('tile');
  expect(json).toContain('No matching servers');
  expect(json).toContain('Clear search');
});

test('a new conversation is a single line', () => {
  const json = render({ align: 'center', title: 'What should the agent do?' });
  expect(json).not.toContain('tile');
  expect(json).toContain('What should the agent do?');
});
