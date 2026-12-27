#!/usr/bin/env node
// node render-review.mjs <solution folder> [--diff <source>] [--out <file>]
// Writes <solution folder>/review/index.html (or --out) and prints the checks
// to stderr. --diff bakes a "what changed" comparison into the file.

import { mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LoadError, loadSolution } from './load.mjs';
import { renderDocPage } from './doc-page.mjs';
import { buildModel, problemLines } from './resolve.mjs';

// The one render function: the static export below and the review server
// both call it. `options` go to renderDocPage (the server adds its part
// before </body>). `reader` (see load.mjs) reads the files from somewhere
// other than the disk.
export function render(dir, options = {}, reader = undefined) {
  const loaded = loadSolution(dir, reader);
  const model = buildModel(loaded);
  return { html: renderDocPage(model, options), model, lines: problemLines(model) };
}

const USAGE = 'Usage: node render-review.mjs <solution folder> [--diff <source>] [--out <file>]\n  <source>: draft, uncommitted, last-commit, since-pull, git:<ref> or git:<ref>..<ref>';

async function main(argv) {
  const args = argv.slice(2);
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
      // the comparison is baked into the file, drawn by the viewer's bundle
      const { SourceError } = await import('./diff-page.mjs');
      const { buildDocComparison } = await import('./diff-doc.mjs');
      const { changesTags } = await import('review-viewer/review-doc.mjs');
      try {
        bodyEnd = changesTags({ mode: 'static', source, comparison: await buildDocComparison(path.resolve(dir), source) });
      } catch (e) {
        if (!(e instanceof SourceError)) throw e;
        console.error(`Can't compare: ${e.message}`);
        return 1;
      }
    }
    const { html, lines } = render(path.resolve(dir), { bodyEnd });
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

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) main(process.argv).then((code) => { process.exitCode = code; });
