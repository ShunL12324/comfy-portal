const path = require('path');
const { unwrap } = require('./utils');

// One surface rule: a group of content is a filled `card` with
// 1-point rules between its rows and no outline; edges are for controls, where the edge is the cue. A content
// outline is drawn in a decorative role (`line`, `subtle`, `faint`): a control's edge that must be seen on its
// own is `boundary`, `ink` or a tone. So the rule reports a full outline (`borderWidth`, not a one-sided rule)
// whose colour is a decorative role, in a style object or a class string, outside the control files the config
// allows (fields, actions, check boxes, chips, selection). A divider (`borderTopWidth`) is never reported, nor an
// edge whose colour the rule can't see in the same object.
const DECORATIVE = new Set(['line', 'subtle', 'faint']);
// NativeWind colour classes for the same roles (gluestack's outline scale included).
const DECORATIVE_CLASS = /^border-(line|subtle|faint|outline-\d+|stroke-[a-z-]+)$/;
const FULL_BORDER_CLASS = /^border(-\d+|-\[[^\]]+\])?$/;

function keyName(property) {
  if (property.type !== 'Property' || property.computed) return null;
  if (property.key.type === 'Identifier') return property.key.name;
  return typeof property.key.value === 'string' ? property.key.value : null;
}

/** Every value an expression can take: both branches of a conditional or a logical expression. */
function branches(node) {
  node = unwrap(node);
  if (!node) return [];
  if (node.type === 'ConditionalExpression') return [...branches(node.consequent), ...branches(node.alternate)];
  if (node.type === 'LogicalExpression') return [...branches(node.left), ...branches(node.right)];
  return [node];
}

/** A width that draws: anything but a literal 0 (a token, a hairline, a computed width). */
const draws = (node) => branches(node).some((value) => !(value.type === 'Literal' && value.value === 0));

/** `c.line`, `colors.subtle`, `design.faint`: a decorative role, whatever the palette is called. */
const decorative = (node) =>
  branches(node).some(
    (value) =>
      value.type === 'MemberExpression' &&
      !value.computed &&
      value.property.type === 'Identifier' &&
      DECORATIVE.has(value.property.name),
  );

function classTokens(text) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.slice(token.lastIndexOf(':') + 1).replace(/^!/, ''));
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow outlined content containers: content groups are filled, edges mean controls' },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      outlined:
        'A group of content is a filled `card` with rules between its rows and no outline: use ContentGroup, ItemList or PropertyList. Outlines are for controls; a control edge that must be seen on its own is `boundary` or `ink`.',
    },
  },
  create(context) {
    const allow = (context.options[0] && context.options[0].allow) || [];
    const file = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    if (allow.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry))) return {};
    const scanClasses = (node, text) => {
      const tokens = classTokens(text);
      if (tokens.some((token) => FULL_BORDER_CLASS.test(token)) && tokens.some((token) => DECORATIVE_CLASS.test(token)))
        context.report({ node, messageId: 'outlined' });
    };
    return {
      ObjectExpression(node) {
        let width = null;
        let color = null;
        for (const property of node.properties) {
          const name = keyName(property);
          if (name === 'borderWidth') width = property;
          else if (name === 'borderColor') color = property;
        }
        if (width && color && draws(width.value) && decorative(color.value))
          context.report({ node: width, messageId: 'outlined' });
      },
      Literal(node) {
        if (typeof node.value === 'string' && node.value.includes('border')) scanClasses(node, node.value);
      },
      TemplateElement(node) {
        const text = node.value.cooked ?? '';
        if (text.includes('border')) scanClasses(node, text);
      },
    };
  },
};
