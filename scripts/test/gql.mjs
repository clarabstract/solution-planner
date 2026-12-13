// Talking to a running review server's GraphQL API from a test: `s` is what
// startServer resolves with ({ port, url }): the folder's API is at <url>graphql,
// /<name>/graphql.
//   query(s, doc, vars)      POSTs the operation; resolves with { status, data, errors, headers, body }
//   subscribe(s, doc, vars)  a subscription over SSE, through graphql-sse as a page would
//                            run it: { received, next(match, ms), done, close() }
import { createClient } from 'graphql-sse';

export const gqlUrl = (s) => new URL('graphql', s.url ?? `http://127.0.0.1:${s.port}/`).href;

export async function query(s, doc, variables = undefined, { headers = {} } = {}) {
  const r = await fetch(gqlUrl(s), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query: doc, ...(variables ? { variables } : {}) }),
  });
  const body = await r.json().catch(() => null);
  return { status: r.status, headers: r.headers, data: body?.data ?? null, errors: body?.errors ?? null, body };
}

// next(match, ms) resolves with the first result not yet taken that matches
// (results are { data, errors }), or rejects after ms; `done` resolves when
// the server ends the subscription, with the error if it failed.
export function subscribe(s, doc, variables = undefined) {
  const client = createClient({ url: gqlUrl(s), retryAttempts: 0 });
  const received = [];
  let taken = 0;
  let wake = () => {};
  let finish;
  const done = new Promise((resolve) => (finish = resolve));
  const dispose = client.subscribe({ query: doc, ...(variables ? { variables } : {}) }, {
    next: (v) => {
      received.push(v);
      wake();
    },
    error: (e) => {
      finish(e ?? new Error('failed'));
      wake();
    },
    complete: () => {
      finish(null);
      wake();
    },
  });
  const next = (match = () => true, ms = 5000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        wake = () => {};
        reject(new Error(`no matching event in ${ms}ms; got ${JSON.stringify(received.slice(taken))}`));
      }, ms);
      const look = () => {
        while (taken < received.length) {
          const v = received[taken++];
          if (match(v)) {
            clearTimeout(timer);
            wake = () => {};
            return resolve(v);
          }
        }
      };
      wake = look;
      look();
    });
  return {
    received,
    next,
    done,
    close: () => {
      dispose();
      client.dispose();
    },
  };
}
