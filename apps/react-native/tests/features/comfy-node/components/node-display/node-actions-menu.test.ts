import { bypassOption } from '@/features/comfy-node/components/node-display/node-actions-menu';
import type { NodeDisplayValue } from '@/features/comfy-node/components/node-display/node-display-provider';
import type { NodeGroup } from '@/features/workflow/utils/node-browser';

jest.mock('@/components/ui/design-system/overlays', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({}));
jest.mock('@/components/ui/design-system/press-surface', () => ({}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/features/comfy-node/components/node-display/node-display-provider', () => ({}));

test.each([
  ['node', '12:7:8', null, 'Bypass', 'bypass'],
  ['node', '12:7:8', '12:7:8', 'Enable', 'enable'],
  ['node', '12:7:8', '12', 'Enable Subgraph 12', 'enable'],
  ['subgraph', '12:7', null, 'Bypass subgraph', 'bypass'],
  ['subgraph', '12:7', '12', 'Enable Subgraph 12', 'enable'],
  ['subgraph', '12', '12', 'Enable subgraph', 'enable'],
])('offers only execution for %s %s bypassed by %s', (kind, id, by, label, action) => {
  const model = {
    titleOf: (key: string) => `Subgraph ${key}`,
    captionOf: () => `Caption for ${id}`,
    bypassKey: () => by,
    groupOf: () => undefined,
    bypassGroup: jest.fn(),
    runAction: jest.fn(),
  } as unknown as NodeDisplayValue;
  const item = kind === 'node' ? (id as string) : ({ prefix: id as string } as NodeGroup);
  const entry = bypassOption(model, item);
  expect(entry.label).toBe(label);
  entry.run();
  if (kind === 'node') expect(model.runAction).toHaveBeenCalledWith(id, action);
  else expect(model.bypassGroup).toHaveBeenCalledWith(item);
});
