import { Buffer } from 'buffer';
import { Image } from 'expo-image';
import { Platform } from 'react-native';

/**
 * Compare structure at the scale of the print. The ThumbHash luma coefficients
 * describe where edges are without carrying the original colour or brightness.
 * Ignore ramps (sky, lighting) and the two quantisation bins around zero.
 * Uncertain matches keep the independent, full-photo turn.
 */
export function aligned(a: string, b: string) {
  const left = Buffer.from(a, 'base64');
  const right = Buffer.from(b, 'base64');
  if (left.length < 6 || right.length !== left.length) return false;
  // Transparent layers, different grids, or no contrast.
  if ((left[2] | right[2]) & 128 || left[2] >> 2 === 0 || right[2] >> 2 === 0) return false;
  if ((left[3] & 7) !== (right[3] & 7) || (left[4] ^ right[4]) & 128) return false;
  const short = left[3] & 7;
  const [width, height] = left[4] & 128 ? [7, short] : [short, 7];
  function luma(bytes: Buffer, i: number) {
    const v = (bytes[5 + (i >> 1)] >> ((i & 1) * 4)) & 15;
    return v >= 8 ? v - 8 : v - 7;
  }
  let aa = 0,
    bb = 0,
    ab = 0,
    k = 0,
    joint = 0;
  for (let y = 0; y < height; y++) {
    for (let x = Number(y === 0); x * height < width * (height - y); x++, k++) {
      if (5 + (k >> 1) >= left.length) return false;
      if (x + y < 3) continue;
      const l = luma(left, k),
        r = luma(right, k);
      aa += l * l;
      bb += r * r;
      ab += l * r;
      if (l * r > 0) joint++;
    }
  }
  return joint >= 3 && Math.min(aa, bb) >= 30 && ab > 0.65 * Math.sqrt(aa * bb);
}

async function outline(uri: string) {
  const sample = await Image.loadAsync(uri, { maxWidth: 100, maxHeight: 100 });
  try {
    // Both views must actually show the same crop. Avoid any overlap when
    // the cover fills the box and the displayed photo has letterboxing.
    if (!sample.height || Math.abs(sample.width / sample.height - 4 / 5) > 0.018) return;
    return await Image.generateThumbhashAsync(sample);
  } finally {
    sample.release();
  }
}

/** Local, transient and fail-open. A slow decoder never holds up a turn.
 * No network access, thumbnail files or retained hashes. */
export function relatedPrints(from: string | undefined, to: string | undefined, automatic = false) {
  if (
    Platform.OS === 'web' ||
    !from?.startsWith('file:///') ||
    !to?.startsWith('file:///') ||
    from === to ||
    !Image?.loadAsync ||
    !Image.generateThumbhashAsync
  )
    return;
  return new Promise<boolean>((resolve) => {
    // Only the automatic contact-to-contact handoff may use the decode
    // budget for two cold local files. Never delay a tap for the second one.
    const fallback = setTimeout(() => resolve(false), automatic ? 155 : 90);
    Promise.all([outline(from), outline(to)])
      .then(([a, b]) => resolve(!!a && !!b && aligned(a, b)))
      .catch(() => resolve(false))
      .finally(() => clearTimeout(fallback));
  });
}
