# CLAUDE.md

Redis session manager for Node.js, published to npm as `redisess`. Single-package rman repository
(`@panates/rman-preset`), installed with pnpm (`pnpm-lock.yaml`).

## Layout

- `src/`: the library. `session-manager.ts` is the entry class, `session.ts` one session,
  `backend.ts` and `scripts.ts` / `redis-script.ts` the Redis side (Lua scripts).
- `test/`: mocha tests (`*.spec.ts`) with `expect`. `test/_support/spy.ts` is a small call recorder.
- `support/package.cjs.json`: copied to `build/cjs/package.json` so that directory is CommonJS.

## Build and release

- `rman build` compiles ESM into `build/` (`tsconfig-build.json`), then the `after` step in
  `.rmanrc.yml` compiles CommonJS into `build/cjs` (`tsconfig-build-cjs.json`). `exports` sends
  `require` to `./cjs/`. Keep both: dropping CommonJS breaks `require('redisess')`.
- The package is published from `build/`. Releases come only from `release.yml` on a push to
  `main` (`node-release.yaml@v3`): the version comes from the Conventional Commits since the last
  tag. No versions or tags by hand.

## Commands

- `pnpm run lint`, `pnpm exec rman build`, `pnpm test`, `pnpm run citest` (coverage).
- The tests need a Redis server on `localhost:6379` (`new Redis()` with no options). CI starts one
  as a service in `test.yml`.

## Notes for the assistant

- `ioredis` is a peer dependency; do not move it to `dependencies`.
- A handoff note between sessions goes to `.claude/local/handoff.md` (git-ignored); a new session
  reads it first.
