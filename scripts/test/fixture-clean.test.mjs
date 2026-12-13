// The fixtures are copied whole into each server test's temp folder, so anything a
// review server leaves in a fixture's review/ folder leaks into every test. That
// happens when someone runs review-server.mjs on a fixture by hand and it is killed
// before it can clean up: server.json stays (server-token is from before the page token went away).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = ['fixture', 'fixture-draft-presentation'];
const SERVER_FILES = ['server-token', 'server.json'];

test('no fixture holds files a review server leaves behind', () => {
  const left = FIXTURES.flatMap((f) => SERVER_FILES.map((n) => path.join(HERE, f, 'review', n))).filter(existsSync);
  assert.deepEqual(left, [], `delete these; a review server was run on the fixture itself:\n${left.join('\n')}`);
});
