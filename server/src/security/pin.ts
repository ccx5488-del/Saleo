import { scrypt } from "scrypt-js";

const KEY_LENGTH = 64;
const COST = 16_384;
const BLOCK_SIZE = 8;
const PARALLEL = 1;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index]! ^ right[index]!;
  }
  return difference === 0;
}

async function deriveKey(password: string, salt: Uint8Array): Promise<Uint8Array> {
  // scrypt-js implements the same scrypt parameters as the previous
  // node:crypto implementation, preserving existing encoded PIN hashes.
  return scrypt(
    new TextEncoder().encode(password),
    salt,
    COST,
    BLOCK_SIZE,
    PARALLEL,
    KEY_LENGTH,
  );
}

/** Store only this encoded value; never store or log the raw PIN. */
export async function hashPin(pin: string): Promise<string> {
  if (!/^\\d{4,12}$/.test(pin)) throw new Error("PIN must contain 4–12 digits");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await deriveKey(pin, salt);
  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLEL}$${encodeBase64Url(salt)}$${encodeBase64Url(derived)}`;
}

/** Supports verification of existing scrypt hashes and browser-native execution. */
export async function verifyPin(pin: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallel = Number(parts[3]);
  if (cost !== COST || blockSize !== BLOCK_SIZE || parallel !== PARALLEL) return false;
  try {
    const salt = decodeBase64Url(parts[4]!);
    const expected = decodeBase64Url(parts[5]!);
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false;
    const actual = await deriveKey(pin, salt);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function isHashedPin(value: string): boolean {
  return value.startsWith("scrypt$");
}
