import { RECORD, short } from '../copy/stars';

// The number of stars comes with the page. A few times a day the browser asks GitHub for the newest one and keeps it: [number, time].
const KEY = 'cp-stars';
const HOUR = 36e5;
const shown = document.querySelector<HTMLElement>('[data-stars]');

async function ask() {
  const keep = (text: string, at: number) => localStorage.setItem(KEY, JSON.stringify([text, at]));
  try {
    const [, at] = JSON.parse(localStorage.getItem(KEY) ?? '["",0]');
    if (Date.now() - at < 6 * HOUR) return;
    // Whatever comes back, the next question is an hour away.
    if (shown!.textContent !== '0') keep(shown!.textContent!, Date.now() - 5 * HOUR);
    const answer = await fetch(RECORD, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    const n = answer.ok ? (await answer.json()).stargazers_count : 0;
    if (!(n > 0)) return;
    keep((shown!.textContent = short(n)), Date.now());
    shown!.parentElement!.hidden = false;
  } catch {
    // Without storage or without GitHub, the number stays the one of the day the site was built.
  }
}

// The app's own window has no bar at the top, so there is nothing to ask for.
if (shown && !document.documentElement.classList.contains('embed')) addEventListener('load', () => setTimeout(ask, 1500));
