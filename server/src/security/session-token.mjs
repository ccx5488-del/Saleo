/** Generate an opaque 256-bit bearer token using the platform cryptographic RNG.
 * Works in Bun/Node and browser runtimes without importing node:crypto.
 */
export function createSessionToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function isValidSessionToken(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
