// Hosted, inert inspection of one immutable npm tarball. Never imports or evaluates
// package contents and never writes acquired package bytes to disk.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { assertHostedEnvironment } from './acquisition.mjs';

const ROOT = process.cwd();
const DESCRIPTOR = join(ROOT, 'solver-pipeline/occ-inspection.json');
const MAX_HEADER = 512;

function fail(message) { throw new Error(message); }
function digest(buffer) { return createHash('sha512').update(buffer).digest('base64'); }
function sha256(buffer) { return createHash('sha256').update(buffer).digest('hex'); }
function text(buffer, limit = 2_000_000) {
  if (!buffer || buffer.length > limit) return null;
  return buffer.toString('utf8');
}
function field(header, start, length) {
  const end = header.indexOf(0, start);
  return header.subarray(start, end < 0 || end >= start + length ? start + length : end).toString('utf8');
}
function octal(header, start, length) {
  const raw = field(header, start, length).trim().replace(/\0.*$/, '').trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) fail('unsupported non-octal tar number');
  return Number.parseInt(raw, 8);
}
function parsePax(buffer) {
  const result = {};
  let at = 0;
  while (at < buffer.length) {
    const space = buffer.indexOf(0x20, at);
    if (space < 0) fail('malformed PAX record');
    const size = Number(buffer.toString('ascii', at, space));
    if (!Number.isSafeInteger(size) || size < 5 || at + size > buffer.length) fail('invalid PAX record size');
    const line = buffer.toString('utf8', space + 1, at + size - 1);
    const eq = line.indexOf('=');
    if (eq <= 0) fail('malformed PAX key/value');
    result[line.slice(0, eq)] = line.slice(eq + 1);
    at += size;
  }
  return result;
}
function safePath(name) {
  if (!name || name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)) fail('unsafe archive path');
  const parts = name.split('/').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..')) fail('unsafe archive path segment');
  return parts.join('/');
}
export function parseTarGz(gz, limits, label = 'fixture') {
  if (gz.length > limits.maxCompressedBytes) fail(`${label}: compressed size cap exceeded`);
  const tar = gunzipSync(gz, { maxOutputLength: limits.maxExpandedBytes });
  const files = new Map();
  const inventory = [];
  let offset = 0, expanded = 0, localPax = {}, globalPax = {}, longName = null;
  while (offset + MAX_HEADER <= tar.length) {
    const header = tar.subarray(offset, offset + MAX_HEADER);
    if (header.every(byte => byte === 0)) break;
    const storedChecksum = octal(header, 148, 8);
    let sum = 0;
    for (let i = 0; i < MAX_HEADER; i++) sum += i >= 148 && i < 156 ? 32 : header[i];
    if (sum !== storedChecksum) fail(`${label}: tar header checksum mismatch`);
    const name0 = field(header, 0, 100);
    const prefix = field(header, 345, 155);
    const baseName = prefix ? `${prefix}/${name0}` : name0;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const dataAt = offset + MAX_HEADER;
    const padded = Math.ceil(size / MAX_HEADER) * MAX_HEADER;
    if (size > limits.maxSingleFileBytes || dataAt + padded > tar.length) fail(`${label}: tar entry bounds exceeded`);
    const payload = tar.subarray(dataAt, dataAt + size);
    offset = dataAt + padded;
    expanded += size;
    if (expanded > limits.maxExpandedBytes || inventory.length > limits.maxEntries) fail(`${label}: archive cap exceeded`);
    if (type === 'x') { localPax = parsePax(payload); continue; }
    if (type === 'g') { globalPax = { ...globalPax, ...parsePax(payload) }; continue; }
    if (type === 'L') { longName = payload.toString('utf8').replace(/\0+$/, '').trimEnd(); continue; }
    const pax = { ...globalPax, ...localPax };
    localPax = {};
    const name = safePath(pax.path || longName || baseName);
    longName = null;
    if (!name || (name !== 'package' && !name.startsWith('package/'))) fail(`${label}: unexpected archive root`);
    const kind = type === '5' ? 'directory' : (type === '2' ? 'symlink' : (type === '0' || type === '\0' || type === '7' ? 'file' : 'other'));
    inventory.push({ path: name, bytes: size, kind });
    if (kind === 'symlink' || kind === 'other') continue;
    if (kind === 'file') files.set(name, Buffer.from(payload));
  }
  if (offset < 2 * MAX_HEADER) fail(`${label}: tar archive has no end markers`);
  if (inventory.length > limits.maxInventoryEntries) fail(`${label}: inventory cap exceeded`);
  return { files, inventory, expandedBytes: expanded, compressedBytes: gz.length };
}
function jsonFile(files, path) {
  const raw = text(files.get(path), 1_000_000);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
function packageTreeHash(files, inventory, prefix) {
  const records = inventory.filter(item => item.kind === 'file' && item.path.startsWith(`${prefix}/`))
    .map(item => ({ path: item.path.slice(prefix.length + 1), bytes: item.bytes, sha256: sha256(files.get(item.path)) }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { sha256: sha256(Buffer.from(JSON.stringify(records))), fileCount: records.length, files: records };
}
export function inspectNestedOccjs(archive, descriptor, parentManifest) {
  const packagePrefix = `package/node_modules/${descriptor.nestedPackageName}`;
  const packageManifestPath = `${packagePrefix}/package.json`;
  const bundledManifest = jsonFile(archive.files, packageManifestPath);
  if (bundledManifest?.name === descriptor.nestedPackageName && bundledManifest.version === descriptor.nestedPackageVersion) {
    const packageInventory = archive.inventory.filter(item => item.path === packagePrefix || item.path.startsWith(`${packagePrefix}/`));
    return {
      state: 'verified-bundled-tree', type: 'bundled-package-tree', dependencySpec: parentManifest.dependencies?.[descriptor.nestedPackageName]
        || parentManifest.optionalDependencies?.[descriptor.nestedPackageName] || parentManifest.devDependencies?.[descriptor.nestedPackageName] || null,
      expectedPath: packageManifestPath, inspectedCandidates: [], item: { path: packagePrefix }, bytes: null,
      archive: { files: archive.files, inventory: packageInventory, expandedBytes: packageInventory.reduce((sum, entry) => sum + (entry.kind === 'file' ? entry.bytes : 0), 0), compressedBytes: null },
      pkg: bundledManifest, treeHash: packageTreeHash(archive.files, packageInventory, packagePrefix)
    };
  }
  const dependencySpec = parentManifest.dependencies?.[descriptor.nestedPackageName]
    || parentManifest.optionalDependencies?.[descriptor.nestedPackageName]
    || parentManifest.devDependencies?.[descriptor.nestedPackageName]
    || null;
  let expectedPath = null;
  if (typeof dependencySpec === 'string' && dependencySpec.startsWith('file:')) {
    try { expectedPath = safePath(`package/${dependencySpec.slice(5).replace(/^\.\//u, '')}`); }
    catch { expectedPath = null; }
  }
  const vendorCandidates = archive.inventory.filter(item => item.kind === 'file' && /(^|\/)vendor\/[^/]+\.(?:tgz|tar\.gz)$/iu.test(item.path));
  const expectedEntry = expectedPath && archive.files.has(expectedPath) ? archive.inventory.find(item => item.path === expectedPath && item.kind === 'file') : null;
  const candidates = [...new Map([expectedEntry, ...vendorCandidates].filter(Boolean).map(item => [item.path, item])).values()];
  const inspected = [];
  if (candidates.length > descriptor.inspection.maxNestedArchives) {
    return { state: 'capped', dependencySpec, expectedPath, inspectedCandidates: [], error: 'nested vendor archive count exceeds cap', package: null };
  }
  let matched = null;
  for (const item of candidates) {
    try {
      const bytes = archive.files.get(item.path);
      const nestedArchive = parseTarGz(bytes, descriptor.inspection, `nested vendor archive ${item.path}`);
      const manifest = jsonFile(nestedArchive.files, 'package/package.json');
      const candidate = { path: item.path, bytes: item.bytes, name: manifest?.name || null, version: manifest?.version || null, integrity: `sha512-${digest(bytes)}` };
      inspected.push(candidate);
      if (manifest?.name === descriptor.nestedPackageName && manifest.version === descriptor.nestedPackageVersion) {
        matched = { item, bytes, archive: nestedArchive, pkg: manifest };
        break;
      }
    } catch (error) {
      inspected.push({ path: item.path, bytes: item.bytes, error: String(error?.message || error).slice(0, 300) });
    }
  }
  if (matched) {
    return { state: expectedPath && matched.item.path !== expectedPath ? 'found-at-unexpected-path' : 'verified-nested-tarball', type: 'nested-tarball', dependencySpec, expectedPath, inspectedCandidates: inspected, ...matched, treeHash: null };
  }
  const error = dependencySpec?.startsWith('file:') && !expectedEntry
    ? `declared nested dependency ${dependencySpec} is absent from the npm archive; inventory was inspected for OCC identity`
    : `pinned nested package ${descriptor.nestedPackageName}@${descriptor.nestedPackageVersion} was not found in inspected vendor archives`;
  return { state: 'missing', dependencySpec, expectedPath, inspectedCandidates: inspected, error, package: null };
}
function flattenApiTokens(readme, bundleTexts) {
  const joined = `${readme || ''}\n${bundleTexts.join('\n')}`;
  const names = ['occjsEngine.compute', 'relaxGeometry', 'relaxGeometries', 'moleculeFromSmiles', 'moleculesFromText', 'validate'];
  return names.filter(name => joined.includes(name));
}
function importGraph(files, inventory, pkg) {
  const candidates = inventory.filter(item => item.kind === 'file' && /\.(?:m?js)$/.test(item.path));
  const roots = new Set();
  const addTarget = value => {
    if (typeof value === 'string' && value.startsWith('./')) roots.add(`package/${value.slice(2)}`);
  };
  addTarget(pkg.browser); addTarget(pkg.module); addTarget(pkg.main);
  const collectExportTargets = value => {
    if (typeof value === 'string') addTarget(value);
    else if (value && typeof value === 'object') for (const item of Object.values(value)) collectExportTargets(item);
  };
  collectExportTargets(pkg.exports || {});
  const selected = candidates.filter(item => roots.has(item.path) || item.path.startsWith('package/dist/') || item.path.startsWith('package/lib/'));
  if (selected.length > 300) fail('module import graph file cap exceeded');
  const edgeSet = new Set();
  for (const item of selected) {
    const source = text(files.get(item.path), 4_000_000);
    if (!source) continue;
    const re = /(?:\bfrom\s*|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(source))) {
      let specifier = m[1];
      if (specifier.startsWith('.')) {
        const base = item.path.slice(0, item.path.lastIndexOf('/') + 1);
        const parts = (base + specifier).split('/');
        const normalized = [];
        for (const part of parts) { if (!part || part === '.') continue; if (part === '..') normalized.pop(); else normalized.push(part); }
        specifier = normalized.join('/');
      }
      edgeSet.add(`${item.path} -> ${specifier}`);
      if (edgeSet.size > 1500) fail('module import graph edge cap exceeded');
    }
  }
  return [...edgeSet].sort();
}
function licenseEvidence(files, inventory, pkg) {
  const licensePaths = inventory.filter(item => item.kind === 'file' && /(^|\/)(license|licence)(\.|$)/i.test(item.path));
  return {
    declared: pkg.license || null,
    files: licensePaths.map(item => ({
      path: item.path, bytes: item.bytes, sha256: sha256(files.get(item.path)),
      text: item.bytes <= 65536 ? text(files.get(item.path), 65536) : null
    })).slice(0, 8),
    licenseTextCapBytes: 65536
  };
}
function findWaterFixtures(files, inventory, limits) {
  const found = [];
  for (const item of inventory) {
    if (item.kind !== 'file' || !/\.json$/i.test(item.path) || item.bytes > limits.maxJsonFixtureBytes) continue;
    const raw = text(files.get(item.path), limits.maxJsonFixtureBytes);
    if (!raw || !/water|h2o/i.test(item.path + raw)) continue;
    let data;
    try { data = JSON.parse(raw); } catch { continue; }
    const matches = [];
    const scan = (node, nodePath = '$', depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 20 || matches.length >= 20) return;
      if (Array.isArray(node)) {
        node.forEach((value, index) => scan(value, `${nodePath}[${index}]`, depth + 1));
        return;
      }
      const identity = Object.entries(node).filter(([key, value]) => /^(?:name|id|key|title|molecule|system|compound)$/i.test(key) && typeof value === 'string').map(([, value]) => value).join(' ');
      if (/water|h2o/i.test(identity)) matches.push({ path: nodePath, value: node });
      for (const [key, value] of Object.entries(node)) {
        const path = `${nodePath}.${key}`;
        if (/water|h2o|h_?2_?o/i.test(key) && value && typeof value === 'object') matches.push({ path, value });
        if (value && typeof value === 'object') scan(value, path, depth + 1);
      }
    };
    scan(data);
    const uniqueMatches = [...new Map(matches.map(match => [sha256(Buffer.from(JSON.stringify(match.value))), match])).values()];
    const fileLooksWater = /water|h2o/i.test(item.path);
    for (const match of (uniqueMatches.length ? uniqueMatches : (fileLooksWater ? [{ path: '$', value: data }] : []))) {
      const serialized = JSON.stringify(match.value);
      if (Buffer.byteLength(serialized, 'utf8') > limits.maxNativeReferenceBytes) continue;
      found.push({ path: item.path, fixturePath: match.path, fileBytes: item.bytes, fileSha256: sha256(files.get(item.path)), sourceLabel: 'reference fixture data; keys and units preserved exactly as packaged', referenceObject: match.value });
      if (found.length >= limits.maxNativeReferenceCount) break;
    }
    if (found.length >= limits.maxNativeReferenceCount) break;
  }
  return found;
}
async function fetchPinned(url, maxBytes, timeoutMs = 30000) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'registry.npmjs.org' || parsed.pathname !== '/xtb-wasm/-/xtb-wasm-2.0.0.tgz') fail('descriptor URL is not the pinned npm registry endpoint');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(parsed, { redirect: 'error', signal: controller.signal, headers: { 'Accept': 'application/octet-stream', 'User-Agent': 'CrystalDeveloper-OCC-inert-inspector/1' } });
    if (!response.ok) fail(`registry response status ${response.status}`);
    const declaredLength = Number(response.headers.get('content-length') || 0);
    if (declaredLength > maxBytes) fail('HTTP content-length exceeds cap');
    if (!response.body) fail('registry response has no body');
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      total += chunk.byteLength;
      if (total > maxBytes) { controller.abort(); fail('streamed response exceeds byte cap'); }
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks, total);
  } finally {
    clearTimeout(timer);
  }
}
export function assertInspectionEnvironment(env = process.env) {
  assertHostedEnvironment(env);
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch', 'OCC inspection is manual-dispatch only');
  assert.equal(env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer', 'OCC inspection is restricted to the reviewed repository');
  assert.equal(env.GITHUB_REF, 'refs/heads/main', 'OCC inspection is restricted to the default branch');
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true', 'OCC inspection requires explicit hosted execution authorization');
}
async function main() {
  assertInspectionEnvironment();
  if (!process.env.RUNNER_TEMP) fail('hosted-runner guard: RUNNER_TEMP is required');
  const descriptor = JSON.parse(await readFile(DESCRIPTOR, 'utf8'));
  if (descriptor.package !== 'xtb-wasm' || descriptor.version !== '2.0.0' || descriptor.registry !== 'https://registry.npmjs.org/xtb-wasm/-/xtb-wasm-2.0.0.tgz') fail('fixed package pin mismatch');
  if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(descriptor.integrity)) fail('fixed SHA-512 integrity descriptor malformed');
  const compressed = await fetchPinned(descriptor.registry, descriptor.inspection.maxCompressedBytes);
  if (digest(compressed) !== descriptor.integrity.slice('sha512-'.length)) fail('xtb-wasm tarball SHA-512 mismatch');
  const archive = parseTarGz(compressed, descriptor.inspection, 'xtb-wasm');
  const manifestPath = 'package/package.json';
  const pkg = jsonFile(archive.files, manifestPath);
  if (!pkg || pkg.name !== descriptor.package || pkg.version !== descriptor.version) fail('xtb-wasm package manifest mismatch');
  const nestedResult = inspectNestedOccjs(archive, descriptor, pkg);
  const nestedPkg = nestedResult.pkg;
  const nestedFiles = nestedResult.archive?.files;
  const nestedInventory = nestedResult.archive?.inventory || [];
  const readme = archive.files.get('package/README.md');
  const readmeText = text(readme);
  const bundleFiles = [...archive.files.entries()].filter(([path]) => /\/dist\/.*\.(?:m?js)$/.test(path)).slice(0, 100);
  const bundleTexts = bundleFiles.map(([, bytes]) => text(bytes, 4_000_000) || '').filter(Boolean);
  const allTexts = [readmeText || '', ...bundleTexts];
  const stringMentions = token => allTexts.some(value => value.includes(token));
  const apiTokens = flattenApiTokens(readmeText, bundleTexts);
  const inventory = archive.inventory.map(item => ({ path: item.path, bytes: item.bytes, kind: item.kind }));
  const nestedInventoryOutput = nestedInventory.map(item => ({ path: item.path, bytes: item.bytes, kind: item.kind }));
  const evidence = {
    schema: 1,
    inspection: 'hosted-inert-static-inspection',
    generatedAt: new Date().toISOString(),
    package: {
      name: pkg.name, version: pkg.version, description: pkg.description || null,
      license: pkg.license || null, repository: pkg.repository || null,
      dependencies: pkg.dependencies || {}, optionalDependencies: pkg.optionalDependencies || {}, peerDependencies: pkg.peerDependencies || {},
      bundledDependencies: pkg.bundledDependencies || pkg.bundleDependencies || [],
      entrypoints: { main: pkg.main || null, module: pkg.module || null, browser: pkg.browser || null, exports: pkg.exports || null },
      npmTarball: { url: descriptor.registry, integrity: descriptor.integrity, compressedBytes: archive.compressedBytes, expandedFileBytes: archive.expandedBytes, sha256: sha256(compressed) },
      fileInventory: inventory
    },
    nestedOccjs: {
      state: nestedResult.state, declaredDependency: nestedResult.dependencySpec, expectedArchivePath: nestedResult.expectedPath,
      error: nestedResult.error || null, inspectedVendorArchives: nestedResult.inspectedCandidates,
      package: nestedPkg ? {
        path: nestedResult.item.path, version: nestedPkg.version, name: nestedPkg.name, license: nestedPkg.license || null,
        dependencies: nestedPkg.dependencies || {}, entrypoints: { main: nestedPkg.main || null, browser: nestedPkg.browser || null, exports: nestedPkg.exports || null },
        compressedBytes: nestedResult.archive.compressedBytes, expandedFileBytes: nestedResult.archive.expandedBytes,
        treeHash: nestedResult.treeHash,
        licenseEvidence: licenseEvidence(nestedFiles, nestedInventory, nestedPkg), fileInventory: nestedInventoryOutput
      } : null
    },
    publicApiEvidence: {
      readmePresent: Boolean(readmeText),
      methodsMentioned: apiTokens,
      documentedFieldsPresent: ['elements','coordinates','energy.total','cycles','converged'].filter(stringMentions),
      viteRequirementsPresent: ['optimizeDeps.exclude','worker','build.target'].filter(stringMentions),
      nativeComparisonMentioned: /6\.7\.1/.test(readmeText || '') && /native/i.test(readmeText || ''),
      publicApiBasis: 'documentation and static identifier scan only; package code was not imported or executed',
      importGraph: importGraph(archive.files, archive.inventory, pkg).slice(0, 1500)
    },
    nativeWaterReferenceFixtures: findWaterFixtures(archive.files, archive.inventory, descriptor.inspection),
    documentedWaterCheck: (() => {
      const m = (readmeText || '').match(/Water: total free energy\s*[−-]([0-9.]+)\s*Eh\s*against xtb['’]s\s*[−-]([0-9.]+)/i);
      return m ? { optimizedModelValueEh: -Number(m[1]), nativeXtbValueEh: -Number(m[2]), source: 'README accuracy statement; this is a documented comparison, not an independent calculation' } : null;
    })(),
    licenseEvidence: licenseEvidence(archive.files, archive.inventory, pkg),
    safety: { packageCodeExecuted: false, installHooksRun: false, npmRun: false, nativeBuildRun: false, archiveFilesWrittenToDisk: false, outputKind: 'bounded JSON only' }
  };
  evidence.state = nestedResult.state.startsWith('verified-') ? 'complete' : 'partial';
  const output = Buffer.from(JSON.stringify(evidence, null, 2) + '\n', 'utf8');
  if (output.length > descriptor.inspection.maxOutputBytes) fail('JSON output size cap exceeded');
  const destination = resolve(process.env.RUNNER_TEMP, 'occ-xtb-wasm-2.0.0-inspection.json');
  await writeFile(destination, output, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify({ result: evidence.state, output: destination, bytes: output.length, sha256: sha256(output), nestedOccjs: nestedResult.state })}\n`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => { process.stderr.write(`${error?.message || 'inspection failed'}\n`); process.exitCode = 1; });
}
