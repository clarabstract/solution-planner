// Finding a running review server, and watching it for questions.
//
// A server started from the command line writes review/server.json (its
// port, token and pid) and removes it when it stops. `review-server.mjs
// watch <solution folder>` reads it, prints a QUESTION line for each open
// question and each new one, and sends a heartbeat so the server knows
// someone is answering. See references/review-answers-format.md.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { atomicWrite } from './review-files.mjs';

export const SERVER_FILE = 'server.json';
// The token outlives the server: review/server-token holds it between runs,
// so a restart doesn't break the reviewer's open link. (server.json, which
// says a server is running, is removed on stop.)
export const TOKEN_FILE = 'server-token';
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{24,}$/;

// { token, how }: how is 'given' (--token), 'new' (none stored, or --new-token),
// or 'reused'. The result is stored, unless `persist` is false.
export function resolveToken(reviewDir, { token, newToken = false, persist = true, make = () => randomBytes(24).toString('base64url') } = {}) {
  const file = path.join(reviewDir, TOKEN_FILE);
  if (token !== undefined && newToken) throw new WatchError('--token and --new-token can not be used together');
  if (token !== undefined && !TOKEN_SHAPE.test(token)) throw new WatchError('--token must be at least 24 characters, each a letter, digit, - or _');
  let how = 'new';
  let value = token;
  if (token !== undefined) how = 'given';
  else if (persist && !newToken) {
    try {
      const kept = readFileSync(file, 'utf8').trim();
      if (TOKEN_SHAPE.test(kept)) { value = kept; how = 'reused'; }
    } catch {}
  }
  if (value === undefined) value = make();
  if (persist && how !== 'reused') atomicWrite(file, `${value}
`);
  return { token: value, how };
}

export const HEARTBEAT_EVERY_MS = 20 * 1000;

export class WatchError extends Error {}

export function writeServerFile(reviewDir, info) {
  atomicWrite(path.join(reviewDir, SERVER_FILE), `${JSON.stringify(info, null, 2)}\n`);
}

// Removes the file only if it is still this server's: a second server on the
// same folder may have written its own since.
export function removeServerFile(reviewDir, token) {
  const file = path.join(reviewDir, SERVER_FILE);
  try {
    // the token is shared between runs now, so the pid says whose file it is
    const info = JSON.parse(readFileSync(file, 'utf8'));
    if (info.token === token && (info.pid === undefined || info.pid === process.pid)) unlinkSync(file);
  } catch {}
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

export function readServerFile(dir) {
  const file = path.join(path.resolve(dir), 'review', SERVER_FILE);
  if (!existsSync(file)) throw new WatchError(`No review server is running for ${dir}: there's no review/${SERVER_FILE}`);
  let info;
  try {
    info = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new WatchError(`Cannot read ${file}: ${e.message}`);
  }
  if (!Number.isInteger(info?.port) || typeof info.token !== 'string') throw new WatchError(`${file} has no port and token`);
  if (Number.isInteger(info.pid) && !alive(info.pid)) throw new WatchError(`The review server that wrote ${file} (pid ${info.pid}) is no longer running`);
  return info;
}

// Watches until the server stops or `signal` aborts. `out` gets the QUESTION
// lines, `log` notices. Resolves when the stream ends; rejects if it can't
// connect.
export function watchServer(dir, { out = (l) => process.stdout.write(`${l}\n`), log = (l) => process.stderr.write(`${l}\n`), heartbeatMs = HEARTBEAT_EVERY_MS, signal } = {}) {
  const { port, token } = readServerFile(dir);
  const headers = { 'X-Review-Token': token };
  const seen = new Set();
  return new Promise((resolve, reject) => {
    let beat = null;
    const done = (fn, v) => {
      clearInterval(beat);
      fn(v);
    };
    const req = http.get({ host: '127.0.0.1', port, path: '/api/watch', headers }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return done(reject, new WatchError(`The review server on port ${port} refused the watch (HTTP ${res.statusCode})`));
      }
      log(`Watching the review server on port ${port}.`);
      beat = setInterval(() => {
        const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/watch/heartbeat', headers: { ...headers, 'Content-Type': 'application/json' } }, (x) => x.resume());
        r.on('error', () => {}); // the stream ending says the server has gone
        r.end('{}');
      }, heartbeatMs);
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (c) => {
        buf += c.replace(/\r\n/g, '\n');
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (/^event: question$/m.test(chunk)) {
            const data = /^data: (.*)$/m.exec(chunk)?.[1];
            let id = null;
            try { id = JSON.parse(data).id; } catch {}
            if (id && !seen.has(id)) {
              seen.add(id);
              out(`QUESTION ${data}`);
            }
          }
        }
      });
      res.on('close', () => {
        log('The review server stopped.');
        done(resolve);
      });
    });
    req.on('error', (e) => done(reject, new WatchError(`Cannot reach the review server on port ${port}: ${e.message}`)));
    signal?.addEventListener('abort', () => req.destroy(), { once: true });
  });
}
