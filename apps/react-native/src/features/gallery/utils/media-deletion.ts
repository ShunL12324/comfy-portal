export function mediaDeletionMessage(count: number) {
  return count === 1 ? 'One item could not be deleted.' : `${count} items could not be deleted.`;
}

/** The other requested items have already left the gallery, including missing files. */
export class MediaDeletionError extends Error {
  constructor(readonly failed: string[]) {
    super(mediaDeletionMessage(failed.length));
    this.name = 'MediaDeletionError';
  }
}
