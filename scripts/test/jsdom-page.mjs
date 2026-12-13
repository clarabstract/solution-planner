// A served page in jsdom with its inline scripts running, the browser bundle
// among them. `fetch` stands in for the server; Node's streams, TextDecoder
// AbortController and AbortSignal are put on the window, so the bundle's event stream
// reads a ReadableStream body the way a browser does. `before(window)` runs
// before any script (to set window.REVIEW_SERVER, say).
import { JSDOM, VirtualConsole } from 'jsdom';

export function loadPage(html, { url = 'http://127.0.0.1:1/', fetch, before, errors = [] } = {}) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => errors.push(e));
  const dom = new JSDOM(html, {
    url,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(w) {
      w.ReadableStream = ReadableStream;
      w.TextDecoder = TextDecoder;
      w.TextEncoder = TextEncoder;
      w.AbortController = AbortController;
      w.AbortSignal = AbortSignal; // the same realm as AbortController: AbortSignal.any takes both
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      if (fetch) w.fetch = fetch;
      if (before) before(w);
    },
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}

// lets timers, promises and React's scheduler run
export const settle = (ms = 20) => new Promise((r) => { setTimeout(r, ms); });

// Polls until `predicate()` is truthy (its value is returned), instead of a
// fixed wait that a busy machine outruns. Throws after `timeout` ms.
export async function waitFor(predicate, { timeout = 5000, interval = 10, message = 'the page never got there' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = predicate();
    if (v) return v;
    if (Date.now() > end) throw new Error(`waitFor timed out after ${timeout} ms: ${message}`);
    await new Promise((r) => { setTimeout(r, interval); });
  }
}

// Asserting on a node of a page the bundle drew: never hand the node itself to
// assert.equal and the like. A failing assertion prints its values in full,
// and React's fiber on a node takes the whole page with it: minutes of CPU,
// so the test (and the run) hangs instead of failing. Compare booleans or text.
