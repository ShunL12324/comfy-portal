import { usePageGutter } from '@/hooks/use-device-layout';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { SettingsRow } from '@/features/ai-assistant/components/settings-row';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { Notice } from '@/components/ui/design-system/notice';
import { PageScrollView } from '@/components/ui/design-system/page-scroll-view';
import { Copy } from '@/components/ui/design-system/primitives';
import { ContentGroup, SheetSection } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { EmptyState } from '@/components/self-ui/empty-state';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { Sheet } from '@/components/ui/design-system/overlays';
import { displayAddress } from '@/features/server/utils/connection-form';
import { RotateCw, Info, Clock, MessageCircle } from '@/constants/icons';
import { KeyRow } from '@/features/keys/components/key-row';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { listedServerTokens, useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { describeKey } from '@/features/keys/utils/describe-key';
import { keysUnencrypted, storedWhere } from '@/features/keys/utils/key-status';
import { useServersStore } from '@/features/server/stores/server-store';
import { indicatorInsets } from '@/hooks/use-floating-insets';
import { SERVICE_KEYS, secretSubject } from '@/services/secrets/catalog';
import { retrySecrets } from '@/services/secrets/startup';

/**
 * Keys & tokens: the keys of the external services the app reaches, by
 * purpose, as rows that show their state and never their value. A missing key's row says what it unlocks and adds
 * it in place; a saved one opens its sheet. The AI provider's key is part of the assistant's configuration and
 * lives on Settings → AI assistant only.
 */
export default function KeysScreen() {
  const frame = useFloatingBar();
  const gutter = usePageGutter();
  const router = useRouter();
  const { show, element } = useKeySheet();
  const ready = useKeyIndexStore((state) => state.ready);
  const unreadable = useKeyIndexStore((state) => state.unreadable);
  const entries = useKeyIndexStore((state) => state.entries);
  const servers = useServersStore((state) => state.servers);
  const [about, setAbout] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const tokens = listedServerTokens(entries, servers);

  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          title="Keys & tokens"
          showBack
          centerTitle
          rightElement={<BarIcon label="About storage" icon={Info} onPress={() => setAbout(true)} />}
        />
      }
    >
      <PageScrollView
        {...indicatorInsets(frame.insets)}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingTop: frame.insets.top,
          paddingBottom: t.layout.section + frame.insets.bottom,
          gap: t.layout.section,
        }}
      >
        {keysUnencrypted ? (
          <Notice tone="warning" title="This browser has no keychain">
            Keys are stored unencrypted in this browser’s storage, the AI assistant’s key included. Prefer entering them
            on a phone.
          </Notice>
        ) : (
          <Copy muted size="label">
            {`In the ${storedWhere().split(' · ')[0]} on this device. The AI model never sees a key.`}
          </Copy>
        )}
        {unreadable && (
          <Notice
            title="Can’t read the keychain"
            action={{
              label: retrying ? 'Retrying…' : 'Retry',
              icon: RotateCw,
              onPress: () => {
                if (retrying) return;
                setRetrying(true);
                void retrySecrets().finally(() => setRetrying(false));
              },
            }}
          >
            Your keys are still saved. Unlock the phone and retry; anything that needs a key waits until then.
          </Notice>
        )}

        {!ready && !unreadable && <EmptyState align="center" icon={Clock} title="Reading keys…" />}
        {ready && !unreadable && (
          <>
            {(['Model downloads', 'Agent accounts'] as const).map((group) => (
              <SheetSection caption key={group} title={group}>
                <ContentGroup>
                  {SERVICE_KEYS.filter((key) => key.group === group).map((key) => (
                    <KeyRow
                      testID={`key-${key.id}`}
                      key={key.id}
                      id={key.id}
                      info={describeKey(key.id)}
                      suffix
                      onOpen={() => show(key.id)}
                    />
                  ))}
                </ContentGroup>
              </SheetSection>
            ))}
            <SheetSection
              caption
              title="Server tokens"
              empty="None. Add a token from a connection’s settings if the server requires one."
            >
              {tokens.length > 0 && (
                <ContentGroup>
                  {tokens.map((token) => {
                    const owner = servers.find((server) => server.id === secretSubject(token.id));
                    const address =
                      owner && servers.some((server) => server !== owner && server.name === token.name)
                        ? displayAddress(owner)
                        : undefined;
                    return (
                      <KeyRow
                        key={token.id}
                        id={token.id}
                        address={address}
                        info={describeKey(token.id, { serverName: token.name })}
                        suffix
                        onOpen={() => show(token.id, { serverName: token.name })}
                      />
                    );
                  })}
                </ContentGroup>
              )}
            </SheetSection>
            <ContentGroup>
              <SettingsRow
                compact
                title="AI provider key"
                icon={MessageCircle}
                onPress={() => router.push('/settings/ai-assistant')}
              />
            </ContentGroup>
          </>
        )}
      </PageScrollView>

      <Sheet title="About storage" open={about} onClose={() => setAbout(false)}>
        <Copy>
          {keysUnencrypted
            ? 'This browser stores keys without encryption.'
            : `Keys are stored in the ${storedWhere().split(' · ')[0]} on this device.`}{' '}
          The model can request actions through the app but can’t read a saved key. Review access and remove a key any
          time.
        </Copy>
      </Sheet>
      {element}
    </FloatingBarPage>
  );
}
