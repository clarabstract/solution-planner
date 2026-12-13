#!/usr/bin/env node
// node render-review.mjs <solution folder> [--diff <source>] [--doc-page] [--out <file>]
// Writes <solution folder>/review/index.html (or --out) and prints the checks
// to stderr. --diff bakes a "what changed" comparison into the file;
// --doc-page draws the page as a ReviewDoc (doc-page.mjs) instead of the
// classic page.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LoadError, loadSolution } from './load.mjs';
import { renderDocPage } from './doc-page.mjs';
import { renderPage } from './page.mjs';
import { buildModel, problemLines } from './resolve.mjs';

// The one render function: the static export below and the review server
// both call it. `options` go to renderPage (the server adds its script);
// `docPage` draws the ReviewDoc page instead. `reader` (see load.mjs) reads
// the files from somewhere other than the disk.
export function render(dir, { docPage = false, ...options } = {}, reader = undefined) {
  const loaded = loadSolution(dir, reader);
  const model = buildModel(loaded);
  return { html: (docPage ? renderDocPage : renderPage)(model, options), model, lines: problemLines(model) };
}

const USAGE = 'Usage: node render-review.mjs <solution folder> [--diff <source>] [--doc-page] [--out <file>]\n  <source>: draft, uncommitted, last-commit, since-pull, git:<ref> or git:<ref>..<ref>';

async function main(argv) {
  const args = argv.slice(2);
  const docAt = args.indexOf('--doc-page');
  const docPage = docAt >= 0 && Boolean(args.splice(docAt, 1));
  const outAt = args.indexOf('--out');
  const outFile = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
  const at = args.indexOf('--diff');
  const source = at >= 0 ? args.splice(at, 2)[1] : null;
  const [dir, ...rest] = args;
  if (!dir || rest.length || (at >= 0 && !source) || (outAt >= 0 && !outFile)) {
    console.error(USAGE);
    return 2;
  }
  try {
    let bodyEnd = '';
    if (source) {
      // the comparison is baked into the file, with its client
      const { SourceError, buildComparison, changesTags } = await import('./diff-page.mjs');
      try {
        if (docPage) {
          // the doc page's view is review-viewer's, with the comparison in its shape
          const { buildDocComparison } = await import('./diff-doc.mjs');
          const { changesTags: docTags } = await import('review-viewer/review-doc.mjs');
          bodyEnd = docTags({ mode: 'static', source, comparison: await buildDocComparison(path.resolve(dir), source) });
        } else bodyEnd = changesTags({ mode: 'static', source, comparison: await buildComparison(path.resolve(dir), source) });
      } catch (e) {
        if (!(e instanceof SourceError)) throw e;
        console.error(`Can't compare: ${e.message}`);
        return 1;
      }
    }
    const { html, lines } = render(path.resolve(dir), { bodyEnd, docPage });
    for (const line of lines) console.error(line);
    const out = outFile ? path.resolve(outFile) : path.join(path.resolve(dir), 'review', 'index.html');
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, html, 'utf8');
    console.error(`Wrote ${out}${lines.length ? ` (${lines.length} check result${lines.length === 1 ? '' : 's'} above)` : ''}`);
    return 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : `Failed: ${e.stack ?? e}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv).then((code) => { process.exitCode = code; });
