export const sections = [
  'connections',
  'environments',
  'workflows',
  'queue',
  'import workflow',
  'import environment',
  'export environment',
  'add resources',
  'accounts',
  'help',
] as const;
export type Section = (typeof sections)[number];
export type LibraryItem = { id: string; name: string; detail?: string; serverId?: string; destination?: string };
export type LibraryCard = { section: Section; items: LibraryItem[] };

export function isCard(value: unknown): value is LibraryCard {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<LibraryCard>;
  return (
    !!row.section &&
    sections.includes(row.section) &&
    Array.isArray(row.items) &&
    row.items.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        [item.detail, item.serverId, item.destination].every((part) => part === undefined || typeof part === 'string'),
    )
  );
}
