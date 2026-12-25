import { colorIntToHex, parseHexColor } from '@/features/comfy-node/utils/color-value';

describe('colorIntToHex', () => {
  it('writes the stored INT as #RRGGBB', () => {
    expect(colorIntToHex(0)).toBe('#000000');
    expect(colorIntToHex(0xff8800)).toBe('#FF8800');
    expect(colorIntToHex(16777215)).toBe('#FFFFFF');
  });

  it('clamps and rounds odd saved values instead of failing', () => {
    expect(colorIntToHex(-5)).toBe('#000000');
    expect(colorIntToHex(0x1000000)).toBe('#FFFFFF');
    expect(colorIntToHex(255.4)).toBe('#0000FF');
    expect(colorIntToHex('255')).toBe('#0000FF');
    expect(colorIntToHex('red')).toBe('#000000');
  });
});

describe('parseHexColor', () => {
  it('reads six and three digit hex, with or without #', () => {
    expect(parseHexColor('#ff8800')).toBe(0xff8800);
    expect(parseHexColor('FF8800')).toBe(0xff8800);
    expect(parseHexColor(' #f80 ')).toBe(0xff8800);
  });

  it('rejects anything else', () => {
    expect(parseHexColor('')).toBeNull();
    expect(parseHexColor('#ff88')).toBeNull();
    expect(parseHexColor('#gg0000')).toBeNull();
    expect(parseHexColor('rgb(0,0,0)')).toBeNull();
  });
});
