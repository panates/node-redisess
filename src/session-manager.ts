import crypto from 'crypto';
import type { Cluster, Redis } from 'ioredis';
import { Backend } from './backend.js';
import { Session } from './session.js';

export namespace SessionManager {
  export interface Options {
    namespace?: string;
    ttl?: number;
    wipeInterval?: number;
    additionalFields?: string[];
  }
}

export type ResultSession = Session & Record<string, any>;

/**
 *
 * @class
 */
export class SessionManager {
  private readonly _backend: Backend;
  private readonly _additionalFields: string[];

  /**
   *
   * @param {Object} client
   * @param {Object} [props]
   * @param {Object} [props.namespace='sm']
   * @param {number} [props.ttl] Time-To-Live value in seconds
   * @param {number} [props.wipeInterval=1000]
   * @param {Array<String>} [props.additionalFields]
   */
  constructor(client: Redis | Cluster, props: SessionManager.Options = {}) {
    // Backend checks the client
    this._backend = new Backend(client, props);
    this._additionalFields = [...(props.additionalFields || [])];
    client.once('close', () => this.quit());
  }

  get additionalFields(): string[] {
    return this._additionalFields;
  }

  get namespace(): string {
    return this._backend.ns;
  }

  get ttl(): number {
    return this._backend.ttl;
  }

  /**
   * Returns the number of sessions within the last n seconds.
   * @param {number} [secs] The elapsed time since the last activity of the session. Returns total count of sessions If not defined or zero
   * @return {Promise<Number>}
   */
  async count(secs: number = 0): Promise<number> {
    const client = await this._backend.getClient();
    const resp = await client.zcount(
      this._key('ACTIVITY'),
      this._since(secs),
      '+inf',
    );
    return Number(resp);
  }

  /**
   * Retrieves session count of single user which were active within the last n seconds.
   *
   * @param {string} userId
   * @param {number} [secs]
   * @return {Promise<number>}
   */
  async countForUser(userId: string, secs: number = 0): Promise<number> {
    if (!userId) throw new TypeError('You must provide userId');
    const client = await this._backend.getClient();
    const resp = await client.zcount(
      this._key('user_' + userId),
      this._since(secs),
      '+inf',
    );
    return Number(resp);
  }

  /**
   * Creates a new session for the user
   *
   * @param {string} userId
   * @param {Object.<string, *>} [props]
   * @param {number} [props.ttl] Time-To-Live value in seconds
   * @param props
   */
  async create(
    userId: string,
    props?: { ttl?: number; [index: string]: any },
  ): Promise<ResultSession> {
    if (!userId) throw new TypeError('You must provide userId');

    props = props || {};
    const ttl = Number(props.ttl) >= 0 ? Number(props.ttl) : this.ttl;
    const sessionId = this._createSessionId();
    const session = new Session(this._backend, {
      sessionId,
      userId,
      ttl,
    });
    /* istanbul ignore else */
    if (this._backend.additionalFields) {
      for (const f of this._backend.additionalFields) session[f] = props[f];
    }
    await session.write();
    return session;
  }

  /**
   * Retrieves session by sessionId
   *
   * @param {string} sessionId
   * @param {boolean} [noUpdate=false]
   * @return {Promise<ResultSession>}
   */
  async get(
    sessionId: string,
    noUpdate: boolean = false,
  ): Promise<ResultSession | undefined> {
    if (!sessionId) throw new TypeError('You must provide sessionId');
    const session = new Session(this._backend, { sessionId });
    await session.read();
    if (!session.valid) return undefined;
    if (noUpdate) return session;
    await session.write();
    return session;
  }

  /**
   * Retrieves all session ids which were active within the last n seconds.
   *
   * @param {number} [secs]
   * @return {Promise<Array<String>>}
   */
  async getAllSessions(secs: number = 0): Promise<string[]> {
    const client = await this._backend.getClient();
    return client.zrevrangebyscore(
      this._key('ACTIVITY'),
      '+inf',
      this._since(secs),
    );
  }

  /**
   * Retrieves all user ids which were active within the last n seconds.
   *
   * @param {number} [secs]
   * @return {Promise<Array<String>>}
   */
  async getAllUsers(secs: number = 0): Promise<string[]> {
    const client = await this._backend.getClient();
    return client.zrevrangebyscore(
      this._key('USERS'),
      '+inf',
      this._since(secs),
    );
  }

