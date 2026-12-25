#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IOS_DIR="$ROOT_DIR/apps/ios"
PROJ="$IOS_DIR/ComfyPortal.xcodeproj"
SCHEME="ComfyPortal"
DERIVED="${IOS_DERIVED_DATA:-$IOS_DIR/.derivedData}"
OUT_DIR="${IOS_OUT_DIR:-$IOS_DIR/build}"

MODE="${1:-test}"
SIM_DEST="${IOS_SIM_DESTINATION:-generic/platform=iOS Simulator}"

pick_simulator_destination() {
  if [[ -n "${IOS_SIM_UDID:-}" ]]; then
    echo "platform=iOS Simulator,id=${IOS_SIM_UDID}"
    return
  fi
  # Always the same one on the same Mac: a running iPhone, else the newest iOS, there a Pro. The tests hold positions against
  # the screen of an ordinary iPhone, so not iPhone Duo; it can be named with IOS_SIM_UDID.
  local udid
  udid="$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
found = []
for runtime, devices in json.load(sys.stdin)["devices"].items():
    version = re.search(r"iOS-([\d-]+)$", runtime)
    for device in devices if version else []:
        name = device["name"]
        if device["isAvailable"] and "iPhone" in name and "Duo" not in name:
            found.append((device["state"] == "Booted", [int(n) for n in version[1].split("-")], name.endswith("Pro"), name, device["udid"]))
print(max(found)[-1] if found else "")
')"
  if [[ -z "$udid" ]]; then
    echo "No available iPhone Simulator found" >&2
    exit 1
  fi
  echo "platform=iOS Simulator,id=${udid}"
}

generate_project() {
  if command -v xcodegen >/dev/null 2>&1; then
    echo "[ios-build] Running xcodegen..."
    (cd "$IOS_DIR" && xcodegen generate)
  elif [[ ! -d "$PROJ" ]]; then
    echo "xcodegen not installed and $PROJ missing" >&2
    exit 1
  fi
}

verify_bundle_assets() {
  local app_path="$1"
  echo "[ios-build] Verifying bundled data, default covers and AppIcon in $app_path..."
  python3 - "$app_path" "$IOS_DIR" <<'PY'
import json, os, plistlib, sys

app_path, ios_dir = sys.argv[1], sys.argv[2]
plist_path = os.path.join(app_path, "Info.plist")
with open(plist_path, "rb") as f:
    plist = plistlib.load(f)

bundled = {os.path.basename(name) for _, _, names in os.walk(app_path) for name in names}
missing = [name for name in ("NodeCatalog.json", "PortalDocsBundle.json") if name not in bundled]
if missing:
    sys.exit(f"ERROR: missing in .app bundle: {missing}")
covers = [name for name in os.listdir(os.path.join(ios_dir, "Resources/DefaultCovers")) if name.endswith(".jpg")]
lost = [name for name in covers if name not in bundled]
if not covers or lost:
    sys.exit(f"ERROR: default covers missing in .app bundle: {lost or 'all'}")

icon_path = os.path.join(ios_dir, "Resources/AppIcon.icon")
with open(os.path.join(icon_path, "icon.json"), "r", encoding="utf-8") as f:
    layers = [layer["image-name"] for group in json.load(f)["groups"] for layer in group["layers"]]
lost = [name for name in layers if not os.path.isfile(os.path.join(icon_path, "Assets", name))]
if not layers or lost:
    sys.exit(f"ERROR: AppIcon.icon has no layers or misses their pictures: {lost}")

icons = (plist.get("CFBundleIcons") or {}).get("CFBundlePrimaryIcon") or {}
if icons.get("CFBundleIconName") != "AppIcon":
    sys.exit(f"ERROR: CFBundlePrimaryIcon.CFBundleIconName missing or wrong: {icons}")
if not os.path.isfile(os.path.join(app_path, "Assets.car")):
    sys.exit("ERROR: compiled Assets.car missing in .app bundle")
has_icon_png = any(name.startswith("AppIcon") and name.endswith(".png") for name in os.listdir(app_path))
if not has_icon_png:
    sys.exit("ERROR: compiled AppIcon*.png missing in .app bundle")

print(f"[ios-build] Verified {len(covers)} default covers + compiled AppIcon in {app_path}")
PY
}

