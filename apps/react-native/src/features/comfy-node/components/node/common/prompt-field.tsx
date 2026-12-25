import { SheetAwareTextInput } from '@/components/self-ui/adaptive-sheet-components';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { Maximize2, RotateCcw } from '@/constants/icons';
import { usePromptFocus } from '@/features/comfy-node/components/prompt-focus/prompt-focus-context';
import { createPromptDraft, type PromptDraft } from '@/features/comfy-node/utils/prompt-draft';
import { moreLinesLabel, restingLines } from '@/features/comfy-node/utils/prompt-field';
import type { Node } from '@/features/workflow/types';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { useNodeCard } from './node-card-context';
import { useNodeForm, useUpdateInput } from './node-form';
import SubItem from './sub-item';

export interface PromptFieldProps {
  node: Node;
  workflowId: string;
  inputKey: string;
  title: string;
  placeholder?: string;
  onCommit?: (text: string) => void;
  hint?: ReactNode;
}

export default function PromptField(props: PromptFieldProps) {
  const raw = props.node.inputs[props.inputKey];
  if (raw === undefined || Array.isArray(raw))
    return <SubItem title={props.title} node={props.node} dependencies={[props.inputKey]} />;
  return <PromptEditor {...props} value={String(raw ?? '')} />;
}

function PromptEditor({
  title,
  inputKey,
  node,
  workflowId,
  value,
  placeholder,
  onCommit,
  hint,
}: PromptFieldProps & { value: string }) {
  const c = useDesign();
  const form = useNodeForm();
  const workspace = usePromptFocus();
  const update = useUpdateInput();
  const nodeTitle = useNodeCard()?.titleOf?.(node.id);
  const solo =
    !!nodeTitle &&
    (nodeTitle === title ||
      node.class_type === 'CLIPTextEncode' ||
      (node.class_type === 'PrimitiveStringMultiline' &&
        Object.values(node.inputs).filter((value) => typeof value === 'string').length === 1));
  const caption = solo ? nodeTitle : title;
  const { fontScale, height } = useWindowDimensions();
  const [content, setContent] = useState(0);
  const [text, setText] = useState(value);
  const [opened] = useState(value);
  const initial = String(form?.defaults.inputs[inputKey] ?? opened);
  const latest = useRef(value);
  const write = useRef<(text: string) => void>(() => {});
  const draft = useRef<PromptDraft | null>(null);

  useLayoutEffect(() => {
    write.current = onCommit ?? ((next) => update(workflowId, node.id, inputKey, next));
  });
  useEffect(() => () => draft.current?.flush(), []);
  useLayoutEffect(() => {
    if (draft.current?.pending) return;
    latest.current = value;
    setText(value);
  }, [value]);
  const replace = (next: string) => {
    draft.current?.cancel();
    latest.current = next;
    setText(next);
    write.current(next);
  };
  useLayoutEffect(
    () =>
      workspace?.register({
        nodeId: node.id,
        input: inputKey,
        title: caption,
        read: () => latest.current,
        commit: replace,
      }),
    [workspace, node.id, inputKey, caption],
  );

  const small = height <= t.node.shortScreen;
  const line = t.node.prompt.lineHeight * fontScale;
  const hidden = restingLines(content, line, 0, small ? 4 : 6).hidden;
  const more = hidden > 0 ? moreLinesLabel(hidden) : '';
  const changed = text !== initial;
  const actions = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginRight: -t.layout.related,
        marginLeft: solo ? -t.layout.related : 0,
        minHeight: t.height.touch,
        gap: t.layout.related,
      }}
    >
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
        {!solo && <Copy style={[t.node.controlText, { fontFamily: t.font.medium, flexShrink: 1 }]}>{title}</Copy>}
        {changed && <Action kind="text" label={'Reset ' + caption} icon={RotateCcw} onPress={() => replace(initial)} />}
      </View>
      {workspace && (
        <PressSurface
          accessibilityRole="button"
          accessibilityLabel={['Expand ' + caption, more].filter(Boolean).join(', ')}
          testID={'prompt-expand-' + inputKey}
          style={{
            flexDirection: 'row',
            gap: t.layout.related,
            justifyContent: 'center',
            paddingHorizontal: t.layout.related,
            alignItems: 'center',
            minHeight: t.height.touch,
            minWidth: t.height.touch,
            maxWidth: solo ? undefined : '47%',
          }}
          onPress={() => workspace.expand(node.id, inputKey)}
        >
          {!!more && (
            <Copy muted size="metadata" style={{ flexShrink: 1 }}>
              {more}
            </Copy>
          )}
          <Maximize2 color={c.secondary} size={t.icon.control} />
        </PressSurface>
      )}
    </View>
  );
  return (
    <View>
      {!solo && actions}
      <View style={{ backgroundColor: c.well, borderRadius: t.radius.control, padding: t.node.promptPad }}>
        <SheetAwareTextInput
          multiline
          textAlignVertical="top"
          testID={'prompt-' + inputKey}
          accessibilityLabel={caption}
          style={{
            ...t.node.prompt,
            color: c.ink,
            fontFamily: t.font.sans,
            height: line * (small ? 4 : 6),
            padding: 0,
          }}
          value={text}
          onChangeText={(next) => {
            latest.current = next;
            setText(next);
            (draft.current ??= createPromptDraft(write)).change(next);
          }}
          placeholder={placeholder ?? 'Type here…'}
          placeholderTextColor={c.faint}
          onContentSizeChange={(e) => setContent(e.nativeEvent.contentSize.height)}
          onBlur={() => draft.current?.flush()}
        />
      </View>
      {solo && actions}
      {!!hint && (
        <Copy muted size="metadata">
          {hint}
        </Copy>
      )}
    </View>
  );
}
