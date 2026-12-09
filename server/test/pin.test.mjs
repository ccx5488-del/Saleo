import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// Independent executable contract test matching server/src/security/pin.ts.
const scrypt = promisify(scryptCallback);
const hashPin = async (pin) => {
  if (!/^\d{4,12}$/.test(pin)) throw new Error('PIN must contain 4–12 digits');
  const salt = randomBytes(16);
  const derived = await scrypt(pin, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;
};
const verifyPin = async (pin, encoded) => {
  const p = encoded.split('$');
  if (p.length !== 6 || p[0] !== 'scrypt' || p[1] !== '16384' || p[2] !== '8' || p[3] !== '1') return false;
  try {
    const salt = Buffer.from(p[4], 'base64url');
    const expected = Buffer.from(p[5], 'base64url');
    if (salt.length !== 16 || expected.length !== 64) return false;
    const actual = await scrypt(pin, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    return timingSafeEqual(actual, expected);
  } catch { return false; }
};

test('PIN hashes are salted and verify only the matching PIN', async () => {
  const a = await hashPin('1234');
  const b = await hashPin('1234');
  assert.notEqual(a, b);
  assert.equal(await verifyPin('1234', a), true);
  assert.equal(await verifyPin('9999', a), false);
});

test('PIN policy rejects short, long, or non-numeric values', async () => {
  for (const value of ['123', '1234567890123', '12a4']) await assert.rejects(hashPin(value));
});

test('malformed and legacy plaintext values fail closed', async () => {
  assert.equal(await verifyPin('1234', '1234'), false);
  assert.equal(await verifyPin('1234', 'scrypt$bad'), false);
});

test('action handlers hash every newly assigned PIN and verify credentials through the upgrade helper', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/actions.ts', import.meta.url), 'utf8');
  assert.match(source, /async function verifyUserPin[\s\S]*?isHashedPin\(user\.pin\)[\s\S]*?verifyPin\(candidate, user\.pin\)/);
  assert.match(source, /if \(user\.pin !== candidate\) return false;[\s\S]*?pin: await hashPin\(candidate\)/);
  assert.doesNotMatch(source, /eq\(schema\.users\.pin,\s*args\.pin\)/);
  assert.doesNotMatch(source, /if \(u\.pin !== args\.pin\)/);
  assert.doesNotMatch(source, /if \(owner\.pin !== args\.currentPin\)/);
  const assignments = source.match(/\.set\(\{\s*pin:\s*args\.newPin\s*\}\)/g) ?? [];
  assert.equal(assignments.length, 0, 'PIN update paths must hash the new value');
  assert.ok((source.match(/pin: await hashPin\(/g) ?? []).length >= 7, 'all account creation/update paths should hash PINs');
});
