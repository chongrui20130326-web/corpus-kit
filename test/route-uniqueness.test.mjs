import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('main app has one handler per exact HTTP method and path', () => {
  const source = fs.readFileSync(new URL('../app.mjs', import.meta.url), 'utf8');
  const routes = [...source.matchAll(/url\.pathname === '([^']+)' && request\.method === '([^']+)'/g)].map((match) => `${match[2]} ${match[1]}`);
  const duplicates = routes.filter((route, index) => routes.indexOf(route) !== index);
  assert.deepEqual(duplicates, []);
});
