import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { pickEnvironment, shareEnvironment } from '@/features/cloud/services/environment-file';
import type { Environment } from '@/features/cloud/types';
import { exportEnvironment } from '@/features/cloud/utils/environment-io';

const mockWrite = jest.fn();
const mockDelete = jest.fn();
const mockRead = jest.fn();
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'unique' }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file://cache' },
  Directory: class {
    exists = true;
    uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    create() {}
    delete() {
      mockDelete();
    }
  },
  File: class {
    uri: string;
    constructor(directory: { uri: string } | string, filename?: string) {
      this.uri = typeof directory === 'string' ? directory : directory.uri + '/' + filename;
    }
    write(value: string) {
      mockWrite(value);
    }
    text() {
      return mockRead(this.uri);
    }
  },
}));

const item: Environment = {
  id: 'private-id',
  name: 'Game / Animation',
  description: '',
  models: [],
  extensions: [],
  workflows: [],
  createdAt: '',
  updatedAt: '',
};
const picker = jest.mocked(DocumentPicker.getDocumentAsync);
const picked = {
  canceled: false as const,
  assets: [{ name: 'Environment.json', uri: 'file://input.json', lastModified: 1 }],
};
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
});

test('shares portable JSON with a safe filename and reads it back without the local ID', async () => {
  await shareEnvironment(item);
  expect(Sharing.shareAsync).toHaveBeenCalledWith(
    'file://cache/environments/unique/Game - Animation.json',
    expect.objectContaining({ UTI: 'public.json', mimeType: 'application/json' }),
  );
  expect(mockWrite).toHaveBeenCalledWith(exportEnvironment(item));
  expect(mockDelete).toHaveBeenCalledTimes(1);
  picker.mockResolvedValueOnce(picked);
  mockRead.mockResolvedValueOnce(mockWrite.mock.calls[0][0]);
  const result = await pickEnvironment();
  expect(mockRead).toHaveBeenCalledWith('file://input.json');
  expect(result).toMatchObject({ name: item.name, models: [], extensions: [], workflows: [] });
  expect(result).not.toHaveProperty('id');
});

test('canceling the picker does not create an environment, and bad files give actionable errors', async () => {
  picker.mockResolvedValueOnce({ canceled: true, assets: null }).mockResolvedValue(picked);
  await expect(pickEnvironment()).resolves.toBeNull();
  expect(mockRead).not.toHaveBeenCalled();
  mockRead
    .mockRejectedValueOnce(new Error('permission denied'))
    .mockResolvedValueOnce('{')
    .mockResolvedValueOnce('{"kind":"comfy-portal-environment","version":99}');
  await expect(pickEnvironment()).rejects.toThrow(/open the file/);
  await expect(pickEnvironment()).rejects.toThrow(/valid JSON/);
  await expect(pickEnvironment()).rejects.toThrow(/version/);
});

test('on iOS errors leave no temporary export and unavailable sharing creates no file', async () => {
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValueOnce(false);
  await expect(shareEnvironment(item)).rejects.toThrow(/unavailable/);
  expect(mockWrite).not.toHaveBeenCalled();
  jest.mocked(Sharing.shareAsync).mockRejectedValueOnce(new Error('closed'));
  await expect(shareEnvironment(item)).rejects.toThrow('closed');
  expect(mockDelete).toHaveBeenCalledTimes(1);
});

test('a legacy link containing credentials never reaches the system share sheet and remains local', async () => {
  const saved = { ...item, extensions: ['https://github.com/owner/repo?token=never-echo'] };
  const unchanged = JSON.stringify(saved);
  await expect(shareEnvironment(saved)).rejects.toThrow(/Remove credentials/);
  expect(Sharing.shareAsync).not.toHaveBeenCalled();
  expect(mockWrite).not.toHaveBeenCalled();
  expect(JSON.stringify(saved)).toBe(unchanged);
});
