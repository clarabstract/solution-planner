import { scriptUrl } from './helpers.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const z = (file, rule) => {
  const text = readFileSync(scriptUrl(file), 'utf8');
  const start = text.indexOf(`${rule} { position: absolute; z-index: `);
  assert.ok(start >= 0, `${rule} has a z-index in ${file}`);
  return Number.parseInt(text.slice(start).split('z-index: ')[1], 10);
};

test('a preview opened from inside the thread panel sits above it', () => {
  assert.ok(z('style.mjs', '.note-pop') > z('item-actions.js', '.ia-panel'));
});
