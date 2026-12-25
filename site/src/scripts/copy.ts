// Once the page has stood in the window as it is meant to look, colours and sizes may move.
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready')));

/** The buttons beside commands copy what stands next to them. */
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const name = b.textContent!;
  const from = b.parentElement!.querySelector<HTMLElement>('code')!;
  let back = 0;
  b.addEventListener('click', async () => {
    const parts = [...from.querySelectorAll<HTMLElement>('span:not([hidden])')];
    try {
      await navigator.clipboard.writeText(parts.length ? parts.map((p) => p.textContent).join(' ') : from.textContent!.trim());
    } catch {
      return getSelection()?.selectAllChildren(from);
    }
    b.textContent = b.dataset.done!;
    b.classList.add('done');
    clearTimeout(back);
    back = window.setTimeout(() => ((b.textContent = name), b.classList.remove('done')), 1600);
  });
}
