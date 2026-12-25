// https://docs.expo.dev/guides/using-eslint/
/* global __dirname */
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const path = require('path');
const loadConfig = require('tailwindcss/loadConfig');
const resolveConfig = require('tailwindcss/resolveConfig');
const tokens = require('./eslint-rules');
// The spacing steps Tailwind actually generates from designTokens, loaded the
// way Tailwind loads its own config (which requires the TypeScript token file).
const spacingKeys = Object.keys(resolveConfig(loadConfig(path.join(__dirname, 'tailwind.config.js'))).theme.padding);
// The same loader reads the TypeScript token module that config requires.
const { designTokens } = loadConfig(path.join(__dirname, 'src/constants/design-tokens.ts'));
const heights = Object.values(designTokens.height);

// Design values come from designTokens, useDesign() and the semantic Tailwind
// aliases. The files that define those tokens, and tests, are the only places
// allowed to spell values out. Some entries sit outside the linted `files` and
// are listed only to declare the exemption.
const tokenExempt = [
  'src/constants/design-tokens.ts',
  'src/constants/colors.ts',
  'src/components/ui/gluestack-ui-provider/**',
  'tailwind.config.js',
  '**/*.test.{ts,tsx}',
  '**/__tests__/**',
];
// Type sizes are set only through these components' token-backed props.
const textComponents = ['Copy', 'Status', 'Text', 'Heading'];

