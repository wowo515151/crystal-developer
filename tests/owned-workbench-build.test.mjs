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
      assert.ok(paths.has(target), file.path + ': missing ' + target);
    }
  }
  for (const asset of manifest.assets) {
    const outputPath = 'data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length);
    assert.equal(hash(readFileSync(join(first, outputPath))), asset.sha256);
  }
  assert.throws(() => buildOwnedWorkbench(first, root), /EEXIST/);
}));
test('changed source data cannot be built or silently replaced', () => temporary(directory => {
  const copy = join(directory, 'source');
  for (const path of ['scripts/owned-workbench-manifest.json', ...manifest.modules.map(item => item.path),
    ...manifest.assets.map(item => item.path), ...manifest.notices.map(item => item.path),
    manifest.entry.path, manifest.html.path, manifest.style.path]) {
    const target = join(copy, path);
    mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(root, path), target);
  }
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
  const unlisted = add('scripts/unlisted.mjs', 'export const inspect = false;');
  assert.throws(() => verifyOwnedWorkbenchBuild(fixture, writeManifest([...rows, unlisted])), /Invalid artifact entry/);
}));
