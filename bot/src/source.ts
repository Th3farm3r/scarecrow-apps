// Every connection the bot makes leaves from the project's own address, which
// it binds itself (Q92): to Discord, to the model's API and to GitHub. Only
// the Barn, on this machine, is left out. If the address is not on this
// machine, no connection can be made at all: the bot fails closed, with no
// check against a service outside. Nor can one over IPv6. `main.ts` also looks once a minute, and
// stops with the reason in its log.
import net from "node:net";

/** The Barn's places on this machine, which need no address of their own. */
const HERE = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * The address the bot must send from: `BOT_SOURCE_ADDRESS`. On the server
 * (`NODE_ENV=production`) the bot does not run without it. Elsewhere, as in
 * the tests, it may be missing, and then nothing is bound.
 */
export function sourceAddress(env: NodeJS.ProcessEnv): string | null {
  const address = env.BOT_SOURCE_ADDRESS?.trim();
  if (address) {
    if (net.isIP(address) !== 4)
      throw new Error(`BOT_SOURCE_ADDRESS ${address} is not an IPv4 address`);
    return address;
  }
  if (env.NODE_ENV === "production") {
    throw new Error(
      "BOT_SOURCE_ADDRESS is not set: the bot sends from the project's address or not at all",
    );
  }
  return null;
}

/** Why the bot cannot send from this address, or null if it can. */
export async function sourceProblem(address: string): Promise<string | null> {
  const server = net.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, address, resolve);
    });
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? String(error);
    return `${address} is not an address of this machine (${code}): nothing may leave from another, so the bot stops`;
  } finally {
    server.close();
  }
}

/** From now on, every connection of this process leaves from this address. */
export function bindSource(address: string) {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    // Node passes its own sorted arguments as one array, the options first.
    const given = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
    const [first, second] = given;
    if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
      // connect(port, host?, listener?)
      const host = typeof second === "string" ? second : "localhost";
      const rest = given.slice(typeof second === "string" ? 2 : 1);
      given.splice(0, given.length, { port: Number(first), host }, ...rest);
    }
    const options = given[0];
    if (
      typeof options === "object" &&
      options !== null &&
      !("path" in options && options.path)
    ) {
      const host = (options as net.TcpSocketConnectOpts).host ?? "localhost";
      // IPv4 alone: from an IPv4 address an IPv6 connection cannot be made.
      if (!HERE.has(host)) given[0] = { ...options, localAddress: address, family: 4 };
    }
    return connect.apply(this, args as Parameters<typeof connect>);
  } as typeof connect;
}
