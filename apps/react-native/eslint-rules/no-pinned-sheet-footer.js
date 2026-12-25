const path = require('path');

// A sheet's actions live at the end of its scroll content, in the sheet's own layer.
// Gorhom's footer is a separate layer positioned every frame; on dismissal, and whenever the
// keyboard moves, it drifts from the sheet and its buttons flash. So a pinned footer (`footerComponent`,
// or `footer` on the shared <Sheet>) is reported outside the files the config allows, where a commit
// must stay in view over content that changes under it. Even there a footer never holds a destructive
// control.
const FOOTERS = new Set(['SheetFooter', 'ThemedSheetFooter', 'BottomSheetFooter']);

function elementName(node) {
  const name = node.openingElement.name;
  return name.type === 'JSXIdentifier' ? name.name : null;
}

function isDestructive(node) {
  const name = elementName(node);
  if (name === 'DestructiveAction') return true;
  return (
    node.openingElement.attributes.some(
      (attribute) => attribute.type === 'JSXAttribute' && attribute.name.name === 'destructive',
    ) && name !== 'ConfirmDialog'
  );
}

/** The footer the element renders in: a footer component, or the `footer` prop of a <Sheet>. */
function insideFooter(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'JSXElement' && FOOTERS.has(elementName(parent))) return true;
    if (
      parent.type === 'JSXAttribute' &&
      parent.name.name === 'footer' &&
      parent.parent.type === 'JSXOpeningElement' &&
      parent.parent.name.type === 'JSXIdentifier' &&
      parent.parent.name.name === 'Sheet'
    ) {
      return true;
    }
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow pinned sheet footers outside an allowlist, and destructive controls in any' },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      pinned:
        "A sheet's actions go at the end of its content. A pinned footer is only for the sheets allowed in eslint.config.js.",
      destructive: 'A destructive control never goes in a pinned footer: put it at the end of the content.',
    },
  },
  create(context) {
    const allow = (context.options[0] && context.options[0].allow) || [];
    const file = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    const allowed = allow.includes(file);
    return {
      JSXAttribute(node) {
        if (allowed) return;
        const opening = node.parent;
        const name = node.name.name;
        if (
          name === 'footerComponent' ||
          (name === 'footer' && opening.name.type === 'JSXIdentifier' && opening.name.name === 'Sheet')
        ) {
          context.report({ node, messageId: 'pinned' });
        }
      },
      JSXElement(node) {
        if (isDestructive(node) && insideFooter(node)) context.report({ node, messageId: 'destructive' });
      },
    };
  },
};
