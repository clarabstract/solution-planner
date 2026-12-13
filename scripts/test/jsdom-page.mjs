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
