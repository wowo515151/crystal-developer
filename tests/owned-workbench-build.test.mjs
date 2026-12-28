import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOwnedWorkbench, rewriteOwnedModule } from '../scripts/build-owned-workbench.mjs';
import { verifyOwnedWorkbenchBuild } from '../scripts/verify-owned-workbench-build.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const manifest = JSON.parse(readFileSync(join(root, 'scripts/owned-workbench-manifest.json'), 'utf8'));
function temporary(action) {
  const parent = realpathSync(tmpdir());
  const directory = mkdtempSync(join(parent, 'owned-workbench-test-'));
  const original = realpathSync(directory);
  try { action(directory); } finally {
    const final = realpathSync(directory), inside = relative(parent, final);
    assert.ok(!lstatSync(directory).isSymbolicLink() && final === original
      && inside && !isAbsolute(inside) && !inside.startsWith('..')
      && dirname(final) === parent && basename(final).startsWith('owned-workbench-test-'), 'Unsafe temporary cleanup');
    rmSync(final, { recursive: true, force: true });
  }
}
test('fixed static build is deterministic and all browser imports resolve inside its output', () => temporary(directory => {
  const first = join(directory, 'first'), second = join(directory, 'second');
  const a = buildOwnedWorkbench(first, root), b = buildOwnedWorkbench(second, root);
  assert.equal(a.manifestSHA256, b.manifestSHA256);
  const output = JSON.parse(readFileSync(join(first, 'workbench-build.json'), 'utf8'));
  const paths = new Set(output.files.map(file => file.path));
  const oclPaths=['dataviewer/solvers/adapters/openchemlib-worker.mjs',
    'assets/solvers/openchemlib.js','assets/solvers/resources.json','assets/solvers/openchemlib-LICENSE.txt'];
  const provisioned=paths.has('assets/solvers/openchemlib.js');
  for(const name of oclPaths) assert.equal(paths.has(name),provisioned,name);
  assert.ok(paths.has('dataviewer/solvers/adapters/gpujs-matmul-worker.js'));
  const verified=verifyOwnedWorkbenchBuild(first,a.manifestSHA256);
  for(const name of oclPaths) assert.equal(verified.routes.has('/crystal-developer/'+name),provisioned);
  for (const file of output.files) {
    const bytes = readFileSync(join(first, file.path));
    assert.equal(hash(bytes), file.sha256);
    assert.equal(bytes.length, file.bytes);
    assert.ok(!file.path.endsWith('.ts') && !file.path.endsWith('.tsx'));
    if (!/\.(?:js|mjs)$/.test(file.path)) continue;
    for (const match of bytes.toString('utf8').matchAll(/^[ \t]*(?:import\s+(?:(?:\{[^}]*\}|[\w$]+|\*\s+as\s+[\w$]+)\s+from\s+)?|export\s+(?:\{[^}]*\}|\*)\s+from\s+)(["'])([^"'\r\n]+)\1/gm)) {
      const specifier = match[2];
      assert.ok(specifier.startsWith('./') || specifier.startsWith('../'), file.path + ': ' + specifier);
      const target = posix.normalize(posix.join(posix.dirname(file.path), specifier));
      assert.ok(verified.routes.has('/crystal-developer/' + target), file.path + ': missing ' + target);
    }
  }
  for (const asset of manifest.assets) {
    const outputPath = 'data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length);
    assert.equal(hash(readFileSync(join(first, outputPath))), asset.sha256);
  }
  assert.throws(() => buildOwnedWorkbench(first, root), /EEXIST/);
}));
test('full CAFES catalogue uses its narrow 565-file cap and rejects 566-file artifacts', () => temporary(directory => {
  const ordinary = buildOwnedWorkbench(join(directory, 'ordinary'), root);
  const output = join(directory, 'catalogue');
  const built = buildOwnedWorkbench(output, root, { cafes: 'catalogue' });
  const verified = verifyOwnedWorkbenchBuild(output, built.manifestSHA256);
  assert.equal(verified.manifest.identityInputs.cafesProvisioned, 'catalogue');
  assert.equal(built.files - ordinary.files, 53, 'catalogue adds exactly its two indexes, notice, and 50 paired payloads');
  assert.equal(verified.files + 1, built.files);
  assert.ok(verified.files > 512 && verified.files <= 565);
  assert.ok(verified.bytes <= 64 * 1024 * 1024);
  assert.ok(verified.bytes + readFileSync(join(output, 'workbench-build.json')).length <= 64 * 1024 * 1024);
  assert.ok(verified.routes.has('/crystal-developer/cafes-catalogue-assets/NOTICE.md'));
  for (let i = 0; i < 50; i++) assert.ok(verified.routes.has(`/crystal-developer/cafes-catalogue-assets/payloads/pair-${i}.bin`));
  const expanded = join(directory, 'expanded-catalogue'); mkdirSync(expanded);
  const extraRows = structuredClone(verified.manifest.files);
  const extraBody = Buffer.from('repinned extra catalogue member');
  for (const path of ['cafes-catalogue-assets/payloads/nested/pair-0.bin', 'cafes-catalogue-assets/extra.bin']) {
    extraRows.push({ path, sha256: hash(extraBody), bytes: extraBody.length });
  }
  assert.ok(extraRows.length < 565);
  const expandedManifest = Buffer.from(JSON.stringify({ ...verified.manifest, files: extraRows }));
  writeFileSync(join(expanded, 'workbench-build.json'), expandedManifest);
  assert.throws(() => verifyOwnedWorkbenchBuild(expanded, hash(expandedManifest)), /expanded CAFES catalogue build/);
  const rejected = join(directory, 'over-limit-catalogue');
  mkdirSync(rejected);
  const row = verified.manifest.files[0];
  const manifestBytes = Buffer.from(JSON.stringify({ version: 1, identityInputs: { cafesProvisioned: 'catalogue' },
    files: Array.from({ length: 565 }, () => row) }));
  writeFileSync(join(rejected, 'workbench-build.json'), manifestBytes);
  assert.throws(() => verifyOwnedWorkbenchBuild(rejected, hash(manifestBytes)), /Invalid build manifest/);
  const ordinaryOverLimit = join(directory, 'over-limit-ordinary');
  mkdirSync(ordinaryOverLimit);
  const ordinaryBytes = Buffer.from(JSON.stringify({ version: 1, identityInputs: { cafesProvisioned: false },
    files: Array.from({ length: 512 }, () => row) }));
  writeFileSync(join(ordinaryOverLimit, 'workbench-build.json'), ordinaryBytes);
  assert.throws(() => verifyOwnedWorkbenchBuild(ordinaryOverLimit, hash(ordinaryBytes)), /Invalid build manifest/);
}));
test('changed source data cannot be built or silently replaced', () => temporary(directory => {
  const copy = join(directory, 'source');
  for (const path of ['scripts/owned-workbench-manifest.json', ...manifest.modules.map(item => item.path),
    ...manifest.browserWorkers.map(item => item.path),
    manifest.standalone.html.path, manifest.standalone.style.path, manifest.standaloneChainB.html.path,
    'electronic-pipeline/fixtures/baseline-728871/library.json',
    'electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz',
    ...manifest.assets.map(item => item.path), ...manifest.notices.map(item => item.path),
    manifest.entry.path, manifest.html.path, manifest.style.path]) {
    const target = join(copy, path);
    mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, path), target);
  }
  mkdirSync(join(copy, 'assets/solvers'), { recursive: true });
  writeFileSync(join(copy, 'assets/solvers/resources.json'), '{}');
  assert.throws(() => buildOwnedWorkbench(join(directory, 'partial'), copy), /Incomplete OCL provisioning/);
  const target = join(copy, manifest.assets[0].path);
  writeFileSync(target, Buffer.concat([readFileSync(target), Buffer.from(' ')]));
  assert.throws(() => buildOwnedWorkbench(join(directory, 'output'), copy), /Source hash mismatch/);
}));
test('module rewriting refuses unlisted or external runtime imports', () => {
  const allowed = new Set(['packages/a.ts']);
  assert.equal(rewriteOwnedModule("import { a } from './a.ts';", 'packages/b.ts', allowed), "import { a } from './a.js';");
  assert.equal(rewriteOwnedModule("const words = \"from', '\";", 'packages/b.ts', allowed), "const words = \"from', '\";");
  assert.equal(rewriteOwnedModule("import {\n  a\n} from './a.ts';", 'packages/b.ts', allowed), "import {\n  a\n} from './a.js';");
  const template = "`import type main from './research';\nimport type { StudyContext } from '@crystal/sdk';\n`";
  assert.equal(rewriteOwnedModule(template, 'packages/b.ts', allowed), template);
  assert.throws(() => rewriteOwnedModule("import type from 'external';", 'packages/b.ts', allowed), /External module/);
  assert.throws(() => rewriteOwnedModule("import { type } from 'external';", 'packages/b.ts', allowed), /External module/);
  assert.throws(() => rewriteOwnedModule("import 'external';", 'packages/b.ts', allowed), /External module/);
  assert.throws(() => rewriteOwnedModule("const x = import('external');", 'packages/b.ts', allowed), /External module/);
  assert.throws(() => rewriteOwnedModule("import './missing.ts';", 'packages/b.ts', allowed), /Unlisted module/);
});
test('static verifier admits the pinned PDWF module path without widening the scripts root', () => temporary(directory => {
  const fixture = join(directory, 'fixture');
  mkdirSync(fixture);
  const add = (path, body) => {
    const bytes = Buffer.from(body), target = join(fixture, path);
    mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, bytes);
    return { path, bytes: bytes.length, sha256: hash(bytes) };
  };
  const rows = [
    add('index.html', '<!doctype html><title>fixture</title>'),
    add('apps/web/owned-workbench/entry.mjs', 'export {};'),
    add('scripts/pdwf-metadata-screen.mjs', 'export const inspect = true;')
  ];
  const writeManifest = files => {
    const bytes = Buffer.from(JSON.stringify({ version: 1, files }));
    writeFileSync(join(fixture, 'workbench-build.json'), bytes);
    return hash(bytes);
  };
  const accepted = verifyOwnedWorkbenchBuild(fixture, writeManifest(rows));
  assert.ok(accepted.routes.has('/crystal-developer/scripts/pdwf-metadata-screen.mjs'));
  const runtime=['dataviewer/solvers/adapters/openchemlib-worker.mjs','assets/solvers/openchemlib.js',
    'assets/solvers/resources.json','assets/solvers/openchemlib-LICENSE.txt'].map(name=>add(name,'inert'));
  for(let mask=1;mask<15;mask++) {
    const subset=runtime.filter((_,index)=>mask & (1<<index));
    assert.throws(()=>verifyOwnedWorkbenchBuild(fixture,writeManifest([...rows,...subset])),/Incomplete OCL/);
  }
  // Only the inventory is exercised. None of the fixture bodies are imported.
  const whole=verifyOwnedWorkbenchBuild(fixture,writeManifest([...rows,...runtime]));
  for(const entry of runtime) assert.ok(whole.routes.has('/crystal-developer/'+entry.path));
  const unlisted = add('scripts/unlisted.mjs', 'export const inspect = false;');
  assert.throws(() => verifyOwnedWorkbenchBuild(fixture, writeManifest([...rows, unlisted])), /Invalid artifact entry/);
}));
