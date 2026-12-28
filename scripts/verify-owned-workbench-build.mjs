import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, relative, resolve, sep } from 'node:path';

// Shared read-only verification for the static server and fixed native E lane.
export const ownedServingLimits = Object.freeze({ files: 512, cafesCatalogueFiles: 565,
  bytes: 64 * 1024 * 1024, manifestBytes: 256 * 1024 });
const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
function ownedPath(path) {
  return typeof path === 'string' && /^[A-Za-z0-9_./-]+$/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..') &&
    (['index.html', 'LICENSE', 'THIRD_PARTY_NOTICES', 'detector-reference/liu-2023-response.json',
      'orbital-source-assets/library.json', 'orbital-source-assets/data/materials-cloud-al-neutral/neutral-density.cube.gz',
      'assets/solvers/openchemlib.js', 'assets/solvers/resources.json', 'assets/solvers/openchemlib-LICENSE.txt',
      'scripts/pdwf-metadata-screen.mjs'].includes(path) || path.startsWith('cafes-catalogue-assets/') ||
      /^(apps\/(web|headless)|packages|dataviewer|data-packs|literature-pipeline|recipe-pipeline|reference-pipeline|solar-reference)\//.test(path));
}
function readContained(root, name, limit) {
  const path = resolve(root, name);
  check(relative(root, realpathSync(path)).split(sep).join('/') === name, 'Artifact symlink or escape rejected');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= limit, 'Artifact size or kind rejected');
  const bytes = readFileSync(path);
  check(bytes.length === stat.size, 'Artifact changed during read');
  return bytes;
}
/** Verify only the declared fixed build. The caller owns immutable provisioning. */
export function verifyOwnedWorkbenchBuild(directory, expectedSHA256) {
  check(typeof directory === 'string' && directory.length > 0 && /^[a-f0-9]{64}$/.test(expectedSHA256), 'A build directory and manifest SHA-256 are required');
  const root = realpathSync(resolve(directory));
  check(root === resolve(directory) && lstatSync(root).isDirectory(), 'Build directory symlink rejected');
  const manifestBytes = readContained(root, 'workbench-build.json', ownedServingLimits.manifestBytes);
  check(hash(manifestBytes) === expectedSHA256, 'Build manifest changed');
  const manifest = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  const cafesCatalogue = manifest.identityInputs?.cafesProvisioned === 'catalogue';
  const maxFiles = cafesCatalogue ? ownedServingLimits.cafesCatalogueFiles : ownedServingLimits.files;
  // The builder's cap includes workbench-build.json; its own files[] lists every other emitted file.
  check(manifest.version === 1 && Array.isArray(manifest.files) && manifest.files.length > 0 &&
    manifest.files.length + 1 <= maxFiles, 'Invalid build manifest');
  if (cafesCatalogue) {
    const expected = new Set(['cafes-catalogue-assets/catalogue.json', 'cafes-catalogue-assets/stage-report.json',
      'cafes-catalogue-assets/NOTICE.md', ...Array.from({ length: 50 }, (_, i) => `cafes-catalogue-assets/payloads/pair-${i}.bin`)]);
    const actual = manifest.files.filter(item => typeof item?.path === 'string' && item.path.startsWith('cafes-catalogue-assets/'))
      .map(item => item.path);
    check(actual.length === expected.size && new Set(actual).size === expected.size && actual.every(path => expected.has(path)),
      'Incomplete or expanded CAFES catalogue build');
  }
  let total = 0;
  for (const item of manifest.files) {
    check(ownedPath(item.path) && Number.isSafeInteger(item.bytes) && item.bytes >= 0 &&
      /^[a-f0-9]{64}$/.test(item.sha256) && !routes.has('/crystal-developer/' + item.path), 'Invalid artifact entry');
    const type = types[extname(item.path)] ??
      (item.path === 'orbital-source-assets/data/materials-cloud-al-neutral/neutral-density.cube.gz' ? 'application/gzip' :
      (item.path.startsWith('cafes-catalogue-assets/') && item.path.endsWith('.gz') ? 'application/gzip' :
      (item.path.startsWith('cafes-catalogue-assets/') && item.path.endsWith('.bin') ? 'application/octet-stream' :
      (item.path === 'cafes-catalogue-assets/NOTICE.md' ? 'text/plain; charset=utf-8' :
      ['LICENSE', 'THIRD_PARTY_NOTICES', 'assets/solvers/openchemlib-LICENSE.txt'].includes(item.path) ? 'text/plain; charset=utf-8' : undefined))));
    total += item.bytes;
    check(type && total <= ownedServingLimits.bytes, 'Artifact type or total size rejected');
    const body = readContained(root, item.path, item.bytes);
    check(body.length === item.bytes && hash(body) === item.sha256, 'Artifact changed');
    routes.set('/crystal-developer/' + item.path, { type, body });
    // Match the one versioned import accepted by the owned module rewriter.
    // Reuse the verified bytes, with no general query or pathname fallback.
    if (item.path === 'dataviewer/orbitals/library.mjs')
      routes.set('/crystal-developer/' + item.path + '?cafes-fixed-native-v1', routes.get('/crystal-developer/' + item.path));
    if (item.path.startsWith('orbital-source-assets/')) routes.set('/' + item.path, { type, body });
  }
  check(total + manifestBytes.length <= ownedServingLimits.bytes, 'Artifact type or total size rejected');
  const ocl = ['dataviewer/solvers/adapters/openchemlib-worker.mjs',
    'assets/solvers/openchemlib.js', 'assets/solvers/resources.json', 'assets/solvers/openchemlib-LICENSE.txt'];
  const present = ocl.filter(name => routes.has('/crystal-developer/' + name));
  check(present.length === 0 || present.length === ocl.length, 'Incomplete OCL runtime');
  const index = routes.get('/crystal-developer/index.html');
  check(index && routes.has('/crystal-developer/apps/web/owned-workbench/entry.mjs'), 'Missing workbench entry');
  check(!routes.has('/crystal-developer/workbench-build.json'), 'Build manifest route collision');
  routes.set('/crystal-developer/workbench-build.json', { type: 'application/json', body: manifestBytes });
  routes.set('/workbench-build.json', { type: 'application/json', body: manifestBytes });
  routes.set('/crystal-developer/', index);
  return { routes, manifest, files: manifest.files.length, bytes: total, manifestSHA256: expectedSHA256 };
}

