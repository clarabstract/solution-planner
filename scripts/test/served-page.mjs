// The planner's served review page in jsdom, with the viewer's browser bundle
// running against the real review server on a copy of the fixture.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../review-server.mjs';
import { FIXTURE } from './helpers.mjs';
import { loadPage, settle, waitFor } from './jsdom-page.mjs';

export { settle, waitFor };

// `broken`: a presentation.yaml that doesn't parse, so the server serves its
// error page.
export async function servedPage({ broken = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'served-page-'));
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  if (broken) writeFileSync(path.join(dir, 'review', 'presentation.yaml'), 'summary: [unclosed\n');
  const server = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  const html = await (await fetch(server.url)).text();
  const realFetch = globalThis.fetch;
  const page = loadPage(html, { url: server.url, fetch: (u, o) => realFetch(new URL(u, server.url), o) });
  await settle(500);
  // a busy machine can take longer to draw the item actions: wait for them on a page that has them
  if (!broken) await waitFor(() => page.d.querySelector('.ia-acts[data-target^="note:"]'), { timeout: 10000, message: 'the item actions never appeared' });
  return {
    dir, html, ...page,
    q: (sel) => page.d.querySelector(sel),
    all: (sel) => [...page.d.querySelectorAll(sel)],
    async close() {
      page.w.close();
      await server.close();
      // Windows can hold a file the server just closed for a moment
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

