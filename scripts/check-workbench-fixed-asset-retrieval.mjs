import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Inspect the maintained builder's fixed orbital inputs without running it.
// The manifest-driven inputs remain covered by the indexed source profile.
export function checkFixedOrbitalRetrieval(builder, workflow) {
  const roots = [...builder.matchAll(/const orbitalRoot = '([^']+)';\s*for \(const \[relative, sha256\] of \[([\s\S]*?)\]\) \{/g)];
  if (roots.length !== 1) throw new Error('Unsupported fixed orbital input declaration');
  const [, root, body] = roots[0];
  const rows = [...body.matchAll(/\['([A-Za-z0-9_./-]+)',\s*'([0-9a-f]{64})'\]/g)];
  const remainder = body.replace(/\['([A-Za-z0-9_./-]+)',\s*'([0-9a-f]{64})'\]/g, '').replace(/[\s,]/g, '');
  if (!rows.length || remainder || !/^[A-Za-z0-9_./-]+\/$/.test(root)) throw new Error('Unsupported fixed orbital input');
  const paths = rows.map(([, name]) => root + name);
  if (new Set(paths).size !== paths.length || paths.some(p => p.split('/').some(s => !s || s === '.' || s === '..')))
    throw new Error('Invalid fixed orbital path');
  const lists = [...workflow.matchAll(/paths=\(([\s\S]*?)\)\s*while IFS= read -r file;/g)];
  if (lists.length !== 1) throw new Error('Unsupported sparse path declaration');
  const literals = new Set([...lists[0][1].matchAll(/'\/([A-Za-z0-9_./-]+)'/g)].map(m => m[1]));
  for (const path of paths) if (!literals.has(path)) throw new Error('Missing fixed sparse input: ' + path);
  return { fixedOrbitalInputs: paths.length, paths };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
  console.log(JSON.stringify(checkFixedOrbitalRetrieval(read('./build-owned-workbench.mjs'),
    read('../.github/workflows/retained-plane-workbench.yml'))));
}