/** Hosted profiles commit to both packaging variants before the runner builds. */
export function verifyHostedWorkbenchBuild(built, pins, allowedVariants = ['withOpenChemLib', 'withoutOpenChemLib']) {
  const { manifest, files, bytes } = verifyOwnedWorkbenchBuild(built.output, built.manifestSHA256);
  const provisioned = manifest.files.some(item => item.path === 'assets/solvers/openchemlib.js');
  const variant = provisioned ? 'withOpenChemLib' : 'withoutOpenChemLib';
  check(Array.isArray(allowedVariants) && allowedVariants.length > 0 &&
    allowedVariants.every(key => ['withOpenChemLib', 'withoutOpenChemLib'].includes(key)) &&
    new Set(allowedVariants).size === allowedVariants.length, 'Invalid active build variant policy');
  check(pins && allowedVariants.every(key => typeof pins[key] === 'string' && /^[a-f0-9]{64}$/.test(pins[key])) &&
    Object.keys(pins).length === allowedVariants.length &&
    (allowedVariants.length < 2 || pins.withOpenChemLib !== pins.withoutOpenChemLib),
  allowedVariants.length === 1 ? 'One reviewed active build digest required' : 'Two distinct reviewed build digests required');
  check(allowedVariants.includes(variant), 'Hosted build variant is outside active policy: ' + variant);
  check(built.manifestSHA256 === pins[variant], 'Hosted build digest mismatch: ' + variant);
  check(built.files === files + 1, 'Build total must include exactly one manifest');
  return { variant, files, bytes, manifest };
}
