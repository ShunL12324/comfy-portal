const { withNativeWind } = require('nativewind/metro');
const path = require('path');
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

const config = getSentryExpoConfig(__dirname);

// Bundle the local help and the published legal sources with native releases.
if (!config.resolver.assetExts.includes('md')) config.resolver.assetExts.push('md');
// The legal sources are the public site's pages in the repo's docs/, outside this app's folder.
config.watchFolders.push(path.resolve(__dirname, '../../docs'));

// ──────────────────────────────────────────────────────────────
// Web-only module resolution hacks
// These overrides only apply when platform === 'web' and fix
// issues that arise from bundling React Native code for the browser.
// ──────────────────────────────────────────────────────────────
// Node core modules for ssh2 (the agent's ssh command); see src/shims/node-ssh2.
const SSH2_PACKAGES = /[\\/]node_modules[\\/](ssh2|asn1|bcrypt-pbkdf|tweetnacl)[\\/]/;
const SSH2_SHIMS = {
  crypto: 'crypto.ts',
  net: 'net.ts',
  dns: 'dns.ts',
  stream: 'stream.ts',
  zlib: 'zlib.ts',
  assert: 'assert.ts',
  fs: 'unavailable.ts',
  path: 'unavailable.ts',
  child_process: 'unavailable.ts',
  tls: 'unavailable.ts',
  http: 'unavailable.ts',
  https: 'unavailable.ts',
  'cpu-features': 'native-binding.ts',
  './crypto/build/Release/sshcrypto.node': 'native-binding.ts',
  './crypto/poly1305.js': 'poly1305.ts',
};

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // just-bash's browser build imports node:zlib for gzip/gunzip; every
  // platform gets the pako implementation of the part it uses.
  if (moduleName === 'node:zlib') {
    return { filePath: path.resolve(__dirname, 'src/shims/node-zlib.ts'), type: 'sourceFile' };
  }
  // ssh2 and its dependencies run on Node core modules; only they get these.
  if (SSH2_PACKAGES.test(context.originModulePath)) {
    const shim = SSH2_SHIMS[moduleName];
    if (shim) return { filePath: path.resolve(__dirname, 'src/shims/node-ssh2', shim), type: 'sourceFile' };
  }
  if (platform === 'web') {
    // ── 1. tslib ESM/CJS interop ──────────────────────────────
    // framer-motion (pulled in via moti) imports tslib's ESM entry
    // which Metro can't resolve correctly. Force the CJS build.
    if (moduleName === 'tslib') {
      return {
        filePath: path.resolve(__dirname, 'node_modules/tslib/tslib.js'),
        type: 'sourceFile',
      };
    }

    // ── 2. zustand ESM import.meta.env issue ──────────────────
    // zustand's ESM build uses import.meta.env which Metro doesn't
    // support. Force the CJS build for zustand and its sub-paths.
    if (moduleName === 'zustand' || moduleName.startsWith('zustand/')) {
      const subpath = moduleName === 'zustand' ? 'index.js' : moduleName.replace('zustand/', '') + '.js';
      const filePath = path.resolve(__dirname, 'node_modules/zustand', subpath);
      return {
        filePath,
        type: 'sourceFile',
      };
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

// react-native-worklets Bundle Mode (react-native-streamdown): it wraps the
// resolver above and writes worklet modules to .worklets/, which Metro must
// watch. The matching Metro patches are in patches/.
const { getBundleModeMetroConfig } = require('react-native-worklets/bundleMode');
config.watchFolders.push(path.resolve(__dirname, 'node_modules/react-native-worklets/.worklets'));

module.exports = withNativeWind(getBundleModeMetroConfig(config), { input: './global.css' });
