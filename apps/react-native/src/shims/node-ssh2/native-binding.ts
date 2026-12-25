// ssh2's optional native addons (sshcrypto.node, cpu-features): loading fails,
// which ssh2 already expects and catches.
throw new Error('native addon not available');
