/** A token colour (#rrggbb) at an opacity, for APIs that take one colour string, such as the toast tint. */
export function withOpacity(hex: string, opacity: number): string {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}
