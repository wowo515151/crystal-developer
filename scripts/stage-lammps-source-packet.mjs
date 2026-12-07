import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertDataViewerPublisherIdentity } from './solver-publisher-identity.mjs';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_SOURCE_BYTES = 180 * 1024 * 1024;
const MAX_FILE_COUNT = 20_000;
const MAX_TREE_BYTES = 16 * 1024 * 1024;
const MAX_REPORT_BYTES = 16 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_TIMED_STEPS = 40;
const WRAPPER = Object.freeze({
  name: 'lammps.js', repository: 'https://github.com/andeplane/lammps.js.git',
  commit: 'c6e5499716c87ba688d60e9b90edbc49d5fb748c', tree: '6b23ba047a56ee352efd41529e50c43b3fdf33dd',
});
const NATIVE = Object.freeze({
  name: 'LAMMPS', repository: 'https://github.com/lammps/lammps.git',
  commit: '098ffdefa525cabc82272925de02e9884f58c657', tree: 'fb46e34ff904f48a3a68191e27f00a091c376d15',
});
export const LAMMPS_SOURCE_PACKET_PINS = Object.freeze({ wrapper: WRAPPER, native: NATIVE });
const FIRST_PARTY = Object.freeze([
  'package.json',
  'package-lock.json',
  'LICENSE',
  'solver-pipeline/lammps-runtime/package.json',
  'solver-pipeline/lammps-runtime/package-lock.json',
  'solver-pipeline/lammps-runtime/site/index.html',
  'solver-pipeline/lammps-runtime/site/pilot.mjs',
  'solver-pipeline/lammps-runtime/site/position-transport.mjs',
  'dataviewer/solvers/adapters/lammps-lj-contract.mjs',
  'dataviewer/solvers/adapters/lammps-lj-adapter.mjs',
  'dataviewer/solvers/adapters/lammps-lj-worker.mjs',
  'dataviewer/solvers/adapters/lammps-dispatcher.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-contract.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-adapter.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-worker.mjs',
  'tests/lammps-harmonic-valence.test.mjs',
  'tests/fixtures/lammps-harmonic-valence-reference.json',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/registry.mjs',
  'dataviewer/solvers/app.mjs',
  'dataviewer/solvers/index.html',
  'dataviewer/solvers/catalogue.json',
  'dataviewer/solvers/README.md',
  'scripts/publish-lammps-runtime.mjs',
  'scripts/lammps-public-adapter.test.mjs',
  'scripts/stage-public-solver-runtimes.mjs',
  'scripts/copy-public-solver-runtimes.mjs',
  'scripts/build-dataviewer-site.mjs',
  'scripts/check-browser-solvers.mjs',
  'tests/solver-public-runtime-copy.test.mjs',
  'tests/solver-catalogue.test.mjs',
  '.github/workflows/dataviewer-pages.yml',
  '.github/workflows/lammps-browser-pilot.yml',
  'scripts/acquisition.mjs',
  'scripts/bootstrap-policy.mjs',
  'scripts/check-lammps-browser-pilot.mjs',
  'scripts/lammps-runtime-import-closure.mjs',
  'scripts/stage-lammps-browser-pilot.mjs',
  'scripts/solver-publisher-identity.mjs',
  'scripts/stage-lammps-source-packet.mjs',
  'scripts/lammps-source-packet-policy.test.mjs',
  '.github/workflows/lammps-source-packet-inspection.yml',
]);
assert.equal(FIRST_PARTY.length, 42, 'the selected first-party packet adds six harmonic-mode files to the existing 36');
for (const relative of [
  'dataviewer/solvers/adapters/lammps-dispatcher.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-contract.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-adapter.mjs',
  'dataviewer/solvers/adapters/lammps-harmonic-valence-worker.mjs',
  'tests/lammps-harmonic-valence.test.mjs',
  'tests/fixtures/lammps-harmonic-valence-reference.json',
]) assert.ok(FIRST_PARTY.includes(relative), `harmonic source path missing: ${relative}`);
const SOURCE_EXTENSIONS = new Set([
  '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx', '.f', '.for', '.f77', '.f90', '.f95', '.f03',
  '.inc', '.py', '.sh', '.bash', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.d.ts', '.json', '.yaml', '.yml',
  '.toml', '.cfg', '.ini', '.cmake', '.in', '.patch', '.diff', '.txt', '.md', '.xml', '.make', '.mk', '.am', '.ac',
]);
const OMITTED_DIRS = new Set(['.git', 'build', 'dist', 'node_modules', 'examples', 'example', 'tests', 'test', 'bench', 'benchmarks', 'docs', 'doc', 'tutorial', 'tutorials', 'potentials', 'models', 'data', 'datasets']);
const OMITTED_EXTENSIONS = new Set(['.bin', '.wasm', '.so', '.dll', '.dylib', '.exe', '.pdf', '.png', '.jpg', '.jpeg', '.gif', '.zip', '.gz', '.tar', '.tgz', '.dcd', '.dump', '.restart', '.lammpstrj', '.xyz', '.pdb', '.data', '.mp4', '.webm']);
const NOTICE_RE = /^(?:licen[cs]e|copying|notice|copyright|authors)(?:[._-].*)?$/iu;
const BUILD_BASENAMES = new Set(['Makefile', 'Makefile.package', 'Makefile.package.settings', 'CMakeLists.txt', 'configure', 'config.guess', 'config.sub', 'emsdk_manifest.txt']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sha1 = bytes => createHash('sha1').update(bytes).digest('hex');

export function validateGitPath(relative) {
  assert.equal(typeof relative, 'string');
  assert.ok(relative.length > 0 && relative.length <= 1024, 'source path length out of bounds');
  assert.ok(!relative.includes('\\') && !relative.startsWith('/') && !/^[A-Za-z]:/u.test(relative), 'unsafe source path');
  assert.ok(!/[\u0000-\u001f\u007f]/u.test(relative), 'control character in source path');
  const parts = relative.split('/');
  assert.ok(parts.every(part => part && part !== '.' && part !== '..'), 'source path traversal');
  return parts;
}

export function parseLsTree(output) {
  assert.ok(Buffer.isBuffer(output) && output.length <= MAX_TREE_BYTES, 'Git tree listing exceeds bound');
  const records = [];
  let offset = 0;
  while (offset < output.length) {
    const end = output.indexOf(0, offset);
    assert.ok(end >= 0, 'Git tree listing is not NUL-terminated');
    const tab = output.indexOf(9, offset);
    assert.ok(tab >= 0 && tab < end, 'Git tree record lacks path delimiter');
    const metadata = output.subarray(offset, tab).toString('ascii').trim().split(/\s+/u);
    assert.equal(metadata.length, 4, 'long Git tree metadata must include object size');
    const [mode, type, oid, rawSize] = metadata;
    const size = rawSize === '-' ? null : Number(rawSize);
    const relative = new TextDecoder('utf-8', { fatal: true }).decode(output.subarray(tab + 1, end));
    validateGitPath(relative);
    assert.match(mode, /^[0-7]{6}$/u);
    assert.ok(['blob', 'commit'].includes(type));
    assert.match(oid, /^[a-f0-9]{40}$/u);
    if (type === 'blob') assert.ok(Number.isSafeInteger(size) && size >= 0, 'blob size must be a nonnegative integer');
    else assert.equal(size, null, "submodule tree entry must have '-' size");
    records.push({ mode, type, oid, size, path: relative });
    offset = end + 1;
  }
  assert.ok(records.length <= MAX_FILE_COUNT * 2, 'Git tree entry count exceeds bound');
  return records;
}

export function parseGitHubTreePayload(payload, expectedTree) {
  assert.equal(payload?.sha, expectedTree, 'GitHub tree API returned an unexpected tree identity');
  assert.equal(payload?.truncated, false, 'GitHub tree API response is truncated');
  assert.ok(Array.isArray(payload.tree) && payload.tree.length <= MAX_FILE_COUNT * 2, 'GitHub tree entry count exceeds bound');
  const records = [];
  for (const item of payload.tree) {
    validateGitPath(item.path);
    assert.match(item.mode ?? '', /^[0-7]{6}$/u);
    assert.match(item.sha ?? '', /^[a-f0-9]{40}$/u);
    if (item.type === 'tree') {
      assert.equal(item.mode, '040000');
      continue;
    }
    assert.ok(item.type === 'blob' || item.type === 'commit', 'unsupported Git tree entry type');
    const size = item.type === 'blob' ? item.size : null;
    if (item.type === 'blob') assert.ok(Number.isSafeInteger(size) && size >= 0, 'blob size must be a nonnegative integer');
    else assert.equal(item.mode, '160000', 'commit entry must be a gitlink');
    if (item.type === 'commit') assert.equal(item.size, undefined, 'gitlink must not carry blob size');
    records.push({ mode: item.mode, type: item.type, oid: item.sha, size, path: item.path });
  }
  return records;
}

function textSourcePath(relative) {
  const parts = validateGitPath(relative);
  const basename = parts.at(-1);
  const ext = path.posix.extname(basename).toLowerCase();
  return !OMITTED_EXTENSIONS.has(ext) && (SOURCE_EXTENSIONS.has(ext) || BUILD_BASENAMES.has(basename)
    || /^README/iu.test(basename) || /^Makefile(?:\.|$)/iu.test(basename) || NOTICE_RE.test(basename));
}

export function selectWrapperPath(relative) {
  const parts = validateGitPath(relative);
  if (parts.some(part => OMITTED_DIRS.has(part.toLowerCase()))) return false;
  const basename = parts.at(-1);
  const rootConfig = parts.length === 1 && (
    NOTICE_RE.test(basename) || /^(?:README|LAMMPS-patches)(?:\..*)?$/iu.test(basename)
    || /^(?:package(?:-lock)?\.json|tsconfig(?:\.[^/]*)?\.json|vitest\.config\.[cm]?js|emsdk_manifest\.txt|\.gitignore)$/iu.test(basename)
  );
  const sourceArea = parts[0] === 'types' || parts[0] === 'scripts'
    || parts[0] === 'cpp' && (parts[1] === 'patches' || parts[1] === 'lammpsweb' || parts[1] === 'extra_src' || parts.length === 2)
    || ['client.ts', 'worker-client.ts', 'worker-host.ts', 'worker-protocol.ts', 'worker.ts'].includes(relative);
  return rootConfig || (sourceArea && textSourcePath(relative));
}

export function selectNativePath(relative) {
  const parts = validateGitPath(relative);
  if (parts.some(part => OMITTED_DIRS.has(part.toLowerCase()))) return false;
  const basename = parts.at(-1);
  const rootBuildOrNotice = parts.length === 1 && (
    NOTICE_RE.test(basename) || /^(?:README.*|CMakeLists\.txt|CMake(?:User)?Presets.*\.json|Makefile.*|Install\.sh|configure|config\.(?:guess|sub)|.*\.cmake|.*\.cmake\.in|.*\.mk|.*\.in|.*\.(?:json|ya?ml|toml|cfg|ini|sh|py))$/iu.test(basename)
  );
  const buildArea = ['src', 'lib', 'cmake'].includes(parts[0]);
  return rootBuildOrNotice || (buildArea && textSourcePath(relative));
}

export function gitBlobSha1(bytes) {
  const header = Buffer.from(`blob ${bytes.length}\0`, 'ascii');
  return sha1(Buffer.concat([header, bytes]));
}

export function parseBatchObjects(output, expected) {
  assert.ok(Buffer.isBuffer(output) && output.length <= MAX_SOURCE_BYTES + expected.length * 96, 'Git blob batch exceeds bound');
  const blobs = [];
  let offset = 0;
  for (const item of expected) {
    const headerEnd = output.indexOf(10, offset);
    assert.ok(headerEnd >= 0, 'Git blob header missing');
    const header = output.subarray(offset, headerEnd).toString('ascii').split(' ');
    assert.equal(header.length, 3);
    assert.equal(header[0], item.oid, 'Git blob order or identity mismatch');
    assert.equal(header[1], 'blob');
    const size = Number(header[2]);
    assert.ok(Number.isSafeInteger(size) && size >= 0 && size <= MAX_FILE_BYTES);
    assert.equal(size, item.size, 'Git blob size differs from pinned tree metadata');
    const start = headerEnd + 1, end = start + size;
    assert.ok(end < output.length && output[end] === 10, 'Git blob body is truncated or malformed');
    const bytes = output.subarray(start, end);
    assert.equal(gitBlobSha1(bytes), item.oid, 'Git blob SHA-1 differs from pinned tree');
    blobs.push(bytes);
    offset = end + 1;
  }
  assert.equal(offset, output.length, 'Git blob batch has unaccounted bytes');
  return blobs;
}

export function expectedArchiveEntries(inventory) {
  const entries = new Set(['source']);
  for (const item of inventory) {
    const parts = validateGitPath(item.path);
    for (let index = 1; index < parts.length; index++) entries.add(parts.slice(0, index).join('/'));
    entries.add(item.path);
  }
  return [...entries].sort((a, b) => a.localeCompare(b, 'en'));
}

export function verifyArchiveListing(entries, inventory) {
  const actual = entries.map(entry => {
    const normalized = entry.endsWith('/') ? entry.slice(0, -1) : entry;
    validateGitPath(normalized);
    assert.ok(normalized === 'source' || normalized.startsWith('source/'), 'archive contains a path outside its source root');
    return normalized;
  }).sort((a, b) => a.localeCompare(b, 'en'));
  assert.deepEqual(actual, expectedArchiveEntries(inventory), 'archive listing differs from the complete source inventory');
  return true;
}

function assertHostedIdentity(env = process.env) {
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(env.RUNNER_OS, 'Linux');
  assert.equal(env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_WORKFLOW_REF, 'wowo515151/crystal-developer/.github/workflows/lammps-source-packet-inspection.yml@refs/heads/main');
  assert.equal(env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/u);
  assert.match(env.GITHUB_RUN_ID ?? '', /^[0-9]+$/u);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[0-9]+$/u);
  assert.equal(env.EXPECTED_SOURCE_COMMIT, env.GITHUB_SHA);
  assert.match(env.RUNNER_TEMP ?? '', /^\//u);
}

function git(cwd, args, options = {}) {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', ...args], {
    cwd, encoding: options.encoding ?? 'buffer', input: options.input, timeout: options.timeout ?? 120_000,
    maxBuffer: options.maxBuffer ?? MAX_TREE_BYTES, env: {
      ...process.env, ...options.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
    },
  });
}

