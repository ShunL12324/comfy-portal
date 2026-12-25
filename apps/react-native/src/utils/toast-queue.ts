/**
 * Native modals draw feedback in their own window. The root is always underneath,
 * even if it mounts last when a link opens directly in Settings.
 */
export type ToastType = 'success' | 'error' | 'info';
/** Where a toast shows: under the app bar, or at the bottom while a sheet is open (its header stays clear). */
export type ToastEdge = 'top' | 'bottom';
export interface ToastMessage {
  /** Grows with every toast, so the same text shown twice restarts its timer. */
  id: number;
  type: ToastType;
  title: string;
  message?: string;
  edge: ToastEdge;
}

/**
 * A toast never covers navigation. On a page it shows under the app bar's
 * row, clear of Back and the trailing actions. With a sheet open it shows at the bottom, over the
 * sheet's content: a tall sheet's header and its tools sit at the top, under where a top toast would be.
 * Decided when the toast is shown, so it doesn't jump if the sheet closes while it is up.
 */
export function toastEdge(openSheets: number): ToastEdge {
  return openSheets > 0 ? 'bottom' : 'top';
}

/** The distance from the toast's edge of the window: the safe area, then the app bar's row at the top. */
export function toastOffset(edge: ToastEdge, safe: { top: number; bottom: number }, appBar: number, gap: number) {
  return edge === 'top' ? safe.top + appBar + gap : safe.bottom + gap;
}

/** Longest message kept; the toast clamps its lines too, this keeps a runaway string out of the accessibility label. */
export const TOAST_TEXT_LIMIT = 240;

/** Collapses whitespace (a body's newlines and indentation) and cuts an over-long message with an ellipsis. */
export function toastText(text: string): string;
export function toastText(text: string | undefined): string | undefined;
export function toastText(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > TOAST_TEXT_LIMIT ? flat.slice(0, TOAST_TEXT_LIMIT - 1).trimEnd() + '…' : flat;
}

type State = { toast: ToastMessage | null; hosts: number[] };

let state: State = { toast: null, hosts: [] };
// Track delivery without notifying the UI. A message queued as a window closes should
// reach the window below it only if it never appeared in the closing window.
let presentedIn: number | undefined;
let nextToast = 1;
let nextHost = 1;
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

function setHosts(hosts: number[]) {
  if (presentedIn !== undefined && presentedIn !== hosts[hosts.length - 1]) {
    presentedIn = undefined;
    set({ hosts, toast: null });
  } else {
    set({ hosts });
  }
}

export const toastQueue = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getState: () => state,
  /** Replaces whatever is showing, as the library did. */
  show(type: ToastType, title: string, message?: string, edge: ToastEdge = 'top') {
    const toast = { id: nextToast++, type, title: toastText(title), message: toastText(message) || undefined, edge };
    presentedIn = undefined;
    set({ toast });
    return toast.id;
  },
  /** Hides this toast; a newer one stays. */
  hide(id: number) {
    if (state.toast?.id === id) {
      presentedIn = undefined;
      set({ toast: null });
    }
  },
  presented(id: number, host: number) {
    if (state.toast?.id === id && toastQueue.isActiveHost(host)) presentedIn = host;
  },
  /** An id for a host, taken once when it first renders. */
  hostId: () => nextHost++,
  /** Registers a mounted host; the returned function removes it. */
  addHost(id: number, root = false) {
    setHosts(root ? [id, ...state.hosts] : [...state.hosts, id]);
    return () => setHosts(state.hosts.filter((host) => host !== id));
  },
  isActiveHost: (id: number) => state.hosts[state.hosts.length - 1] === id,
  /** Tests only. */
  reset() {
    presentedIn = undefined;
    state = { toast: null, hosts: [] };
    listeners.clear();
  },
};
