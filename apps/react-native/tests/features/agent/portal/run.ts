import { portal } from '@/features/agent/sandbox/commands/portal';
import { Bash } from 'just-bash/browser';

// Keep native SSH inert in the command test shell.
jest.mock('@/services/ssh-keys', () => ({
  ensureSshKeyPair: jest.fn(async () => ({ privateKeyPem: '', publicKeyOpenSsh: '' })),
}));
jest.mock('@dylankenneally/react-native-ssh-sftp', () => ({ connectWithKey: jest.fn() }));

/** A shell with only portal (and the built-ins), as the agent sees it. */
export function shell() {
  const bash = new Bash({ customCommands: [portal], defenseInDepth: false });
  return async (command: string) => {
    const result = await bash.exec(command);
    let json: any;
    try {
      json = JSON.parse(result.stdout);
    } catch {
      json = undefined;
    }
    return { ...result, json };
  };
}