function safeOutputRoot() {
  const runnerTemp = realpathSync(process.env.RUNNER_TEMP);
  const output = path.resolve(runnerTemp, `lammps-source-packet-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`);
  assert.ok(output.startsWith(runnerTemp + path.sep), 'source packet output must be under RUNNER_TEMP');
  assert.ok(!existsSync(output), 'refusing to reuse source packet output directory');
  return { runnerTemp, output };
}

function isSafeSymlinkTarget(relative, targetBytes) {
  const target = targetBytes.toString('utf8');
  if (!target || target.includes('\\') || target.startsWith('/') || /[\u0000-\u001f\u007f]/u.test(target)) return false;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relative), target));
  return resolved !== '..' && !resolved.startsWith('../') && !path.posix.isAbsolute(resolved);
}

function checkSelectedArea(records, predicate, label, required) {
  const selected = records.filter(item => item.type === 'blob' && predicate(item.path));
  assert.ok(selected.length <= MAX_FILE_COUNT, `${label} source file count exceeds bound`);
  const bytes = selected.reduce((sum, item) => sum + item.size, 0);
  assert.ok(bytes <= MAX_SOURCE_BYTES, `${label} source bytes exceed bound`);
  for (const name of required) assert.ok(selected.some(item => name(item.path)), `${label} lacks required source area`);
  return selected;
}

