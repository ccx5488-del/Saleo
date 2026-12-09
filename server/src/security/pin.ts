import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;
const COST = 16_384;
const BLOCK_SIZE = 8;
const PARALLEL = 1;

function deriveKey(
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, length, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/** Store only this encoded value; never store or log the raw PIN. */
export async function hashPin(pin: string): Promise<string> {
  if (!/^\\d{4,12}$/.test(pin)) throw new Error("PIN must contain 4–12 digits");
  const salt = randomBytes(16);
  const derived = await deriveKey(pin, salt, KEY_LENGTH, {
    N: COST,
    r: BLOCK_SIZE,
    p: PARALLEL,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLEL}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

/** Supports verification of new scrypt hashes. Legacy plaintext migration is deliberately explicit. */
export async function verifyPin(pin: string, encoded: string): Promise<boolean> {
  const parts = encoded.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const cost = Number(parts[1]);
  const blockSize = Number(parts[2]);
  const parallel = Number(parts[3]);
  if (cost !== COST || blockSize !== BLOCK_SIZE || parallel !== PARALLEL) return false;
  try {
    const salt = Buffer.from(parts[4]!, "base64url");
    const expected = Buffer.from(parts[5]!, "base64url");
    if (salt.length !== 16 || expected.length !== KEY_LENGTH) return false;
    const actual = await deriveKey(pin, salt, KEY_LENGTH, {
      N: cost,
      r: blockSize,
      p: parallel,
      maxmem: 64 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function isHashedPin(value: string): boolean {
  return value.startsWith("scrypt$");
}
