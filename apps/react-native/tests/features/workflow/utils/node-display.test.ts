import {
  bypassedBy,
  itemMatches,
  nodeClassLabel,
  nodeTitle,
  normalizeNodeQuery,
} from '@/features/workflow/utils/node-display';
import { buildNodeTree, flattenTree } from '@/features/workflow/utils/node-tree';
import { fakeSchema, fakeWorkflow } from '../fixtures/node-display';

jest.mock('@/features/server/stores/server-store', () => ({ useServersStore: { getState: () => ({ servers: [] }) } }));
jest.mock('@/services/network', () => ({ buildServerUrl: jest.fn(), fetchWithAuth: jest.fn() }));

const workflow = fakeWorkflow();
const tree = buildNodeTree(workflow);
test('the outermost bypass owns every skipped node until it is enabled', () => {
  const nested = '12:7:1';
  expect(bypassedBy(nested, ['12:7', nested, '12'])).toBe('12');
  expect(bypassedBy(nested, [nested, '12:7'])).toBe('12:7');
  expect(bypassedBy(nested, [nested])).toBe(nested);
  expect(bypassedBy(nested, ['1', '12:71', '12:7:10'])).toBeNull();
});

const DISPLAY_NAMES: Record<string, string> = {
  CLIPTextEncode: 'CLIP Text Encode (Prompt)',
  KSampler: 'KSampler',
  DualCLIPLoader: 'DualCLIPLoader',
  ImageScaleBy: 'Upscale Image By',
};
const namedSchema = (classType: string) => {
  const schema = fakeSchema(classType);
  return schema?.io ? { ...schema, io: { ...schema.io, displayName: DISPLAY_NAMES[classType] } } : schema;
};

describe('node rows', () => {
  const named = { schema: namedSchema };

  it('titles a node by its own title, else the display name, else the class', () => {
    expect(nodeTitle(workflow['6'], namedSchema('CLIPTextEncode'))).toBe('Prompt');
    expect(nodeTitle(workflow['12:3'], namedSchema('ImageScaleBy'))).toBe('Upscale Image By');
    expect(nodeTitle(workflow['12:3'], null)).toBe('ImageScaleBy');
  });

  it('names the class only when it differs from the title', () => {
    expect(nodeClassLabel(workflow['6'], namedSchema('CLIPTextEncode'))).toEqual({
      label: 'CLIP Text Encode (Prompt)',
      exact: false,
    });
    // Offline the exact class stands in, set in mono.
    expect(nodeClassLabel(workflow['6'], null)).toEqual({ label: 'CLIPTextEncode', exact: true });
    expect(nodeClassLabel(workflow['10'], namedSchema('KSampler'))).toBeNull();
    expect(nodeClassLabel(workflow['10'], null)).toBeNull();
    // Untitled: the display name is the title, so the meta says nothing more.
    expect(nodeClassLabel(workflow['12:3'], namedSchema('ImageScaleBy'))).toBeNull();
  });

  it('finds an item by title, display name, exact class or id', () => {
    const find = (query: string) =>
      flattenTree(tree)
        .filter(({ item }) => itemMatches(item, named, normalizeNodeQuery(query)))
        .map(({ item }) => item.id);
    expect(find('prompt')).toEqual(['6']);
    expect(find('clip text encode')).toEqual(['6']);
    expect(find('CLIPTextEncode')).toEqual(['6']);
    expect(find('#12:3')).toEqual(['12:3']);
    expect(find('subgraph 12')).toEqual(['12', '12:7']);
    expect(find('  ')).toHaveLength(flattenTree(tree).length);
  });
});
