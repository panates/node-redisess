/*
 * Every script gets one key, `<prefix>:ACTIVITY`, as KEYS[1]: it routes the call to the right
 * node in a Redis Cluster. The other keys are built from the prefix (ARGV[1]). In a Cluster the
 * prefix carries a hash tag, so all keys of a namespace are in the same slot as KEYS[1].
 *
 * Lua's unpack() is avoided on lists of unknown length: it fails at a few thousand items.
 */

/** Removes a user from USERS once the user has no session left. */
const DROP_USER_IF_EMPTY = `
local function dropUserIfEmpty(prefix, userId)
  local userKey = prefix..":user_"..userId
  if redis.call("zcard", userKey) == 0 then
    redis.call("zrem", prefix..":USERS", userId)
  end
end
`;

/** Deletes one session. HGET returns false (not nil) for a missing field. */
const REMOVE_SESSION = `
local function removeSession(prefix, sessionId, userId)
  local sessKey = prefix..":sess_"..sessionId
  local storedUserId = redis.call("hget", sessKey, "us")
  if storedUserId then userId = storedUserId end
  redis.call("del", sessKey)
  redis.call("zrem", prefix..":ACTIVITY", sessionId)
  redis.call("zrem", prefix..":EXPIRES", sessionId)
  if userId and userId ~= "" then
    redis.call("zrem", prefix..":user_"..userId, sessionId)
    dropUserIfEmpty(prefix, userId)
  end
end
`;

/**
 * ARGV: prefix, sessionId, userId (used only when the session hash has no user id).
 */
export function getKillScript(): string {
  return `${DROP_USER_IF_EMPTY}${REMOVE_SESSION}
removeSession(ARGV[1], ARGV[2], ARGV[3])
return 1
`;
}

/**
 * ARGV: prefix, userId. Returns the number of sessions removed.
 */
export function getKillUserScript(): string {
  return `
local prefix = ARGV[1]
local userId = ARGV[2]
local userKey = prefix..":user_"..userId
local ids = redis.call("zrange", userKey, 0, -1)
for _, id in ipairs(ids) do
  redis.call("del", prefix..":sess_"..id)
  redis.call("zrem", prefix..":ACTIVITY", id)
  redis.call("zrem", prefix..":EXPIRES", id)
end
redis.call("del", userKey)
redis.call("zrem", prefix..":USERS", userId)
return #ids
`;
}

/**
 * ARGV: prefix, lastAccess, userId, sessionId, expires, ttl, then one value per additional field.
 */
export function getWriteScript(additionalFields?: readonly string[]): string {
  let fields = '';
  if (additionalFields) {
    for (let i = 0; i < additionalFields.length; i++) {
      fields += `, "f${i}", ARGV[${7 + i}]`;
    }
  }
  return `
local prefix = ARGV[1]
local lastAccess = tonumber(ARGV[2])
local userId = ARGV[3]
local sessionId = ARGV[4]
local expires = tonumber(ARGV[5])
local ttl = tonumber(ARGV[6])

redis.call("zadd", prefix..":USERS", lastAccess, userId)
redis.call("zadd", prefix..":ACTIVITY", lastAccess, sessionId)
redis.call("zadd", prefix..":user_"..userId, lastAccess, sessionId)
redis.call("hset", prefix..":sess_"..sessionId, "us", userId, "la", lastAccess, "ex", expires, "ttl", ttl${fields})
if expires > 0 then
  redis.call("zadd", prefix..":EXPIRES", expires, sessionId)
else
  redis.call("zrem", prefix..":EXPIRES", sessionId)
end
return 1
`;
}

/**
 * ARGV: prefix, sessionId, then field/value pairs.
 * Writes only into an existing session, so a killed session is not brought back as a hash that
 * nothing would ever delete. Returns the number of fields written, 0 when the session is gone.
 */
export function getSetScript(): string {
  return `
local sessKey = ARGV[1]..":sess_"..ARGV[2]
if redis.call("exists", sessKey) == 0 then return 0 end
local n = 0
for i = 3, #ARGV, 2 do
  redis.call("hset", sessKey, ARGV[i], ARGV[i + 1])
  n = n + 1
end
return n
`;
}

/**
 * ARGV: prefix, now, limit, lockMs.
 * Removes up to `limit` sessions that expired at or before `now`, and returns how many it removed.
 * With lockMs > 0 it first takes a lock for that many milliseconds, so that of several processes
 * sharing a namespace only one wipes per interval; it returns -1 when another process holds it.
 */
export function getWipeScript(): string {
  return `${DROP_USER_IF_EMPTY}${REMOVE_SESSION}
local prefix = ARGV[1]
local limit = tonumber(ARGV[3])
local lockMs = tonumber(ARGV[4])
if lockMs > 0 then
  if not redis.call("set", prefix..":WIPE_LOCK", "1", "NX", "PX", lockMs) then
    return -1
  end
end
local ids = redis.call("zrangebyscore", prefix..":EXPIRES", "-inf", ARGV[2], "LIMIT", 0, limit)
for _, id in ipairs(ids) do
  removeSession(prefix, id, false)
end
return #ids
`;
}
