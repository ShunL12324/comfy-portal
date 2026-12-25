/**
 * Core Custom Combo (`CustomCombo`) declares `choice` with no options: the
 * desktop UI adds one text widget per option (`option1`, `option2`, ...) and
 * fills the combo from them, and those widgets travel with the prompt.
 */
const OPTION_KEY = /^option_?(\d+)$/;

/** The node's own options, in widget order, without empty ones. */
export function customComboOptions(inputs: Record<string, unknown>): string[] {
  return Object.entries(inputs)
    .map(([key, value]) => ({ index: Number(OPTION_KEY.exec(key)?.[1] ?? NaN), value }))
    .filter(
      (entry): entry is { index: number; value: string } =>
        Number.isFinite(entry.index) && typeof entry.value === 'string' && entry.value !== '',
    )
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.value);
}

/**
 * The writes for picking `choice`: the value, and its position when the
 * workflow also carries an `index` input for the INDEX output.
 */
export function customComboChoice(inputs: Record<string, unknown>, choice: string): Record<string, unknown> {
  const updates: Record<string, unknown> = { choice };
  if (typeof inputs.index === 'number') {
    const position = customComboOptions(inputs).indexOf(choice);
    if (position >= 0) updates.index = position;
  }
  return updates;
}
