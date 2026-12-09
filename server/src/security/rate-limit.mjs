/** Bounded in-memory sliding-window limiter for sensitive public endpoints.
 * State is intentionally process-local; deployments with multiple replicas must
 * move this store to a shared database/Redis before horizontal scaling.
 */
export function createRateLimiter({ limit = 8, windowMs = 15 * 60_000, now = () => Date.now(), maxKeys = 10_000 } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new TypeError('limit must be a positive integer');
  if (!Number.isFinite(windowMs) || windowMs < 1) throw new TypeError('windowMs must be positive');
  if (!Number.isInteger(maxKeys) || maxKeys < 1) throw new TypeError('maxKeys must be a positive integer');
  const attempts = new Map();
  function prune(time) {
    for (const [key, stamps] of attempts) {
      const live = stamps.filter((stamp) => time - stamp < windowMs);
      if (live.length) attempts.set(key, live);
      else attempts.delete(key);
    }
  }
  return {
    consume(key) {
      const time = now();
      const normalizedKey = String(key).slice(0, 256);
      let recent = (attempts.get(normalizedKey) ?? []).filter((stamp) => time - stamp < windowMs);
      if (recent.length >= limit) {
        attempts.set(normalizedKey, recent);
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (time - recent[0])) / 1000)) };
      }
      recent.push(time);
      attempts.delete(normalizedKey);
      attempts.set(normalizedKey, recent);
      if (attempts.size > maxKeys) prune(time);
      while (attempts.size > maxKeys) attempts.delete(attempts.keys().next().value);
      return { allowed: true, remaining: limit - recent.length };
    },
    reset(key) { attempts.delete(String(key).slice(0, 256)); },
    get size() { return attempts.size; },
  };
}
