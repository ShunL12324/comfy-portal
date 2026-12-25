import * as Crypto from 'expo-crypto';

/** A new seed: 32 bits of entropy is ample for picking one; only the cap (`MAX_SEED`) matters. */
export const generateRandomSeed = () => {
  const buffer = new Uint32Array(1);
  Crypto.getRandomValues(buffer);
  return buffer[0];
};
