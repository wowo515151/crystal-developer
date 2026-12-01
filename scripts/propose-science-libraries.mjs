import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { validateDirectMetadata } from './dependency-proposal.mjs';

const packages = [
  'mathjs',
  'ml-random-forest',
  'ml-regression-multivariate-linear',
  'onnxruntime-web',
  'integrate-adaptive-simpson',
  'minimize-golden-section-1d'
];
const endpoint = name => `https://registry.npmjs.org/${name}/latest`;
const outputDirectory = 'science-library-metadata-evidence';
const outputPath = `${outputDirectory}/report.json`;
const maxResponseBytes = 2 * 1024 * 1024;
const maxReportBytes = 64 * 1024;
const installHookNames = ['preinstall', 'install', 'postinstall', 'prepare'];
const hash = value => createHash('sha256').update(value).digest('hex');

function sourceIdentity() {
  return {
    sourceRepository: process.env.GITHUB_REPOSITORY ?? null,
    sourceCommit: process.env.GITHUB_SHA ?? null,
    sourceRef: process.env.GITHUB_REF ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null
  };
}

function sourceHashes() {
  const files = [
    'scripts/propose-science-libraries.mjs',
    '.github/workflows/science-library-metadata.yml'
  ];
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(file))]));
}
function dependencyHashes() {
  const files = ['scripts/bootstrap-policy.mjs', 'scripts/acquisition.mjs', 'scripts/dependency-proposal.mjs'];
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(file))]));
}

function writeReport(report) {
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  if (bytes.length > maxReportBytes) throw new Error('REPORT_LIMIT');
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(outputPath, bytes);
}

async function readBounded(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('EMPTY_BODY');
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxResponseBytes) {
      await reader.cancel();
      throw new Error('BODY_TOO_LARGE');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, size);
}

function boundedJson(value, depth = 0, budget = { nodes: 0, textBytes: 0 }) {
  budget.nodes++;
  if (budget.nodes > 4096 || depth > 16) throw new Error('METADATA_LIMIT');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('INVALID_METADATA_VALUE');
    return value;
  }
  if (typeof value === 'string') {
    budget.textBytes += Buffer.byteLength(value, 'utf8');
    if (value.length > 8192 || budget.textBytes > 32768) throw new Error('METADATA_LIMIT');
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 256) throw new Error('METADATA_LIMIT');
    return value.map(item => boundedJson(item, depth + 1, budget));
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length > 256) throw new Error('METADATA_LIMIT');
    const result = Object.create(null);
    for (const [key, item] of entries) {
      if (key.length > 256) throw new Error('METADATA_LIMIT');
      result[key] = boundedJson(item, depth + 1, budget);
    }
    return result;
  }
  throw new Error('INVALID_METADATA_VALUE');
}

function boundedPathExports(value, depth = 0, nodes = { count: 0 }) {
  nodes.count++;
  if (nodes.count > 4096 || depth > 16) throw new Error('METADATA_LIMIT');
  if (value === null) return null;
  if (typeof value === 'string') {
    if (value.length > 2048 || !value.startsWith('./') || /[\u0000-\u001f]/.test(value)) throw new Error('INVALID_PATH_METADATA');
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 256) throw new Error('METADATA_LIMIT');
    return value.map(item => boundedPathExports(item, depth + 1, nodes));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length > 256) throw new Error('METADATA_LIMIT');
    const result = Object.create(null);
    for (const [key, item] of entries) {
      if (key.length > 256 || /[\u0000-\u001f]/.test(key)) throw new Error('INVALID_PATH_METADATA');
      result[key] = boundedPathExports(item, depth + 1, nodes);
    }
    return result;
  }
  throw new Error('INVALID_PATH_METADATA');
}

