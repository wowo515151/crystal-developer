// Read-only preflight for direct registry imports and fixed native worker assets.
// Never imports the registry, solver or runtime assets.
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname, relative } from 'node:path';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const registry = 'dataviewer/solvers/registry.mjs';
const read = path => readFileSync(resolve(root, path));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const text = read(registry).toString('utf8');
const imports = [...text.matchAll(/^\s*import\s+[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
if (!imports.length) throw Error('REGISTRY_IMPORTS_UNOBSERVED');
const paths = [...new Set(imports.map(specifier => {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) throw Error('EXTERNAL_REGISTRY_IMPORT');
  const path = relative(root, resolve(root, dirname(registry), specifier)).replaceAll('\\', '/');
  if (!/^dataviewer\/solvers\/[A-Za-z0-9_./-]+$/.test(path) || path.includes('..')) throw Error('IMPORT_PATH');
  return path;
}))];
const replay = read('packages/sdk/src/pubchem-mmff94-replay.mjs').toString('utf8');
// Compare the historical runtime@1 pins with the historical registry boundary.
const declaration = replay.match(/const legacySourcePaths = \[([\s\S]*?)\];/);
if (!declaration) throw Error('REPLAY_SOURCE_PINS_UNOBSERVED');
const pinned = [...declaration[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
if (!pinned.includes(registry) || pinned.some(p => !/^[A-Za-z0-9_./-]+$/.test(p) || p.includes('..'))) throw Error('REPLAY_SOURCE_PINS_INVALID');
const exists = path => { try { return statSync(resolve(root, path)).isFile(); } catch { return false; } };
const missing = paths.filter(path => !exists(path));
const assets = [['openchemlib.js', 1101184, '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3'],
  ['resources.json', 1351963, 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14']].map(([name, size, expected]) => {
  const path = resolve(root, 'assets/solvers', name);
  try {
    if (statSync(path).size !== size) return { name, state: 'size-mismatch' };
    return { name, state: sha(readFileSync(path)) === expected ? 'hash-matched' : 'hash-mismatch' };
  }
  catch { return { name, state: 'missing' }; }
});
console.log(JSON.stringify({ scope: 'historical-runtime-1-direct-registry-import-preflight@1', registrySHA256: sha(Buffer.from(text.replace(/\r\n/g, '\n'))),
  directImports: paths.length, missing, directImportsOutsideReplayPins: paths.filter(p => !pinned.includes(p)),
  missingPinnedSources: pinned.filter(p => !exists(p)), assets, transitiveImports: 'unbound', dynamicImports: 'unbound',
  nodeAndOS: 'not-verified-here', execution: false }));
if (missing.length || pinned.some(p => !exists(p)) || assets.some(a => a.state !== 'hash-matched')) process.exitCode = 1;
