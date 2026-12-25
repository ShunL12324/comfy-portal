const path = require('path');
const { staticString, unwrap } = require('./utils');

// Settings pages don't overlap. The AI provider's key is part of
// the AI assistant's configuration: only the assistant's feature and settings page (and the key service and
// catalogue themselves) name it. Keys & tokens holds the external services' keys. So the rule reports, outside
// the owners the config lists:
// - importing `aiSecretId` (the AI key's vault id);
// - a key call (`show`, `storeKey`, `useKeyEntry`, `peekSecret`…) on a literal `ai.<provider>` id;
// - a comparison of a key's `kind` with 'ai';
// and, anywhere, a route the config lists as retired (the Cloud accounts page, `/settings/cloud-gpu`).
const KEY_CALLS = new Set([
  'show',
  'storeKey',
  'saveKey',
  'testKey',
  'removeKey',
  'checkKey',
  'markRejected',
  'keyEntry',
  'useKeyEntry',
  'peekSecret',
  'withSecret',
  'secretFetch',
  'hasSecret',
  'writeSecret',
  'deleteSecret',
]);

const calleeName = (callee) =>
  callee.type === 'Identifier'
    ? callee.name
    : callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
      ? callee.property.name
      : null;

/** A literal or a template's head: `'ai.openai'`, `` `ai.${type}` ``. */
function leadingText(node) {
  node = unwrap(node);
  if (!node) return null;
  if (node.type === 'TemplateLiteral') return node.quasis[0].value.cooked;
  return staticString(node);
}

const isKindAccess = (node) => {
  node = unwrap(node);
  return node && node.type === 'MemberExpression' && !node.computed && node.property.name === 'kind';
};

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'The AI key belongs to the AI assistant; retired settings routes stay retired' },
    schema: [
      {
        type: 'object',
        properties: {
          aiKeyOwners: { type: 'array', items: { type: 'string' } },
          retiredRoutes: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      aiKey:
        'The AI provider key lives on Settings → AI assistant only: read or change it from the AI assistant feature, not here.',
      retired:
        "'{{route}}' was retired: its keys are on Keys & tokens ('/settings/keys'), its instances on '/settings/cloud-instances'.",
    },
  },
  create(context) {
    const options = context.options[0] || {};
    const owners = options.aiKeyOwners || [];
    const retired = options.retiredRoutes || [];
    const file = path.relative(context.cwd, context.filename).split(path.sep).join('/');
    const owner = owners.some((entry) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry));
    const checkRoute = (node, text) => {
      const route = retired.find((item) => text === item || text.startsWith(item + '/') || text.startsWith(item + '?'));
      if (route) context.report({ node, messageId: 'retired', data: { route } });
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string' && node.value.startsWith('/')) checkRoute(node, node.value);
      },
      TemplateLiteral(node) {
        const head = node.quasis[0].value.cooked ?? '';
        if (head.startsWith('/')) checkRoute(node, head);
      },
      ImportSpecifier(node) {
        if (!owner && node.imported.name === 'aiSecretId') context.report({ node, messageId: 'aiKey' });
      },
      CallExpression(node) {
        if (owner || !KEY_CALLS.has(calleeName(node.callee)) || !node.arguments[0]) return;
        const head = leadingText(node.arguments[0]);
        if (head && head.startsWith('ai.')) context.report({ node, messageId: 'aiKey' });
      },
      BinaryExpression(node) {
        if (owner || !['===', '!==', '==', '!='].includes(node.operator)) return;
        const [kind, other] = isKindAccess(node.left) ? [node.left, node.right] : [node.right, node.left];
        if (isKindAccess(kind) && staticString(other) === 'ai') context.report({ node, messageId: 'aiKey' });
      },
    };
  },
};
