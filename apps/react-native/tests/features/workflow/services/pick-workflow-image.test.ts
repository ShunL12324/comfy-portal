import { pickWorkflowImage, coverSize } from '@/features/workflow/services/pick-workflow-image';
import { showToast } from '@/utils/toast';

const mockPermission = jest.fn();
const mockPick = jest.fn();
const mockSave = jest.fn();
const mockImage = { saveAsync: mockSave, release: jest.fn() };
const mockEdit = {
  crop: jest.fn(),
  resize: jest.fn(),
  renderAsync: jest.fn(async () => mockImage),
  release: jest.fn(),
};
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => mockPermission(),
  launchImageLibraryAsync: () => mockPick(),
}));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => mockEdit },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));

beforeEach(() => {
  jest.clearAllMocks();
  mockPermission.mockResolvedValue({ granted: true });
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'photo.jpg', width: 3000, height: 4000 }] });
  mockSave.mockResolvedValue({ uri: 'cache.jpg' });
});

test.each([
  [1170, 2532],
  [1920, 1080],
  [3120, 1400],
])('preserves the complete frame at %i × %i', (width, height) => {
  const scaled = coverSize(width, height)!;
  expect(Math.max(scaled.width, scaled.height)).toBeLessThanOrEqual(1600);
  expect(Math.abs(scaled.width - (scaled.height * width) / height)).toBeLessThanOrEqual(1.25);
});
test('declining access does not open the picker or change the thumbnail', async () => {
  mockPermission.mockResolvedValueOnce({ granted: false });
  expect(await pickWorkflowImage()).toBeUndefined();
  expect(mockPick).not.toHaveBeenCalled();
  expect(showToast.error).toHaveBeenCalledWith('Photos access needed', expect.any(String));
});
test('a large photo is scaled to a temporary preview without writing to the workflow pool', async () => {
  expect(await pickWorkflowImage()).toBe('cache.jpg');
  expect(mockEdit.crop).not.toHaveBeenCalled();
  expect(mockEdit.resize).toHaveBeenCalledWith({ width: 1200, height: 1600 });
  expect(mockEdit.release).toHaveBeenCalledTimes(1);
  expect(mockImage.release).toHaveBeenCalledTimes(1);
});
test('picker cancellation is quiet, image processing errors release both native objects', async () => {
  mockPick.mockResolvedValueOnce({ canceled: true, assets: null });
  expect(await pickWorkflowImage()).toBeUndefined();
  expect(showToast.error).not.toHaveBeenCalled();
  mockSave.mockRejectedValueOnce(new Error());
  expect(await pickWorkflowImage()).toBeUndefined();
  expect(mockEdit.release).toHaveBeenCalledTimes(1);
  expect(mockImage.release).toHaveBeenCalledTimes(1);
  expect(showToast.error).toHaveBeenCalledTimes(1);
});
