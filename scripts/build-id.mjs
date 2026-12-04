// A hash of the code behind the served page, and the one place it is worked
// out. The server's modules (the viewer's and the adapter's, and any file the
// adapter's renderer reads once, such as the planner's page-script.js) are
// hashed when the server starts, so it names the code that is running. The
// client scripts are read again for every page and every state, and the hash
// is taken over exactly the texts that were read: the page that inlines them
// and the state that reports the value use the same function, so a page and a
// state fetched one after the other agree.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The viewer's client scripts a served page inlines, by the name the server knows them by.
export const CLIENT_FILES = ['connection-state.js', 'thread-view.js', 'review-client.js', 'progress-widget.js', 'item-actions.js'];

const asPath = (p) => (p instanceof URL ? fileURLToPath(p) : String(p));

// Hash of the server's modules: every .mjs in each of `dirs`, then each of
// `files`. Take it once, at start-up.
export function modulesHash(dirs, files = []) {
  const h = createHash('sha256');
  const seen = new Set();
  for (const d of (Array.isArray(dirs) ? dirs : [dirs]).map(asPath)) {
    const dir = path.resolve(d);
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const name of readdirSync(dir).filter((f) => path.extname(f) === '.mjs').sort()) {
      h.update(name).update('\0').update(readFileSync(path.join(dir, name))).update('\0');
    }
  }
  for (const f of files.map(asPath)) h.update(path.basename(f)).update('\0').update(readFileSync(f)).update('\0');
  return h.digest('hex');
}

// { name: text } of every client script, read now: the viewer's, from `dir`,
// and the adapter's own (`extra`, { name: file }).
export function readClient(dir, extra = {}) {
  dir = asPath(dir);
  const out = Object.fromEntries(CLIENT_FILES.map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]));
  for (const [name, file] of Object.entries(extra)) out[name] = readFileSync(asPath(file), 'utf8');
  return out;
}

// The build of a page made from `files` (what readClient returned).
export function buildOf(startup, files) {
  const h = createHash('sha256').update(startup);
  for (const name of Object.keys(files).sort()) h.update(name).update('\0').update(files[name]).update('\0');
  return h.digest('base64url').slice(0, 16);
}