module.exports = defineConfig([
  expoConfig,
  {
    // tools/ is gitignored scratch space and holds a Python virtualenv whose
    // vendored JS was being linted — nearly every problem `eslint .` reported
    // came from there, which buried the real ones.
    ignores: ['dist/*', 'tools/**', 'ios/**', 'android/**', '.expo/**'],
  },
  {
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: tokenExempt,
    plugins: { tokens },
    rules: {
      'tokens/no-literal-style-values': ['error', { heights }],
      'tokens/no-literal-colors': 'error',
      'tokens/no-raw-classes': ['error', { spacingKeys }],
      'tokens/no-raw-font-size': ['error', { textComponents }],
      'tokens/no-raw-icon-size': 'error',
    },
  },
  {
    // Gluestack's generated components: numbered colour steps are the token
    // layer itself, and Tailwind's size scale will be generated from designTokens (T62).
    files: ['src/components/ui/*/**/*.{ts,tsx}', 'src/components/ui/*.tsx'],
    ignores: [...tokenExempt, 'src/components/ui/design-system/**'],
    rules: {
      'tokens/no-raw-classes': ['error', { allowScaleSteps: true, spacingKeys }],
      'tokens/no-raw-font-size': ['error', { textComponents, allowSizeClasses: true }],
    },
  },
  {
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: [
      ...tokenExempt,
      'src/components/ui/text/native-text.tsx',
      'src/components/self-ui/adaptive-sheet-components/index.tsx',
    ],
    rules: { 'tokens/no-unmanaged-fonts': 'error' },
  },
  {
    // Destructive buttons: only the shared overlay components style them.
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: [...tokenExempt, 'src/components/ui/design-system/**', 'src/components/self-ui/confirm-dialog/**'],
    rules: { 'tokens/no-adhoc-destructive-action': 'error' },
  },
  {
    // A sheet's actions end its content. Pinned footers only where a commit
    // must stay in view over content that changes under it; static, never destructive.
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: tokenExempt,
    rules: {
      'tokens/no-pinned-sheet-footer': [
        'error',
        {
          allow: [
            // Sheet's own `footer` prop, which renders the footer for the callers below.
            'src/components/ui/design-system/overlays.tsx',
            // Prompt editor: field navigation and Done stay paired above the keyboard.
            'src/features/comfy-node/components/prompt-focus/prompt-focus-context.tsx',
            // R2 connection picker and forms keep a single commit visible over the results or keyboard.
            'src/features/server/components/connections-sheet.tsx',
            'src/features/server/components/add-server-modal.tsx',
            'src/features/server/components/edit-server-modal.tsx',
            // History step: the counted "Add 2 workflows" over a searchable multi-select list.
            'src/features/workflow/components/import-workflow-modal.tsx',
            'src/features/workflow/components/edit-workflow-modal.tsx',
            // Run panel's Assistant tab: the chat composer over the transcript (a workspace panel, never dismissed).
            'src/app/workflow/[serverId]/run/[workflowId].tsx',
          ],
        },
      ],
    },
  },
  {
    // UI code never reads a key's value: screens, shared components and
    // feature components render from the key index and change keys through features/keys/services/keys.ts.
    files: ['src/app/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}', 'src/features/*/components/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**'],
    plugins: { tokens },
    rules: { 'tokens/no-secret-read-in-ui': 'error' },
  },
  {
    // One surface rule: content groups are filled cards with rules between rows and
    // no outline; edges mean controls. Reports a full outline in a decorative role (`line`, `subtle`, `faint`)
    // outside the control files listed here, each with its reason.
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: [...tokenExempt, 'src/components/ui/!(design-system)/**'],
    rules: {
      'tokens/no-outlined-content': [
        'error',
        {
          allow: [
            // The field edge every input and selector carries (surface-system.md, Field edges).
            'src/components/ui/design-system/field-chrome.tsx',
            // Filter chips: controls whose edge marks them (sheets.md §2.2).
            'src/components/ui/design-system/filter-chips.tsx',
            // The glass hairline of floating chrome.
            'src/components/ui/design-system/glass-surface.tsx',
            // Menus and toasts float over the page: an overlay's edge, not a content group (sheets.md §2.9, §2.10).
            'src/components/ui/design-system/popover-menu.tsx',
            'src/features/gallery/components/media-selection-menu.tsx',
            'src/utils/toast.tsx',
            // A colour swatch needs an edge even when its fill matches the workspace.
            'src/features/comfy-node/components/node/common/color-field.tsx',
            // The assistant transcript, composer, activity bar, code blocks,
            // tables, tool runs and the app's cards keep design.md's chat styling, a decision of their own.
            'src/components/ui/design-system/use-markdown-style.ts',
            'src/features/ai-assistant/components/agent-chat/agent-chat.tsx',
            'src/features/ai-assistant/components/agent-chat/chat-input.tsx',
            'src/features/ai-assistant/components/agent-chat/chat-message-bubble.tsx',
            'src/features/ai-assistant/components/agent-live-bar.tsx',
            'src/features/keys/components/key-needed-card.tsx',
          ],
        },
      ],
    },
  },
  {
    // Haptics have four verbs: every vibration goes through
    // `utils/haptics.ts`, which keeps web silent and merges drag ticks.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/utils/haptics.ts', '**/*.test.{ts,tsx}', '**/__tests__/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [{ name: 'expo-haptics', message: 'Use `haptics` from @/utils/haptics (four verbs, web off).' }] },
      ],
    },
  },
  {
    // Touch targets: a tappable reaches its platform minimum through
    // `t.height.*` and `touchSlop()`, never a rem height (`h-11` is 38.5 here) or slop written in numbers.
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: [...tokenExempt, 'src/components/ui/!(design-system)/**'],
    rules: {
      'tokens/touch-target': 'error',
    },
  },
  {
    // One close button: the shared round ✕, on tall sheets (a snap point of 85 % or more)
    // through SheetHeader / Sheet, and on the full-screen modals listed here. No other ✕, no text Close or Done in
    // a sheet header. The design system's own definitions are exempt.
    files: ['src/{app,components,features,hooks,utils}/**/*.{ts,tsx}'],
    ignores: [
      ...tokenExempt,
      'src/components/ui/!(design-system)/**',
      'src/components/ui/design-system/overlays.tsx',
      'src/components/ui/design-system/close-button.tsx',
    ],
    rules: {
      'tokens/no-adhoc-close': [
        'error',
        {
          fullScreen: [
            // The full-screen Run error replaces Generate inline. Its dismiss action restores the toolbar.
            'src/features/generation/components/run-feedback.tsx',
            // The full-screen Run inspector has its own draggable, measured header.
            'src/features/comfy-node/components/node-display/run-panel.tsx',
            // Side-by-side and aligned comparisons use the viewer's full-screen presentation.
            'src/features/generation/components/media-preview/result-compare.tsx',
            // The media viewer, full screen over black.
            // The full-screen assistant floats above Run, the open print or the selected context.
            'src/features/ai-assistant/components/assistant-menu.tsx',
            'src/features/gallery/components/media-viewer/index.tsx',
            // Run history, a full-height native form sheet with no grabber row of its own (style-audit decision 4.3).
            'src/app/workflow/[serverId]/run/history.tsx',
          ],
        },
      ],
    },
  },
  {
    // Settings pages don't overlap: the AI provider key is the AI assistant's
    // (its feature and settings page, with the key service and the vault's catalogue); Cloud accounts is retired.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', '**/__tests__/**'],
    plugins: { tokens },
    rules: {
      'tokens/settings-ownership': [
        'error',
        {
          aiKeyOwners: [
            'src/features/ai-assistant/',
            'src/app/settings/ai-assistant/',
            'src/features/keys/',
            'src/services/secrets/',
          ],
          retiredRoutes: ['/settings/cloud-gpu'],
        },
      ],
    },
  },
]);
