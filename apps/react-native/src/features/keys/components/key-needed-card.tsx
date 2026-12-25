import { createContext, useContext, useState } from 'react';
import { Action, ActionRow, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { MetaLine } from '@/components/ui/design-system/sheet-content';
import { View } from '@/components/ui/view';
import { designTokens as t } from '@/constants/design-tokens';
import { Plus } from '@/constants/icons';
import { spoken } from '@/utils/spoken';
import type { ServiceKeyId } from '@/services/secrets/catalog';
import { useKeyEntry } from '../stores/key-index-store';
import { describeKey } from '../utils/describe-key';
import { keyAnswer } from '../utils/key-needed';
import { keyTone, keyWord } from '../utils/key-status';
import { KeyDot, KeyTile } from './key-row';
import { useKeySheet } from './key-sheet';

/** How a card's answer reaches the model: the chat sends it as the user's message (a note while the agent works). */
export const KeyAnswerContext = createContext<((text: string) => void) | null>(null);

/** Cards answered this session, so a transcript that renders again doesn't ask again. */
const answered = new Map<string, boolean>();

/**
 * A card from the app, not the model, when the agent needs a key that isn't set:
 * "RunPod API key needed", with Add, which opens the key sheet over the chat, and Not now. The model is told only
 * "RunPod key: added" or "declined". The chat shows the verdict only. The saved suffix belongs in Keys & tokens.
 */
export function KeyNeededCard({ id, cardKey }: { id: ServiceKeyId; cardKey: string }) {
  const c = useDesign();
  const entry = useKeyEntry(id);
  const info = describeKey(id);
  const reply = useContext(KeyAnswerContext);
  const [answer, setAnswer] = useState(answered.get(cardKey));
  const { show, element } = useKeySheet();
  const settle = (added: boolean) => {
    if (answered.has(cardKey)) return;
    answered.set(cardKey, added);
    setAnswer(added);
    reply?.(keyAnswer(info.service, added));
  };
  if (answer === false) return null;
  const title = entry ? info.title : `${info.title} needed`;
  const status = entry ? keyWord(entry) : 'The agent asks the app to use it. It never sees the key.';
  const rejected = entry?.state === 'rejected';
  return (
    <View
      style={{
        width: '100%',
        backgroundColor: c.well,
        borderRadius: t.radius.panel,
        borderWidth: 1,
        borderColor: c.line,
        paddingHorizontal: t.layout.rowX,
        paddingVertical: t.layout.rowY,
        gap: t.layout.related,
      }}
    >
      <View
        accessible
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
        accessibilityLabel={spoken(title, status)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.field }}
      >
        <KeyTile monogram={info.monogram} set={!!entry} />
        <View style={{ flex: 1, minWidth: 0, gap: t.layout.badgeY }}>
          <Copy size="label" style={{ fontFamily: t.font.medium }}>
            {title}
          </Copy>
          {entry ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.status }}>
              <KeyDot tone={keyTone(entry)} />
              <MetaLine parts={[status]} />
            </View>
          ) : (
            <Copy size="metadata" muted>
              {status}
            </Copy>
          )}
        </View>
      </View>
      {(!entry || rejected) && answer === undefined && (
        <ActionRow>
          <Action kind="secondary" fill onPress={() => settle(false)}>
            Not now
          </Action>
          <Action
            kind="primary"
            fill
            icon={rejected ? undefined : Plus}
            onPress={() =>
              show(id, {
                setup: true,
                onChange: ({ saved, result }) => {
                  if (saved && result?.state !== 'rejected') settle(true);
                },
              })
            }
          >
            {rejected ? `Replace ${info.noun}` : `Add ${info.short}`}
          </Action>
        </ActionRow>
      )}
      {element}
    </View>
  );
}
