# Shared Assets & Licenses

- **Typography**:
  - The native client uses the system fonts, SF Pro and SF Mono. It bundles no font files.
  - The Expo app bundles Inter and IBM Plex (Sans and Mono) under the SIL Open Font License 1.1. The licences are next to the fonts in `apps/react-native/assets/fonts/`.
- **Icons (`apps/ios/Sources/DesignSystem/Icons/`)**: the `PortalGlyph` set is drawn for Comfy Portal on a 24-unit grid, based on the Expo app’s own icons. No icon files are bundled.
- **App Icons**:
  - The native app (bundle ID `com.sillyl12324.comfy-portal`) uses `apps/ios/Resources/AppIcon.icon`, an Icon Composer document. It is redrawn from the Expo app’s own icon (`apps/react-native/assets/images/icon.png`): the same four arcs of a C on a white disc.
- **Fixtures & Sample Workflows**:
  - All JSON workflows and `/object_info` fixtures under `shared/fixtures/` are synthetic ComfyUI API-format test fixtures created for Comfy Portal automated testing and isolated simulator verification. No real user media, prompts, or server data are stored in this repository.
- **Pictures**: the default covers (`apps/ios/Resources/DefaultCovers/`), the Expo app’s illustrations and the pictures and clips of the demo server (`shared/demo-server/content/`) were made for Comfy Portal. The people in them do not exist.
