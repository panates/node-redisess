import util from 'util';
import zlib from 'zlib';
import { Backend } from './backend.js';

const unzip = util.promisify<Buffer, Buffer>(zlib.unzip);

export namespace Session {
  export interface Options {
    sessionId: string;
    userId?: string;
    ttl?: number;
  }
}

export class Session {
  private readonly _backend: Backend;
  private readonly _sessionId: string;
  private _userId: string;
  private _ttl: number;
  private _lastAccess: number;
  private _expires: number;

  /**
   *
   * @param {Backend} backend
   * @param {Object} opts
   * @param {string} opts.sessionId
   * @param {string} [opts.userId]
   * @param {number} [opts.ttl]
   * @constructor
   */
  constructor(backend: Backend, opts: Session.Options) {
    this._backend = backend;
    this._sessionId = opts.sessionId;
    this._userId = opts.userId || '';
    this._ttl = opts.ttl ?? 30 * 60;
    this._lastAccess = 0;
    this._expires = 0;
  }

  /**
   * Retrieves session id value
   *
   * @return {string}
   */
  get sessionId(): string {
    return this._sessionId;
  }

  /**
   * Retrieves user id value
   *
   * @return {string}
   */
  get userId(): string {
    return this._userId;
  }

  /**
   * Retrieves Time-To-Live value
   *
   * @return {number}
   */
  get ttl(): number {
    return this._ttl;
  }

  /**
   * Retrieves the time (unix) of last access
   *
   * @return {number}
   */
  get lastAccess(): number {
    return this._lastAccess;
  }

  /**
   * Retrieves the time (unix) that session be expired.
   *
   * @return {number}
   */
  get expires(): number {
    return this._expires;
  }

  /**
   * Retrieves duration that session be expired.
   *
   * @return {number}
   */
  get expiresIn(): number {
    return this._expires ? this._expires - this._backend.now() : 0;
  }

  /**
   * True when the session exists and has not expired.
   *
   * @return {boolean}
   */
  get valid(): boolean {
    if (!(this._sessionId && this._userId && this._lastAccess)) return false;
    return !this._expires || this._expires > this._backend.now();
  }

  /**
   * Retrieves idle duration in seconds
   *
   * @return {number}
   */
  get idle(): number {
    return this._backend.now() - this.lastAccess;
  }

  /**
   * Reads session info from redis server
   *
   * @return {Promise}
   */
  async read(): Promise<void> {
    const backend = this._backend;
    const sessKey = backend.keyPrefix + ':sess_' + this.sessionId;
    const client = await backend.getClient();
    const args = ['us', 'la', 'ex', 'ttl'];
    /* istanbul ignore else */
    if (backend.additionalFields) {
      for (const key of backend.additionalFields.keys()) args.push('f' + key);
    }
    const resp = await client.hmget(sessKey, ...args);
    this._userId = resp[0] || '';
    this._lastAccess = Number(resp[1]) || 0;
    this._expires = Number(resp[2]) || 0;
    this._ttl = Number(resp[3]) || 0;
    /* istanbul ignore else */
    if (backend.additionalFields) {
      for (const [i, f] of backend.additionalFields.entries()) {
        this[f] = resp[4 + i] ?? '';
      }
    }
  }

