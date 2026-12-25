import { usePageGutter } from '@/hooks/use-device-layout';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { PageScrollView } from '@/components/ui/design-system/page-scroll-view';
import { Copy } from '@/components/ui/design-system/primitives';
import { ContentGroup } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { SettingsRow } from '@/features/ai-assistant/components/settings-row';
import { indicatorInsets } from '@/hooks/use-floating-insets';
import * as Linking from 'expo-linking';
import { CodeXml, FileText, Shield, Star } from '@/constants/icons';
import { showToast } from '@/utils/toast';

export default function AboutScreen() {
  const version = Constants.expoConfig?.version?.trim();
  // The manifest may be from a different JS update. Read the build only from the installed client.
  const build = Constants.platform?.ios?.buildNumber?.trim() || Constants.platform?.android?.versionCode?.toString();
  const release = version
    ? build
      ? `Version ${version} (Build ${build})`
      : `Version ${version}`
    : build
      ? `Build ${build}`
      : undefined;
  const frame = useFloatingBar();
  const gutter = usePageGutter();
  const router = useRouter();
  const openExternal = (url: string) =>
    void Linking.openURL(url).catch(() => showToast.error('Couldn’t open the link'));
  return (
    <FloatingBarPage frame={frame} bar={<AppBar title="About Comfy Portal" showBack centerTitle />}>
      <PageScrollView
        {...indicatorInsets(frame.insets)}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingTop: frame.insets.top,
          paddingBottom: t.layout.section + frame.insets.bottom,
          gap: t.layout.inset,
        }}
      >
        <ContentGroup>
          <SettingsRow title="Privacy policy" icon={Shield} onPress={() => router.push('/settings/legal/privacy')} />
          <SettingsRow title="Terms of service" icon={FileText} onPress={() => router.push('/settings/legal/terms')} />
          <SettingsRow
            title="Rate Comfy Portal"
            icon={Star}
            external
            onPress={() => openExternal('https://apps.apple.com/us/app/comfy-portal/id6741044736')}
          />
          <SettingsRow
            title="Source code"
            icon={CodeXml}
            external
            onPress={() => openExternal('https://github.com/ShunL12324/comfy-portal')}
          />
        </ContentGroup>
        {release && (
          <Copy
            testID="installed-release"
            muted
            size="label"
            style={{ textAlign: 'center', paddingTop: t.layout.field }}
          >
            {release}
          </Copy>
        )}
      </PageScrollView>
    </FloatingBarPage>
  );
}
