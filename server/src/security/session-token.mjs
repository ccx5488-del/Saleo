import { randomBytes } from 'node:crypto';

/** Generate an opaque 256-bit bearer token using the OS cryptographic RNG. */
export function createSessionToken() {
  return randomBytes(32).toString('hex');
}

export function isValidSessionToken(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
