import { MAX_ATTACHMENTS, type Attachment, type TrackCopy } from './attachments';

/** One composer draft. Only the picker that made a private copy can give us its cleanup.
 * Neither a file name nor a URI supplied by a caller grants permission to delete a file. */
export class AttachmentDraft {
  private files: Attachment[] = [];
  private copies = new Map<Attachment, () => void>();
  private submitting: Attachment[] = [];
  active = true;

  constructor(private readonly update: (files: Attachment[]) => void) {}

  mount = () => {
    this.active = true;
    return this.discard;
  };

  private release(item: Attachment) {
    const cleanup = this.copies.get(item);
    this.copies.delete(item);
    cleanup?.();
  }

  discard = () => {
    this.active = false;
    for (const item of this.copies.keys()) {
      if (!this.submitting.includes(item)) this.release(item);
    }
  };

  // A completed sibling can be abandoned while the rest of its batch is still being copied.
  track: TrackCopy = (item, cleanup) => {
    if (this.active) this.copies.set(item, cleanup);
    else cleanup();
  };

  private show(items: Attachment[]) {
    this.files = items;
    this.update(items);
  }

  add(items: Attachment[]) {
    if (!this.active || !items.length) return;
    const room = MAX_ATTACHMENTS - this.files.length;
    for (const extra of items.slice(room)) this.release(extra);
    this.show([...this.files, ...items.slice(0, room)]);
  }

  remove(item: Attachment) {
    if (!this.active || !this.files.includes(item) || this.submitting.includes(item)) return;
    this.release(item);
    this.show(this.files.filter((file) => file !== item));
  }

  async send(items: Attachment[], submit: () => Promise<boolean>) {
    if (!this.active || this.submitting.length || items.some((file) => !this.files.includes(file))) return false;
    this.submitting = items;
    let accepted = false;
    try {
      accepted = await submit();
      return accepted;
    } finally {
      this.submitting = [];
      // Acceptance transfers ownership to the transcript, even if the model later fails.
      if (accepted) {
        for (const item of items) this.copies.delete(item);
        if (this.active) this.show(this.files.filter((file) => !items.includes(file)));
      } else if (!this.active) {
        for (const item of items) this.release(item);
      }
    }
  }
}
