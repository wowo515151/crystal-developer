// Inert check of the fixed native source graph. Never imports the SDK or worker.
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const replay = 'packages/sdk/src/pubchem-mmff94-replay.mjs';
const worker = 'apps/headless/src/native-pubchem-mmff94-worker.mjs';
const read = path => readFileSync(resolve(root, path), 'utf8');
const fail = code => { throw Error(code); };
// Check the source-level equivalence of the narrow profile to the registry entry.
const registry = read('dataviewer/solvers/registry.mjs');
const profile = read('dataviewer/solvers/pubchem-profiles.mjs');
const selection = read('packages/sdk/src/pubchem-solver-selection.mjs');
if (!/id: 'openchemlib-mmff94'/.test(profile) ||
    !/solverRegistry = Object\.freeze\(\[Object\.freeze\(\{\s*id: pubchemMmff94Profile\.id/.test(registry) ||
    !registry.includes('if (WITHHELD_PUBLIC_SOLVERS.includes(id)) return null;') ||
    !selection.includes('!WITHHELD_PUBLIC_SOLVERS.includes(pubchemMmff94Profile.id)')) fail('PROFILE_EQUIVALENCE_CHANGED');
const declaration = read(replay).match(/const sourcePaths = \[([\s\S]*?)\];/);
if (!declaration) fail('PIN_DECLARATION_MISSING');
const pins = [...declaration[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
if (new Set(pins).size !== pins.length || pins.some(p => !/^[A-Za-z0-9_./-]+$/.test(p) || p.includes('..'))) fail('INVALID_PINS');
const pending = [replay, worker], seen = new Set(), builtins = new Set(), dynamic = [];
const local = (from, specifier) => {
  const path = relative(root, resolve(root, dirname(from), specifier)).replaceAll('\\', '/');
  if (path.startsWith('../') || !pins.includes(path)) fail('UNPINNED_SOURCE:' + path);
  pending.push(path);
};
while (pending.length) {
  const path = pending.pop();
  if (seen.has(path)) continue;
  seen.add(path);
  const source = read(path);
  // Project modules use literal, semicolon-terminated import and re-export declarations.
  for (const [, specifier] of source.matchAll(/^\s*(?:import|export)\s+(?:[^;]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
    if (specifier.startsWith('node:')) builtins.add(specifier);
    else if (specifier.startsWith('.')) local(path, specifier);
    else fail('UNREVIEWED_IMPORT:' + specifier);
  }
  const calls = [...source.matchAll(/\bimport\s*\(/g)];
  const literals = [...source.matchAll(/\bimport\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)/g)];
  if (calls.length !== literals.length) fail('NONLITERAL_DYNAMIC_IMPORT');
  for (const [, , specifier] of literals) {
    if (path !== worker || specifier !== '../../../assets/solvers/openchemlib.js') fail('UNREVIEWED_DYNAMIC_IMPORT');
    dynamic.push('pinned-openchemlib-asset');
  }
  if (path === 'packages/sdk/src/pubchem-mmff94-native.mjs') {
    if (!source.includes("new Worker(new URL('../../../apps/headless/src/native-pubchem-mmff94-worker.mjs', import.meta.url)")) fail('WORKER_EDGE_CHANGED');
    dynamic.push('fixed-native-worker');
  }
}
if (seen.size !== pins.length || pins.some(p => !seen.has(p))) fail('UNREACHED_PIN');
console.log(JSON.stringify({ scope: 'native-static-source-closure@2', sources: seen.size,
  builtins: [...builtins].sort(), dynamic, assetIdentity: 'checked-by-native-runtime',
  registryProfileAndWithholding: 'source-matched', osLibraries: 'unbound', execution: false }));
