import type { Cluster, Redis } from 'ioredis';
import { RedisScript } from './redis-script.js';
import {
  getKillScript,
  getKillUserScript,
  getSetScript,
  getWipeScript,
  getWriteScript,
} from './scripts.js';
import type { SessionManager } from './session-manager.js';

/** Sessions removed per wipe script call, so that one call never blocks Redis for long. */
const WIPE_BATCH_SIZE = 1000;

export class Backend {
  readonly client: Redis | Cluster;
  /** The namespace as the user gave it. */
  readonly ns: string;
  /** The prefix of every key. In a Cluster the namespace is a hash tag: `{ns}`. */
  readonly keyPrefix: string;
  readonly ttl: number;
  readonly additionalFields?: readonly string[];
  readonly killScript: RedisScript;
  readonly killUserScript: RedisScript;
  readonly writeScript: RedisScript;
  readonly setScript: RedisScript;
  readonly wipeScript: RedisScript;
  wipeInterval: number;
  private _wipeTimer?: NodeJS.Timeout;
  private _timeDiff?: number;

  constructor(client: Redis | Cluster, props: SessionManager.Options = {}) {
    if (!(client && typeof client.hset === 'function')) {
      throw new TypeError('You must provide redis instance');
    }
    this.client = client;
    this.additionalFields = props.additionalFields
      ? Object.freeze([...props.additionalFields])
      : undefined;
    this.ns = props.namespace || 'sessions';
    this.keyPrefix = (client as Cluster).isCluster ? `{${this.ns}}` : this.ns;
    this.ttl = Number(props.ttl) >= 0 ? Number(props.ttl) : 30 * 60;
    this.killScript = new RedisScript(getKillScript());
    this.killUserScript = new RedisScript(getKillUserScript());
    this.writeScript = new RedisScript(getWriteScript(this.additionalFields));
    this.setScript = new RedisScript(getSetScript());
    this.wipeScript = new RedisScript(getWipeScript());
    this.wipeInterval = props.wipeInterval || 1000;
  }

  /** The key every script gets as KEYS[1], for Cluster routing. */
  get routingKey(): string {
    return this.keyPrefix + ':ACTIVITY';
  }

  /**
   * Stops wipe timer
   */
  quit(): void {
    this._stopWipeTimer();
  }

  /**
   * Removes expired sessions and returns how many were removed.
   *
   * @param force When false (the timer), the wipe is skipped if another process sharing this
   *   namespace wiped within the last wipe interval.
   */
  async wipe(force: boolean = true): Promise<number> {
    this._stopWipeTimer();
    try {
      const client = await this._ready();
      const now = this.now();
      let total = 0;
      let lockMs = force ? 0 : this.wipeInterval;
      for (;;) {
        const n = Number(
          await this.wipeScript.execute(
            client,
            [this.routingKey],
            [this.keyPrefix, now, WIPE_BATCH_SIZE, lockMs],
          ),
        );
        if (n < 0) return 0;
        total += n;
        if (n < WIPE_BATCH_SIZE) return total;
        lockMs = 0;
      }
    } finally {
      this._startWipeTimer();
    }
  }

  async getClient(): Promise<Redis | Cluster> {
    this._startWipeTimer();
    return this._ready();
  }

  now(): number {
    return Math.floor(Date.now() / 1000 + (this._timeDiff ?? 0));
  }

  /**
   * Reads the Redis server time and keeps its difference to the local clock, so that all
   * processes sharing a namespace use the same clock.
   */
  async syncTime(client: Redis | Cluster): Promise<number> {
    const [sec, usec] = await client.time();
    this._timeDiff = Number(sec) + Number(usec) / 1e6 - Date.now() / 1000;
    return this.now();
  }

  /**
   * Returns the client once the server time is known. ioredis queues commands while it
   * connects, so there is no need to wait for "ready" here.
   */
  private async _ready(): Promise<Redis | Cluster> {
    if (this.client.status === 'end') {
      throw new Error('Redis connection is closed');
    }
    if (this._timeDiff === undefined) await this.syncTime(this.client);
    return this.client;
  }

  private _stopWipeTimer() {
    if (!this._wipeTimer) return;
    clearTimeout(this._wipeTimer);
    this._wipeTimer = undefined;
  }

  private _startWipeTimer() {
    if (this._wipeTimer) return;
    this._wipeTimer = setTimeout(() => {
      this.wipe(false).catch(/* istanbul ignore next */ () => 1);
    }, this.wipeInterval);
    this._wipeTimer.unref();
  }
}
