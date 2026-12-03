import crypto from 'crypto';
import type { Cluster, Redis } from 'ioredis';

/**
 * A Lua script run with EVALSHA. The SHA1 digest is computed locally, so the script is sent to
 * Redis only when the server does not have it cached yet (NOSCRIPT), and then with EVAL, which
 * also caches it on the node that ran it.
 */
export class RedisScript {
  readonly source: string;
  readonly sha: string;

  constructor(source: string) {
    this.source = source;
    this.sha = crypto.createHash('sha1').update(source).digest('hex');
  }

  async execute(
    client: Redis | Cluster,
    keys: string[],
    args: (string | number)[],
  ): Promise<any> {
    try {
      return await client.evalsha(this.sha, keys.length, ...keys, ...args);
    } catch (err: any) {
      if (!String(err?.message ?? err).includes('NOSCRIPT')) throw err;
      return await client.eval(this.source, keys.length, ...keys, ...args);
    }
  }
}
