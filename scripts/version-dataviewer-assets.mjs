import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Give a release one module identity throughout its relative import graph, so
// a cached prior client cannot be mixed with a newly published UI.
export function versionDataViewerText(source, name, commit) {
  assert.match(commit || '', /^[a-f0-9]{40}$/u);
  if (name.endsWith('.mjs')) return source.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.(?:mjs|js))(['"])/gu,
    (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${commit}${quote}`)
    .replace(/(new URL\(\s*['"])(\.{1,2}\/[^'"\s?]+\.(?:mjs|js|json))(['"]\s*,\s*import\.meta\.url\s*\))/gu,
      (_, prefix, specifier, suffix) => `${prefix}${specifier}?v=${commit}${suffix}`);
  if (name.endsWith('.html')) return source.replace(/((?:src|href)=["'])(\.\.?\/[^"'?]+\.(?:mjs|js|css))(["'])/gu,
    (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${commit}${quote}`);
  return source;
}
export function versionDataViewerAssets(directory, commit) {
  assert.match(commit || '', /^[a-f0-9]{40}$/u);
  function visit(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink());
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith('.mjs') || entry.name.endsWith('.html'))
        writeFileSync(file, versionDataViewerText(readFileSync(file, 'utf8'), entry.name, commit));
    }
  }
  visit(directory);
}
