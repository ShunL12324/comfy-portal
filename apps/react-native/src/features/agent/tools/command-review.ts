/** A question belongs to one in-flight tool in one conversation. Never persist
 * a grant, a command, a server object or credentials in the activity store. */
export type CommandDecision = 'allow' | 'deny' | 'stale' | 'stopped';
export type CommandCard = { title: string; detail?: string };
type Question = {
  card: CommandCard;
  decide: (allow: boolean) => void;
};
const pending = new Map<string, Question>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const key = (id: string, call: string) => JSON.stringify([id, call]);
export const reviews = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  read(session: string, call: string) {
    return pending.get(key(session, call));
  },
  async request(
    session: string,
    call: string,
    card: CommandCard,
    current: () => boolean,
    signal?: AbortSignal,
    watch?: (check: () => void) => () => void,
  ): Promise<CommandDecision> {
    const id = key(session, call);
    if (signal?.aborted) return 'stopped';
    if (!call || pending.has(id) || !current()) return 'stale';
    const accepted = await new Promise<boolean>((resolve) => {
      const stop = () => finish(false);
      let unsubscribe: undefined | (() => void);
      const finish = (choice: boolean) => {
        if (pending.get(id)?.decide !== finish) return;
        pending.delete(id);
        unsubscribe?.();
        signal?.removeEventListener('abort', stop);
        resolve(choice);
        emit();
      };
      pending.set(id, { card, decide: finish });
      unsubscribe = watch?.(() => {
        if (!current()) finish(false);
      });
      signal?.addEventListener('abort', stop, { once: true });
      emit();
    });
    if (signal?.aborted) return 'stopped';
    if (!current()) return 'stale';
    return accepted ? 'allow' : 'deny';
  },
};
export type CommandReview = (command: string, call: string, signal?: AbortSignal) => Promise<CommandDecision>;
