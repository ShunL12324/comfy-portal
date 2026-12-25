import { shareWorkFile, sendToInput } from '@/features/gallery/services/share-work';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
const mockAsset = {
  id: 'the-second',
  path: 'file:///cache/frame.png',
  kind: 'image',
  metadata: { sourceId: '["Harbour.png"]' },
} as MediaAsset;
let mockRecords = [mockAsset];
const mockPick = jest.fn();
const mockShare = jest.fn();
const mockCopy = jest.fn();
const mockWrite = jest.fn();
const mockDelete = jest.fn();
const mockReceive = jest.fn();
const mockSave = jest.fn();
const mockToast = jest.fn();
const mockRelease = jest.fn();
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: { getState: () => ({ assets: mockRecords }) },
}));
jest.mock('@/features/quick-action/services/incoming-file', () => ({
  receiveFile: (...args: unknown[]) => mockReceive(...args),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    uri: string;
    name = 'frame.png';
    constructor(input: string, name?: string) {
      this.uri = name ? input + '/' + name : input;
    }
    copy = mockCopy;
    delete = () => mockDelete(this.uri);
  },
  Directory: { pickDirectoryAsync: () => mockPick() },
}));
jest.mock('expo-clipboard', () => ({ setImageAsync: (s: string) => mockWrite(s) }));
jest.mock('expo-sharing', () => ({ shareAsync: (s: string) => mockShare(s) }));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { PNG: 'png' },
  ImageManipulator: {
    manipulate: () => ({
      release: mockRelease,
      renderAsync: async () => ({ saveAsync: mockSave, release: mockRelease }),
    }),
  },
}));
jest.mock('@/services/media-library', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { error: (text: string) => mockToast(text) } }));

beforeEach(() => {
  jest.resetAllMocks();
  mockRecords = [mockAsset];
  mockPick.mockResolvedValue('file:///directory');
  mockSave.mockResolvedValue({ uri: 'file:///cache/temp.png', base64: 'transcoded' });
});
const active = () => true;
test('copy uses a PNG and cleans up only the temporary encoding', async () => {
  await expect(shareWorkFile(mockAsset, 'copy', active)).resolves.toBe('Copied');
  expect(mockSave).toHaveBeenCalledWith({ format: 'png', base64: true });
  expect(mockWrite).toHaveBeenCalledWith('transcoded');
  expect(mockRelease).toHaveBeenCalledTimes(2);
  expect(mockDelete.mock.calls).toEqual([['file:///cache/temp.png']]);
});
test('a replaced work cannot send data to a directory or clipboard after delayed selection or encoding', async () => {
  mockSave.mockImplementationOnce(async () => {
    mockRecords = [{ ...mockAsset }];
    return { uri: mockAsset.path, base64: 'stale' };
  });
  await expect(shareWorkFile(mockAsset, 'copy', active)).rejects.toThrow();
  expect(mockWrite).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  mockRecords = [mockAsset];
  mockPick.mockImplementationOnce(async () => {
    mockRecords = [];
    return 'file:///directory';
  });
  await expect(shareWorkFile(mockAsset, 'files', active)).rejects.toThrow();
  expect(mockCopy).not.toHaveBeenCalled();
});
test('files never overwrites or leaks a path, and system cancel has no receipt', async () => {
  await expect(shareWorkFile(mockAsset, 'files', active)).resolves.toBe('Saved to Files');
  expect(mockCopy).toHaveBeenCalledWith(expect.objectContaining({ uri: 'file:///directory/Harbour.png' }), {
    overwrite: false,
  });
  mockPick.mockRejectedValueOnce(new Error('File picking was cancelled by the user'));
  await expect(shareWorkFile(mockAsset, 'files', active)).resolves.toBeNull();
  mockShare.mockRejectedValueOnce(new Error('Cancelled'));
  await expect(shareWorkFile(mockAsset, 'system', active)).resolves.toBeNull();
  mockShare.mockRejectedValueOnce(new Error('Bad file'));
  await expect(shareWorkFile(mockAsset, 'system', active)).rejects.toThrow();
  expect(mockCopy).toHaveBeenCalledTimes(1);
});
test('Use in workflow starts an explicit chooser, retaining its source until the target has been selected', async () => {
  await sendToInput(mockAsset);
  const { source, name, uri } = mockReceive.mock.calls[0][0];
  expect(name).toBe('Harbour.png');
  expect(uri).toBe(mockAsset.path);
  expect(source()).toBe(true);
  mockRecords = [{ ...mockAsset }];
  expect(source()).toBe(false);
  await sendToInput(mockAsset);
  expect(mockReceive).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith('File unavailable');
  expect(mockShare).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
});
