// Hosted only. Derive the closed, script-disabled tool graph from the pinned lock.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.version, 'v24.22.3');
assert.ok(process.env.RUNNER_TEMP && !process.env.NODE_OPTIONS && !process.env.NODE_PATH);
const bytes = readFileSync('package-lock.json');
assert.equal(createHash('sha256').update(bytes).digest('hex'), process.env.LOCK_SHA256);
const lock = JSON.parse(bytes), roots = { typescript: '5.9.3', 'json-schema-to-typescript': '16.0.0', ajv: '8.20.0',
  'quickjs-emscripten-core': '0.32.0', '@jitl/quickjs-wasmfile-release-sync': '0.32.0',
  'fraction.js': '5.3.4', 'decimal.js': '10.6.0', vite: '8.4.0', '@typescript/vfs': '1.6.6', 'playwright-core': '1.65.1' };
const packages = { '': { name: 'crystal-sdk-r1-browser-check', version: '1.0.0', dependencies: roots } };
const licenses = new Set(['MIT', 'MPL-2.0', 'Apache-2.0', 'BSD-3-Clause', 'ISC', 'PSF-2.0', 'Python-2.0']);
function visit(name) {
  if (packages[name]) return;
  const entry = lock.packages[name];
  assert.ok(entry && !entry.link && licenses.has(entry.license));
  assert.ok(/^sha512-[A-Za-z0-9+/]+=*$/.test(entry.integrity) && entry.resolved.startsWith('https://registry.npmjs.org/') && !entry.resolved.includes('?'));
  if (entry.hasInstallScript) assert.ok(name === 'node_modules/fsevents' && entry.optional && entry.os?.includes('darwin'));
  packages[name] = entry;
  for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
    let base = name, found;
    for (;;) {
      const candidate = (base ? base + '/' : '') + 'node_modules/' + dep;
      if (lock.packages[candidate]) { found = candidate; break; }
      if (!base) break;
      const at = base.lastIndexOf('/node_modules/'); base = at < 0 ? '' : base.slice(0, at);
    }
    if (!found) { assert.ok(entry.peerDependenciesMeta?.[dep]?.optional && entry.peerDependencies?.[dep]); continue; }
    visit(found);
  }
}
for (const [name, version] of Object.entries(roots)) {
  assert.equal(lock.packages['node_modules/' + name]?.version, version); visit('node_modules/' + name);
}
assert.equal(Object.keys(packages).length - 1, 69);
const dir = path.join(process.env.RUNNER_TEMP, 'crystal-sdk-r1-browser-deps');
mkdirSync(dir);
const pkg = { name: 'crystal-sdk-r1-browser-check', version: '1.0.0', private: true, dependencies: roots };
writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true, packages }));