# The app has to be the one in the store: same identifier, App Group and URL scheme. An embedded extension belongs to it and has its version.
verify_identity() {
  local app_path="$1"
  echo "[ios-build] Verifying identity and signature of $app_path..."
  codesign --verify --deep --strict "$app_path"
  python3 - "$app_path" <<'PY'
import glob, os, plistlib, subprocess, sys

APP_ID = "com.sillyl12324.comfy-portal"
GROUP = "group.com.sillyl12324.comfy-portal"
app = sys.argv[1]
known = {"ComfyPortal.app": APP_ID, "ComfyPortalShareExtension.appex": f"{APP_ID}.expo-sharing-extension"}
versions = set()
for path in (app, *glob.glob(os.path.join(app, "PlugIns/*.appex"))):
    identifier = known[os.path.basename(path)]
    with open(os.path.join(path, "Info.plist"), "rb") as f:
        info = plistlib.load(f)
    signed = plistlib.loads(subprocess.run(["codesign", "-d", "--entitlements", "-", "--xml", path], check=True, capture_output=True).stdout)
    if info["CFBundleIdentifier"] != identifier or not signed["application-identifier"].endswith("." + identifier):
        sys.exit(f"ERROR: {path} is {info['CFBundleIdentifier']}, signed as {signed['application-identifier']}")
    if signed.get("com.apple.security.application-groups") != [GROUP]:
        sys.exit(f"ERROR: {path} is not in {GROUP}")
    if not os.path.isfile(os.path.join(path, "PrivacyInfo.xcprivacy")):
        sys.exit(f"ERROR: PrivacyInfo.xcprivacy missing in {path}")
    versions.add((info["CFBundleShortVersionString"], info["CFBundleVersion"]))
    if path == app:
        schemes = [s for t in info["CFBundleURLTypes"] for s in t["CFBundleURLSchemes"]]
if len(versions) != 1:
    sys.exit(f"ERROR: app and extensions differ in version: {versions}")
if schemes != ["comfyportal"]:
    sys.exit(f"ERROR: URL schemes are {schemes}")
version, build = versions.pop()
print(f"[ios-build] {APP_ID} {version} ({build}), get-task-allow={signed.get('get-task-allow', False)}")
PY
}

# Export options for the App Store ($1) for the archived app ($2), signed with the newest App Store profile of each target on this Mac. By file and not
# by name: `match` gives every profile of an identifier the same name, and an older one has another App Group.
write_store_export_options() {
  python3 - "$1" "$2" <<'PY'
import datetime, glob, hashlib, os, plistlib, subprocess, sys

TEAM = "QUVB58SSQ7"
GROUP = "group.com.sillyl12324.comfy-portal"
identifiers = []
for path in (sys.argv[2], *glob.glob(os.path.join(sys.argv[2], "PlugIns/*.appex"))):
    with open(os.path.join(path, "Info.plist"), "rb") as f:
        identifiers.append(plistlib.load(f)["CFBundleIdentifier"])
folders = ("~/Library/Developer/Xcode/UserData/Provisioning Profiles", "~/Library/MobileDevice/Provisioning Profiles")
owned = subprocess.run(["security", "find-identity", "-v", "-p", "codesigning"], check=True, capture_output=True, text=True).stdout
now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
profiles, certificates = {}, set()
for identifier in identifiers:
    found = []
    for path in (p for folder in folders for p in glob.glob(os.path.join(os.path.expanduser(folder), "*.mobileprovision"))):
        profile = plistlib.loads(subprocess.run(["security", "cms", "-D", "-i", path], check=True, capture_output=True).stdout)
        rights = profile["Entitlements"]
        if (rights["application-identifier"] != f"{TEAM}.{identifier}" or rights.get("get-task-allow") or "ProvisionedDevices" in profile
                or rights.get("com.apple.security.application-groups") != [GROUP] or profile["ExpirationDate"] < now):
            continue
        for der in profile["DeveloperCertificates"]:
            fingerprint = hashlib.sha1(der).hexdigest().upper()
            if fingerprint in owned:
                found.append((profile["CreationDate"], profile["UUID"], fingerprint))
    if not found:
        sys.exit(f"ERROR: no App Store profile for {identifier} with {GROUP} and its certificate on this Mac")
    _, profiles[identifier], fingerprint = max(found)
    certificates.add(fingerprint)
if len(certificates) != 1:
    sys.exit(f"ERROR: the App Store profiles are for different certificates: {certificates}")
with open(sys.argv[1], "wb") as f:
    plistlib.dump({
        "method": "app-store-connect", "destination": "export", "teamID": TEAM, "signingStyle": "manual",
        "signingCertificate": certificates.pop(), "provisioningProfiles": profiles,
        "uploadSymbols": True, "manageAppVersionAndBuildNumber": False,
    }, f)
PY
}

