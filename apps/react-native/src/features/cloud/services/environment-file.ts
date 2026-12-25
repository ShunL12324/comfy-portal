import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { generateUUID } from '@/utils/uuid';
import type { Environment } from '../types';
import { environmentFileError, exportEnvironment, parseEnvironmentFile } from '../utils/environment-io';

export async function pickEnvironment() {
  let text: string;
  try {
    const result = await DocumentPicker.getDocumentAsync({
      type: ['application/json', '*/*'],
      copyToCacheDirectory: true,
    });
    if (result.canceled) return null;
    const asset = result.assets[0];
    text = Platform.OS === 'web' ? await (await fetch(asset.uri)).text() : await new File(asset.uri).text();
  } catch {
    throw new Error('Could not open the file. Try choosing it again.');
  }
  try {
    return parseEnvironmentFile(text);
  } catch (error) {
    throw new Error(environmentFileError(error));
  }
}

export function environmentFilename(input: string) {
  const name = Array.from(input.replace(/[\\/:*?"<>|%#]/g, '-').trim())
    .slice(0, 56)
    .join('');
  return (name || 'Environment') + '.json';
}

/** Share the same versioned JSON that the Agent exports and the file picker accepts. */
export async function shareEnvironment(environment: Environment) {
  const json = exportEnvironment(environment);
  const filename = environmentFilename(environment.name);
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is unavailable on this device.');
  const directory = new Directory(Paths.cache, 'environments', generateUUID());
  directory.create({ intermediates: true });
  const file = new File(directory, filename);
  try {
    file.write(json);
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      UTI: 'public.json',
      dialogTitle: 'Export environment',
    });
  } finally {
    // Android can return as soon as the target is chosen. Its recipient still needs the cached file.
    if (Platform.OS === 'ios' && directory.exists) directory.delete();
  }
}
