import { filesForModel, toFilePart, isSavedAttachment, previewAttachment } from '@/features/ai-assistant/attachments';
import { conversationTitle } from '@/features/ai-assistant/conversations';
import { transcriptForSummary } from '@/features/ai-assistant/compaction';
import type { FileUIPart, UIMessage } from 'ai';

jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));

const photo: FileUIPart = {
  type: 'file',
  mediaType: 'image/jpeg',
  filename: 'portrait.jpg',
  url: 'file:///doc/chat-attachments/1.jpg',
};
const workflow: FileUIPart = {
  type: 'file',
  mediaType: 'application/json',
  filename: 'upscale-2x.json',
  url: 'file:///doc/chat-attachments/2.json',
};
const asked = (parts: UIMessage['parts']): UIMessage => ({ id: 'u1', role: 'user', parts });
const note = (files: FileUIPart[]) => `Attached: ${files.map((file) => file.filename).join(', ')}`;

describe('filesForModel', () => {
  it('sends images inline, other files only by the note', async () => {
    const read = jest.fn(async () => 'data:image/jpeg;base64,AAAA');
    const [message] = await filesForModel(
      [asked([photo, workflow, { type: 'text', text: 'Import this and run it on the photo' }])],
      note,
      read,
    );
    expect(message.parts).toEqual([
      { ...photo, url: 'data:image/jpeg;base64,AAAA' },
      { type: 'text', text: 'Import this and run it on the photo' },
      { type: 'text', text: 'Attached: portrait.jpg, upscale-2x.json' },
    ]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('leaves out an image it can no longer read, and keeps the note', async () => {
    const [message] = await filesForModel(
      [asked([photo, { type: 'text', text: 'What is this?' }])],
      note,
      async () => null,
    );
    expect(message.parts).toEqual([
      { type: 'text', text: 'What is this?' },
      { type: 'text', text: 'Attached: portrait.jpg' },
    ]);
  });

  it('returns a transcript without files as it was', async () => {
    const messages = [asked([{ type: 'text', text: 'Hi' }])];
    expect(await filesForModel(messages, note)).toBe(messages);
  });
});

describe('attachments elsewhere', () => {
  it('names a conversation by its attachment when it has no text', () => {
    expect(conversationTitle([asked([photo])])).toBe('portrait.jpg');
    expect(conversationTitle([asked([photo, { type: 'text', text: 'Upscale this' }])])).toBe('Upscale this');
  });

  it('shows the summariser what was attached', () => {
    expect(transcriptForSummary([asked([photo, { type: 'text', text: 'Upscale this' }])])).toBe(
      '### user\n[attached portrait.jpg]\nUpscale this',
    );
  });

  it('sends a file under the name the host saved it as', () => {
    const attachment = {
      id: '1',
      name: 'photo.jpg',
      mediaType: 'image/jpeg',
      uri: 'file:///doc/chat-attachments/1.jpg',
    };
    expect(toFilePart(attachment, 'photo-2.jpg')).toEqual({
      type: 'file',
      mediaType: 'image/jpeg',
      filename: 'photo-2.jpg',
      url: 'file:///doc/chat-attachments/1.jpg',
    });
  });
});

test('only the composer’s own kept copies are eligible for a native preview', async () => {
  expect(isSavedAttachment(photo.url, false)).toBe(true);
  expect(isSavedAttachment('blob:https://example.test/id', true)).toBe(true);
  for (const path of [
    'file:///foo.csv',
    'https://example.test/1.jpg',
    'file:///doc/chat-attachments/../x.txt',
    'file:///doc/chat-attachments/%2e%2e%2f1.jpg',
    'file:///doc/chat-attachments/a.jpg?q=1',
  ]) {
    expect(isSavedAttachment(path, false)).toBe(false);
    expect(await previewAttachment({ ...photo, url: path })).toBeUndefined();
  }
});
