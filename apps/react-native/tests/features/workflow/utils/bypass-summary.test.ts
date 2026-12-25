import { bypassTag, summarizeBypass, typeWords } from '@/features/workflow/utils/bypass-summary';

const titles: Record<string, string> = { '4': 'Detail LoRA', '1': 'Load Checkpoint', '7': 'FluxGuidance' };
const naming = { title: (id: string) => titles[id] ?? `#${id}` };

describe('summarizeBypass', () => {
  it('says what passes through and from where', () => {
    const summary = summarizeBypass([{ type: 'MODEL', from: ['4', 0] }], [], naming);
    expect(summary.spoken).toBe('MODEL passes through from Detail LoRA');
    expect(summary.line[0]).toEqual({ text: 'MODEL', strong: true });
    expect(summary.menu).toBe('The model passes through when queued');
    expect(summary.effect).toBe('The model passes through from Detail LoRA.');
    expect(summary.warn).toBe(false);
  });

  it('says socket types in words, never in caps', () => {
    expect(typeWords(['IMAGE'])).toBe('the image');
    expect(typeWords(['MODEL', 'CLIP'])).toBe('the model and the CLIP model');
    expect(typeWords(['IMAGE', 'MASK', 'LATENT'])).toBe('the image, the mask and the latent');
    expect(typeWords(['INT', 'FLOAT'])).toBe('the number');
    expect(typeWords(['WANVIDEO_MODEL'])).toBe('the wanvideo model');
    expect(summarizeBypass([{ type: 'IMAGE', from: ['1', 0] }], [], naming).menu).toBe(
      'The image passes through when queued',
    );
    const numbers = [
      { type: 'INT', from: ['1', 0] as [string, number] },
      { type: 'FLOAT', from: ['1', 1] as [string, number] },
    ];
    expect(summarizeBypass(numbers, [], naming).menu).toBe('The number passes through when queued');
  });

  it('groups several types by their source', () => {
    const one = summarizeBypass(
      [
        { type: 'MODEL', from: ['1', 0] },
        { type: 'CLIP', from: ['1', 1] },
      ],
      [],
      naming,
    );
    expect(one.spoken).toBe('MODEL, CLIP pass through from Load Checkpoint');
    const two = summarizeBypass(
      [
        { type: 'MODEL', from: ['4', 0] },
        { type: 'CLIP', from: ['1', 1] },
      ],
      [],
      naming,
    );
    expect(two.spoken).toBe('MODEL from Detail LoRA · CLIP from Load Checkpoint');
    expect(one.effect).toBe('The model and the CLIP model pass through from Load Checkpoint.');
    expect(two.effect).toBe('The model from Detail LoRA and the CLIP model from Load Checkpoint pass through.');
  });

  it('names who loses what when nothing matches', () => {
    const summary = summarizeBypass(
      [{ type: 'CONDITIONING', from: null }],
      [{ consumer: '7', input: 'conditioning', required: true, type: 'CONDITIONING', bypass: '6' }],
      naming,
    );
    expect(summary.spoken).toBe('Nothing passes through: FluxGuidance loses conditioning');
    expect(summary.menu).toBe('Nothing to pass through');
    expect(summary.effect).toBe('Nothing passes through, so FluxGuidance loses its conditioning input.');
    expect(summary.warn).toBe(true);
  });

  it('says an unused output is simply skipped', () => {
    expect(summarizeBypass([], [], naming).menu).toBe('Skipped when queued');
    expect(summarizeBypass([], [], naming).effect).toBe('Nothing uses its output.');
  });

  it('tags a bypassed card by the links it breaks', () => {
    expect(bypassTag(0)).toBe('Bypassed');
    expect(bypassTag(1)).toBe('Breaks 1 link');
    expect(bypassTag(2)).toBe('Breaks 2 links');
  });
});
