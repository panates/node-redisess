# CLAUDE.md

Redis session manager for Node.js, published to npm as `redisess`. Single package, built with npm
(`package-lock.json`), not with rman or pnpm.

## Layout

- `src/`: the library. `session-manager.ts` is the entry class, `session.ts` one session,
  `backend.ts` and `scripts.ts` / `redis-script.ts` the Redis side (Lua scripts).
- `test/`: Jest tests (`*.spec.ts`).
- `support/`: build helpers. The build writes CommonJS and ESM into `build/` and the post-build
  script prepares the `package.json` that is published from there.

## Commands

- `npm run lint`, `npm run build`, `npm test`
- The tests need a Redis server on `localhost:6379` (`new Redis()` with no options).

## Notes for the assistant

- `ioredis` is a peer dependency; do not move it to `dependencies`.
- The handoff note between sessions goes to `.claude/local/handoff.md`, which git ignores.
