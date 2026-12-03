---
name: Bug report
about: A session read, written, expired or removed wrongly, or an error you did not expect
title: ''
labels: ''
assignees: ''
---

**Versions**
The `redisess` and `ioredis` versions, the Redis server version (`redis-cli info server`), the
Node.js version (`node -v`), and the TypeScript version for a typing problem.

**Redis setup**
A single server (`Redis`) or a Redis Cluster (`Cluster`), and the `SessionManager` options you use
(`namespace`, `ttl`, `wipeInterval`, `additionalFields`).

**Code**
The smallest code that shows the problem.

```typescript

```

**What happens**
The output, the error and its stack, or the wrong value. For a data problem, the keys of the
namespace (`redis-cli --scan --pattern '<namespace>:*'`) help. Remove user ids and session values
you cannot share first.

**What you expected**
The value or behaviour you expected.

Security problems are not reported here: see SECURITY.md.