function excludedCategory(item, predicate) {
  if (item.type === 'commit') return 'submodule-pointer-not-vendored';
  const parts = item.path.split('/');
  const omitted = parts.find(part => OMITTED_DIRS.has(part.toLowerCase()));
  if (omitted && ['potentials', 'models', 'data', 'datasets'].includes(omitted.toLowerCase())) return 'user-potential-model-or-data';
  if (omitted && ['dist', 'build', 'node_modules'].includes(omitted.toLowerCase())) return 'generated-build-output-or-vendor-copy';
  if (omitted) return 'examples-tests-or-documentation';
  if (OMITTED_EXTENSIONS.has(path.posix.extname(item.path).toLowerCase())) return 'binary-model-or-runtime-artifact';
  if (!textSourcePath(item.path)) return 'non-source-data-or-unrecognized-file-type';
  if (!predicate(item.path)) return 'outside-selected-source-area';
  return 'not-selected';
}

function selectionSummary(records, predicate) {
  const counts = { gitTreeEntries: records.length, gitBlobEntries: 0, selectedFiles: 0, selectedBytes: 0, excluded: {} };
  for (const item of records) {
    if (item.type === 'blob') counts.gitBlobEntries++;
    if (item.type === 'blob' && predicate(item.path)) {
      counts.selectedFiles++;
      counts.selectedBytes += item.size;
    } else {
      const category = excludedCategory(item, predicate);
      counts.excluded[category] = (counts.excluded[category] ?? 0) + 1;
    }
  }
  return counts;
}

