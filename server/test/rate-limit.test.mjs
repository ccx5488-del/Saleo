import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/security/rate-limit.mjs';

test('login limiter allows configured attempts then blocks until window expires', () => {
  let clock = 1_000;
  const limiter = createRateLimiter({ limit: 3, windowMs: 10_000, now: () => clock });
  assert.equal(limiter.consume('client-a').allowed, true);
  assert.equal(limiter.consume('client-a').allowed, true);
  assert.equal(limiter.consume('client-a').allowed, true);
  const blocked = limiter.consume('client-a');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 10);
  clock += 10_001;
  assert.equal(limiter.consume('client-a').allowed, true);
});

test('login limiter keeps clients isolated and supports reset after successful login', () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
  assert.equal(limiter.consume('client-a').allowed, true);
  assert.equal(limiter.consume('client-a').allowed, false);
  assert.equal(limiter.consume('client-b').allowed, true);
  limiter.reset('client-a');
  assert.equal(limiter.consume('client-a').allowed, true);
});

test('limiter bounds key growth and prunes expired clients', () => {
  let clock = 0;
  const limiter = createRateLimiter({ limit: 1, windowMs: 100, maxKeys: 2, now: () => clock });
  limiter.consume('a');
  limiter.consume('b');
  limiter.consume('c');
  assert.ok(limiter.size <= 2);
  clock = 101;
  limiter.consume('d');
  assert.ok(limiter.size <= 2);
  assert.equal(limiter.consume('d').allowed, false);
});

test('limiter rejects invalid configuration', () => {
  assert.throws(() => createRateLimiter({ limit: 0 }));
  assert.throws(() => createRateLimiter({ maxKeys: 0 }));
});
