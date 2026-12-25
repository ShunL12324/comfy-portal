/**
 * Width / height of media already decoded somewhere in the app. Grid
 * tiles and viewer pages report what they load, so the viewer can size its
 * opening and closing transitions before its own page has loaded.
 */
const aspects = new Map<string, number>();

// Two saved results can share a server URL. A late load for the previous
// record must not change the fitted frame of the current one.
function key(uri: string, assetId?: string) {
  return assetId ? JSON.stringify([assetId, uri]) : uri;
}

export function rememberAspect(uri: string, width: number, height: number, assetId?: string) {
  if (width > 0 && height > 0) aspects.set(key(uri, assetId), width / height);
}

export function knownAspect(uri: string, assetId?: string): number | undefined {
  return aspects.get(key(uri, assetId));
}