function timedStep(report, name, operation) {
  assert.ok(report.stepTimings.length < MAX_TIMED_STEPS, 'source inspection step count exceeds bound');
  const started = Date.now();
  try {
    const result = operation();
    report.stepTimings.push({ name, elapsedMs: Date.now() - started, state: 'completed' });
    report.failureSubphase = null;
    return result;
  } catch (error) {
    report.stepTimings.push({ name, elapsedMs: Date.now() - started, state: 'failed' });
    report.failureSubphase = name;
    throw error;
  }
}

async function timedStepAsync(report, name, operation) {
  assert.ok(report.stepTimings.length < MAX_TIMED_STEPS, 'source inspection step count exceeds bound');
  const started = Date.now();
  try {
    const result = await operation();
    report.stepTimings.push({ name, elapsedMs: Date.now() - started, state: 'completed' });
    report.failureSubphase = null;
    return result;
  } catch (error) {
    report.stepTimings.push({ name, elapsedMs: Date.now() - started, state: 'failed' });
    report.failureSubphase = name;
    throw error;
  }
}

async function githubTreeRecords(source, { allowAnonymous = false } = {}) {
  const [owner, repository] = new URL(source.repository).pathname.replace(/\.git$/u, '').split('/').filter(Boolean);
  assert.ok(owner && repository, 'pinned source repository URL is malformed');
  const token = process.env.GITHUB_TOKEN;
  if (token != null) assert.ok(typeof token === 'string' && token.length >= 20 && token.length <= 4096, 'hosted read token is malformed');
  assert.ok(allowAnonymous || typeof token === 'string', 'hosted read token is required for bounded Git tree metadata');
  const endpoint = `https://api.github.com/repos/${owner}/${repository}/git/trees/${source.tree}?recursive=1`;
  const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(endpoint, {
    headers,
    redirect: 'error', credentials: 'omit',
    signal: AbortSignal.timeout(60_000),
  });
  assert.equal(response.status, 200, `GitHub tree metadata request failed with HTTP ${response.status}`);
  const reader = response.body?.getReader();
  assert.ok(reader, 'GitHub tree metadata response has no body');
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_TREE_BYTES) {
      await reader.cancel();
      throw new Error('GitHub tree metadata response exceeds size bound');
    }
    chunks.push(Buffer.from(value));
  }
  const payload = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
  return parseGitHubTreePayload(payload, source.tree);
}

async function fetchPinnedRepository(output, source, report, allowAnonymous = false) {
  const directory = path.join(output, 'git', source.name === 'lammps.js' ? 'wrapper' : 'native');
  timedStep(report, `${source.name}:git-init`, () => mkdirSync(directory, { recursive: true, mode: 0o700 }));
  timedStep(report, `${source.name}:remote-config`, () => {
    git(directory, ['init', '--quiet']);
    git(directory, ['remote', 'add', 'origin', source.repository]);
  });
  timedStep(report, `${source.name}:filtered-fetch`, () => git(directory, ['fetch', '--quiet', '--depth=1', '--filter=blob:none', '--no-tags', 'origin', source.commit], { encoding: 'utf8', timeout: 240_000, maxBuffer: 1024 * 1024 }));
  const commit = timedStep(report, `${source.name}:resolve-commit`, () => git(directory, ['rev-parse', 'FETCH_HEAD^{commit}'], { encoding: 'utf8' }).trim());
  const tree = timedStep(report, `${source.name}:resolve-tree`, () => git(directory, ['rev-parse', 'FETCH_HEAD^{tree}'], { encoding: 'utf8' }).trim());
  assert.equal(commit, source.commit, `${source.name} commit changed`);
  assert.equal(tree, source.tree, `${source.name} tree changed`);
  const records = await timedStepAsync(report, `${source.name}:tree-metadata-api`, () => githubTreeRecords(source, { allowAnonymous }));
  return { directory, records };
}

function selectedSourceCommit(projectRoot) {
  const commit = process.env.GITHUB_SHA;
  assert.equal(git(projectRoot, ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), commit, 'first-party source checkout differs from workflow SHA');
  return commit;
}

function writePacketFiles(packetRoot, namespace, selected, blobs, inventory) {
  assert.equal(selected.length, blobs.length);
  for (let index = 0; index < selected.length; index++) {
    const item = selected[index], bytes = blobs[index];
    assert.equal(bytes.length, item.size);
    assert.ok(bytes.length <= MAX_FILE_BYTES);
    const relative = `${namespace}/${item.path}`;
    const parts = validateGitPath(relative);
    const destination = path.resolve(packetRoot, ...parts);
    assert.ok(destination.startsWith(path.resolve(packetRoot) + path.sep), 'packet path escapes root');
    mkdirSync(path.dirname(destination), { recursive: true, mode: 0o755 });
    const entry = {
      path: relative, mode: item.mode, bytes: bytes.length, gitBlob: item.oid,
      sha256: sha256(bytes),
    };
    if (item.mode === '120000') {
      assert.ok(isSafeSymlinkTarget(relative, bytes), 'unsafe source symlink target');
      symlinkSync(bytes.toString('utf8'), destination);
      entry.kind = 'symlink'; entry.target = bytes.toString('utf8');
    } else {
      assert.ok(item.mode === '100644' || item.mode === '100755', 'unhandled executable source mode');
      if (bytes.includes(0)) throw new Error('selected source file is binary; closure assessment cannot silently omit it');
      writeFileSync(destination, bytes, { flag: 'wx', mode: item.mode === '100755' ? 0o755 : 0o644 });
      entry.kind = 'file';
    }
    inventory.push(entry);
  }
}