function projectMetadata(name, metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.name !== name ||
      typeof metadata.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(metadata.version) || metadata.version.length > 64) {
    throw new Error('INVALID_METADATA_SHAPE');
  }
  const dist = metadata.dist && typeof metadata.dist === 'object' && !Array.isArray(metadata.dist) ? metadata.dist : {};
  const requiredDistFields = ['tarball', 'integrity'];
  const missingFields = requiredDistFields.filter(field => !Object.hasOwn(dist, field)).map(field => `dist.${field}`);
  if (missingFields.length) {
    const error = new Error('MISSING_REQUIRED_METADATA');
    error.missingFields = missingFields;
    throw error;
  }
  const invalidFields = [];
  if (typeof dist.tarball !== 'string' || dist.tarball.length > 2048) invalidFields.push('dist.tarball');
  if (typeof dist.integrity !== 'string' || dist.integrity.length > 128) invalidFields.push('dist.integrity');
  for (const field of ['unpackedSize', 'fileCount']) {
    if (Object.hasOwn(dist, field) && (!Number.isSafeInteger(dist[field]) || dist[field] < 0)) invalidFields.push(`dist.${field}`);
  }
  if (invalidFields.length) {
    const error = new Error('INVALID_DIST_METADATA');
    error.invalidFields = invalidFields;
    throw error;
  }
  const validated = validateDirectMetadata(name, metadata);
  const dependencies = {};
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta']) {
    const value = metadata[field];
    if (value === undefined) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 256) {
      throw new Error('INVALID_DEPENDENCY_METADATA');
    }
    dependencies[field] = boundedJson(value);
  }
  const browserFields = {};
  for (const field of ['browser', 'module', 'main', 'exports', 'type']) {
    if (metadata[field] !== undefined) {
      browserFields[field] = field === 'exports' ? boundedPathExports(metadata[field]) : boundedJson(metadata[field]);
    }
  }
  return {
    package: name,
    state: 'metadata-observed',
    version: metadata.version,
    license: metadata.license === undefined ? null : boundedJson(metadata.license),
    dist: {
      tarball: dist.tarball,
      integrity: validated.integrity,
      unpackedSize: Object.hasOwn(dist, 'unpackedSize') ? dist.unpackedSize : null,
      fileCount: Object.hasOwn(dist, 'fileCount') ? dist.fileCount : null
    },
    dependencies,
    browserFields,
    installScriptPresent: Boolean(metadata.scripts && typeof metadata.scripts === 'object' &&
      installHookNames.some(hook => Object.hasOwn(metadata.scripts, hook))),
    deprecated: Object.hasOwn(metadata, 'deprecated') && metadata.deprecated !== false &&
      metadata.deprecated !== '' && metadata.deprecated !== null
  };
}

export async function observe(name, fetchImpl = fetch) {
  try {
    assert.ok(packages.includes(name), 'package is outside the fixed allowlist');
    const response = await fetchImpl(endpoint(name), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/json' }
    });
    if (response.status >= 300 && response.status < 400) return { package: name, state: 'review-required', errorCode: 'REDIRECT_REFUSED' };
    if (!response.ok) return { package: name, state: 'review-required', errorCode: 'HTTP_STATUS' };
    const bytes = await readBounded(response);
    let metadata;
    try { metadata = JSON.parse(bytes.toString('utf8')); }
    catch { return { package: name, state: 'review-required', errorCode: 'INVALID_JSON' }; }
    return projectMetadata(name, metadata);
  } catch (error) {
    const code = ['BODY_TOO_LARGE', 'EMPTY_BODY', 'INVALID_METADATA_SHAPE', 'INVALID_DEPENDENCY_METADATA',
      'METADATA_LIMIT', 'INVALID_METADATA_VALUE', 'INVALID_PATH_METADATA', 'INVALID_DIST_METADATA'].includes(error?.message)
      || error?.message === 'MISSING_REQUIRED_METADATA'
      ? error.message
      : error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TIMEOUT' : 'REQUEST_FAILED';
    const fields = Array.isArray(error?.missingFields) ? { missingFields: error.missingFields } :
      Array.isArray(error?.invalidFields) ? { invalidFields: error.invalidFields } : {};
    return { package: name, state: 'review-required', errorCode: code, ...fields };
  }
}

export async function main() {
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  assert.equal(process.version, 'v24.22.3', 'the pinned hosted Node version is required');
  assert.ok(!existsSync('node_modules'), 'metadata-only proposal must not use a local dependency tree');
  const report = {
    schema: 1,
    kind: 'browser-science-library-registry-metadata-proposal',
    state: 'metadata-observed',
    ...sourceIdentity(),
    policy: {
      registry: 'https://registry.npmjs.org',
      endpoints: packages.map(endpoint),
      requestMethod: 'GET',
      redirectPolicy: 'error',
      timeoutMs: 15000,
      maxResponseBytes,
      install: false,
      tarballFetch: false,
      thirdPartyExecution: false,
      approval: 'review-required; not installed or approved'
    },
    sourceHashes: sourceHashes(),
    dependencyHashes: dependencyHashes(),
    packages: []
  };
  for (const name of packages) report.packages.push(await observe(name));
  if (report.packages.some(item => item.state !== 'metadata-observed')) report.state = 'review-required';
  try { writeReport(report); }
  catch {
    report.state = 'review-required';
    report.packages = report.packages.map(item => item.state === 'metadata-observed'
      ? { package: item.package, state: 'metadata-observed', version: item.version }
      : item);
    report.errors = ['REPORT_LIMIT'];
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
  }
  if (report.state !== 'metadata-observed') process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    const report = {
      schema: 1, kind: 'browser-science-library-registry-metadata-proposal', state: 'review-required',
      ...sourceIdentity(), sourceHashes: sourceHashes(), dependencyHashes: dependencyHashes(),
      packages: packages.map(name => ({ package: name, state: 'review-required', errorCode: 'REPORT_FAILED' }))
    };
    mkdirSync(outputDirectory, { recursive: true });
    writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
    process.exitCode = 1;
  });
}
