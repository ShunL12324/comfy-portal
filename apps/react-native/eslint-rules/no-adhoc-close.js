const path = require('path');
const { staticString, unwrap } = require('./utils');

// An ordinary sheet, picker, confirmation and full-screen page share the same
// dismiss control in R2. The host decides whether cancellation is allowed. The
// action can never masquerade as a commit, nor use a hand-built glyph or text.
const CLOSE_LABEL = /^(close|dismiss)\b/i;

const elementName = (opening) => (opening.name.type === 'JSXIdentifier' ? opening.name.name : null);

function attribute(opening, name) {
  return opening.attributes.find((item) => item.type === 'JSXAttribute' && item.name.name === name);
}

/** A JSX attribute's static string: `label="Close"` or `label={'Close'}`. */
function attributeString(item) {
  if (!item || !item.value) return null;
  if (item.value.type === 'Literal') return typeof item.value.value === 'string' ? item.value.value : null;
  if (item.value.type === 'JSXExpressionContainer') return staticString(item.value.expression);
  return null;
}

/** `icon={X}` (or `as={X}`): the glyph named X from the icon set. */
function hasXGlyph(opening) {
  return ['icon', 'as'].some((name) => {
    const item = attribute(opening, name);
    const value = item && item.value && item.value.type === 'JSXExpressionContainer' && unwrap(item.value.expression);
    return !!value && value.type === 'Identifier' && value.name === 'X';
  });
}

/** The element's text children, joined: `<Action>Close</Action>`. */
function childText(node) {
  return node.children
    .map((child) =>
      child.type === 'JSXText'
        ? child.value
        : child.type === 'JSXExpressionContainer'
          ? (staticString(child.expression) ?? '')
          : '',
    )
    .join('')
    .trim();
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'One close button: the shared round ✕, in sheets and full-screen modals' },
    schema: [
      {
        type: 'object',
        properties: { fullScreen: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      adhoc:
        'A close is the shared round ✕: `SheetHeader onClose` / `Sheet` on a dismissible sheet, `<CloseButton>` on a full-screen modal. No other ✕ or text Close.',
      done: 'No Done or Close in a sheet header: a commit ends the content; a sheet closes by drag, backdrop and back.',
      notFullScreen:
        '`<CloseButton>` goes only on the full-screen modals listed in eslint.config.js; a sheet gets its Close from `SheetHeader onClose` / `Sheet`.',
    },
  },
  create(context) {
    const fullScreen = (context.options[0] && context.options[0].fullScreen) || [];
    const file = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    const inHeaderTools = (node) => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (
          parent.type === 'JSXAttribute' &&
          parent.name.name === 'trailing' &&
          ['Sheet', 'SheetHeader'].includes(elementName(parent.parent))
        )
          return true;
      }
      return false;
    };
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        const name = elementName(opening);
        const label =
          attributeString(attribute(opening, 'label')) ?? attributeString(attribute(opening, 'accessibilityLabel'));
        const text = childText(node);
        if (name === 'CloseButton') {
          if (!fullScreen.includes(file)) context.report({ node: opening, messageId: 'notFullScreen' });
          return;
        }
        if ((hasXGlyph(opening) && label && CLOSE_LABEL.test(label)) || /^close$/i.test(text)) {
          context.report({ node: opening, messageId: 'adhoc' });
          return;
        }
        if (/^done$/i.test(text) && inHeaderTools(node)) context.report({ node: opening, messageId: 'done' });
      },
    };
  },
};
