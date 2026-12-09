import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import scryptModule from "scrypt-js";
const { scrypt } = scryptModule;
import { readFile } from "node:fs/promises";

const nodeScrypt = promisify(scryptCallback);

test("portable scrypt-js output remains compatible with existing Node scrypt hashes", async () => {
  const salt = randomBytes(16);
  const expected = await nodeScrypt("2580", salt, 64, {
    N: 16_384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  const actual = await scrypt(
    new TextEncoder().encode("2580"),
    salt,
    16_384,
    8,
    1,
    64,
  );
  assert.deepEqual(Buffer.from(actual), Buffer.from(expected));
});

test("production PIN module has no Node-only crypto or Buffer dependency", async () => {
  const source = await readFile(new URL("../src/security/pin.ts", import.meta.url), "utf8");
  const imports = source.split("\\n").filter((line) => line.trimStart().startsWith("import"));
  assert.doesNotMatch(imports.join("\\n"), /node:crypto|Buffer|timingSafeEqual/);
  assert.doesNotMatch(source, /\\bBuffer\\.(?:from|alloc|concat)\\b/);
  assert.match(source, /from ["']scrypt-js["']/);
  assert.match(source, /crypto\.getRandomValues/);
});
