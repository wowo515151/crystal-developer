// Inert source/shape check. Parses snippets without importing their targets.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const docs = ['docs/mmff94-native-entrypoints.md', 'docs/native-orbital-source.md'];
let snippets = 0, imports = 0;
for (const doc of docs) {
  const text = readFileSync(resolve(root, doc), 'utf8');
  for (const [, code] of text.matchAll(/```js\s*\n([\s\S]*?)\n```/g)) {
    const syntax = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: code, encoding: 'utf8' });
    assert.equal(syntax.status, 0, doc + ': ' + syntax.stderr);
    for (const [, names, specifier] of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      assert.match(specifier, /^\.\/(packages|apps)\/[A-Za-z0-9/_.-]+\.(mjs|ts)$/);
      const target = resolve(root, specifier), rel = relative(root, target);
      assert.ok(!rel.startsWith('..'));
      const source = readFileSync(target, 'utf8');
      const declared = new Set([...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(m => m[1]));
      for (const [, group] of source.matchAll(/export\s*\{([^}]+)\}/g))
        for (const name of group.split(',').map(s => s.trim()).filter(Boolean)) declared.add(name.split(/\s+as\s+/).at(-1));
      for (const name of names.split(',').map(s => s.trim()).filter(Boolean)) {
        assert.ok(declared.has(name), doc + ': missing source export ' + name + ' in ' + rel);
        imports++;
      }
    }
    snippets++;
  }
}
assert.ok(snippets >= 4 && imports >= 12);
console.log(JSON.stringify({ documents: docs.length, snippets, namedImports: imports,
  scope: 'Syntax and named source exports only; no target imports or solver execution.' }));
