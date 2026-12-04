// The globs an adapter names files with, relative to the folder under review
// and always with forward slashes: `*` is any run of characters other than
// `/`, `**` any run at all (a trailing `/**` takes everything under a folder).

const cache = new Map();

function toRegExp(glob) {
  let re = cache.get(glob);
  if (re) return re;
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      out += '.*';
      i++;
    } else if (c === '*') out += '[^/]*';
    else out += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  re = new RegExp(`^${out}$`);
  cache.set(glob, re);
  return re;
}

// Whether `rel` (forward slashes) is named by any of the globs.
export const globsMatch = (globs, rel) => globs.some((g) => toRegExp(g).test(rel));

// The folder each glob is under, before its first wildcard, without repeats:
// 'spec/**' and 'review/presentation*.yaml' give 'spec' and 'review'.
export function globBases(globs) {
  const out = [];
  for (const g of globs) {
    const star = g.indexOf('*');
    const fixed = star < 0 ? g : g.slice(0, star);
    const base = fixed.includes('/') ? fixed.slice(0, fixed.lastIndexOf('/')) : '';
    if (!out.includes(base)) out.push(base);
  }
  return out;
}

// Whether a glob reaches below its base folder (so watching it needs recursion).
export const deepGlob = (g) => g.slice(g.indexOf('*') < 0 ? g.length : g.indexOf('*')).includes('/') || g.includes('**');
