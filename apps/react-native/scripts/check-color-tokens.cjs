const assert = require('node:assert/strict');
const path = require('node:path');
const load = require('tailwindcss/loadConfig');
const { designColors, designTokens } = load(path.resolve(__dirname, '../src/constants/design-tokens.ts'));

/** `top` at `opacity` over an opaque `bottom`, as #rrggbb. */
function composite(top, opacity, bottom) {
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [a, b] = [channels(top), channels(bottom)];
  return `#${a
    .map((value, i) =>
      Math.round(value * opacity + b[i] * (1 - opacity))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}
function contrast(a, b) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
const surfaces = ['paper', 'card', 'well', 'overlay', 'raised', 'workspace', 'workspaceCard'];
const textRoles = ['ink', 'secondary', 'muted'];
for (const [mode, colors] of Object.entries(designColors)) {
  const neutral = [
    ...surfaces,
    'header',
    ...textRoles,
    'line',
    'subtle',
    'boundary',
    'solid',
    'onSolid',
    'tint',
    'onTint',
    'tintSurface',
    'faint',
  ];
  // 04A allows a slight cool cast. Keep neutrals in order and within 12 RGB steps.
  for (const role of neutral) {
    const [r, g, b] = colors[role]
      .slice(1)
      .match(/../g)
      .map((channel) => parseInt(channel, 16));
    assert.ok(r <= g && g <= b && b - r <= 12, `${mode}.${role} is outside the cool grey range`);
  }
  let weakest = Infinity;
  for (const surface of surfaces) {
    for (const role of textRoles) {
      const ratio = contrast(colors[role], colors[surface]);
      assert.ok(ratio >= 4.5, `${mode}.${role} on ${surface}: ${ratio}`);
      weakest = Math.min(weakest, ratio);
    }
    assert.ok(contrast(colors.boundary, colors[surface]) >= 3, `${mode}: control boundary on ${surface}`);
    for (const role of ['ready', 'danger', 'warning']) {
      assert.ok(contrast(colors[role], colors[surface]) >= 4.5, `${mode}.${role} on ${surface}`);
    }
    // The signal marks activity with shapes (dots, glyphs), never text.
    assert.ok(contrast(colors.signal, colors[surface]) >= 3, `${mode}.signal on ${surface}`);
  }
  for (const [foreground, background] of [
    ['onSolid', 'solid'],
    ['onDanger', 'dangerSolid'],
    ['onWarning', 'warning'],
  ]) {
    assert.ok(contrast(colors[foreground], colors[background]) >= 4.5, `${mode}.${foreground} on ${background}`);
  }
  // The web's frosted surface: every text role reads over the page, ink even over the opposite extreme.
  const frost = designTokens.opacity.frost;
  for (const role of textRoles) {
    const ratio = contrast(colors[role], composite(colors.overlay, frost, colors.paper));
    assert.ok(ratio >= 4.5, `${mode}.${role} on frost over paper: ${ratio}`);
  }
  const extreme = mode === 'dark' ? '#ffffff' : '#000000';
  const worst = contrast(colors.ink, composite(colors.overlay, frost, extreme));
  assert.ok(worst >= 4.5, `${mode}.ink on frost over ${extreme}: ${worst}`);
  assert.equal(colors.tint, colors.solid);
  assert.equal(colors.onTint, colors.onSolid);
  assert.equal(colors.tintSurface, colors.raised);
  // The sidebar uses paper and card, and the top bar continues the page surface.
  assert.equal(colors.header, colors.paper);
  for (const role of textRoles) {
    assert.ok(contrast(colors[role], colors.header) >= 4.5, `${mode}: ${role} on the navigation bar`);
  }
  if (mode === 'dark') {
    // Dark lifts fields above cards: page, card, node card, sheet, field, selected. Node cards (workspaceCard)
    // may equal card, but a field must sit above both.
    const ladder = ['paper', 'card', 'workspaceCard', 'overlay', 'well', 'raised'];
    const elevations = ladder.map((key) => luminance(colors[key]));
    assert.ok(
      elevations.every(
        (value, i) =>
          i === 0 || (ladder[i] === 'workspaceCard' ? value >= elevations[i - 1] : value > elevations[i - 1]),
      ),
      'Dark layer ordering',
    );
  } else {
    assert.ok(luminance(colors.card) > luminance(colors.paper), 'Light cards above canvas');
    assert.ok(luminance(colors.well) < luminance(colors.paper), 'Light fields inset into canvas');
  }
  console.log(
    `${mode}: ${surfaces.length * textRoles.length} neutral text/surface pairs >= 4.5:1 (minimum ${weakest.toFixed(2)}:1); control boundaries and the signal >= 3:1; semantic states and button labels pass.`,
  );
}