lint_design_tokens() {
  echo "[ios-build] Checking iOS UI design-token rules in apps/ios/Sources/Features..."
  python3 - "$IOS_DIR/Sources" <<'PY'
import os, re, sys

sources_dir = sys.argv[1]
features_dir = os.path.join(sources_dir, "Features")

# Rules applied to ALL Swift sources (except DesignSystem where noted)
all_rules = [
    ("SF Symbols (Image(systemName:))", re.compile(r'Image\s*\(\s*systemName:')),
    ("SF Symbols (systemImage:)", re.compile(r'\bsystemImage\s*:')),
    ("SF Symbols (UIImage(systemName:))", re.compile(r'UIImage\s*\(\s*systemName:')),
    ("Stringly-typed PortalIcon(name:)", re.compile(r'PortalIcon\s*\(\s*name\s*:')),
    ("Removed fake glass (haloGlassBackground/HaloGlassSurfaceModifier/HaloGlassCapsule)", re.compile(r'\b(haloGlassBackground|HaloGlassSurfaceModifier|HaloGlassCapsule)\b')),
    ("Custom spring parameters (use PortalMotion / system curves)", re.compile(r'\.spring\s*\(\s*(response|duration|mass|stiffness)\s*:|interpolatingSpring\s*\(')),
]

# Strict rules applied to Features/ (DesignSystem exempt)
feature_rules = [
    ("Hardcoded PortalTheme.sans(number)", re.compile(r'PortalTheme\.sans\s*\(\s*[0-9]')),
    ("Hardcoded PortalTheme.mono(number)", re.compile(r'PortalTheme\.mono\s*\(\s*[0-9]')),
    ("Hardcoded cornerRadius literal", re.compile(r'cornerRadius:\s*[0-9]')),
    ("Hardcoded Color(red:)", re.compile(r'Color\s*\(\s*red:')),
    ("Physical UIScreen.main.bounds", re.compile(r'UIScreen\.main\.bounds')),
    ("Removed PortalPrimaryButton/PortalActionButton", re.compile(r'\b(PortalPrimaryButton|PortalActionButton|PortalRowPressStyle)\b')),
]

violations = []

for root, _, files in os.walk(sources_dir):
    for name in sorted(files):
        if not name.endswith(".swift"):
            continue
        path = os.path.join(root, name)
        rel = os.path.relpath(path, sources_dir)
        in_features = path.startswith(features_dir + os.sep)
        with open(path, "r", encoding="utf-8") as f:
            for lineno, line in enumerate(f, 1):
                stripped = line.strip()
                if stripped.startswith("//") or "ios-lint:allow" in line:
                    continue
                for label, pattern in all_rules:
                    if pattern.search(line):
                        violations.append(f"{rel}:{lineno}: [{label}] {stripped}")
                if in_features:
                    for label, pattern in feature_rules:
                        if pattern.search(line):
                            violations.append(f"{rel}:{lineno}: [{label}] {stripped}")

if violations:
    print(f"[ios-build] FAIL: {len(violations)} design-token violation(s) found:", file=sys.stderr)
    for v in violations[:80]:
        print("  " + v, file=sys.stderr)
    if len(violations) > 80:
        print(f"  ... and {len(violations) - 80} more", file=sys.stderr)
    sys.exit(1)

print("[ios-build] Design-token guard passed (0 violations).")
PY
}

mkdir -p "$OUT_DIR"

