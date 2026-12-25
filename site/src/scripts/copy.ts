import './stars';

// Once the page has stood in the window as it is meant to look, colours and sizes may move.
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready')));
// The script is here: the page can count on it.
clearTimeout((window as { late?: number }).late);

/** The buttons beside commands copy what stands next to them. */
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  const name = b.textContent!;
  const from = b.parentElement!.querySelector<HTMLElement>('code')!;
  let back = 0;
  b.addEventListener('click', async () => {
    const parts = [...from.querySelectorAll<HTMLElement>('span:not([hidden])')];
    const text = parts.length && !from.closest('pre') ? parts.map((p) => p.textContent).join(' ') : from.textContent!.trim();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Some places give no clipboard to a page (an address without https): the older way.
      const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
      box.style.cssText = 'position:fixed;opacity:0';
      document.body.append(box);
      box.select();
      const done = document.execCommand('copy');
      box.remove();
      b.focus({ preventScroll: true });
      if (!done) return getSelection()?.selectAllChildren(from);
    }
    b.textContent = b.dataset.done!;
    b.classList.add('done');
    clearTimeout(back);
    back = window.setTimeout(() => ((b.textContent = name), b.classList.remove('done')), 1600);
  });
}
