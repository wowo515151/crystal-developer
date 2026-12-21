// Hosted-only isolated lock derived from the reviewed root lock. No lifecycle scripts.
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
const lock = JSON.parse(bytes);
const roots = { typescript: '5.9.3', 'json-schema-to-typescript': '16.0.0', ajv: '8.20.0',
  'quickjs-emscripten-core': '0.32.0', '@jitl/quickjs-wasmfile-release-sync': '0.32.0' };
const versions = {
  'node_modules/@apidevtools/json-schema-ref-parser': '11.9.3',
  'node_modules/@apidevtools/json-schema-ref-parser/node_modules/argparse': '2.0.1',
  'node_modules/@apidevtools/json-schema-ref-parser/node_modules/js-yaml': '4.3.2',
  'node_modules/@jitl/quickjs-ffi-types': '0.32.0',
  'node_modules/@jitl/quickjs-wasmfile-release-sync': '0.32.0',
  'node_modules/@jsdevtools/ono': '7.1.3', 'node_modules/@types/json-schema': '7.0.15',
  'node_modules/@types/lodash': '4.17.28', 'node_modules/ajv': '8.20.0',
  'node_modules/argparse': '3.0.4', 'node_modules/fast-deep-equal': '3.1.3',
  'node_modules/fast-uri': '3.1.9', 'node_modules/fdir': '6.5.0',
  'node_modules/js-yaml': '5.5.0', 'node_modules/json-schema-to-typescript': '16.0.0',
  'node_modules/json-schema-traverse': '1.0.0', 'node_modules/lodash': '4.18.1',
  'node_modules/minimist': '1.2.8', 'node_modules/picomatch': '4.0.7',
  'node_modules/prettier': '3.10.1', 'node_modules/quickjs-emscripten-core': '0.32.0',
  'node_modules/require-from-string': '2.0.2', 'node_modules/tinyglobby': '0.2.17',
  'node_modules/typescript': '5.9.3',
};
const packages = { '': { name: 'crystal-sdk-guest-check', version: '1.0.0', dependencies: roots } };
const licenses = new Set(['MIT', 'Apache-2.0', 'BSD-3-Clause', 'Python-2.0', 'PSF-2.0']);
for (const [name, version] of Object.entries(versions)) {
  const entry = lock.packages[name];
  assert.ok(entry && entry.version === version && !entry.hasInstallScript && !entry.link);
  assert.ok(licenses.has(entry.license) && /^sha512-[A-Za-z0-9+/]+=*$/.test(entry.integrity));
  assert.ok(entry.resolved.startsWith('https://registry.npmjs.org/') && !entry.resolved.includes('?'));
  const { dev, devOptional, optional, peer, ...pinned } = entry;
  packages[name] = pinned;
}
const seen = new Set();
function visit(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const entry = packages[name];
  assert.ok(entry);
  for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
    let base = name, found;
    for (;;) {
      const candidate = (base ? base + '/' : '') + 'node_modules/' + dep;
      if (packages[candidate]) { found = candidate; break; }
      if (!base) break;
      const at = base.lastIndexOf('/node_modules/');
      base = at < 0 ? '' : base.slice(0, at);
    }
    assert.ok(found, 'Unclosed locked dependency');
    visit(found);
  }
}
for (const root of Object.keys(roots)) visit('node_modules/' + root);
assert.equal(seen.size, Object.keys(versions).length);
const dir = path.join(process.env.RUNNER_TEMP, 'crystal-sdk-guest-deps');
mkdirSync(dir);
const pkg = { name: 'crystal-sdk-guest-check', version: '1.0.0', private: true, dependencies: roots };
writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
  name: pkg.name, version: pkg.version, lockfileVersion: 3, requires: true, packages,
}));
