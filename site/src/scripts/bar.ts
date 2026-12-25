import { clamp } from '../stage/motion';

const top = document.querySelector<HTMLElement>('.top')!;
let now = 0;
/** Text that passes under the bar at the top needs a ground there: 0 is none, 1 is whole. It has to be whole before the text touches the bar. */
export function ground(on: number) {
  const next = Math.round(clamp(on) * 50) / 50;
  if (next !== now) top.style.setProperty('--ground', `${(now = next)}`);
}
