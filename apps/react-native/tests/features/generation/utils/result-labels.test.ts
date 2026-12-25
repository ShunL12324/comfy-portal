import { resultLabels, workTitle } from '@/features/generation/utils/result-labels';
import { resultPages } from '@/features/generation/utils/run-results';
import type { MediaAsset } from '@/features/gallery/stores/media-store';

test('prefer generation-time IDs and names and use just the structured filename on older works', () => {
  const paths = ['file:///img/old-a.png', 'file:///img/old-b.mp4', 'file:///img/old-c.jpg'];
  const assets = paths.map((path, i) => ({
    path,
    kind: i === 1 ? 'video' : 'image',
    metadata: {
      sourceId: JSON.stringify([['one.png', 'two.mp4', 'three.jpg'][i], 'private/subdir', 'output']),
      outputNode: i === 2 ? undefined : { id: i === 0 ? '42' : '42:13', title: 'Export' },
    },
  })) as MediaAsset[];
  const labels = resultLabels(resultPages(paths, 1), assets);
  expect(labels.map((x) => x.spoken)).toEqual([
    'Export · #42 · 1 of 4',
    'Export · #42:13 · 2 of 4',
    'three.jpg · 3 of 4',
    'Saving 4 of 4',
  ]);
  expect(labels[1].detail).toBe('MP4 · Video');
  expect(JSON.stringify(labels)).not.toContain('private');
});

test('never put full paths, URL parameters or broken source identifiers in labels or accessibility text', () => {
  const ids = [
    'file:///users/private/path.jpg',
    'https://test.invalid/view?token=secret',
    '[not JSON',
    '["/users/private/a.png"]',
    '["private\\\\folder\\\\b.png"]',
    '["view?token=secret"]',
  ];
  const paths = ids.map((_, i) => `https://user:secret@host/private/${i}.png?token=secret`);
  const assets = paths.map((path, i) => ({
    path,
    kind: 'image',
    metadata: { sourceId: ids[i], originalUrl: path, outputNode: { id: path, title: path } },
  })) as MediaAsset[];
  const labels = resultLabels(resultPages(paths, 0), assets);
  expect(labels.map((x) => x.title)).toEqual(paths.map((_, i) => 'Image ' + (i + 1)));
  expect(JSON.stringify(labels)).not.toMatch(/secret|private|file:|https:/);
});

describe('result ownership', () => {
  const uri = 'https://studio.invalid/view?filename=out.png';
  const assets = ['first', 'second', 'third'].map((id, i) => ({
    id,
    serverId: 's',
    workflowId: 'w',
    path: uri,
    kind: 'image',
    metadata: {
      promptId: i === 2 ? 'other' : 'same',
      destination: i === 1 ? 'new' : undefined,
      outputNode: { id: String(i), title: id },
    },
  })) as MediaAsset[];
  const resolve = (resultsKey: string, assetId?: string, candidates = assets) =>
    resultLabels(resultPages([uri], 0), candidates, {
      serverId: 's',
      workflowId: 'w',
      resultsKey,
      assetIds: [assetId],
    })[0];

  test('live and history results distinguish server revisions, prompt ids, workflows and servers', () => {
    const current = JSON.stringify(['new', 'same']);
    const others = [{ ...assets[1], serverId: 'elsewhere' }, { ...assets[1], workflowId: 'other' }, ...assets];
    expect(resolve(current, undefined, others)).toMatchObject({ title: 'second', id: '#1', assetId: 'second' });
    expect(resolve(current, 'second')).toMatchObject({ title: 'second', id: '#1', assetId: 'second' });
    expect(resolve('same')).toMatchObject({ title: 'first', assetId: 'first' });
    expect(resolve('other')).toMatchObject({ title: 'third', assetId: 'third' });
  });

  test('an exact id is never replaced by another match and an ambiguous legacy result cannot be operated on', () => {
    const duplicates = [assets[0], { ...assets[0], id: 'copy' }];
    expect(resolve('same', undefined, duplicates).unavailable).toBe(true);
    expect(resolve('same', 'copy', duplicates)).toMatchObject({ assetId: 'copy', title: 'first' });
    expect(resolve('same', 'copy', assets).unavailable).toBe(true);
    expect(resolve('same', 'second', assets).unavailable).toBe(true);
  });
});

test('two images from the same Save action carry their own safe names everywhere', () => {
  const paths = ['First light', 'Blue hour'];
  const assets = paths.map((name, i) => ({
    id: 'asset' + i,
    path: 'file:///art/' + i + '.webp',
    kind: 'image',
    metadata: {
      sourceId: JSON.stringify([name + '.webp', 'private', 'output']),
      outputNode: { title: i ? 'SaveImage' : 'Save', id: '7' },
    },
  })) as MediaAsset[];
  const labels = resultLabels(
    resultPages(
      assets.map((x) => x.path),
      0,
    ),
    assets,
  );
  expect(labels.map((x) => x.title)).toEqual(paths);
  expect(assets.map((x) => workTitle(x.metadata))).toEqual(paths);
  expect(workTitle({ ...assets[0].metadata, sourceId: '["not/a/file.png"]' })).toBe('Save');
  expect(workTitle({ ...assets[0].metadata, sourceId: '["out?token=abc"]' })).toBe('Save');
  expect(workTitle({ ...assets[1].metadata, outputNode: { id: '7', title: 'Cover' } })).toBe('Cover');
});
