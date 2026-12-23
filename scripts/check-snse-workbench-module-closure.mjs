import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { posix } from 'node:path';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';

// Inspect the same type-erased import rewriting used by the workbench build.
// No scientific module is imported or executed.
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const entries = new Map(manifest.modules.map(item => [item.path, item]));
const allowed = new Set([...entries.keys(), 'apps/web/owned-workbench/assets.mjs']);
const visited = new Set();
function source(item) {
  const body = readFileSync(item.path, 'utf8').replace(/\r\n/g, '\n');
  const hash = createHash('sha256').update(body).digest('hex');
  if (hash !== item.sha256) throw Error('SOURCE_PIN');
  return body;
}
const entry = rewriteOwnedModule(source(manifest.entry), manifest.entry.path, allowed);
if (!entry.includes('./snse-source-view.mjs')) throw Error('ENTRY_LINK');
function visit(path) {
  if (visited.has(path)) return;
  const item = entries.get(path);
  if (!item) throw Error('MISSING_MODULE');
  visited.add(path);
  const body = source(item);
  const emitted = rewriteOwnedModule(path.endsWith('.ts') ? stripTypeScriptTypes(body, { mode: 'strip' }) : body, path, allowed);
  const imports = emitted.matchAll(/(?:\bfrom\s+|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g);
  for (const [, specifier] of imports) {
    let target = posix.normalize(posix.join(posix.dirname(path), specifier));
    if (target.endsWith('.js')) target = target.slice(0, -3) + '.ts';
    visit(target);
  }
}
visit('apps/web/owned-workbench/snse-source-view.mjs');
if (!visited.has('packages/thermoelectric/src/zhou-snse-thermal-join-check.ts')) throw Error('JOIN_LINK');
console.log('SNSE_WORKBENCH_MODULE_CLOSURE_PASSED');
