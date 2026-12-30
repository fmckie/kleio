import net from "node:net";

export interface NetworkBlock {
  /** Hosts something tried to reach. Empty proves nothing left this machine. */
  readonly attempts: string[];
  restore(): void;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Fails every TCP and TLS connection that isn't to this machine. It sits below
 * fetch and every HTTP client, so replacing or bypassing fetch can't get past it.
 */
export function blockNetwork(): NetworkBlock {
  const attempts: string[] = [];
  const original = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]): net.Socket {
    // net.connect hands its normalised arguments over as one array.
    const [target, second] = (Array.isArray(args[0]) ? args[0] : args) as unknown[];
    const options = typeof target === "object" && target ? (target as net.TcpNetConnectOpts) : null;
    const isPipe = typeof target === "string" || Boolean(options && "path" in options);
    const host = options?.host ?? (typeof second === "string" ? second : "localhost");
    if ((isPipe && !options?.port) || LOOPBACK.has(host)) {
      return Reflect.apply(original, this, args) as net.Socket;
    }
    attempts.push(host);
    process.nextTick(() => this.destroy(new Error(`test blocked a connection to ${host}`)));
    return this;
  } as typeof original;
  return {
    attempts,
    restore: () => {
      net.Socket.prototype.connect = original;
    },
  };
}
