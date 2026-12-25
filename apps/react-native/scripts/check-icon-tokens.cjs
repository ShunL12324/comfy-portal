const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const typescript = require('typescript');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const load = require('tailwindcss/loadConfig');
const { cssToReactNativeRuntime } = require('react-native-css-interop/css-to-rn');
// Check every runtime module, including pages outside the normal ESLint globs.
function checkIconImports() {
  const manifest = require('../package.json');
  const externalSet = /^(?:lucide-react-native|@expo\/vector-icons|react-native-vector-icons)(?:\/|$)/;
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
    assert(!externalSet.test(name), 'Use the Portal icon set instead of ' + name);
  }
  const source = path.resolve('src');
  for (const file of typescript.sys.readDirectory(source, ['.ts', '.tsx', '.js', '.jsx'])) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/(?:lucide-react-native|vector-icons)/.test(text)) continue;
    const { importedFiles } = typescript.preProcessFile(text, true, true);
    for (const { fileName } of importedFiles) {
      assert(!externalSet.test(fileName), file + ' must import icons from @/constants/icons');
    }
  }
}

(async () => {
  checkIconImports();
  const config = load(path.resolve('tailwind.config.js'));
  const { designTokens } = load(path.resolve('src/constants/design-tokens.ts'));
  const opacityClasses = Object.keys(designTokens.opacity).map((role) => `opacity-${role}`);
  const stateClasses = [
    'active:opacity-pressed',
    'data-[disabled=true]:opacity-disabled',
    'data-[hover=true]:data-[disabled=true]:opacity-disabled',
  ];
  config.content = [
    {
      raw: Object.keys(designTokens.icon)
        .map((k) => `size-icon-${k}`)
        .concat('gap-icon-label', opacityClasses, stateClasses)
        .join(' '),
    },
  ];
  config.safelist = [];
  const result = await postcss([tailwind(config)]).process('@tailwind utilities;', { from: undefined });
  for (const [role, size] of Object.entries(designTokens.icon)) {
    const rule = result.root.nodes.find((n) => n.selector === `.size-icon-${role}`);
    assert.ok(rule, `Missing icon class ${role}`);
    for (const key of ['width', 'height']) assert.equal(rule.nodes.find((n) => n.prop === key)?.value, `${size}px`);
  }
  const gap = result.root.nodes.find((n) => n.selector === '.gap-icon-label');
  assert.equal(gap?.nodes.find((n) => n.prop === 'gap')?.value, `${designTokens.layout.iconLabel}px`);
  for (const [role, value] of Object.entries(designTokens.opacity)) {
    const rule = result.root.nodes.find((n) => n.selector === `.opacity-${role}`);
    assert.equal(rule?.nodes.find((n) => n.prop === 'opacity')?.value, String(value), `opacity-${role}`);
  }
  const { rules } = cssToReactNativeRuntime(result.css, {});
  for (const name of stateClasses) assert.ok(rules[name], `Missing native state class: ${name}`);
  console.log('Icon and opacity utilities compile to their shared tokens, including native press and disabled states.');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
