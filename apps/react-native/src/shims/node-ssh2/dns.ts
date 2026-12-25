// Only used when forceIPv4/forceIPv6 is set, which the sandbox never does.
module.exports = {
  lookup: (host: string, family: number, callback: (error: Error | null, address: string, family: number) => void) =>
    callback(null, host, family),
};
