import { attachmentBytes, toFilePart, type AttachmentHost } from '@/features/ai-assistant/attachments';
import type { FileUIPart } from 'ai';
import { agentShell } from './agent';

/** The line the model reads under a message with attachments: where they are in its shell. */
export function uploadsNote(files: FileUIPart[]): string {
  return `Attached, saved in your shell: ${files.map((file) => `~/uploads/${file.filename}`).join(', ')}`;
}

/**
 * Attachments on the Agent screen: saved in the agent's shell under
 * ~/uploads, where its commands can use them, and named there for the model.
 */
export const shellAttachments: AttachmentHost = {
  save: async (attachments) => {
    const shell = await agentShell();
    // The composer can release abandoned copies as soon as save rejects. Finish
    // every read first, and never upload a partial batch.
    const reads = await Promise.allSettled(
      attachments.map(async (attachment) => ({ name: attachment.name, bytes: await attachmentBytes(attachment.uri) })),
    );
    const files = reads.map((read) => {
      if (read.status === 'rejected') throw read.reason;
      return read.value;
    });
    const names = await shell.upload(files);
    return attachments.map((attachment, index) => toFilePart(attachment, names[index]));
  },
  note: uploadsNote,
};
