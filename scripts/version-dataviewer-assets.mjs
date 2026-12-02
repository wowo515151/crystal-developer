import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Give a release one module identity throughout its relative import graph, so
// a cached prior client cannot be mixed with a newly published UI.
export function versionDataViewerAssets(directory, commit) {
  assert.match(commit || '', /^[a-f0-9]{40}$/u);
  function visit(folder) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      assert.ok(!entry.isSymbolicLink());
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.name.endsWith('.mjs')) {
        const source = readFileSync(file, 'utf8');
        const updated = source.replace(/((?:from\s*|import\s*\(\s*|import\s*)['"])(\.{1,2}\/[^'"\s?]+\.mjs)(['"])/gu,
          (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${commit}${quote}`);
        writeFileSync(file, updated);
      }
    }
  }
  visit(directory);
  const htmlPath = path.join(directory, 'index.html');
  const html = readFileSync(htmlPath, 'utf8').replace(/((?:src|href)=["'])(\.\.?\/[^"'?]+\.(?:mjs|js|css))(["'])/gu,
    (_, prefix, specifier, quote) => `${prefix}${specifier}?v=${commit}${quote}`);
  writeFileSync(htmlPath, html);
}
