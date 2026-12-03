import './_support/env.js';
import { expect } from 'expect';
import Redis from 'ioredis';
import { SessionManager } from '../src/index.js';
import { spyOn } from './_support/spy.js';

describe('SessionManager edge cases', () => {
  let client: Redis;
  const managers: SessionManager[] = [];
  let n = 0;

  /** A manager on a namespace of its own, removed after the tests. */
  function createManager(opts: SessionManager.Options = {}): SessionManager {
    const sm = new SessionManager(client, {
      namespace: 'smfix' + ++n,
      wipeInterval: 60000,
      ...opts,
    });
    managers.push(sm);
    return sm;
  }

  /** Moves the backend clock `secs` seconds ahead. */
  function travel(sm: SessionManager, secs: number) {
    const backend = (sm as any)._backend;
    const now = backend.now();
    backend.now = () => now + secs;
  }

  before(async () => {
    client = new Redis();
    await client.ping();
  });

  after(async () => {
    for (const sm of managers) {
      delete (sm as any)._backend.now;
      await sm.killAll();
      sm.quit();
    }
    client.disconnect();
  });

  it('should read the Redis server time on first use, with the right sign', async () => {
    const other = new Redis();
    const offset = 1000;
    const localSecs = Date.now() / 1000;
    const sec = Math.floor(localSecs + offset);
    spyOn(other, 'time', async () => [String(sec), '0']);
    const sm = new SessionManager(other, { namespace: 'smfix_time' });
    try {
      await sm.count();
      const now = (sm as any)._backend.now();
      expect(now).toBeGreaterThanOrEqual(sec - 1);
      expect(now).toBeLessThanOrEqual(sec + 1);
    } finally {
      sm.quit();
      other.disconnect();
    }
  });

  it('should reject when the connection is closed', async () => {
    const other = new Redis();
    const sm = new SessionManager(other, { namespace: 'smfix_closed' });
    await other.quit();
    // It fails at once instead of waiting for a "ready" event that never comes
    await expect(sm.count()).rejects.toThrow(/closed/i);
    sm.quit();
  });

  it('should run scripts with EVALSHA and not load them on every call', async () => {
    const sm = createManager();
    const script = spyOn(client, 'script');
    const evalsha = spyOn(client, 'evalsha');
    try {
      const session = await sm.create('u1');
      for (let i = 0; i < 5; i++) await session.write();
      expect(script.calls.length).toStrictEqual(0);
      expect(evalsha.calls.length).toStrictEqual(6);
    } finally {
      script.restore();
      evalsha.restore();
    }
  });

  it('should run a script again after the script cache was flushed', async () => {
    const sm = createManager();
    await sm.create('u1');
    await client.script('FLUSH');
    const session = await sm.create('u1');
    expect(await sm.exists(session.sessionId)).toStrictEqual(true);
  });

  it('should not return or extend an expired session', async () => {
    const sm = createManager();
    const session = await sm.create('u1', { ttl: 10 });
    travel(sm, 11);
    expect(await sm.get(session.sessionId)).toBeUndefined();
    expect(await sm.exists(session.sessionId)).toStrictEqual(false);
    expect(await sm.getOldestUserSession('u1')).toBeUndefined();
    // get() did not write it again: wipe still removes it
    expect(await sm.wipe()).toStrictEqual(1);
  });

  it('should remove the user when its last session is killed or wiped', async () => {
    const sm = createManager();
    const a = await sm.create('killed');
    await sm.create('wiped', { ttl: 10 });
    await sm.create('kept', { ttl: 0 });
    await sm.kill(a.sessionId);
    travel(sm, 11);
    await sm.wipe();
    expect(await sm.getAllUsers()).toEqual(['kept']);
  });

  it('should killUser() remove sessions, user set and user', async () => {
    const sm = createManager();
    await sm.create('u1');
    await sm.create('u1');
    await sm.create('u2');
    await sm.killUser('u1');
    expect(await sm.countForUser('u1')).toStrictEqual(0);
    expect(await sm.count()).toStrictEqual(1);
    expect(await sm.getAllUsers()).toEqual(['u2']);
  });

  it('should return undefined for a value that was never set', async () => {
    const sm = createManager();
    const session = await sm.create('u1');
    expect(await session.get('missing')).toBeUndefined();
    expect(await session.get(['missing', 'other'])).toEqual([
      undefined,
      undefined,
    ]);
    expect(await session.get({ missing: 1 })).toEqual({ missing: undefined });
    expect(await session.get([])).toEqual([]);
  });

  it('should keep booleans and undefined', async () => {
    const sm = createManager();
    const session = await sm.create('u1');
    await session.set({ yes: true, no: false, none: undefined, nil: null });
    expect(await session.get(['yes', 'no', 'none', 'nil'])).toEqual([
      true,
      false,
      undefined,
      null,
    ]);
    expect(typeof (await session.get('yes'))).toStrictEqual('boolean');
  });

  it('should not bring back a killed session with set()', async () => {
    const sm = createManager();
    const session = await sm.create('u1');
    await session.kill();
    expect(await session.set('a', 1)).toStrictEqual(0);
    expect(
      await client.exists(sm.namespace + ':sess_' + session.sessionId),
    ).toStrictEqual(0);
  });

  it('should keep 0, false and empty string in additional fields', async () => {
    const fields = ['zero', 'no', 'empty', 'unset'];
    const sm = createManager({ additionalFields: fields });
    const created = await sm.create('u1', { zero: 0, no: false, empty: '' });
    const session: any = await sm.get(created.sessionId, true);
    expect(session.zero).toStrictEqual('0');
    expect(session.no).toStrictEqual('false');
    expect(session.empty).toStrictEqual('');
    expect(session.unset).toStrictEqual('');
    // The caller's array is not frozen
    expect(Object.isFrozen(fields)).toStrictEqual(false);
  });

  it('should wipe sessions whose data is already gone', async () => {
    const sm = createManager();
    const session = await sm.create('u1', { ttl: 10 });
    await client.del(sm.namespace + ':sess_' + session.sessionId);
    travel(sm, 11);
    expect(await sm.wipe()).toStrictEqual(1);
    expect(await sm.count()).toStrictEqual(0);
  });

  it('should wipe more expired sessions than one batch holds', async () => {
    const sm = createManager();
    const backend = (sm as any)._backend;
    const total = 2500;
    // Write the session entries directly; create() would take too long here
    const expires = backend.now() - 1;
    const p = client.pipeline();
    for (let i = 0; i < total; i++) {
      const id = 'sess' + i;
      p.zadd(sm.namespace + ':ACTIVITY', expires - 10, id);
      p.zadd(sm.namespace + ':EXPIRES', expires, id);
      p.zadd(sm.namespace + ':user_u1', expires - 10, id);
      p.hset(
        sm.namespace + ':sess_' + id,
        'us',
        'u1',
        'la',
        expires - 10,
        'ex',
        expires,
        'ttl',
        10,
      );
    }
    p.zadd(sm.namespace + ':USERS', expires - 10, 'u1');
    await p.exec();
    expect(await sm.wipe()).toStrictEqual(total);
    expect(await sm.count()).toStrictEqual(0);
    expect(await sm.getAllUsers()).toEqual([]);
  });

  it('should let only one process wipe per interval', async () => {
    const a = createManager({ wipeInterval: 5000 });
    const b = new SessionManager(client, {
      namespace: a.namespace,
      wipeInterval: 5000,
    });
    managers.push(b);
    const backendA = (a as any)._backend;
    const backendB = (b as any)._backend;
    await a.create('u1', { ttl: 10 });
    await b.create('u2', { ttl: 10 });
    travel(a, 11);
    travel(b, 11);
    // The timer path takes the lock; the second process skips although u2 has expired
    expect(await backendA.wipe(false)).toStrictEqual(2);
    await b.create('u3', { ttl: 10 });
    travel(b, 22);
    expect(await backendB.wipe(false)).toStrictEqual(0);
    // A forced wipe ignores the lock
    expect(await backendB.wipe(true)).toStrictEqual(1);
  });

  it('should killAll() remove only keys of its namespace', async () => {
    const a = createManager({ namespace: 'smfix*glob' });
    const b = createManager({ namespace: 'smfixAglob' });
    await a.create('u1');
    await b.create('u1');
    await a.killAll();
    expect(await a.count()).toStrictEqual(0);
    expect(await b.count()).toStrictEqual(1);
  });
});
