/**
 * The system opens this URL solely to wake expo-sharing. The root share hook owns
 * navigation once the attachment is resolved. A second redirect here could race
 * the share and replace Run with Home, or disturb a page for a non-image share.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return /^comfyportal:\/{2,3}expo-sharing\/?(?:[?#].*)?$/i.test(path) ? null : path;
}
