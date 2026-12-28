import assert from 'node:assert/strict';
import path from 'node:path';

function importSpecifiers(source, owner) {
  assert.equal(typeof source, 'string');
  const statics = [];
  const imports = /^\s*import\s+([\s\S]*?);/gm;
  const staticMatches = [...source.matchAll(imports)];
  const staticStarts = [...source.matchAll(/^\s*import\s+/gm)].length;
  assert.equal(staticMatches.length, staticStarts, `unsupported static import syntax in ${owner}`);
  for (const match of staticMatches) {
    const body = match[1];
    if (/^type\s+/.test(body)) continue;
    const sideEffect = /^\s*(['"])([^'"]+)\1\s*$/.exec(body);
    const from = /\bfrom\s*(['"])([^'"]+)\1\s*$/.exec(body);
    assert.ok(sideEffect || from, `unparsed static import in ${owner}`);
    statics.push((sideEffect ?? from)[2]);
  }
  const reexports = /^\s*export\s+(?=[\s\S]*?\bfrom\s*['"])([\s\S]*?);/gm;
  for (const match of source.matchAll(reexports)) {
    const from = /\bfrom\s*(['"])([^'"]+)\1\s*$/.exec(match[1]);
    assert.ok(from, `unparsed re-export in ${owner}`);
    statics.push(from[2]);
  }
  const dynamic = [];
  const dynamicPattern = /(?<![\w.$])import\s*\((?!\s*[A-Za-z_$][\w$]*\s*:)(\s*)(['"])([^'"]+)\2\s*\)/g;
  for (const match of source.matchAll(dynamicPattern)) dynamic.push(match[3]);
  const dynamicStarts = [...source.matchAll(/(?<![\w.$])import\s*\((?!\s*[A-Za-z_$][\w$]*\s*:)/g)].length;
  assert.equal(dynamic.length, dynamicStarts, `nonliteral dynamic import in ${owner}`);
  return [...statics, ...dynamic];
}

function resolveImport(owner, specifier) {
  assert.equal(typeof specifier, 'string');
  assert.ok(!specifier.includes('?') && !specifier.includes('#') && !specifier.includes('\\'), `ambiguous import: ${owner}`);
  assert.ok(specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('node:'),
    `unsupported nonrelative import: ${owner}`);
  if (specifier.startsWith('node:')) return specifier;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(owner), specifier));
  assert.ok(resolved && !resolved.startsWith('../') && !path.posix.isAbsolute(resolved) &&
    /\.(?:mjs|ts)$/.test(resolved), `invalid relative import target: ${owner}`);
  return resolved;
}

export function auditCafesFieldStudyImportGraph({ profile, readSource }) {
  assert.ok(profile && profile.schema === 1 && Array.isArray(profile.roots) &&
    profile.files && typeof profile.files === 'object' && !Array.isArray(profile.files) &&
    profile.edges && typeof profile.edges === 'object' && !Array.isArray(profile.edges));
  assert.deepEqual(profile.graphNotes, {
    typeOnlyImports: 'TypeScript import type edges are erased and are not runtime imports; they are not admitted by this runtime graph.',
    packagingOnlyFiles: [],
    excludedExecutionFiles: ['apps/headless/src/retained-plane-project.ts','packages/chains/src/retained-reciprocal-plane.ts'],
    executionPolicy: 'Caller-authored inert native CAFES inspection only; no retained-plane operator execution entry is admitted.',
    rightsPolicy: 'No rights determination or notice change; existing rights and publication holds remain in force.'
  }, 'graph authority notes must remain exact');
  assert.equal(typeof readSource, 'function');
  const paths = Object.keys(profile.files);
  assert.equal(paths.length, new Set(paths).size, 'duplicate graph file');
  for (const [file, digest] of Object.entries(profile.files)) {
    assert.ok(/^(?:packages|tests|apps|dataviewer)\/[A-Za-z0-9_./-]+\.(?:mjs|ts)$/.test(file) &&
      file.split('/').every(part => part && part !== '.' && part !== '..'), `unsafe graph path: ${file}`);
    assert.match(digest, /^[a-f0-9]{64}$/);
    assert.ok(Object.hasOwn(profile.edges, file), `missing edge declaration: ${file}`);
  }
  assert.deepEqual(Object.keys(profile.edges).sort(), [...paths].sort(), 'edge keys must equal file pins');
  for (const root of profile.roots) assert.ok(Object.hasOwn(profile.files, root), `unpinned graph root: ${root}`);
  const actual = new Map();
  for (const file of paths) {
    const imports = importSpecifiers(readSource(file), file).map(specifier => resolveImport(file, specifier));
    assert.equal(imports.length, new Set(imports).size, `duplicate import in ${file}`);
    for (const target of imports) if (!target.startsWith('node:'))
      assert.ok(Object.hasOwn(profile.files, target), `unlisted relative import: ${file} -> ${target}`);
    const declared = profile.edges[file];
    assert.ok(Array.isArray(declared) && declared.every(x => typeof x === 'string'));
    assert.deepEqual([...declared].sort(), [...imports].sort(), `stale edge declaration: ${file}`);
    actual.set(file, imports);
  }
  const visiting = new Set(), visited = new Set();
  function visit(file) {
    assert.ok(!visiting.has(file), `import cycle at ${file}`);
    if (visited.has(file)) return;
    visiting.add(file);
    for (const target of actual.get(file) ?? []) if (!target.startsWith('node:')) visit(target);
    visiting.delete(file); visited.add(file);
  }
  for (const root of profile.roots) visit(root);
  assert.deepEqual([...visited].sort(), [...paths].sort(), 'pinned files must be reachable from declared roots');
  assert.ok(profile.graphNotes.excludedExecutionFiles.every(file => !paths.includes(file)) &&
    !paths.includes('apps/headless/src/retained-plane-project.ts') &&
    !paths.includes('packages/chains/src/retained-reciprocal-plane.ts'),
  'CAFES inspection graph must not admit the retained-plane execution entry');
  assert.ok(actual.get('apps/headless/src/project-research-package.ts')?.includes('apps/headless/src/retained-plane-record.ts'),
    'CAFES package reader must use the inert retained-plane record validator');
  return { roots: profile.roots.length, files: paths.length,
    relativeEdges: [...actual.values()].flat().filter(x => !x.startsWith('node:')).length,
    builtinEdges: [...actual.values()].flat().filter(x => x.startsWith('node:')).length,
    executionEntryExcluded: true };
}
