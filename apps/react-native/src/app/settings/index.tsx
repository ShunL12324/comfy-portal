import { usePageGutter } from '@/hooks/use-device-layout';
import { useRouter } from 'expo-router';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { PageScrollView } from '@/components/ui/design-system/page-scroll-view';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { ContentGroup } from '@/components/ui/design-system/sheet-content';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { SettingsRow } from '@/features/ai-assistant/components/settings-row';
import { indicatorInsets } from '@/hooks/use-floating-insets';
import { useState } from 'react';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { View } from 'react-native';
import {
  Appearance,
  BookOpen,
  Check,
  History,
  Info,
  KeyRound,
  Layers,
  MessageCircle,
  Moon,
  Server,
  Sun,
  SunMoon,
} from '@/constants/icons';
import { useAIKeyRejected } from '@/features/ai-assistant/stores/ai-assistant-store';
import { useRejectedServiceKeyCount } from '@/features/keys/stores/key-index-store';
import { ConnectionsSheet } from '@/features/server/components/connections-sheet';
import { useServersStore } from '@/features/server/stores/server-store';
import { useThemeStore, type ThemePreference } from '@/store/theme';

// Only the current preference changes phase. The picker shows three stills.
const MODES = {
  light: { name: 'Light', Icon: Sun },
  dark: { name: 'Dark', Icon: Moon },
  system: { name: 'System', Icon: SunMoon },
};

export default function SettingScreen() {
  const preference = useThemeStore((s) => s.preference);
  const setPreference = useThemeStore((s) => s.setPreference);
  const [connections, setConnections] = useState(false);
  const [picking, setPicking] = useState(false);
  const frame = useFloatingBar();
  const gutter = usePageGutter();
  const router = useRouter();
  const c = useDesign();
  const servers = useServersStore((s) => s.servers);
  const rejected = useRejectedServiceKeyCount(servers);
  const aiKeyRejected = useAIKeyRejected();
  return (
    <FloatingBarPage frame={frame} bar={<AppBar testID="settings-bar" title="Settings" showBack centerTitle />}>
      <PageScrollView
        {...indicatorInsets(frame.insets)}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingTop: frame.insets.top,
          paddingBottom: t.layout.section + frame.insets.bottom,
          gap: t.layout.inset + t.layout.badgeY,
        }}
      >
        <ContentGroup>
          <SettingsRow
            title="Connections"
            testID="settings-connections"
            icon={Server}
            onPress={() => setConnections(true)}
          />
          <SettingsRow
            title="Environments"
            testID="settings-environments"
            icon={Layers}
            onPress={() => router.push('/explore')}
          />
          <SettingsRow
            title="Workflow history"
            testID="settings-history"
            icon={History}
            onPress={() => router.push('/settings/history-workflows')}
          />
        </ContentGroup>
        <ContentGroup>
          <SettingsRow
            title="AI assistant"
            testID="settings-ai-assistant"
            icon={MessageCircle}
            value={aiKeyRejected ? 'Key rejected' : undefined}
            warning={aiKeyRejected}
            onPress={() => router.push('/settings/ai-assistant')}
          />
          <SettingsRow
            title="Keys & tokens"
            testID="settings-keys"
            icon={KeyRound}
            value={rejected ? `${rejected} rejected` : undefined}
            warning={!!rejected}
            onPress={() => router.push('/settings/keys')}
          />
        </ContentGroup>
        <ContentGroup>
          <SettingsRow
            title="Appearance"
            testID="settings-theme"
            icon={Appearance}
            mode={preference}
            value={MODES[preference].name}
            onPress={() => setPicking(true)}
          />
          <SettingsRow title="Connection guide" icon={BookOpen} onPress={() => router.push('/settings/guide')} />
          <SettingsRow title="About Comfy Portal" icon={Info} onPress={() => router.push('/settings/about')} />
        </ContentGroup>
      </PageScrollView>
      <ConnectionsSheet
        open={connections}
        onClose={() => setConnections(false)}
        onSelected={() => router.dismissTo('/')}
      />
      <Sheet title="Appearance" open={picking} onClose={() => setPicking(false)}>
        <ContentGroup>
          {(Object.keys(MODES) as ThemePreference[]).map((mode) => {
            const { name, Icon } = MODES[mode];
            const selected = preference === mode;
            return (
              <PressSurface
                key={mode}
                testID={`appearance-${mode}`}
                feedback="wash"
                accessibilityRole="radio"
                accessibilityLabel={name}
                accessibilityHint={mode === 'system' ? 'Follow device settings' : undefined}
                aria-checked={selected}
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  setPreference(mode);
                  setPicking(false);
                }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: t.height.action + t.layout.label,
                  gap: t.layout.field,
                  paddingHorizontal: t.layout.inset,
                  paddingVertical: t.layout.rowY,
                }}
              >
                <Icon size={t.icon.pinHeader} strokeWidth={iconStroke(t.icon.pinHeader)} color={c.secondary} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Copy style={{ fontFamily: t.font.medium }}>{name}</Copy>
                </View>
                {selected && <Check size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.ink} />}
              </PressSurface>
            );
          })}
        </ContentGroup>
      </Sheet>
    </FloatingBarPage>
  );
}
