import {
  metaSegments,
  previewRows,
  progressPercent,
  propertyLabel,
  spokenMeta,
  tailLines,
} from '@/components/ui/design-system/sheet-content-rules';

describe('meta parts', () => {
  it('sets values in mono and words in sans, dropping blank parts', () => {
    expect(metaSegments(['Diffusion', { value: '11.9 GB' }, '', undefined, false, 'Hugging Face'])).toEqual([
      { text: 'Diffusion', mono: false },
      { text: '11.9 GB', mono: true },
      { text: 'Hugging Face', mono: false },
    ]);
  });

  it('keeps the tone of a word that needs action', () => {
    expect(metaSegments([{ value: '#10' }, { text: 'not in this environment', tone: 'warning' }])).toEqual([
      { text: '#10', mono: true },
      { text: 'not in this environment', mono: false, tone: 'warning' },
    ]);
  });

  it('speaks the parts as one phrase', () => {
    expect(spokenMeta(['Diffusion', { value: '11.9 GB' }, null, 'Hugging Face'])).toBe(
      'Diffusion, 11.9 GB, Hugging Face',
    );
    expect(spokenMeta()).toBe('');
  });
});

describe('previewRows', () => {
  it('shows a short list in full', () => {
    expect(previewRows(6, 6)).toEqual({ shown: 6, more: false });
  });

  it('shows the limit and a row for all of them past it', () => {
    expect(previewRows(14, 3)).toEqual({ shown: 3, more: true });
  });
});

describe('tailLines', () => {
  it('keeps the last lines and counts the rest', () => {
    expect(tailLines('a\nb\nc\nd\n', 2)).toEqual({ text: 'c\nd', hidden: 2 });
    expect(tailLines('a\nb', 8)).toEqual({ text: 'a\nb', hidden: 0 });
  });
});

describe('propertyLabel', () => {
  it('reads a row as one element', () => {
    expect(propertyLabel('Size', { value: '11.9 GB' })).toBe('Size, 11.9 GB');
    expect(propertyLabel('Size', { loading: true })).toBe('Size, loading');
    expect(propertyLabel('Size', { unknown: 'gated repository' })).toBe('Size, Unknown, gated repository');
    expect(propertyLabel('Size', {})).toBe('Size, Unknown');
  });
});

describe('progressPercent', () => {
  it('clamps a known ratio and leaves an unknown total out', () => {
    expect(progressPercent(0.354)).toBe(35);
    expect(progressPercent(1.2)).toBe(100);
    expect(progressPercent(undefined)).toBeUndefined();
    expect(progressPercent(Number.NaN)).toBeUndefined();
  });
});