function batchBlobs(repoDir, selected) {
  if (!selected.length) return [];
  const requestedBytes = selected.reduce((sum, item) => sum + item.size, 0);
  assert.ok(requestedBytes <= MAX_SOURCE_BYTES, 'selected blob bytes exceed bound');
  const output = git(repoDir, ['cat-file', '--batch'], {
    input: Buffer.from(selected.map(item => item.oid).join('\n') + '\n', 'ascii'),
    timeout: 240_000, maxBuffer: MAX_SOURCE_BYTES + selected.length * 96 + 1024 * 1024,
    env: { GIT_NO_LAZY_FETCH: '1' },
  });
  return parseBatchObjects(output, selected);
}

function prefetchSelectedBlobs(repoDir, selected) {
  if (!selected.length) return;
  const bytes = selected.reduce((sum, item) => sum + item.size, 0);
  assert.ok(bytes <= MAX_SOURCE_BYTES && selected.length <= MAX_FILE_COUNT, 'selected blob prefetch exceeds source bounds');
  const sourceUrl = git(repoDir, ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  assert.ok([WRAPPER.repository, NATIVE.repository].includes(sourceUrl), 'prefetch source must be an exact reviewed repository URL');
  git(repoDir, ['-c', 'protocol.version=2', 'fetch', '--stdin', '--keep', '--no-write-fetch-head', '--no-tags', '--no-recurse-submodules', '--no-auto-maintenance', '--quiet', sourceUrl], {
    input: Buffer.from(selected.map(item => item.oid).join('\n') + '\n', 'ascii'),
    encoding: 'utf8', timeout: 240_000, maxBuffer: 4 * 1024 * 1024,
  });
}

export function parsePrefetchedBatchCheck(output, selected) {
  const lines = output.trimEnd().split('\n');
  assert.equal(lines.length, selected.length, 'prefetch verification record count mismatch');
  for (let index = 0; index < selected.length; index++) {
    const [oid, type, rawSize] = lines[index].split(' ');
    assert.equal(oid, selected[index].oid, 'prefetched object identity mismatch');
    assert.equal(type, 'blob', 'prefetched object is not a blob');
    assert.equal(Number(rawSize), selected[index].size, 'prefetched object size differs from bounded tree metadata');
  }
  return true;
}

function verifyPrefetchedBlobs(repoDir, selected) {
  if (!selected.length) return true;
  const output = git(repoDir, ['cat-file', '--batch-check'], {
    input: Buffer.from(selected.map(item => item.oid).join('\n') + '\n', 'ascii'),
    encoding: 'utf8', maxBuffer: selected.length * 128 + 1024,
    env: { GIT_NO_LAZY_FETCH: '1' },
  });
  return parsePrefetchedBatchCheck(output, selected);
}

export function treeSubmodules(records, repositoryName, selection, nativeCommit = NATIVE.commit) {
  return records.filter(item => item.type === 'commit').map(({ mode, oid, path: relative }) => {
    const selected = selection(relative);
    const mappedNative = repositoryName === WRAPPER.name && oid === nativeCommit;
    return { repository: repositoryName, path: relative, mode, commit: oid,
      scope: selected ? 'selected-source-area' : 'outside-selected-source-area',
      status: mappedNative ? 'provided-by-pinned-native-source-snapshot' : selected ? 'unresolved-selected-gitlink' : 'not-in-selected-source-area' };
  });
}

function wrapperGitlinkInSelectedArea(relative) {
  const parts = validateGitPath(relative);
  return !parts.some(part => OMITTED_DIRS.has(part.toLowerCase())) && (parts[0] === 'cpp' || selectWrapperPath(relative));
}

function nativeGitlinkInSelectedArea(relative) {
  const parts = validateGitPath(relative);
  return !parts.some(part => OMITTED_DIRS.has(part.toLowerCase())) && (['src', 'lib', 'cmake'].includes(parts[0]) || selectNativePath(relative));
}

function sourceAreas(wrapper, native) {
  return {
    wrapper: {
      npmManifest: wrapper.filter(item => item.path === 'package.json').length,
      wrapperTypeScript: wrapper.filter(item => /\.(?:ts|tsx)$/iu.test(item.path)).length,
      cppBuildRecipe: wrapper.filter(item => item.path === 'cpp/build.py').length,
      patches: wrapper.filter(item => item.path.startsWith('cpp/patches/')).length,
      customInterfaces: wrapper.filter(item => item.path.startsWith('cpp/lammpsweb/')).length,
      extraSource: wrapper.filter(item => item.path.startsWith('cpp/extra_src/')).length,
      licensesAndReadmes: wrapper.filter(item => NOTICE_RE.test(path.posix.basename(item.path)) || /^README/iu.test(path.posix.basename(item.path))).length,
    },
    native: {
      rootLicense: native.filter(item => item.path === 'LICENSE').length,
      src: native.filter(item => item.path.startsWith('src/')).length,
      lib: native.filter(item => item.path.startsWith('lib/')).length,
      cmake: native.filter(item => item.path.startsWith('cmake/')).length,
      rootBuildFiles: native.filter(item => item.path.includes('/') === false && /^(?:CMakeLists\.txt|Makefile.*|README.*|Install\.sh|.*\.cmake|.*\.in)$/iu.test(item.path)).length,
    },
  };
}

function safeFailureIdentityValue(value) {
  if (Number.isSafeInteger(value) && value >= 0 && value <= 16 * 1024 * 1024) return value;
  if (typeof value === 'string' && /^[a-f0-9]{40}$/iu.test(value)) return value.toLowerCase();
  return null;
}

export function sourcePacketFailureObservation(report, phase, error) {
  const failedStep = report.failureSubphase;
  const source = failedStep?.startsWith(`${WRAPPER.name}:`) ? WRAPPER
    : failedStep?.startsWith(`${NATIVE.name}:`) ? NATIVE : null;
  const isTreeApi = Boolean(source && failedStep.endsWith(':tree-metadata-api'));
  const isGitRemote = Boolean(source && (failedStep.endsWith(':filtered-fetch') || failedStep.endsWith(':selected-blob-prefetch')));
  const observation = {
    phase,
    failedStep: typeof failedStep === 'string' && /^[A-Za-z0-9._:-]{1,96}$/u.test(failedStep) ? failedStep : null,
    category: report.failureCode,
    errorClass: error?.name === 'AssertionError' ? 'assertion'
      : error?.code === 'ENOENT' ? 'missing-required-source-or-tool'
        : error?.code === 'ETIMEDOUT' || error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout'
          : 'stage-error',
    publicUrlClass: isTreeApi ? 'github-rest-pinned-git-tree-metadata'
      : isGitRemote ? 'pinned-public-git-remote'
        : 'not-classified',
  };
  if (source) {
    observation.pinnedSource = { name: source.name, repository: source.repository, commit: source.commit, tree: source.tree };
  }
  if (isTreeApi) {
    const [owner, repository] = new URL(source.repository).pathname.replace(/\.git$/u, '').split('/').filter(Boolean);
    observation.publicEndpoint = `https://api.github.com/repos/${owner}/${repository}/git/trees/${source.tree}?recursive=1`;
    observation.expectedHttpStatus = 200;
    const observedStatus = safeFailureIdentityValue(error?.actual);
    if (Number.isInteger(observedStatus) && observedStatus >= 100 && observedStatus <= 599) observation.observedHttpStatus = observedStatus;
    if (typeof error?.expected === 'string' && /^[a-f0-9]{40}$/iu.test(error.expected)
      && typeof error?.actual === 'string' && /^[a-f0-9]{40}$/iu.test(error.actual)) {
      observation.treeIdentity = { expectedSha1: error.expected.toLowerCase(), observedSha1: error.actual.toLowerCase() };
    }
  } else if (isGitRemote) {
    observation.publicEndpoint = source.repository;
  }
  return observation;
}

function tarArchive(packetRoot, archivePath) {
  execFileSync('tar', [
    '--format=posix', '--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner',
    '-czf', archivePath, '-C', packetRoot, 'source',
  ], { timeout: 240_000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const stat = lstatSync(archivePath);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= MAX_ARCHIVE_BYTES, 'source archive size out of bounds');
  const listed = execFileSync('tar', ['-tzf', archivePath], { encoding: 'utf8', timeout: 240_000, maxBuffer: 8 * 1024 * 1024 });
  const paths = listed.trimEnd().split('\n').filter(Boolean);
  assert.ok(paths.length <= MAX_FILE_COUNT * 2, 'archive entry count exceeds bound');
  return { bytes: stat.size, sha256: sha256(readFileSync(archivePath)), entryCount: paths.length, paths };
}

function reportBytes(report) {
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= MAX_REPORT_BYTES, 'source inventory report exceeds bound');
  return bytes;
}

export function buildLammpsSourcePacketPlan({ wrapperRecords, nativeRecords }) {
  const wrapper = checkSelectedArea(wrapperRecords, selectWrapperPath, 'wrapper', [
    p => p === 'LICENSE', p => p === 'package.json', p => p === 'cpp/build.py',
    p => p.startsWith('cpp/patches/'), p => p.startsWith('cpp/lammpsweb/'), p => p.startsWith('cpp/extra_src/'),
  ]);
  const native = checkSelectedArea(nativeRecords, selectNativePath, 'native LAMMPS', [
    p => p === 'LICENSE', p => p.startsWith('src/'), p => p.startsWith('lib/'), p => p.startsWith('cmake/'),
  ]);
  const total = wrapper.concat(native).reduce((sum, item) => sum + item.size, 0);
  assert.ok(total <= MAX_SOURCE_BYTES, 'combined source snapshot exceeds bound');
  return { wrapper, native, bytes: total };
}

export async function createLammpsSourcePacket({ outputRoot, retainPayload = false, context = 'inspection' } = {}) {
  assert.ok(context === 'inspection' || context === 'pages', 'source-packet context must be explicitly allowlisted');
  if (context === 'inspection') assertHostedIdentity();
  else assertDataViewerPublisherIdentity();
  const projectRoot = process.cwd();
  const runnerTemp = realpathSync(process.env.RUNNER_TEMP);
  const output = path.resolve(outputRoot ?? safeOutputRoot().output);
  assert.ok(output.startsWith(runnerTemp + path.sep), 'source packet must stay under RUNNER_TEMP');
  if (context === 'inspection') assert.equal(retainPayload, false, 'inspection context never retains the archive');
  if (context === 'pages') assert.equal(retainPayload, true, 'Pages context must retain the source archive');
  assert.ok(!existsSync(output), 'refusing to reuse source packet output directory');
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const packetRoot = path.join(output, 'packet');
  const archivePath = path.join(output, 'lammps-corresponding-source.tar.gz');
  const reportPath = path.join(output, 'lammps-source-packet-manifest.json');
  let phase = 'hosted-identity';
  let report = {
    schema: 'crystaldeveloper.lammps-corresponding-source-packet.v1', state: 'running', context,
    sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
    runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    package: { name: 'lammps.js', version: '1.6.2', integrity: 'sha512-8VkygwFxcR73Qu0V2C+B32k6H4UwTwrT8ql+nRyy38QqsW6eKFF16V762cN6YvIUcppb9oRCDTLwynSB6B8WxA==' },
    upstream: { wrapper: WRAPPER, native: NATIVE },
    selectedBuild: { variant: 'serial', lammpsPackage: 'MOLECULE', mpi: 'MPI stubs', unselectedVariants: ['Atomify', 'KOKKOS'] },
    bounds: { maxFileBytes: MAX_FILE_BYTES, maxSourceBytes: MAX_SOURCE_BYTES, maxFiles: MAX_FILE_COUNT, maxArchiveBytes: MAX_ARCHIVE_BYTES, maxReportBytes: MAX_REPORT_BYTES },
    inventory: [], sourceAreas: null, submodules: [], stepTimings: [], failureSubphase: null,
    excluded: { potentialsModelsAndUserData: true, binaryOutputs: true, examplesTestsAndDocumentation: true, unselectedRuntimeVariants: true },
    selectionSummary: null,
    sourceCompleteness: { state: 'not-yet-assessed', note: 'This source-only job does not execute upstream build scripts, compile, or attest a byte-identical rebuild. It records exact selected snapshot coverage and classifies gitlinks by selected build scope and exact pinned source mapping.' },
    archive: null, retainedPayload: false, failurePhase: null, failureCode: null, failureObservation: null,
  };
  let clonesRoot;
  try {
    phase = 'project-identity';
    const projectCommit = selectedSourceCommit(projectRoot);
    const projectTree = git(projectRoot, ['rev-parse', `${projectCommit}^{tree}`], { encoding: 'utf8' }).trim();
    phase = 'pinned-source-fetch';
    clonesRoot = path.join(output, 'git');
    const wrapperRepo = await fetchPinnedRepository(output, WRAPPER, report, context === 'pages');
    const nativeRepo = await fetchPinnedRepository(output, NATIVE, report, context === 'pages');
    const wrapperSubmodules = treeSubmodules(wrapperRepo.records, WRAPPER.name, wrapperGitlinkInSelectedArea);
    const nativeSubmodules = treeSubmodules(nativeRepo.records, NATIVE.name, nativeGitlinkInSelectedArea);
    report.submodules = [...wrapperSubmodules, ...nativeSubmodules];
    phase = 'source-selection';
    const selected = buildLammpsSourcePacketPlan({ wrapperRecords: wrapperRepo.records, nativeRecords: nativeRepo.records });
    report.selectionSummary = {
      wrapper: selectionSummary(wrapperRepo.records, selectWrapperPath),
      native: selectionSummary(nativeRepo.records, selectNativePath),
    };
    const firstPartyRecords = FIRST_PARTY.map(relative => {
      const parts = validateGitPath(relative);
    const metadata = git(projectRoot, ['ls-tree', '-l', '-z', projectCommit, '--', relative]);
      const parsed = parseLsTree(metadata);
      assert.equal(parsed.length, 1, `first-party path missing from pinned project commit: ${relative}`);
      const entry = parsed[0];
      assert.equal(entry.type, 'blob');
      const bytes = readFileSync(path.resolve(projectRoot, ...parts));
      assert.equal(gitBlobSha1(bytes), entry.oid, `first-party working file differs from source commit: ${relative}`);
      assert.ok(bytes.length > 0 && bytes.length <= MAX_FILE_BYTES && !bytes.includes(0));
      return { ...entry, size: bytes.length, relative, bytes };
    });
    const combinedBytes = selected.bytes + firstPartyRecords.reduce((sum, item) => sum + item.size, 0);
    assert.ok(combinedBytes <= MAX_SOURCE_BYTES, 'combined packet including project glue exceeds bound');
    assert.ok(selected.wrapper.length + selected.native.length + firstPartyRecords.length <= MAX_FILE_COUNT);
    phase = 'source-copy';
    mkdirSync(path.join(packetRoot, 'source'), { recursive: true, mode: 0o755 });
    timedStep(report, 'lammps.js:selected-blob-prefetch', () => prefetchSelectedBlobs(wrapperRepo.directory, selected.wrapper));
    timedStep(report, 'lammps.js:selected-blob-presence-check', () => verifyPrefetchedBlobs(wrapperRepo.directory, selected.wrapper));
    timedStep(report, 'LAMMPS:selected-blob-prefetch', () => prefetchSelectedBlobs(nativeRepo.directory, selected.native));
    timedStep(report, 'LAMMPS:selected-blob-presence-check', () => verifyPrefetchedBlobs(nativeRepo.directory, selected.native));
    const wrapperBlobs = timedStep(report, 'lammps.js:selected-blob-batch', () => batchBlobs(wrapperRepo.directory, selected.wrapper));
    const nativeBlobs = timedStep(report, 'LAMMPS:selected-blob-batch', () => batchBlobs(nativeRepo.directory, selected.native));
    writePacketFiles(packetRoot, 'source/upstream/lammps.js', selected.wrapper, wrapperBlobs, report.inventory);
    writePacketFiles(packetRoot, 'source/upstream/lammps', selected.native, nativeBlobs, report.inventory);
    for (const item of firstPartyRecords) {
      const bytes = item.bytes;
      const relative = `source/project/${item.relative}`;
      const target = path.resolve(packetRoot, ...validateGitPath(relative));
      assert.ok(target.startsWith(path.resolve(packetRoot) + path.sep));
      mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
      writeFileSync(target, bytes, { flag: 'wx', mode: item.mode === '100755' ? 0o755 : 0o644 });
      report.inventory.push({ path: relative, mode: item.mode, bytes: bytes.length, gitBlob: item.oid, sha256: sha256(bytes), kind: 'first-party-project-source', projectCommit });
    }
    report.inventory.sort((a, b) => a.path.localeCompare(b.path, 'en'));
    const areas = sourceAreas(selected.wrapper, selected.native);
    report.sourceAreas = { ...areas, wrapperTreeEntries: wrapperRepo.records.length, nativeTreeEntries: nativeRepo.records.length, firstPartySources: firstPartyRecords.length };
    report.sourceCompleteness = {
      state: report.submodules.some(item => item.status === 'unresolved-selected-gitlink') ? 'unresolved-selected-submodule-pointers' : 'selected-source-snapshot-not-build-attested',
      note: 'Pinned wrapper and native commits/tree IDs, all selected source blobs, serial build recipe/config, patches, custom interfaces, extra source, native src/lib/cmake, root notices, and project integration files are recorded. Gitlinks mapped exactly to the separately included native commit are marked provided; gitlinks outside selected source scope are listed but not treated as unresolved. No upstream build ran, so this does not attest every compiler input or a byte-identical rebuild.',
      gitlinkCounts: {
        providedByPinnedNativeSnapshot: report.submodules.filter(item => item.status === 'provided-by-pinned-native-source-snapshot').length,
        unresolvedSelected: report.submodules.filter(item => item.status === 'unresolved-selected-gitlink').length,
        outsideSelectedScope: report.submodules.filter(item => item.status === 'not-in-selected-source-area').length,
      },
      reviewerReleaseCheck: 'Compare the captured cpp/build.py and selected serial configuration with the inventory. Any selected gitlink not mapped to the separately included native commit must be resolved at its exact commit before public release.',
    };
    phase = 'archive-and-inventory';
    const tar = tarArchive(packetRoot, archivePath);
    verifyArchiveListing(tar.paths, report.inventory);
    report.archive = { fileName: 'lammps-corresponding-source.tar.gz', bytes: tar.bytes, sha256: tar.sha256, entryCount: tar.entryCount, inventoryFileCount: report.inventory.length };
    report.archiveContentRoot = 'source/';
    report.integrity = {
      wrapperCommitVerified: true, wrapperTreeVerified: true, nativeCommitVerified: true, nativeTreeVerified: true,
      everyFileGitBlobSha1Verified: true, everyFileSha256Recorded: true, archiveListingPathChecked: true,
      archiveInventoryCount: report.inventory.length, tarListingCount: tar.entryCount,
    };
    report.retainedPayload = Boolean(retainPayload);
    report.state = context === 'pages' ? 'staged-pages-source-packet' : 'staged-private-source-packet';
    if (!retainPayload) report.archive.disposition = 'created and hashed on hosted runner; archive and source trees are removed before the inspection report is retained';
    else report.archive.disposition = 'retained under caller-provided unique RUNNER_TEMP source packet directory for the guarded Pages publisher';
    phase = 'write-report';
    writeFileSync(reportPath, reportBytes(report), { flag: 'wx', mode: 0o600 });
    return { reportPath, archivePath: retainPayload ? archivePath : null, report };
  } catch (error) {
    report.state = 'failed';
    report.failurePhase = phase;
    report.failureCode = error?.code === 'ENOENT' ? 'REQUIRED_SOURCE_OR_TOOL_MISSING'
      : error?.code === 'ETIMEDOUT' || error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'HOSTED_STEP_TIMEOUT'
        : error?.name === 'AssertionError' ? 'SOURCE_IDENTITY_OR_BOUND_CHECK_FAILED' : 'SOURCE_PACKET_STAGE_FAILED';
    report.failureObservation = sourcePacketFailureObservation(report, phase, error);
    const failure = Buffer.from(JSON.stringify(report, null, 2) + '\n');
    if (failure.length <= MAX_REPORT_BYTES && !existsSync(reportPath)) writeFileSync(reportPath, failure, { flag: 'wx', mode: 0o600 });
    return { reportPath, archivePath: null, report };
  } finally {
    for (const target of [clonesRoot, packetRoot, retainPayload ? null : archivePath]) {
      if (!target || !existsSync(target)) continue;
      const resolved = path.resolve(target);
      assert.ok(resolved.startsWith(output + path.sep), 'cleanup target escaped owned source packet directory');
      rmSync(resolved, { recursive: true, force: true });
    }
  }
}

export function validateReportBudget(report) {
  return reportBytes(report).length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  assert.equal(process.argv[2], '--inspect', 'only the hosted manual inspection entry point is enabled');
  assertHostedIdentity();
  const { output } = safeOutputRoot();
  const result = await createLammpsSourcePacket({ outputRoot: output, retainPayload: false });
  process.stdout.write(JSON.stringify({ reportPath: result.reportPath, state: result.report.state, archive: result.report.archive, sourceCompleteness: result.report.sourceCompleteness }) + '\n');
  if (result.report.state !== 'staged-private-source-packet') process.exitCode = 1;
}
