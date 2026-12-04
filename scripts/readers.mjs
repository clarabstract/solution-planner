// A reader gives an adapter's load() the files of the folder under review, by
// path relative to the folder ('spec/solution-spec.yaml'), from wherever they
// are: the disk, the copy a revision in progress holds (review-revision.mjs),
// or a git commit (diff-sources.mjs).
//   describe(rel)  names the file in messages
//   exists(rel)    whether there is a file there
//   read(rel)      its text
//   list(rel)      what is in the folder at rel, as [{ name, dir }]; [] when
//                  there is no such folder

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

// The files under `root`. `describe` names them; by default, by their path.
export function folderReader(root, { describe = (rel) => path.join(root, rel) } = {}) {
  return {
    describe,
    exists: (rel) => existsSync(path.join(root, rel)),
    read: (rel) => readFileSync(path.join(root, rel), 'utf8'),
    list(rel) {
      const at = path.join(root, rel);
      if (!existsSync(at)) return [];
      return readdirSync(at, { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory() }));
    },
  };
}

// A reader over a fixed set of files: a Map of rel -> text, in the order to list them.
export function filesReader(files, { describe = (rel) => rel, missing = () => 'not there' } = {}) {
  return {
    describe,
    exists: (rel) => files.has(rel),
    read(rel) {
      if (!files.has(rel)) throw new Error(missing(rel));
      return files.get(rel);
    },
    list(rel) {
      const prefix = rel ? `${rel.replace(/\/+$/, '')}/` : '';
      const seen = new Map();
      for (const f of files.keys()) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const i = rest.indexOf('/');
        const name = i < 0 ? rest : rest.slice(0, i);
        if (!seen.has(name)) seen.set(name, { name, dir: i >= 0 });
      }
      return [...seen.values()];
    },
  };
}
