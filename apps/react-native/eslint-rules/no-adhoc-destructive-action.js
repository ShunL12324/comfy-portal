// A labelled destructive button is one of two shared components: a red-outlined
// DestructiveAction entry in a form or details sheet, or the red-filled action of a ConfirmDialog, the
// one red fill. A `destructive` labelled <Action> anywhere else is the ad-hoc styling this replaced.
// Icon-only actions (a toolbar's Delete glyph, an editor's Remove tag) stay red glyphs in place.
module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow labelled destructive <Action>s outside the shared overlay components' },
    schema: [],
    messages: {
      adhoc:
        'A labelled destructive Action is styled by the overlay contract: use <DestructiveAction> for an entry, or <ConfirmDialog destructive> for the final confirm.',
    },
  },
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (opening.name.type !== 'JSXIdentifier' || opening.name.name !== 'Action') return;
        const destructive = opening.attributes.find(
          (attribute) => attribute.type === 'JSXAttribute' && attribute.name.name === 'destructive',
        );
        if (!destructive) return;
        const labelled = node.children.some(
          (child) =>
            (child.type === 'JSXText' && child.value.trim() !== '') ||
            child.type === 'JSXExpressionContainer' ||
            child.type === 'JSXElement',
        );
        if (labelled) context.report({ node: destructive, messageId: 'adhoc' });
      },
    };
  },
};
