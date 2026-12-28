import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, realpathSync, existsSync } from 'node:fs';
import { dirname, resolve, relative, sep, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const rootDefault = fileURLToPath(new URL('../', import.meta.url));
const manifestPath = 'scripts/owned-workbench-manifest.json';
const entryPath = 'apps/web/owned-workbench/entry.mjs';
const htmlPath = 'apps/web/owned-workbench/index.html';
const stylePath = 'apps/web/owned-workbench/workbench.css';
const generatedPath = 'apps/web/owned-workbench/assets.mjs';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const normalized = bytes => Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
function check(condition, message) { if (!condition) throw new Error(message); }
function safePath(path) {
  return typeof path === 'string' && /^[A-Za-z0-9_./-]+$/.test(path)
    && !path.startsWith('/') && path.split('/').every(part => part && part !== '.' && part !== '..');
}
function readPinned(root, item, exact = false) {
  check(safePath(item.path) && /^[a-f0-9]{64}$/.test(item.sha256), 'Invalid manifest entry');
  const path = resolve(root, item.path);
  check(relative(root, realpathSync(path)).split(sep).join('/') === item.path, 'Source symlinks are unsupported: ' + item.path);
  const raw = readFileSync(path), bytes = exact ? raw : normalized(raw);
  check(digest(bytes) === item.sha256, 'Source hash mismatch: ' + item.path);
  return bytes;
}
/** Rewrite only relative first-party imports in the pinned, type-erased module graph. */
export function rewriteOwnedModule(source, path, allowed) {
  return source.replace(/(^[ \t]*(?:import\s+(?:[\w*$,\s{}]+?\s+from\s+)?|export\s+(?:\{[^}]*\}|\*(?:\s+as\s+\w+)?)\s+from\s+)|(?<![\w.])import\s*\(\s*)(["'])([^"'\r\n]+)\2/gm, (match, prefix, quote, specifier) => {
    // TypeScript has already been stripped. A remaining named type-only
    // declaration is template text (the compiler's researchSignatureCheck).
    // Keep ordinary imports, dynamic imports and imports of a value named type checked.
    if (path.endsWith('.ts') && /^\s*import\s+type\s*\{/.test(prefix)) return match;
    check(specifier.startsWith('./') || specifier.startsWith('../'), 'External module in ' + path + ': ' + specifier);
    const [modulePath, query] = specifier.split('?');
    check(query === undefined || (query === 'cafes-fixed-native-v1' && modulePath.endsWith('/dataviewer/orbitals/library.mjs')), 'Unapproved module query');
    const target = posix.normalize(posix.join(posix.dirname(path), modulePath));
    check(safePath(target) && allowed.has(target), 'Unlisted module in ' + path + ': ' + specifier);
    const rewritten = specifier.endsWith('.ts') ? specifier.slice(0, -3) + '.js' : specifier;
    return prefix + quote + rewritten + quote;
  });
}
/** Create a new static directory. Existing directories are never removed or overwritten. */
export function buildOwnedWorkbench(output, root = rootDefault, { cafes = false } = {}) {
  check(cafes === false || cafes === true || cafes === 'catalogue', 'Invalid CAFES provisioning option');
  root = realpathSync(root);
  check(typeof output === 'string' && output.length > 0, 'A new output directory is required');
  output = resolve(output);
  const manifest = JSON.parse(readFileSync(resolve(root, manifestPath), 'utf8'));
  check(manifest.version === 1 && Array.isArray(manifest.modules) && Array.isArray(manifest.assets), 'Unsupported manifest');
  const oclWorker = 'dataviewer/solvers/adapters/openchemlib-worker.mjs';
  const browserWorkers = manifest.browserWorkers ?? [];
  check(Array.isArray(browserWorkers) && browserWorkers.every(item =>
    ['dataviewer/solvers/adapters/gpujs-matmul-worker.js', oclWorker].includes(item.path)), 'Invalid browser worker');
  const items = [...manifest.modules, ...browserWorkers, manifest.entry, manifest.html, manifest.style];
  const paths = items.map(item => item.path);
  check(manifest.entry.path === entryPath && manifest.html.path === htmlPath && manifest.style.path === stylePath
    && new Set(paths).size === paths.length && !paths.includes(generatedPath), 'Duplicate or invalid source path');
  const allowed = new Set([...manifest.modules.map(item => item.path), generatedPath]);
  const files = new Map();
  for (const item of manifest.modules) {
    check(item.path.endsWith('.ts') || item.path.endsWith('.json') || item.path.endsWith('.mjs'), 'Unsupported module kind');
    const bytes = readPinned(root, item);
    const outputPath = item.path.endsWith('.ts') ? item.path.slice(0, -3) + '.js' : item.path;
    const body = item.path.endsWith('.json') ? bytes : Buffer.from(rewriteOwnedModule(
      item.path.endsWith('.ts') ? stripTypeScriptTypes(bytes.toString('utf8'), { mode: 'strip' }) : bytes.toString('utf8'), item.path, allowed));
    check(!files.has(outputPath), 'Duplicate output path');
    files.set(outputPath, body);
  }
  for (const item of browserWorkers) files.set(item.path, readPinned(root, item));
  files.set(entryPath, Buffer.from(rewriteOwnedModule(readPinned(root, manifest.entry).toString('utf8'), entryPath, allowed)));
  files.set('index.html', readPinned(root, manifest.html));
  files.set(stylePath, readPinned(root, manifest.style));
  // Standalone Chain A shares the emitted module graph with the workbench.
  if (manifest.standalone) {
    check(manifest.standalone.html?.path === 'apps/web/chain-a/index.html' &&
      manifest.standalone.style?.path === 'apps/web/chain-a/style.css', 'Invalid standalone page');
    for (const item of [manifest.standalone.html, manifest.standalone.style]) {
      check(!files.has(item.path), 'Duplicate standalone output');
      files.set(item.path, readPinned(root, item));
    }
  }
  // Standalone Chain B uses the same emitted view and worker host as the workbench.
  if (manifest.standaloneChainB) {
    check(manifest.standaloneChainB.html?.path === 'apps/web/chain-b/index.html', 'Invalid Chain B standalone page');
    const item = manifest.standaloneChainB.html;
    check(!files.has(item.path), 'Duplicate standalone output');
    files.set(item.path, readPinned(root, item));
  }
  const assetMap = [];
  for (const item of manifest.assets) {
    const prefix = 'apps/web/public/data-packs/';
    check(item.path.startsWith(prefix), 'Unapproved asset path');
    const path = 'data-packs/' + item.path.slice(prefix.length);
    check(!files.has(path), 'Duplicate asset output');
    files.set(path, readPinned(root, item, true));
    assetMap.push({ path, sha256: item.sha256 });
  }
  for (const item of manifest.notices ?? []) {
    check(['LICENSE', 'THIRD_PARTY_NOTICES'].includes(item.path), 'Unapproved notice path');
    files.set(item.path, readPinned(root, item));
  }
  // Fixed installed data only. The shared reader checks the manifest and decoded field again.
  const orbitalRoot = 'electronic-pipeline/fixtures/baseline-728871/';
  for (const [relative, sha256] of [
    ['library.json', '6bf935d3aa5736a17918667e472ee3e35fef5da9ce94075640115f25459810dd'],
    ['data/materials-cloud-al-neutral/neutral-density.cube.gz', 'c4f4607b232ea1e03cd3124e03a733aafddbeb3f96143b5a0f42f53dc244e0a8']
  ]) {
    const path = 'orbital-source-assets/' + relative;
    check(!files.has(path), 'Duplicate orbital asset');
    files.set(path, readPinned(root, { path: orbitalRoot + relative, sha256 }, true));
  }
  // Opt-in, fixed CAFES data only. The catalogue mode includes the 100
  // retained compact viewer payloads. Raw samples and source shards are excluded.
  if (cafes) {
    const rootPath = 'electronic-pipeline/fixtures/cafes-qm9/catalogue/';
    const addCafes = (relative, sha256, bytes) => {
      const path = 'cafes-catalogue-assets/' + relative;
      check(!files.has(path), 'Duplicate CAFES asset');
      const body = readPinned(root, { path: rootPath + relative, sha256 }, true);
      if (bytes !== undefined) check(body.length === bytes, 'CAFES asset size');
      files.set(path, body);
      return body;
    };
    addCafes('catalogue.json', '26b7860c82a274ba178cccde5063534b14dde1dd4539217c4be0fad28dbedc6d');
    const reportBytes = addCafes('stage-report.json', '0b12fdd27ba24c6a47d046a487e77c351fbba393d63a8e4b15ea36fad83b3a9e');
    if (cafes === true) {
      addCafes('payloads/qm9_000001__frame-000217.json.gz', '0b3e3d495ff6ae464e18ed7cf1825661ff2aac1fbcf02346c9bc23a8cf43083c');
      addCafes('payloads/qm9_000002__frame-000226.json.gz', 'c2ecc3c016d3ad78cd651375a9b45e92fb3cd5450bb3c0c36935eb30472c77f0');
    } else {
      const report = JSON.parse(reportBytes.toString('utf8'));
      check(report.schema === 1 && report.license === 'CC BY 4.0' && report.doi === '10.5281/zenodo.23068308' &&
        report.retainedSampleCount === 100 && Array.isArray(report.payloads) && report.payloads.length === 100 &&
        report.viewerPayloadsGzipBytes === 16983490, 'CAFES catalogue scope');
      const ids = new Set(), members = []; let total = 0;
      for (const row of report.payloads) {
        check(/^qm9_\d{6}:frame-\d{6}$/.test(row.sampleId ?? '') && !ids.has(row.sampleId) &&
          row.artifact === 'payloads/' + row.sampleId.replace(':', '__') + '.json.gz' &&
          /^[a-f0-9]{64}$/.test(row.gzipSHA256 ?? '') && Number.isSafeInteger(row.gzipBytes) &&
          row.gzipBytes > 0 && row.gzipBytes <= 6 * 1024 * 1024, 'CAFES payload identity');
        ids.add(row.sampleId); total += row.gzipBytes;
        const member = readPinned(root,{path:rootPath+row.artifact,sha256:row.gzipSHA256},true);
        check(member.length === row.gzipBytes,'CAFES member size');
        members.push(member);
      }
      check(total === report.viewerPayloadsGzipBytes, 'CAFES payload total');
      // Preserve each gzip stream exactly. The pinned stage report gives
      // both member lengths and digests, with no additional index to trust.
      for (let i=0;i<50;i++) {
        const pair = Buffer.concat([members[i],members[i+50]]);
        check(pair.length <= 1024*1024,'CAFES pair size');
        files.set('cafes-catalogue-assets/payloads/pair-'+i+'.bin',pair);
      }
      const notice = readPinned(root, { path: 'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md',
        sha256: '1d2218d9c70b257955d8c33dca16aab6ac526eeb83d87c8b730e5d2d26db0eea' });
      files.set('cafes-catalogue-assets/NOTICE.md', notice);
    }
  }
  // Optional, already provisioned OCL assets. Building never acquires solver code.
  const ocl = [
    ['openchemlib.js', 1101184, '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3'],
    ['resources.json', 1351963, 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14'],
    ['openchemlib-LICENSE.txt', null, null]
  ];
  const present = ocl.filter(([name]) => existsSync(resolve(root, 'assets/solvers', name)));
  if (present.length > 0) {
    check(present.length === ocl.length && browserWorkers.some(item => item.path === oclWorker),
      'Incomplete OCL provisioning');
    // The provisioner records the selected archive members after integrity
    // verification. Require that receipt as well as the fixed module pins.
    const receiptPath = 'assets/solvers/packages.json', receiptFile = resolve(root, receiptPath);
    check(relative(root, realpathSync(receiptFile)).split(sep).join('/') === receiptPath, 'Invalid OCL receipt path');
    const receiptBytes = readFileSync(receiptFile);
    check(receiptBytes.length <= 65536, 'Oversized OCL receipt');
    const receipt = JSON.parse(receiptBytes.toString('utf8'));
    const packages = receipt.packages?.filter(p => p.name === 'openchemlib') ?? [];
    check(receipt.schema === 1 && packages.length === 1, 'Invalid OCL receipt');
    const pkg = packages[0];
    check(pkg.version === '9.26.0' && pkg.license === 'BSD-3-Clause' &&
      pkg.url === 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz' &&
      pkg.integrity === 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==',
    'OCL receipt package mismatch');
    const members = { 'openchemlib.js': 'package/dist/openchemlib.js',
      'resources.json': 'package/dist/resources.json', 'openchemlib-LICENSE.txt': 'package/LICENSE' };
    for (const [name, size, sha256] of ocl) {
      const path = 'assets/solvers/' + name, full = resolve(root, path);
      check(relative(root, realpathSync(full)).split(sep).join('/') === path, 'Invalid OCL asset path');
      const bytes = readFileSync(full);
      const records = pkg.files?.filter(f => f.publishedPath === path && f.member === members[name]) ?? [];
      check(records.length === 1 && records[0].bytes === bytes.length && records[0].sha256 === digest(bytes),
        'OCL asset does not match provisioning receipt: ' + name);
      if (sha256) check(bytes.length === size && digest(bytes) === sha256, 'OCL asset identity mismatch: ' + name);
      else check(bytes.length > 0 && bytes.length <= 16384 && /copyright/i.test(bytes.toString('utf8')) &&
        /Redistribution and use in source and binary forms/i.test(bytes.toString('utf8')), 'Invalid OCL license notice');
      check(!files.has(path), 'Duplicate OCL asset'); files.set(path, bytes);
    }
  } else {
    // The source pin was checked above. Omit the worker when its library is absent.
    files.delete(oclWorker);
  }
  // Bind the actual emitted application bytes conservatively. The generated module
  // is represented by its pack declaration, avoiding a self-referential digest.
  const packDeclaration = 'export const packAssets = ' + JSON.stringify(assetMap) + ';\n' +
    'export const cafesProvisioned = ' + JSON.stringify(cafes) + ';\n';
  const identityFiles = [...files].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([path, bytes]) => ({ path, sha256: digest(bytes), bytes: bytes.length }));
  const identityInputs = { format: 'owned-workbench-build@1', nodeVersion: process.version, cafesProvisioned: cafes,
    builderSHA256: digest(normalized(readFileSync(fileURLToPath(import.meta.url)))),
    packDeclarationSHA256: digest(Buffer.from(packDeclaration)), files: identityFiles };
  const identity = { format: identityInputs.format, sha256: digest(Buffer.from(JSON.stringify(identityInputs))) };
  files.set(generatedPath, Buffer.from(packDeclaration + 'export const workbenchBuildIdentity = Object.freeze(' +
    JSON.stringify(identity) + ');\n'));
  const outputManifest = [...files].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([path, bytes]) => ({ path, sha256: digest(bytes), bytes: bytes.length }));
  files.set('workbench-build.json', Buffer.from(JSON.stringify({ version: 1, files: outputManifest,
    identityInputs }, null, 2) + '\n'));
  if (cafes === 'catalogue') {
    const totalBytes = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    check(files.size <= 565 && totalBytes <= 64 * 1024 * 1024, 'CAFES catalogue build budget');
  }
  mkdirSync(output); // Exclusive creation prevents replacing an existing artifact.
  for (const [path, bytes] of files) {
    check(safePath(path), 'Unsafe output path');
    const destination = resolve(output, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx' });
  }
  return { output, files: files.size, manifestSHA256: digest(files.get('workbench-build.json')) };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  check(process.argv.length === 3, 'Usage: node scripts/build-owned-workbench.mjs <new-output-directory>');
  process.stdout.write(JSON.stringify(buildOwnedWorkbench(process.argv[2])) + '\n');
}