  /**
   * Retrieves session ids of single user which were active within the last n seconds.
   *
   * @param {string} userId
   * @param {number} [n]
   * @return {Promise<Array<String>>}
   */
  async getUserSessions(userId: string, n: number = 0): Promise<string[]> {
    if (!userId) throw new TypeError('You must provide userId');
    const client = await this._backend.getClient();
    return client.zrevrangebyscore(
      this._key('user_' + userId),
      '+inf',
      this._since(n),
    );
  }

  /**
   * Retrieves the oldest session of user that has not expired
   *
   * @param {string} userId
   * @param {boolean} [noUpdate=false]
   * @return {Promise<ResultSession>}
   */
  async getOldestUserSession(
    userId: string,
    noUpdate: boolean = false,
  ): Promise<ResultSession | undefined> {
    if (!userId) throw new TypeError('You must provide userId');
    const client = await this._backend.getClient();
    // Oldest first; expired sessions that are not wiped yet are skipped
    const ids = await client.zrange(this._key('user_' + userId), 0, -1);
    for (const sessionId of ids) {
      const session = await this.get(sessionId, noUpdate);
      if (session) return session;
    }
  }

  /**
   * Returns true if sessionId exists and has not expired, false otherwise
   *
   * @param {string} sessionId
   * @return {Promise<boolean>}
   */
  async exists(sessionId: string): Promise<boolean> {
    if (!sessionId) throw new TypeError('You must provide sessionId');
    const session = new Session(this._backend, { sessionId });
    await session.read();
    return session.valid;
  }

  /**
   * Kills single session
   *
   * @param {string} sessionId
   * @return {Promise<void>}
   */
  async kill(sessionId: string): Promise<void> {
    if (!sessionId) throw new TypeError('You must provide sessionId');
    // The script reads the user id from the session itself
    await new Session(this._backend, { sessionId }).kill();
  }

  /**
   * Kills all sessions of user
   *
   * @param {string} userId
   * @return {Promise}
   */
  async killUser(userId: string): Promise<void> {
    if (!userId) throw new TypeError('You must provide userId');
    const backend = this._backend;
    const client = await backend.getClient();
    await backend.killUserScript.execute(
      client,
      [backend.routingKey],
      [backend.keyPrefix, userId],
    );
  }

  /**
   * Kills all sessions for application
   *
   * @return {Promise}
   */
  async killAll(): Promise<void> {
    const client = await this._backend.getClient();
    // SCAN instead of KEYS, so Redis is not blocked; in a Cluster every master is scanned
    const nodes: Redis[] = (client as Cluster).isCluster
      ? (client as Cluster).nodes('master')
      : [client as Redis];
    const pattern = escapeGlob(this._backend.keyPrefix) + ':*';
    for (const node of nodes) {
      let cursor = '0';
      do {
        const [next, keys] = await node.scan(
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          1000,
        );
        cursor = next;
        if (keys.length) await node.unlink(...keys);
      } while (cursor !== '0');
    }
  }

  async now(): Promise<number> {
    const client = await this._backend.getClient();
    await this._backend.syncTime(client);
    return this._backend.now();
  }

  /* istanbul ignore next */
  /**
   * Stops wipe timer
   */
  quit(): void {
    this._backend.quit();
  }

  /**
   * Removes expired sessions now and returns how many were removed
   *
   * @return {Promise<number>}
   */
  async wipe(): Promise<number> {
    return this._backend.wipe();
  }

  private _key(name: string): string {
    return this._backend.keyPrefix + ':' + name;
  }

  /** The lowest lastAccess score for "active within the last secs seconds". */
  private _since(secs?: number): number | string {
    secs = Number(secs) || 0;
    return secs > 0 ? Math.floor(this._backend.now() - secs) : '-inf';
  }

  // noinspection JSMethodCanBeStatic
  /**
   *
   * @return {string}
   * @private
   */
  private _createSessionId(): string {
    return crypto.randomBytes(16).toString('hex');
  }
}

function escapeGlob(s: string): string {
  return s.replace(/[*?[\]\\]/g, '\\$&');
}
