import AsyncStorage from '@react-native-async-storage/async-storage';

/** Hold one real Zustand write at the existing in-memory storage boundary. */
export function pauseEnvironmentWrite() {
  const write = jest.mocked(AsyncStorage.setItem);
  const persist = write.getMockImplementation()!;
  let start!: (key: string) => void;
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const started = new Promise<string>((resolve) => {
    start = resolve;
  });
  const wait = new Promise<void>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  write.mockImplementationOnce(async (key, value) => {
    start(key);
    await wait;
    await persist(key, value);
  });
  return { started, finish, reject: () => fail(new Error('fake-private-disk-error')) };
}
