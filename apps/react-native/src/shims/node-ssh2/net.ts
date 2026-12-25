// ssh2 imports net.Socket but the sandbox always hands it a connected socket (cfg.sock).
class Socket {
  constructor() {
    throw new Error('ssh2 needs a connected socket here (react-native-tcp-socket)');
  }
}
module.exports = { Socket, Server: Socket, isIP: () => 0 };
