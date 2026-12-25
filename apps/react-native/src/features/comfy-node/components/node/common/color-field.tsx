import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Input, InputField } from '@/components/ui/input';
import { designTokens as t } from '@/constants/design-tokens';
import { colorIntToHex, parseHexColor } from '@/features/comfy-node/utils/color-value';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNodeForm, usePendingNode } from './node-form';
import SubItem from './sub-item';

interface ColorFieldProps {
  title: string;
  inputKey: string;
  value: unknown;
  onChange: (value: number) => void;
  children?: ReactNode;
}

/** Keep a partial code in the node transaction. Never save the previous colour under a new invalid label. */
export default function ColorField({ title, inputKey, value, onChange, children }: ColorFieldProps) {
  const c = useDesign();
  const form = useNodeForm();
  const pending = usePendingNode(form);
  const invalid = pending?.invalid[inputKey];
  const hex = colorIntToHex(value);
  const [draft, setDraft] = useState<string>();
  const [check, setCheck] = useState(false);
  const code = invalid ?? draft ?? hex;
  const choose = (text: string, typing = false) => {
    const six = /^#?[\da-f]{6}$/i.test(text);
    const parsed = six ? parseHexColor(text) : null;
    setDraft(typing ? text : undefined);
    if (parsed === null) {
      form?.invalidate(inputKey, text);
    } else {
      setCheck(false);
      if (invalid !== undefined) form?.invalidate(inputKey);
      onChange(parsed);
    }
  };
  const finish = () => {
    setCheck(true);
    setDraft(undefined);
  };
  const dot = (color: string) => (
    <View
      style={{
        width: t.node.swatch,
        height: t.node.swatch,
        borderRadius: t.radius.pill,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.line,
        backgroundColor: color,
      }}
    />
  );
  return (
    <SubItem title={title}>
      <View
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          backgroundColor: c.well,
          borderRadius: t.radius.control,
          paddingRight: t.node.inset,
        }}
      >
        <Input
          chrome={false}
          variant="outline"
          style={{ flex: 1, minHeight: t.height.field, borderWidth: 0, backgroundColor: 'transparent' }}
        >
          <InputField
            accessibilityLabel="Hex color"
            placeholder="#RRGGBB"
            value={code}
            onChangeText={(text) => choose(text, true)}
            onBlur={finish}
            onSubmitEditing={finish}
            selectTextOnFocus
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={7}
            style={{
              paddingHorizontal: t.node.inset,
              fontSize: t.type.body,
              color: c.ink,
              fontVariant: ['tabular-nums'],
            }}
          />
        </Input>
        {dot(hex)}
      </View>
      <View
        style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: t.layout.related, flexWrap: 'wrap' }}
      >
        {t.node.colors.map((color) => {
          const active = invalid === undefined && color === hex;
          return (
            <PressSurface
              key={color}
              testID={'node-color-' + color.slice(1)}
              accessibilityRole="button"
              accessibilityLabel={'Choose ' + color}
              accessibilityState={{ selected: active }}
              onPress={() => choose(color)}
              style={{ height: t.height.touch, width: t.height.touch, alignItems: 'center', justifyContent: 'center' }}
            >
              <View
                style={{
                  borderRadius: t.radius.pill,
                  borderWidth: t.node.choiceStroke,
                  borderColor: active ? c.ink : 'transparent',
                  padding: t.node.controlInset,
                }}
              >
                {dot(color)}
              </View>
            </PressSurface>
          );
        })}
      </View>
      {invalid !== undefined && (check || draft === undefined) && (
        <Copy size="metadata" accessibilityRole="alert">
          Use six hexadecimal digits, for example {t.node.colors[1]}.
        </Copy>
      )}
      {children}
    </SubItem>
  );
}
