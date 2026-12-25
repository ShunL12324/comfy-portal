import './copy';
import { seg } from '../stage/motion';
import { ground } from './bar';
import { reached } from './reach';

const follow = () => ground(seg(scrollY, 8, 48));
addEventListener('scroll', follow, { passive: true });
follow();

/** A link to a question opens its answer. */
function reach() {
  const { goal, moved } = reached();
  const folded = goal instanceof HTMLDetailsElement && !goal.open;
  if (folded) goal.open = true;
  // The open answer makes the page longer, so the browser may not have come far enough.
  if (moved || folded) goal?.scrollIntoView({ behavior: 'instant' });
}
addEventListener('hashchange', reach);
reach();
// An open answer has an address that can be passed on.
for (const d of document.querySelectorAll('details'))
  d.addEventListener('toggle', () => {
    if (d.open) history.replaceState(null, '', `#${d.id}`);
    else if (decodeURIComponent(location.hash.slice(1)) === d.id) history.replaceState(null, '', location.pathname + location.search);
  });
