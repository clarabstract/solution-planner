// A hash of the code behind the served page, and the one place it is worked
// out. The server's modules (and page-script.js, which page.mjs reads once)
// are hashed when the server starts, so it names the code that is running.
// The client scripts are read again for every page and every state, and the
// hash is taken over exactly the texts that were read: the page that inlines
// them and the state that reports the value use the same function, so a page
// and a state fetched one after the other agree.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The client scripts a served page inlines, by the name the server knows them by.
export const CLIENT_FILES = ['connection-state.js', 'thread-view.js', 'review-client.js', 'progress-widget.js', 'item-actions.js', 'changes-client.js'];

const asDir = (dir) => (dir instanceof URL ? fileURLToPath(dir) : dir);

// Hash of the server's modules; take it once, at start-up.
export function modulesHash(dir) {
  dir = asDir(dir);
  const h = createHash('sha256');
  for (const name of [...readdirSync(dir).filter((f) => path.extname(f) === '.mjs'), 'page-script.js'].sort()) {
    h.update(name).update('\0').update(readFileSync(path.join(dir, name))).update('\0');
  }
  return h.digest('hex');
}

// { name: text } of every client script, read now.
export function readClient(dir) {
  dir = asDir(dir);
  return Object.fromEntries(CLIENT_FILES.map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]));
}

// The build of a page made from `files` (what readClient returned).
export function buildOf(startup, files) {
  const h = createHash('sha256').update(startup);
  for (const name of CLIENT_FILES) h.update(name).update('\0').update(files[name]).update('\0');
  return h.digest('base64url').slice(0, 16);
}