  /**
   * Retrieves user data from session
   *
   * @param {string|Array<String>|Object<String,*>} key
   * @return {Promise<*>}
   */
  async get(key: any): Promise<any> {
    const backend = this._backend;
    const sessKey = backend.keyPrefix + ':sess_' + this.sessionId;
    // A field that was never set reads as undefined
    const fromTyped = async (v: string | null) => {
      if (v == null) return undefined;
      let x: any = v.substring(1);
      switch (v[0]) {
        case 'b':
          x = Buffer.from(x, 'base64');
          break;
        case 'd':
          x = new Date(x);
          break;
        case 'n':
          x = Number(x);
          break;
        case 'l':
          x = x === '1';
          break;
        case 'u':
          x = undefined;
          break;
        case 'o':
          x = JSON.parse((await unzip(Buffer.from(x, 'base64'))).toString());
          break;
        default:
          break;
      }
      return x;
    };
    const client = await backend.getClient();

    // Prepare keys to query
    const isMap =
      key !== null && typeof key === 'object' && !Array.isArray(key);
    const names: string[] = Array.isArray(key)
      ? key.map(String)
      : isMap
        ? Object.keys(key)
        : [String(key)];
    if (!names.length) return Array.isArray(key) ? [] : key;
    const keys = names.map(k => '$' + k);

    // Query values for keys
    const raw = await client.hmget(sessKey, ...keys);

    // Do type conversion
    const resp: any[] = [];
    for (const v of raw) resp.push(await fromTyped(v));

    if (Array.isArray(key)) return resp;
    if (isMap) {
      for (const [i, k] of keys.entries()) {
        key[k.substring(1)] = resp[i];
      }
      return key;
    }
    return resp[0];
  }

  /**
   * Stores user data to session. Returns the number of values written, 0 when the session no
   * longer exists.
   *
   * @param {Object} values
   * @return {Promise<number>}
   */
  async set(values: Record<string, any>): Promise<number>;
  /**
   * Stores user data to session
   *
   * @param {string} [key]
   * @param {*} [value]
   * @return {Promise<number>}
   */
  async set(key: string, value: any): Promise<number>;
  async set(arg0, arg1?): Promise<number> {
    const backend = this._backend;
    const client = await backend.getClient();
    const values =
      arg0 !== null && typeof arg0 === 'object'
        ? this._prepareUserData(arg0)
        : this._prepareUserData('' + arg0, arg1);
    if (!values.length) return 0;
    const resp = await backend.setScript.execute(
      client,
      [backend.routingKey],
      [backend.keyPrefix, this.sessionId, ...values],
    );
    return Number(resp);
  }

  /**
   * Kills the session
   *
   * @return {Promise}
   */
  async kill(): Promise<void> {
    const backend = this._backend;
    const client = await backend.getClient();
    const { sessionId, userId } = this;
    await backend.killScript.execute(
      client,
      [backend.routingKey],
      [backend.keyPrefix, sessionId, userId],
    );
  }

  /**
   *
   * @return {Promise}
   * @private
   */
  async write(): Promise<void> {
    const backend = this._backend;
    const client = await backend.getClient();
    this._lastAccess = backend.now();
    this._expires = this._ttl ? this._lastAccess + this._ttl : 0;

    const { sessionId, userId, lastAccess, expires, ttl } = this;
    const args: (string | number)[] = [
      backend.keyPrefix,
      lastAccess,
      userId,
      sessionId,
      expires,
      ttl,
    ];
    /* istanbul ignore else */
    if (backend.additionalFields) {
      // Additional fields are stored as strings; 0, false and '' are kept
      for (const f of backend.additionalFields) {
        args.push(this[f] == null ? '' : String(this[f]));
      }
    }

    const resp = await backend.writeScript.execute(
      client,
      [backend.routingKey],
      args,
    );
    /* istanbul ignore next */
    if (!resp) {
      throw new Error('Unable to store session due to an unknown error');
    }
  }

  private _prepareUserData(values: Record<string, any>): string[];
  private _prepareUserData(key, value): string[];
  private _prepareUserData(arg0, arg1?): string[] {
    const makeTyped = v => {
      if (v instanceof Buffer) return 'b' + v.toString('base64');
      if (v instanceof Date) return 'd' + v.toISOString();
      if (typeof v === 'number') return 'n' + String(v);
      if (typeof v === 'boolean') return v ? 'l1' : 'l0';
      if (v === undefined) return 'u';
      if (typeof v === 'object') {
        return 'o' + zlib.deflateSync(JSON.stringify(v)).toString('base64');
      }
      return 's' + String(v);
    };
    let values: string[] = [];
    if (arg0 !== null && typeof arg0 === 'object') {
      for (const k of Object.keys(arg0)) {
        values.push('$' + k);
        values.push(makeTyped(arg0[k]));
      }
    } else values = ['$' + arg0, makeTyped(arg1)];
    return values;
  }
}
