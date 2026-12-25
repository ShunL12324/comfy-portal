import type { Workflow } from '@/features/workflow/types';
import { filterNodeRows, workflowNodeRows } from '@/features/workflow/utils/node-list';

const node = (class_type: string, title?: string) => ({
  id: '',
  class_type,
  inputs: {},
  _meta: title ? { title } : undefined,
});

const workflow = {
  '10': node('UpscaleModelLoader', 'Load Upscale Model'),
  '2': node('DualCLIPLoader'),
  '12:3': node('KSampler'),
  '1': node('UNETLoader', 'Load Diffusion Model'),
  '12': node('ImageResizeKJ', 'Resize Image KJ'),
} as unknown as Workflow;

describe('workflowNodeRows', () => {
  it('lists nodes in id order, titled as the Run list titles them', () => {
    expect(workflowNodeRows(workflow)).toEqual([
      { id: '1', title: 'Load Diffusion Model', classType: 'UNETLoader', classLabel: 'UNETLoader' },
      // The class is the title here, so the row doesn't repeat it.
      { id: '2', title: 'DualCLIPLoader', classType: 'DualCLIPLoader', classLabel: null },
      { id: '10', title: 'Load Upscale Model', classType: 'UpscaleModelLoader', classLabel: 'UpscaleModelLoader' },
      { id: '12', title: 'Resize Image KJ', classType: 'ImageResizeKJ', classLabel: 'ImageResizeKJ' },
      { id: '12:3', title: 'KSampler', classType: 'KSampler', classLabel: null },
    ]);
  });

  it('skips entries that are not nodes', () => {
    expect(workflowNodeRows({ extra: { foo: 1 } } as unknown as Workflow)).toEqual([]);
  });
});

describe('filterNodeRows', () => {
  const rows = workflowNodeRows(workflow);

  it('matches the title, the id with or without # and the class', () => {
    expect(filterNodeRows(rows, 'resize').map((row) => row.id)).toEqual(['12']);
    expect(filterNodeRows(rows, '#10').map((row) => row.id)).toEqual(['10']);
    expect(filterNodeRows(rows, 'unet').map((row) => row.id)).toEqual(['1']);
    expect(filterNodeRows(rows, '12:3').map((row) => row.id)).toEqual(['12:3']);
  });

  it('returns every row for an empty query', () => {
    expect(filterNodeRows(rows, '  ')).toHaveLength(rows.length);
  });
});
