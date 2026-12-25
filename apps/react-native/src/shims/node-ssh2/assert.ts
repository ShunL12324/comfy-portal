// The slice of Node's assert that asn1 and ssh2 call.
function assert(value: unknown, message?: string): asserts value {
  if (!value) throw new Error(message ?? 'Assertion failed');
}
assert.ok = assert;
assert.equal = (actual: unknown, expected: unknown, message?: string) => {
  // eslint-disable-next-line eqeqeq
  if (actual != expected) throw new Error(message ?? `${String(actual)} == ${String(expected)}`);
};
assert.strictEqual = (actual: unknown, expected: unknown, message?: string) => {
  if (actual !== expected) throw new Error(message ?? `${String(actual)} === ${String(expected)}`);
};
module.exports = assert;