case "$MODE" in
  lint)
    lint_design_tokens
    ;;
  generate)
    generate_project
    ;;
  build)
    lint_design_tokens
    generate_project
    echo "[ios-build] Building iOS Simulator ($SIM_DEST)..."
    xcodebuild \
      -project "$PROJ" \
      -scheme "$SCHEME" \
      -configuration Debug \
      -destination "$SIM_DEST" \
      -derivedDataPath "$DERIVED" \
      CODE_SIGNING_ALLOWED=NO \
      build
    APP_PATH="$(find "$DERIVED/Build/Products/Debug-iphonesimulator" -maxdepth 2 -name "ComfyPortal.app" | head -n 1)"
    if [[ -n "$APP_PATH" ]]; then
      rm -rf "$OUT_DIR/ComfyPortal-Simulator.app"
      cp -R "$APP_PATH" "$OUT_DIR/ComfyPortal-Simulator.app"
      verify_bundle_assets "$OUT_DIR/ComfyPortal-Simulator.app"
      echo "[ios-build] Artifact: $OUT_DIR/ComfyPortal-Simulator.app"
    fi
    ;;
  test)
    lint_design_tokens
    generate_project
    DEST="$(pick_simulator_destination)"
    echo "[ios-build] Running tests on $DEST..."
    rm -rf "$OUT_DIR/TestResults.xcresult"
    xcodebuild \
      -project "$PROJ" \
      -scheme "$SCHEME" \
      -configuration Debug \
      -destination "$DEST" \
      -derivedDataPath "$DERIVED" \
      -resultBundlePath "$OUT_DIR/TestResults.xcresult" \
      CODE_SIGNING_ALLOWED=NO \
      test
    ;;
  archive-signed)
    lint_design_tokens
    generate_project
    echo "[ios-build] Archiving signed Release (no upload)..."
    rm -rf "$OUT_DIR/ComfyPortal.xcarchive"
    xcodebuild \
      -project "$PROJ" \
      -scheme "$SCHEME" \
      -configuration Release \
      -destination "generic/platform=iOS" \
      -derivedDataPath "$DERIVED" \
      -archivePath "$OUT_DIR/ComfyPortal.xcarchive" \
      -allowProvisioningUpdates \
      archive
    verify_bundle_assets "$OUT_DIR/ComfyPortal.xcarchive/Products/Applications/ComfyPortal.app"
    verify_identity "$OUT_DIR/ComfyPortal.xcarchive/Products/Applications/ComfyPortal.app"
    echo "[ios-build] Signed archive ready: $OUT_DIR/ComfyPortal.xcarchive"
    ;;
  export-store)
    echo "[ios-build] Exporting the App Store package from $OUT_DIR/ComfyPortal.xcarchive (no upload)..."
    rm -rf "$OUT_DIR/store"
    mkdir -p "$OUT_DIR/store"
    write_store_export_options "$OUT_DIR/store/ExportOptions.plist" "$OUT_DIR/ComfyPortal.xcarchive/Products/Applications/ComfyPortal.app"
    xcodebuild -exportArchive \
      -archivePath "$OUT_DIR/ComfyPortal.xcarchive" \
      -exportPath "$OUT_DIR/store" \
      -exportOptionsPlist "$OUT_DIR/store/ExportOptions.plist"
    UNPACKED="$(mktemp -d "$OUT_DIR/store/check.XXXXXX")"
    ditto -x -k "$OUT_DIR/store/ComfyPortal.ipa" "$UNPACKED"
    verify_identity "$UNPACKED/Payload/ComfyPortal.app"
    rm -rf "$UNPACKED"
    echo "[ios-build] App Store package ready: $OUT_DIR/store/ComfyPortal.ipa"
    ;;
  archive-unsigned)
    lint_design_tokens
    generate_project
    echo "[ios-build] Archiving unsigned Release (CI verification, no upload)..."
    rm -rf "$OUT_DIR/ComfyPortal-unsigned.xcarchive"
    xcodebuild \
      -project "$PROJ" \
      -scheme "$SCHEME" \
      -configuration Release \
      -destination "generic/platform=iOS" \
      -derivedDataPath "$DERIVED" \
      -archivePath "$OUT_DIR/ComfyPortal-unsigned.xcarchive" \
      CODE_SIGNING_ALLOWED=NO \
      CODE_SIGNING_REQUIRED=NO \
      CODE_SIGN_IDENTITY="" \
      archive
    verify_bundle_assets "$OUT_DIR/ComfyPortal-unsigned.xcarchive/Products/Applications/ComfyPortal.app"
    echo "[ios-build] Unsigned archive ready: $OUT_DIR/ComfyPortal-unsigned.xcarchive"
    ;;
  *)
    echo "Usage: $0 [lint|generate|build|test|archive-signed|export-store|archive-unsigned]" >&2
    exit 2
    ;;
esac
