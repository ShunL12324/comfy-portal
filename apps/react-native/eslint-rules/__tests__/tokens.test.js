const { describe } = require('@jest/globals');
const path = require('path');
const { RuleTester } = require('eslint');
const { rules } = require('..');

const tester = new RuleTester({
  languageOptions: {
    parser: require('@typescript-eslint/parser'),
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

describe('tokens/no-literal-style-values', () => {
  tester.run('no-literal-style-values', rules['no-literal-style-values'], {
    valid: [
      'const s = { padding: t.layout.inset, gap: t.layout.related, borderRadius: t.radius.panel };',
      'const s = { margin: 0, paddingTop: -0, borderTopLeftRadius: 0 };',
      'const s = { borderWidth: StyleSheet.hairlineWidth, width: 44, height: 28, top: 12 };',
      'const s = { paddingBottom: insets.bottom + t.layout.inset, gap: t.layout.field * 2 };',
      'const s = { paddingBottom: Math.max(insets.bottom, t.layout.inset) };',
      'const s = { padding: "5%" };',
      'const s = { [key]: 12 };',
      '<View style={{ flex: 1, opacity: 1 }} />',
      'const s = { opacity: 0, height: 40, minWidth: 120 };',
      'const s = { opacity: pressed ? t.opacity.pressed : 1, height: t.height.touch };',
      { code: 'const s = { height: 44, width: 36 };', options: [{ heights: [] }] },
      { code: 'const s = { height: 40, minHeight: 48, width: 12 };', options: [{ heights: [28, 36, 44] }] },
    ],
    invalid: [
      { code: '<View style={{ padding: 12 }} />', errors: [{ messageId: 'literal' }] },
      { code: 'StyleSheet.create({ box: { borderRadius: 10, marginTop: -4 } });', errors: 2 },
      { code: 'const s = { paddingHorizontal: compact ? 8 : 12 };', errors: 2 },
      { code: 'const s = { paddingBottom: insets.bottom + 16 };', errors: 1 },
      { code: 'const s = { gap: 8 as const, rowGap: 4, columnGap: 4 };', errors: 3 },
      { code: '<List contentContainerStyle={{ paddingBottom: 20 }} />', errors: 1 },
      { code: 'const s = { "borderBottomRightRadius": 6 };', errors: 1 },
      { code: 'const s = { paddingBottom: Math.max(insets.bottom, 12), marginTop: Math.min(4, gap) };', errors: 2 },
      { code: 'const s = { padding: 8 * 2 };', errors: 2 },
      { code: '<View style={{ opacity: 0.8 }} />', errors: [{ messageId: 'literal' }] },
      { code: '<MotiView animate={{ opacity: breathing ? 0.25 : 1 }} />', errors: 1 },
      {
        code: 'const s = { height: 44, minHeight: 36, width: compact ? 28 : 40, minWidth: 44 };',
        options: [{ heights: [28, 36, 44] }],
        errors: [{ messageId: 'height' }, { messageId: 'height' }, { messageId: 'height' }, { messageId: 'height' }],
      },
    ],
  });
});

describe('tokens/no-literal-colors', () => {
  tester.run('no-literal-colors', rules['no-literal-colors'], {
    valid: [
      '<View style={{ backgroundColor: c.paper, borderColor: c.line }} />',
      '<Icon color={c.ink} fill="none" stroke="currentColor" />',
      '<Text color="primary">x</Text>',
      'const link = { href: "#add" };',
      'const s = { backgroundColor: "transparent" };',
      '<Button action="primary" color="secondary" />',
      '<Svg fill="none" stroke="currentColor" />',
    ],
    invalid: [
      { code: '<View style={{ backgroundColor: "#000000" }} />', errors: [{ messageId: 'literal' }] },
      { code: '<Icon color="#fff" />', errors: 1 },
      { code: '<Icon color={active ? "#ffffff" : c.ink} />', errors: 1 },
      { code: 'const s = { shadowColor: "rgba(0,0,0,0.3)", color: `rgb(1, 2, 3)` };', errors: 2 },
      { code: '<Switch trackColor={{ false: "#767577", true: c.ink }} />', errors: 1 },
      { code: '<Gradient colors={["#000", "#fff"]} />', errors: 2 },
      { code: 'const s = { colors: { borderColor: "#111" } };', errors: 1 },
      { code: 'const s = { backgroundColor: "black" };', errors: 1 },
      { code: '<Icon color="White" fill="hsla(0, 0%, 0%, 0.5)" />', errors: 2 },
    ],
  });
});

describe('tokens/no-raw-classes', () => {
  tester.run('no-raw-classes', rules['no-raw-classes'], {
    valid: [
      '<View className="bg-surface-raised border-stroke rounded-lg p-4 gap-2" />',
      '<Text className="text-content-secondary text-status-danger bg-paper border-ink/10" />',
      { code: '<Text className="text-typography-700 border-outline-200" />', options: [{ allowScaleSteps: true }] },
      '<View className="opacity-0 opacity-100 active:opacity-pressed data-[disabled=true]:opacity-disabled bg-media/40" />',
      {
        code: '<View className="p-2 -mx-1 gap-y-4 space-x-3 space-x-reverse mx-auto pb-safe w-12 h-3.5 max-w-7 placeholder-content pe-2" />',
        options: [{ spacingKeys: ['0', '1', '2', '3', '4'] }],
      },
      '<View className="bg-background-error bg-action data-[active=true]:opacity-pressed w-[44px] h-[28px] border-[0.5px]" />',
      'const label = "Add error-300 notes";',
      'import { Text } from "@/components/ui/text";',
    ],
    invalid: [
      { code: '<View className="rounded-[10px]" />', errors: [{ messageId: 'arbitrary' }] },
      { code: '<View className="p-[18px] -mt-[1px] gap-x-[3px]" />', errors: 3 },
      { code: '<View className="bg-[#101012] text-[#fff]" />', errors: 2 },
      {
        code: '<Text className="text-red-500 dark:bg-blue-500/50" />',
        errors: [{ messageId: 'palette' }, { messageId: 'palette' }],
      },
      { code: '<Text className="text-typography-600 bg-background-0 border-t-error-300" />', errors: 3 },
      { code: 'const c = cn(`p-4 ${x} data-[invalid=true]:border-error-700`);', errors: [{ messageId: 'scale' }] },
      { code: 'const style = tva({ base: "web:shadow-primary-400 !bg-error-50" });', errors: 2 },
      { code: 'const color = () => "text-success-400";', errors: 1 },
      {
        code: '<View className="bg-black/40 text-white" />',
        errors: [{ messageId: 'palette' }, { messageId: 'palette' }],
      },
      {
        code: '<View className="bg-primary-500 rounded-[10px] text-red-500 bg-white" />',
        options: [{ allowScaleSteps: true }],
        errors: [{ messageId: 'arbitrary' }, { messageId: 'palette' }, { messageId: 'palette' }],
      },
      {
        code: '<View className="p-3.5 -mt-7 gap-x-12 space-y-7 md:px-9" />',
        options: [{ spacingKeys: ['0', '1', '2', '3', '4'] }],
        errors: 5,
      },
      {
        code: '<View className="opacity-50 active:opacity-80 data-[disabled=true]:opacity-40 opacity-[0.3] disabled:opacity-0.4" />',
        errors: [
          { messageId: 'opacity' },
          { messageId: 'opacity' },
          { messageId: 'opacity' },
          { messageId: 'opacity' },
          { messageId: 'opacity' },
        ],
      },
    ],
  });
});

describe('tokens/no-raw-font-size', () => {
  const options = [{ textComponents: ['Copy', 'Status', 'Text', 'Heading'] }];
  tester.run('no-raw-font-size', rules['no-raw-font-size'], {
    valid: [
      { code: '<Copy size={t.type.label}>x</Copy>', options },
      { code: '<Copy>x</Copy>', options },
      { code: '<Icon size={18} />', options },
      { code: 'const s = { fontSize: t.type.body, lineHeight: lineHeight(size) };', options },
      { code: '<Text className="text-content-primary text-center font-medium leading-none" />', options },
      { code: '<Text className="text-sm text-2xs">x</Text>', options: [{ allowSizeClasses: true }] },
      { code: '<Button size="sm" />', options },
      { code: '<Copy size="body">x</Copy>', options },
    ],
    invalid: [
      { code: '<Copy size={16}>x</Copy>', options, errors: [{ messageId: 'prop' }] },
      { code: '<Status size={ready ? 19 : 13} label="x" />', options, errors: 2 },
      {
        code: 'const s = { fontSize: 13, lineHeight: 20 };',
        options,
        errors: [{ messageId: 'style' }, { messageId: 'style' }],
      },
      { code: '<Text className="text-sm md:text-2xl text-base" />', options, errors: 3 },
      {
        code: '<Text className="text-[13px] leading-[32px]" />',
        options,
        errors: [{ messageId: 'arbitrary' }, { messageId: 'arbitrary' }],
      },
      { code: '<Text className="text-2xs" />', options, errors: [{ messageId: 'className' }] },
      { code: '<Text size="sm">x</Text>', options, errors: [{ messageId: 'prop' }] },
      { code: '<Heading size="md">x</Heading>', options, errors: [{ messageId: 'prop' }] },
      { code: '<Heading size={compact ? "md" : "lg"}>x</Heading>', options, errors: 2 },
      {
        code: '<Text className="text-[13px] text-sm" />',
        options: [{ allowSizeClasses: true }],
        errors: [{ messageId: 'arbitrary' }],
      },
    ],
  });
});

describe('tokens/no-raw-icon-size', () => {
  tester.run('no-raw-icon-size', rules['no-raw-icon-size'], {
    valid: [
      "import { Check } from '@/constants/icons'; <Check size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} />;",
      "import { Check } from '@/constants/icons'; <Check size={size} />;",
      "import { Spinner } from '@/components/ui/spinner'; <Spinner size={20} />;",
      '<Action iconSize={t.icon.large} />',
      '<Icon as={Check} size="display" className="text-content-tertiary" />',
      '<InputIcon as={Search} width={t.icon.small} height={t.icon.small} />',
      'const Icon = item.icon; <Icon size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} />;',
      '<View className="h-10 w-10" />',
      '<Box width={40} height={40} />',
    ],
    invalid: [
      {
        code: "import { Check } from '@/constants/icons'; <Check size={14} strokeWidth={1.5} />;",
        errors: [{ messageId: 'size' }, { messageId: 'stroke' }],
      },
      {
        code: "import { X as Close } from '@/constants/icons'; <Close size={compact ? 16 : 20} strokeWidth={20 / 12} />;",
        errors: [{ messageId: 'size' }, { messageId: 'size' }, { messageId: 'stroke' }, { messageId: 'stroke' }],
      },
      { code: '<Action iconSize={20} />', errors: [{ messageId: 'size' }] },
      {
        code: 'const Icon = item.icon; <Icon size={18} strokeWidth={1.5} />;',
        errors: [{ messageId: 'size' }, { messageId: 'stroke' }],
      },
      {
        code: '<InputIcon as={Search} width={14} height={14} />',
        errors: [{ messageId: 'size' }, { messageId: 'size' }],
      },
      { code: '<ActionIcon strokeWidth={2} />', errors: [{ messageId: 'stroke' }] },
      { code: '<Svg><Path strokeWidth={1.5} /></Svg>', errors: [{ messageId: 'stroke' }] },
      {
        code: '<Icon as={Play} size="xl" className="h-10 w-10 text-on-media" />',
        errors: [{ messageId: 'className' }, { messageId: 'className' }],
      },
      {
        code: '<Icon as={Share} className={`size-4 ${active ? "text-ink" : "min-w-3.5"}`} />',
        errors: [{ messageId: 'className' }, { messageId: 'className' }],
      },
    ],
  });
});

describe('tokens/no-adhoc-destructive-action', () => {
  tester.run('no-adhoc-destructive-action', rules['no-adhoc-destructive-action'], {
    valid: [
      '<DestructiveAction onPress={remove}>Delete environment</DestructiveAction>',
      '<ConfirmDialog destructive confirmText="Delete" />',
      '<Action kind="text" icon={Trash2} label="Delete" destructive />',
      '<Action kind="secondary" destructive icon={Trash2} label="Remove tag"></Action>',
      '<Action kind="primary" fill onPress={save}>Save changes</Action>',
    ],
    invalid: [
      {
        code: '<Action kind="primary" destructive fill onPress={go}>Delete environment</Action>',
        errors: [{ messageId: 'adhoc' }],
      },
      {
        code: '<Action kind="secondary" destructive={!done} fill>{label}</Action>',
        errors: [{ messageId: 'adhoc' }],
      },
    ],
  });
});

describe('tokens/no-pinned-sheet-footer', () => {
  const allowedFile = 'src/features/workflow/components/import-workflow-modal.tsx';
  const options = [{ allow: [allowedFile] }];
  const inFile = (file, code) => ({ code, options, filename: path.join(process.cwd(), file) });
  const form = (code) => inFile('src/features/server/components/edit-server-modal.tsx', code);
  const allowed = (code) => inFile(allowedFile, code);

  tester.run('no-pinned-sheet-footer', rules['no-pinned-sheet-footer'], {
    valid: [
      form('<ThemedBottomSheetModal ref={ref} enableDynamicSizing><Content /></ThemedBottomSheetModal>'),
      form('<Sheet open title="Edit"><SheetActions /><DestructiveAction>Remove</DestructiveAction></Sheet>'),
      form('<SchemaNode fields={FIELDS} footer={() => null} />'),
      allowed('<ThemedBottomSheetModal footerComponent={renderFooter} />'),
      allowed('<Sheet open title="History" footer={<Action kind="primary" fill>Add 2 workflows</Action>} />'),
      allowed('<ThemedSheetFooter {...props}><Action kind="primary" fill>Save</Action></ThemedSheetFooter>'),
    ],
    invalid: [
      { ...form('<ThemedBottomSheetModal footerComponent={renderFooter} />'), errors: [{ messageId: 'pinned' }] },
      { ...form('<PersistentSheet footerComponent={undefined} />'), errors: [{ messageId: 'pinned' }] },
      { ...form('<Sheet open title="Pick" footer={commit} />'), errors: [{ messageId: 'pinned' }] },
      {
        ...allowed('<ThemedSheetFooter {...p}><DestructiveAction>Remove</DestructiveAction></ThemedSheetFooter>'),
        errors: [{ messageId: 'destructive' }],
      },
      {
        ...allowed('<Sheet open title="x" footer={<Action kind="text" destructive icon={Trash2} label="Delete" />} />'),
        errors: [{ messageId: 'destructive' }],
      },
    ],
  });
});

describe('tokens/no-secret-read-in-ui', () => {
  const tsx = (file, code) => ({ code, filename: path.join(process.cwd(), file) });
  const screen = (code) => tsx('src/app/settings/keys/index.tsx', code);
  const component = (code) => tsx('src/features/cloud/components/launch-variables.tsx', code);

  tester.run('no-secret-read-in-ui', rules['no-secret-read-in-ui'], {
    valid: [
      // Saving, testing and removing go through the key service; rows render from the index.
      screen("import { saveKey, testKey, removeKey } from '@/features/keys/services/keys';"),
      screen("import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';"),
      screen("import { SERVICE_KEYS, aiSecretId } from '@/services/secrets/catalog';"),
      screen("import { isSecureStorageAvailable } from '@/services/secure-store';"),
      screen("import { hasCloudKey, useCloudKey } from '@/features/cloud/services/credentials';"),
      screen("import { scrubWithKnownSecrets } from '@/services/secrets/known-secrets';"),
      screen("import type { CloudCredentials } from '@/features/cloud/services/credentials';"),
      component("import { useKeyIndexStore } from '../../keys/stores/key-index-store';"),
    ],
    invalid: [
      { ...screen("import { withSecret } from '@/services/secrets/vault';"), errors: [{ messageId: 'module' }] },
      { ...screen("import * as vault from '@/services/secrets/vault';"), errors: [{ messageId: 'module' }] },
      { ...screen("import * as SecureStore from 'expo-secure-store';"), errors: [{ messageId: 'module' }] },
      { ...screen("import { keychain } from '@/services/secure-store';"), errors: [{ messageId: 'name' }] },
      {
        ...screen("import { knownSecrets, placeholder } from '@/services/secrets/known-secrets';"),
        errors: [{ messageId: 'name' }],
      },
      {
        ...component("import { cloudCredentials } from '../services/credentials';"),
        errors: [{ messageId: 'name' }],
      },
      { ...component("const vault = require('@/services/secrets/vault');"), errors: [{ messageId: 'module' }] },
      { ...component("const vault = await import('@/services/secrets/vault');"), errors: [{ messageId: 'module' }] },
      { ...screen("export { peekSecret } from '@/services/secrets/vault';"), errors: [{ messageId: 'module' }] },
    ],
  });
});

describe('tokens/no-outlined-content', () => {
  const controls = 'src/components/ui/design-system/field-chrome.tsx';
  const options = [{ allow: [controls, 'src/features/ai-assistant/components/agent-chat/'] }];
  const inFile = (file, code) => ({ code, options, filename: path.join(process.cwd(), file) });
  const sheet = (code) => inFile('src/features/workflow/components/import-workflow-modal.tsx', code);

  tester.run('no-outlined-content', rules['no-outlined-content'], {
    valid: [
      // A content group: the card fill, rules between rows, no outline.
      sheet('<View style={{ backgroundColor: c.card, borderRadius: t.radius.panel }} />'),
      sheet('<View style={{ borderTopWidth: 1, borderTopColor: c.line }} />'),
      // Control edges: boundary, ink, a tone, or a selection that is transparent at rest.
      sheet('<Pressable style={{ borderWidth: 1, borderColor: c.boundary }} />'),
      sheet('<Pressable style={{ borderWidth: 1, borderColor: active ? c.ink : "transparent" }} />'),
      sheet('<View style={{ borderWidth: warn ? 1 : 0, borderColor: c.warning }} />'),
      sheet('<View style={{ borderWidth: 0, borderColor: c.line }} />'),
      // Width and colour in different objects: not judged.
      sheet('<View style={[{ borderWidth: 1 }, edge]} />'),
      sheet('<View className="border-b border-line" />'),
      inFile(controls, 'const edge = { borderWidth: FIELD_EDGE, borderColor: focused ? c.ink : c.line };'),
      inFile(
        'src/features/ai-assistant/components/agent-chat/chat-input.tsx',
        'const s = { borderWidth: 1, borderColor: c.line };',
      ),
    ],
    invalid: [
      {
        ...sheet('<View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 8 }} />'),
        errors: [{ messageId: 'outlined' }],
      },
      { ...sheet('const s = { borderWidth: StyleSheet.hairlineWidth, borderColor: design.subtle };'), errors: 1 },
      { ...sheet('const s = { borderWidth: 1, borderColor: active ? c.ink : c.line };'), errors: 1 },
      { ...sheet('<View className="rounded-lg border border-outline-100 p-3" />'), errors: 1 },
      { ...sheet('<View className="border-2 border-line" />'), errors: 1 },
    ],
  });
});

describe('tokens/no-adhoc-close', () => {
  const options = [{ fullScreen: ['src/app/settings/index.tsx'] }];
  const inFile = (file, code) => ({ code, options, filename: path.join(process.cwd(), file) });
  const sheet = (code) => inFile('src/features/cloud/components/setup-content.tsx', code);

  tester.run('no-adhoc-close', rules['no-adhoc-close'], {
    valid: [
      sheet('<Sheet open title="Installation log" snapPoints={["85%"]} onClose={close} />'),
      sheet('const TALL = ["100%"]; <Sheet open title="Log" snapPoints={TALL} onClose={close} />'),
      sheet('<Sheet open title="Edit" dismissible={false} />'),
      sheet('<><SheetHeader title="Node display" onClose={close} /><M snapPoints={["85%"]} /></>'),
      sheet(
        'const s = useMemo(() => ["85%"], []); <><M snapPoints={s} /><SheetHeader title="Log" onClose={close} /></>',
      ),
      sheet('<Sheet open title="Details" onClose={close} />'),
      sheet('<Sheet open title="Picker" snapPoints={["60%"]} onClose={close} />'),
      sheet('<SheetHeader title="Queue" onClose={close} />'),
      // An X that removes something is not a close.
      sheet('<Action kind="tonal" icon={X} label="Remove preview image" />'),
      // Done that ends a mode in an app bar, not a sheet header.
      sheet('<AppBar rightElement={<GlassTextButton strong>Done</GlassTextButton>} />'),
      inFile('src/app/settings/index.tsx', '<CloseButton onPress={close} />'),
    ],
    invalid: [
      { ...sheet('<Action kind="text" icon={X} label="Close" onPress={close} />'), errors: [{ messageId: 'adhoc' }] },
      { ...sheet('<GlassIconButton icon={X} label="Close viewer" />'), errors: [{ messageId: 'adhoc' }] },
      { ...sheet('<Icon as={X} accessibilityLabel="Dismiss" />'), errors: [{ messageId: 'adhoc' }] },
      { ...sheet('<Action kind="secondary">Close</Action>'), errors: [{ messageId: 'adhoc' }] },
      {
        ...sheet('<SheetHeader title="Edit" trailing={<Action kind="text">Done</Action>} />'),
        errors: [{ messageId: 'done' }],
      },
      { ...sheet('<CloseButton onPress={close} />'), errors: [{ messageId: 'notFullScreen' }] },
    ],
  });
});

describe('tokens/settings-ownership', () => {
  const options = [
    {
      aiKeyOwners: ['src/features/ai-assistant/', 'src/app/settings/ai-assistant/'],
      retiredRoutes: ['/settings/cloud-gpu'],
    },
  ];
  const inFile = (file, code) => ({ code, options, filename: path.join(process.cwd(), file) });
  const keys = (code) => inFile('src/app/settings/keys/index.tsx', code);
  const assistant = (code) => inFile('src/app/settings/ai-assistant/index.tsx', code);

  tester.run('settings-ownership', rules['settings-ownership'], {
    valid: [
      assistant("import { aiSecretId } from '@/services/secrets/catalog'; show(aiSecretId(type));"),
      inFile('src/features/ai-assistant/model.ts', "peekSecret(`ai.${type}`); if (entry.kind === 'ai') {}"),
      keys("import { SERVICE_KEYS } from '@/services/secrets/catalog'; show('vast');"),
      keys("import { tool } from 'ai'; if (entry.kind === 'server') {}"),
      keys("router.push('/settings/keys'); router.navigate('/settings/cloud-instances');"),
    ],
    invalid: [
      { ...keys("import { aiSecretId } from '@/services/secrets/catalog';"), errors: [{ messageId: 'aiKey' }] },
      { ...keys("show('ai.openai');"), errors: [{ messageId: 'aiKey' }] },
      { ...keys('useKeyEntry(`ai.${provider}`);'), errors: [{ messageId: 'aiKey' }] },
      { ...keys("const n = entries.filter((e) => e.kind !== 'ai');"), errors: [{ messageId: 'aiKey' }] },
      { ...keys("router.navigate('/settings/cloud-gpu');"), errors: [{ messageId: 'retired' }] },
      { ...keys('<Link href="/settings/cloud-gpu/instances" />'), errors: [{ messageId: 'retired' }] },
      { ...keys('const href = `/settings/cloud-gpu?from=${x}`;'), errors: [{ messageId: 'retired' }] },
    ],
  });
});

describe('tokens/touch-target', () => {
  const inFile = (file, code, allow = []) => ({ code, options: [{ allow }], filename: path.join(process.cwd(), file) });
  const screen = (code) => inFile('src/features/gallery/components/thing.tsx', code);

  tester.run('touch-target', rules['touch-target'], {
    valid: [
      // Sized with tokens; the drawing inside may stay small.
      screen(
        '<Pressable onPress={go} style={{ width: t.height.touch, height: t.height.touch }}><View className="h-9 w-9" /></Pressable>',
      ),
      // rem heights on what isn't tappable.
      screen('<View className="h-8 w-8 rounded-md" />'),
      // At least 48 in rem (Android's target): h-14 is 49.
      screen('<Pressable onPress={go} className="h-14" />'),
      // Slop derived from the drawn size, or from tokens.
      screen('<Pressable onPress={go} hitSlop={touchSlop(26, 26)} />'),
      screen('<Pressable onPress={go} hitSlop={(t.height.touch - BADGE) / 2} />'),
      screen('<Pressable onPress={go} hitSlop={slop} />'),
      // A listed file waits for its screen's pass.
      inFile(
        'src/features/comfy-node/components/node/common/seed-control.tsx',
        '<Pressable onPress={go} className="h-11" />',
        ['src/features/comfy-node/components/node/common/seed-control.tsx'],
      ),
    ],
    invalid: [
      {
        ...screen('<Pressable onPress={go} className="h-11 w-11 items-center" />'),
        errors: [{ messageId: 'remHeight' }],
      },
      { ...screen('<Box onPress={go} className={on ? "min-h-9" : "min-h-10"} />'), errors: 2 },
      {
        ...screen('<TouchableOpacity className="size-8 active:opacity-pressed" />'),
        errors: [{ messageId: 'remHeight' }],
      },
      { ...screen('<Button className="h-[40px]" />'), errors: [{ messageId: 'remHeight' }] },
      // 45.5 clears iOS's 44 but not Android's 48.
      { ...screen('<Pressable onPress={go} className="h-13" />'), errors: [{ messageId: 'remHeight' }] },
      { ...screen('<Pressable onPress={go} hitSlop={8} />'), errors: [{ messageId: 'literalSlop' }] },
      {
        ...screen('<InputSlot onPress={clear} hitSlop={{ top: 2, bottom: 2 }} />'),
        errors: [{ messageId: 'literalSlop' }],
      },
      { ...screen('<Pressable onLongPress={go} hitSlop={-4} />'), errors: [{ messageId: 'literalSlop' }] },
    ],
  });
});
