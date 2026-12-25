const path = require('path');
const { unwrap, utility } = require('./utils');

// The touch rule: anything tappable reaches 44 × 44, and distinct
// actions keep 8 between their hit areas. Two ways it silently breaks are reported on a tappable element (one with
// `onPress` / `onLongPress`, or a pressable by name):
//
// - A height in rem classes. NativeWind compiles 14 pt per rem here, so `h-11` is 38.5 and `h-9` 31.5, not the 44
//   and 36 they read as. A tappable's size comes from `t.height.*` (the drawing inside may stay small).
// - A `hitSlop` spelled in numbers. Hand-set slop either misses 44 or reaches into a neighbour's target; derive it
//   from the drawn size with `touchSlop(width, height)`.
const TAPPABLE =
  /^(Pressable|PressSurface|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback|Button|InputSlot|Radio|Checkbox)$/;
const PRESS_PROPS = new Set(['onPress', 'onLongPress']);
// `h-11`, `min-h-9`, `size-13`, `h-[46px]`: a height in rem steps (or a bracketed literal) under the largest platform
// target, 48 dp on Android (`touch-platforms.ts`): a class can't follow the platform, so it must clear both.
const REM_PER_POINT = 3.5;
const LARGEST_TARGET = 48;
const HEIGHT_CLASS = /^(h|min-h|size)-(\d+(?:\.\d+)?)$/;
const BRACKET_HEIGHT = /^(h|min-h|size)-\[(\d+(?:\.\d+)?)(px)?\]$/;

function elementName(name) {
  if (name.type === 'JSXIdentifier') return name.name;
  if (name.type === 'JSXMemberExpression') return name.property.name;
  return null;
}

/** Every static string a className expression can produce: literals, template parts, both sides of a branch. */
function strings(node) {
  node = unwrap(node);
  if (!node) return [];
  if (node.type === 'JSXExpressionContainer') return strings(node.expression);
  if (node.type === 'Literal' && typeof node.value === 'string') return [node.value];
  if (node.type === 'TemplateLiteral') return node.quasis.map((quasi) => quasi.value.cooked ?? '');
  if (node.type === 'ConditionalExpression') return [...strings(node.consequent), ...strings(node.alternate)];
  if (node.type === 'LogicalExpression') return [...strings(node.left), ...strings(node.right)];
  if (node.type === 'BinaryExpression' && node.operator === '+') return [...strings(node.left), ...strings(node.right)];
  if (node.type === 'CallExpression') return node.arguments.flatMap(strings);
  return [];
}

/** The rem height a class sets under 44 points, else null. */
function shortHeight(token) {
  const name = utility(token);
  const rem = name.match(HEIGHT_CLASS);
  if (rem) {
    const points = Number(rem[2]) * REM_PER_POINT;
    return points < LARGEST_TARGET ? name : null;
  }
  const bracket = name.match(BRACKET_HEIGHT);
  return bracket && Number(bracket[2]) < LARGEST_TARGET ? name : null;
}

const isNumber = (node) => {
  node = unwrap(node);
  return (
    !!node &&
    ((node.type === 'Literal' && typeof node.value === 'number') ||
      (node.type === 'UnaryExpression' && node.operator === '-' && isNumber(node.argument)))
  );
};

/** `hitSlop={8}` or `hitSlop={{ top: 4, bottom: 4 }}`: slop whose every value is a number written out. */
function literalSlop(node) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'JSXExpressionContainer') return literalSlop(node.expression);
  if (isNumber(node)) return true;
  if (node.type === 'ObjectExpression')
    return node.properties.length > 0 && node.properties.some((p) => p.type === 'Property' && isNumber(p.value));
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Tappables reach 44 points through tokens and touchSlop(), never rem heights or literal slop',
    },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      remHeight:
        '`{{name}}` sizes a tappable in rem: NativeWind uses 14 pt per rem here, so it is under the touch target (44 pt, 48 dp on Android). Size the tappable with `t.height.touch`; the drawing inside can stay small.',
      literalSlop:
        'A hitSlop written in numbers misses 44 or reaches into a neighbour. Derive it from the drawn size with `touchSlop(width, height)` (design-system/touch.ts).',
    },
  },
  create(context) {
    const allow = (context.options[0] && context.options[0].allow) || [];
    const file = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    if (allow.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))) return {};
    return {
      JSXOpeningElement(node) {
        const attributes = node.attributes.filter((attribute) => attribute.type === 'JSXAttribute');
        const named = (name) => attributes.find((attribute) => attribute.name.name === name);
        const tappable =
          TAPPABLE.test(elementName(node.name) || '') ||
          attributes.some((attribute) => PRESS_PROPS.has(attribute.name.name));
        if (!tappable) return;
        const className = named('className');
        if (className && className.value) {
          for (const text of strings(className.value)) {
            for (const token of text.split(/\s+/)) {
              const name = token && shortHeight(token);
              if (name) context.report({ node: className, messageId: 'remHeight', data: { name } });
            }
          }
        }
        const slop = named('hitSlop');
        if (slop && slop.value && literalSlop(slop.value)) context.report({ node: slop, messageId: 'literalSlop' });
      },
    };
  },
};
