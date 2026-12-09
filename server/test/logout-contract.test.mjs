import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('logout action revokes the supplied session token from the sessions table', async () => {
  const source = await readFile(new URL('../src/actions.ts', import.meta.url), 'utf8');
  const start = source.indexOf('  logout: defineAction({');
  assert.notEqual(start, -1, 'logout action must be registered');
  const end = source.indexOf('\n  login: defineAction({', start);
  assert.notEqual(end, -1, 'logout action must precede login action');
  const action = source.slice(start, end);
  assert.match(action, /sessionToken: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(128\)/);
  assert.match(action, /db\.delete\(schema\.sessions\)\.where\(eq\(schema\.sessions\.token, args\.sessionToken\)\)/);
});

test('client logout attempts server revocation and clears cached user data', async () => {
  const source = await readFile(new URL('../../client/src/App.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('  const handleLogout = () => {');
  assert.notEqual(start, -1);
  const end = source.indexOf('\n  };', start) + 5;
  const handler = source.slice(start, end);
  assert.match(handler, /api\.logout\(\{ sessionToken: token \}\)/);
  assert.match(handler, /setSessionToken\(""\)/);
  assert.match(handler, /setUser\(null\)/);
  assert.match(handler, /qc\.clear\(\)/);
});
