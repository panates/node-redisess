# Changelog
<!-- rman:documented-up-to 6f6b739248c3b503369378752fc5778b1cc9422b -->

## v3.0.0 (2026-12-03)

### 🐛 Bug Fixes

- session expiry, user cleanup, script loading and Cluster support (7fdd3d7)

### 🔧 Refactoring

- Updated dependencies (84a0262)

### 📚 Documentation

- describe Cluster support and the changed session behavior (ba59270)
- align README, CLAUDE.md and community files with the template (6b88238)

### 🧪 Tests

- run the tests with mocha and c8 (01f09e6)

### 📦 Build System

- require Node.js 22 or later (591eec6)
- drop the putil-promisify dependency (fa58068)
- **deps-dev:** update locked dev dependencies to fix audit findings (47005db)
- move to pnpm and rman (6b00175)

### 🤖 Continuous Integration

- remove CircleCI config (43a622e)
- add the test and release workflows (b2f2bb9)

### 🧹 Chores

- Removed unnecessary @types/ioredis package (659a509)
- update repository URL to node-redisess (be72407)
- update ncu config and contributors (f572bc2)
- align .gitignore with the standard template (43a9205)
- add CLAUDE.md and shared Claude Code settings (048e02b)
- add SECURITY.md and main-from-dev workflow (71cc82d)
- rename master to main in CircleCI filters and changelog link (59ece5e)
- remove Travis config and dead README badges (93b2852)
- remove committed Coveralls config (5927308)

### 💬 General Changes

- Initial commit (3909d9d)
- [+] Added immortal session support (05c8185)
- [+] Added quit() method to stop wipe timer (56ee43c)
- [+] Added set() and get() methods to Session class, which allows storing data per session. [*] Converted batch redis commands to Lua scripts to gain huge performance (de44e9a)
- [*] More JSDoc.. (f242ad1)
- [+] Added countForUser() method which retrieves session count for single user. (24c21eb)
- [-] Corrected JSDoc (25ddde1)
- [*] Corrected JSDoc (c106163)
- [+] Added additional session fields support (63f0a1f)
- [*] Removed appName and using only namespace for session prefix. (4022325)
- [+] Added getOldestUserSession() method (56ece53)
- Updated dependencies (21b8f34)
- Bump eslint-utils from 1.4.0 to 1.4.3 (774b278)
- Ported to Typescript (14d838d)
- Not it checks ready status of ioredis client before any action. (90b089f)
- Updated readme (7197e97)
- Renamed getAllSession() to getAllSessions() (ca06c9d)
- README Updated (7a97775)
- Fixed termination issue (c69ede7)
- Updated dependencies. (e92bf4c)
- Made _wipe() private (25f9621)
- Added node-redis support (d8171a9)
- Added redis client support (f2f0653)
- Dropped support for "redis" and "node-redis" libraries. (1532015)
- Add Cluster to typings (eca6018)
- Moved to @panates/eslint-config Moved to jest Updated dependencies (082eaae)
- Moved to CircleCI (19fd16c)
- Fixed broken config (09bfec8)
- Improvements (fb4ffe7)
- Set default ttl to 30 min. (fc17911)
- Fixed compatibility for "Node16" and "NodeNext" moduleResolution options (7a83437)
- Updated workflows (b0052d4)
