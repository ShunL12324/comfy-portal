/** What the address of the page points at. A name from the site before leads to the place it means today. */
export function reached() {
  const names: Record<string, string> = JSON.parse(document.querySelector<HTMLElement>('main')!.dataset.old ?? '{}');
  let id = decodeURIComponent(location.hash.slice(1));
  const moved = id in names;
  if (moved) history.replaceState(null, '', `#${(id = names[id])}`);
  const goal = id ? document.getElementById(id) : null;
  return { goal, moved };
}
