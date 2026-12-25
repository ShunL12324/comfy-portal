const path = require('path');

// UI code never reads a key's value. Values live in the
// vault, and only services and the agent's sandbox read them, through `withSecret`, `secretFetch` or
// `peekSecret`. Screens and components save, test and remove keys through features/keys/services/keys.ts and
// render from the key index; nothing they import hands them a value. This rule reports, in UI files, an import
// (static, dynamic, `require`, or a re-export) of a module or a name on the list.
const DEFAULT_MODULES = {
  // The vault: every export reads or holds values.
  '@/services/secrets/vault': true,
  // The raw keychain. `isSecureStorageAvailable` says only whether there is one.
  '@/services/secure-store': ['secureStorage', 'keychain'],
  'expo-secure-store': true,
  // Every value the app holds, for the agent's scrub and Sentry's.
  '@/services/secrets/known-secrets': ['knownSecrets', 'knownSecretValues'],
  // The cloud keys as services take them.
  '@/features/cloud/services/credentials': ['cloudCredentials'],
};

/** The import source as an `@/` path when it points into src/, so relative imports are caught too. */
function normalise(source, filename, cwd) {
  if (!source.startsWith('.')) return source;
  const absolute = path.resolve(path.dirname(filename), source);
  const relative = path.relative(path.join(cwd, 'src'), absolute).split(path.sep).join('/');
  return relative.startsWith('..') ? source : `@/${relative.replace(/\.(tsx?|jsx?)$/, '').replace(/\/index$/, '')}`;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow reading secret values from UI code' },
    schema: [
      {
        type: 'object',
        properties: { modules: { type: 'object' } },
        additionalProperties: false,
      },
    ],
    messages: {
      module:
        "UI code can't import {{source}}: it reads secret values. Save, test and remove keys through features/keys/services/keys.ts and render from the key index.",
      name: "UI code can't import {{name}} from {{source}}: it returns secret values. Render from the key index instead.",
    },
  },
  create(context) {
    const modules = (context.options[0] && context.options[0].modules) || DEFAULT_MODULES;
    const cwd = context.cwd || process.cwd();
    const check = (node, rawSource, names) => {
      const source = normalise(rawSource, context.filename, cwd);
      const rule = modules[source];
      if (!rule) return;
      if (rule === true || names === null) {
        context.report({ node, messageId: 'module', data: { source } });
        return;
      }
      for (const name of names)
        if (rule.includes(name)) context.report({ node, messageId: 'name', data: { name, source } });
    };
    const specifierNames = (specifiers) =>
      specifiers.some((specifier) => specifier.type === 'ImportNamespaceSpecifier')
        ? null
        : specifiers
            .filter((specifier) => specifier.type !== 'ImportDefaultSpecifier')
            .map((specifier) =>
              specifier.type === 'ExportSpecifier'
                ? specifier.local.name
                : specifier.imported.type === 'Identifier'
                  ? specifier.imported.name
                  : specifier.imported.value,
            );
    return {
      ImportDeclaration(node) {
        if (node.importKind === 'type') return;
        const named = node.specifiers.filter((specifier) => specifier.importKind !== 'type');
        if (node.specifiers.length && !named.length) return;
        check(node, node.source.value, node.specifiers.length ? specifierNames(named) : null);
      },
      ExportNamedDeclaration(node) {
        if (node.source && node.exportKind !== 'type') check(node, node.source.value, specifierNames(node.specifiers));
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== 'type') check(node, node.source.value, null);
      },
      ImportExpression(node) {
        if (node.source.type === 'Literal' && typeof node.source.value === 'string')
          check(node, node.source.value, null);
      },
      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments[0] &&
          node.arguments[0].type === 'Literal' &&
          typeof node.arguments[0].value === 'string'
        )
          check(node, node.arguments[0].value, null);
      },
    };
  },
};
