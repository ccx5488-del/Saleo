import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, isValidSessionToken } from '../src/security/session-token.mjs';

test('session tokens are 256-bit hex bearer tokens', () => {
  const token = createSessionToken();
  assert.equal(token.length, 64);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(isValidSessionToken(token), true);
});

test('session tokens are independently generated and reject malformed values', () => {
  const tokens = new Set(Array.from({ length: 1000 }, () => createSessionToken()));
  assert.equal(tokens.size, 1000);
  assert.equal(isValidSessionToken(''), false);
  assert.equal(isValidSessionToken('z'.repeat(64)), false);
  assert.equal(isValidSessionToken(null), false);
});
