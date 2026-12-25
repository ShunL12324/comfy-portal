import {
  RESTING_LINES,
  moreLinesLabel,
  promptFieldKey,
  promptFieldPosition,
  restingLines,
} from '@/features/comfy-node/utils/prompt-field';

// 12/18 node type with 8-point vertical padding, as the resting field draws it.
const LINE = 18;
const PAD = 8;
const content = (lines: number) => lines * LINE + 2 * PAD;

describe('restingLines', () => {
  it('shows at least two lines, even for empty or one-line text', () => {
    expect(restingLines(content(0), LINE, PAD)).toEqual({ total: 1, shown: RESTING_LINES.min, hidden: 0 });
    expect(restingLines(content(1), LINE, PAD)).toEqual({ total: 1, shown: 2, hidden: 0 });
  });

  it('fits the text between two and six lines', () => {
    expect(restingLines(content(2), LINE, PAD).shown).toBe(2);
    expect(restingLines(content(4), LINE, PAD).shown).toBe(4);
    expect(restingLines(content(6), LINE, PAD)).toEqual({ total: 6, shown: 6, hidden: 0 });
  });

  it('caps at six lines and counts the rest', () => {
    expect(restingLines(content(7), LINE, PAD)).toEqual({ total: 7, shown: RESTING_LINES.max, hidden: 1 });
    expect(restingLines(content(25), LINE, PAD)).toEqual({ total: 25, shown: 6, hidden: 19 });
  });

  it('rounds sub-pixel content sizes to whole lines', () => {
    expect(restingLines(content(3) + 0.4, LINE, PAD).total).toBe(3);
    expect(restingLines(content(3) - 0.6, LINE, PAD).total).toBe(3);
  });

  it('follows a larger line height (Dynamic Type)', () => {
    const scaled = LINE * 1.5;
    expect(restingLines(5 * scaled + 2 * PAD, scaled, PAD).shown).toBe(5);
  });

  it('survives a zero line height before fonts load', () => {
    expect(restingLines(100, 0, PAD)).toEqual({ total: 1, shown: 2, hidden: 0 });
  });
});

describe('moreLinesLabel', () => {
  it('says line or lines', () => {
    expect(moreLinesLabel(1)).toBe('1 more line');
    expect(moreLinesLabel(19)).toBe('19 more lines');
  });
});

describe('promptFieldPosition', () => {
  const order = ['a', 'b', 'c'];

  it('reads 1-based with both neighbours in the middle', () => {
    expect(promptFieldPosition(order, 'b')).toEqual({ index: 2, count: 3, previous: 'a', next: 'c' });
  });

  it('has no neighbour past either end', () => {
    expect(promptFieldPosition(order, 'a')).toEqual({ index: 1, count: 3, previous: undefined, next: 'b' });
    expect(promptFieldPosition(order, 'c')).toEqual({ index: 3, count: 3, previous: 'b', next: undefined });
  });

  it('says 0 for a field outside the order', () => {
    expect(promptFieldPosition(order, 'z')).toEqual({ index: 0, count: 3 });
  });
});

describe('promptFieldKey', () => {
  it('keeps nested node ids and inputs apart', () => {
    expect(promptFieldKey('12:3', 'text')).not.toBe(promptFieldKey('12', '3:text'));
  });
});
