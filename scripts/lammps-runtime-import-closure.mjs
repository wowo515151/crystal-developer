import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { builtinModules } from 'node:module';
import path from 'node:path';

export const LAMMPS_DYNAMIC_VARIANTS = new Set([
  'cpp/lammps.js', 'cpp/lammps-kokkos.js', 'cpp/lammps-atomify.js', 'cpp/lammps-atomify-serial.js',
]);
const nodeBuiltinNames = new Set(builtinModules.flatMap(name => name.startsWith('node:') ? [name, name.slice(5)] : [name, `node:${name}`]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function resolveDistModule(owner, specifier) {
  assert.ok(typeof specifier === 'string' && (specifier.startsWith('./') || specifier.startsWith('../')),
    `LAMMPS static/relative import must be package-relative: ${owner}`);
  assert.ok(!specifier.includes('?') && !specifier.includes('#') && !specifier.includes('\\'));
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(owner), specifier));
  assert.ok(resolved && resolved !== '.' && !resolved.startsWith('../') && !path.posix.isAbsolute(resolved),
    'relative module path must stay inside pinned dist');
  assert.ok(resolved.endsWith('.js'), `only JavaScript modules may be in the selected runtime closure: ${resolved}`);
  return resolved;
}

function moduleImports(source, owner) {
  const staticImports = [], dynamicImports = [];
  const staticPattern = /(?:^|\n)\s*(?:import|export)\s+(?:(?:[^;'"]*?)\s+from\s*)?(['"])([^'"]+)\1\s*;?/gmu;
  for (const match of source.matchAll(staticPattern)) staticImports.push(match[2]);
  const dynamicPattern = /\bimport\s*\(\s*(?:(['"])([^'"]+)\1|([^)]{0,256}))\s*\)/gu;
  for (const match of source.matchAll(dynamicPattern)) {
    assert.ok(match[2] && !match[3], `non-literal dynamic imports are refused in ${owner}`);
    dynamicImports.push(match[2]);
  }
  return { staticImports: [...new Set(staticImports)], dynamicImports: [...new Set(dynamicImports)] };
}

export function inspectLammpsRuntimeImportClosure({ readModule, entries = ['client.js', 'worker.js', 'cpp/lammps.js'],
  maximumModules = 32, maximumBytes = 32 * 1024 * 1024, maximumEdges = 64, maximumDynamicImports = 32 } = {}) {
  assert.equal(typeof readModule, 'function');
  assert.ok(Array.isArray(entries) && entries.length === 3);
  const queue = [...entries], visited = new Map(), staticEdges = [], dynamicImports = [];
  let totalBytes = 0;
  while (queue.length) {
    const relative = queue.shift();
    if (visited.has(relative)) continue;
    assert.ok(visited.size < maximumModules, `selected LAMMPS runtime exceeds ${maximumModules} JavaScript modules`);
    const bytes = readModule(relative);
    assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0, `missing/empty pinned LAMMPS module: ${relative}`);
    totalBytes += bytes.length;
    assert.ok(totalBytes <= maximumBytes, `selected LAMMPS runtime exceeds ${maximumBytes} bytes`);
    const imports = moduleImports(bytes.toString('utf8'), relative);
    visited.set(relative, { path: `engine/${relative}`, bytes: bytes.length, sha256: sha256(bytes) });
    for (const specifier of imports.staticImports) {
      const target = resolveDistModule(relative, specifier);
      assert.ok(!target.includes('lammps-kokkos') && !target.includes('lammps-atomify'),
        `unselected LAMMPS variant is a static import: ${target}`);
      staticEdges.push({ from: relative, specifier, resolved: target });
      if (!visited.has(target)) queue.push(target);
    }
    for (const specifier of imports.dynamicImports) {
      if (nodeBuiltinNames.has(specifier)) {
        dynamicImports.push({ from: relative, specifier, kind: 'node-builtin', platform: 'node-only', resolved: null, selected: false });
        continue;
      }
      const target = resolveDistModule(relative, specifier);
      assert.ok(LAMMPS_DYNAMIC_VARIANTS.has(target), `unknown dynamic LAMMPS variant/browser asset is refused: ${target}`);
      dynamicImports.push({ from: relative, specifier, kind: 'browser-variant', platform: 'browser', resolved: target, selected: target === 'cpp/lammps.js' });
      // The approved invocation explicitly selects serial. Optional KOKKOS
      // and Atomify source branches are recorded but never copied or loaded.
      if (target === 'cpp/lammps.js' && !visited.has(target)) queue.push(target);
    }
  }
  assert.ok(visited.has('client.js') && visited.has('worker.js') && visited.has('cpp/lammps.js'));
  assert.ok(staticEdges.length <= maximumEdges && dynamicImports.length <= maximumDynamicImports,
    'runtime import graph exceeds edge budget');
  assert.ok(dynamicImports.filter(edge => edge.selected).every(edge => edge.resolved === 'cpp/lammps.js'));
  return { files: [...visited.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')),
    staticEdges, dynamicImports, totalBytes };
}
