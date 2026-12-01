import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, closeSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const packageName = 'median-quickselect';
const packageVersion = '1.0.1';
const packageTarball = 'https://registry.npmjs.org/median-quickselect/-/median-quickselect-1.0.1.tgz';
const packageIntegrity = 'sha512-/QL9ptNuLsdA68qO+2o10TKCyu621zwwTFdLvtu8rzRNKsn8zvuGoq/vDxECPyELFG8wu+BpyoMR9BnsJqfVZQ==';
const expectedLockSHA256 = 'ff8eb0730d3707ebeaafa9e56e44377bf1af40146ea2db40bc0e32128ab5d7eb';
const outputDirectory = 'model-library-probe';
const outputFile = path.join(outputDirectory, 'median-quickselect-notice-inventory.json');
const noticeName = /^(?:license|licence|copying|notice|copyright)(?:[._ -][a-z0-9._-]+)?$/i;
const noticeTerms = /copyright|licen[cs]e|permission|spdx|\bisc\b|\bmit\b|apache|\bbsd\b|\bgpl\b|devillard|attribution/i;
const readmeTerms = /\b(?:license|licence|copyright|permission|spdx|isc|mit|apache|bsd|gpl|devillard|port|ported|adapted|author|attribution|based on)\b/i;
const decoder = new TextDecoder('utf-8', { fatal: true });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceFiles = [
  'scripts/collect-median-quickselect-notice.mjs', '.github/workflows/model-library-probe.yml',
  'library-pipeline/probe-model-libraries.mjs', 'library-pipeline/model-library-candidates.json'
];
const dependencyFiles = [
  'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'scripts/workflow-readiness.mjs',
  'package.json', 'package-lock.json'
];

function identity() {
  return {
    sourceRepository: process.env.GITHUB_REPOSITORY ?? null,
    sourceCommit: process.env.GITHUB_SHA ?? null,
    sourceRef: process.env.GITHUB_REF ?? null,
    workflowRunId: process.env.GITHUB_RUN_ID ?? null,
    workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null
  };
}
function hashes(files) {
  return Object.fromEntries(files.map(file => [file, sha256(readFileSync(file))]));
}
function save(report) {
  mkdirSync(outputDirectory, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  assert.ok(bytes.length <= 160 * 1024, 'REPORT_LIMIT');
  writeFileSync(outputFile, bytes);
}
function ordinaryFile(file, maxBytes = Infinity) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'UNSAFE_PACKAGE_FILE');
  return stat.size <= maxBytes ? { stat, bytes: readFileSync(file) } : { stat, bytes: null };
}
function safeRelative(root, file) {
  const relative = path.relative(root, file);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'UNSAFE_PACKAGE_PATH');
  return relative.split(path.sep).join('/');
}
function decodeText(bytes) {
  if (bytes.includes(0)) return null;
  try { return decoder.decode(bytes); } catch { return null; }
}
function readPrefix(file, count) {
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(count);
  let read;
  try { read = readSync(fd, buffer, 0, count, 0); }
  finally { closeSync(fd); }
  return buffer.subarray(0, read);
}
function noticeInventory(packageRoot) {
  const notices = [];
  const scan = { filesVisited: 0, entriesVisited: 0, directoriesVisited: 0, skippedSymlinks: 0, complete: true, limitReached: false };
  let aggregateTextBytes = 0;
  function visit(directory, depth) {
    if (depth > 5 || scan.directoriesVisited >= 128 || scan.limitReached) { scan.complete = false; scan.limitReached ||= depth > 5 || scan.directoriesVisited >= 128; return; }
    scan.directoriesVisited++;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (scan.entriesVisited >= 512 || scan.limitReached) { scan.complete = false; scan.limitReached = true; return; }
      scan.entriesVisited++;
      if (entry.isSymbolicLink()) { scan.skippedSymlinks++; scan.complete = false; continue; }
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { visit(file, depth + 1); continue; }
      if (!entry.isFile()) continue;
      scan.filesVisited++;
      if (!noticeName.test(entry.name)) continue;
      const { stat, bytes } = ordinaryFile(file, 48 * 1024);
      const item = { path: safeRelative(packageRoot, file), bytes: stat.size, sha256: bytes ? sha256(bytes) : null, text: null, textState: null };
      if (!bytes) item.textState = 'over-per-file-limit';
      else {
        const text = decodeText(bytes);
        if (text === null) item.textState = 'not-utf8-plain-text';
        else if (text.length === 0) item.textState = 'empty-text';
        else if (aggregateTextBytes + bytes.length > 96 * 1024) item.textState = 'over-aggregate-text-limit';
        else { item.text = text; item.textState = 'included'; aggregateTextBytes += bytes.length; }
      }
      notices.push(item);
    }
  }
  visit(packageRoot, 0);
  return { scan, standaloneNoticeFilesFound: notices.length, noticeTextFound: notices.some(item => item.textState === 'included'), files: notices };
}
function readLeadingCommentNotice(bytes) {
  const text = decodeText(bytes);
  if (text === null) return { state: 'header-not-utf8' };
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim() || (i === 0 && lines[i].startsWith('#!'))) { i++; continue; }
    if (/^\s*\/\//.test(lines[i])) {
      const block = [];
      while (i < lines.length && /^\s*\/\//.test(lines[i])) block.push(lines[i++].replace(/^\s*\/\//, '').replace(/^\s?/, ''));
      blocks.push(block.join('\n'));
      continue;
    }
    if (/^\s*\/\*/.test(lines[i])) {
      const block = [];
      let closed = false;
      while (i < lines.length) {
        const line = lines[i++];
        const start = line.indexOf('/*');
        let body = start >= 0 ? line.slice(start + (line.slice(start, start + 3) === '/**' ? 3 : 2)) : line;
        const end = body.indexOf('*/');
        if (end >= 0) { body = body.slice(0, end); closed = true; }
        block.push(body.replace(/^\s*\* ?/, ''));
        if (closed) break;
      }
      if (!closed) return { state: 'leading-comment-truncated' };
      blocks.push(block.join('\n'));
      continue;
    }
    break;
  }
  const candidates = blocks.filter(block => noticeTerms.test(block));
  if (candidates.length === 0) return { state: 'no-license-like-leading-comment', candidateCount: 0 };
  const candidateText = candidates.join('\n\n');
  const candidateBytes = Buffer.byteLength(candidateText, 'utf8');
  if (candidateBytes > 12 * 1024) return { state: 'candidate-over-limit', candidateCount: candidates.length, candidateBytes };
  return { state: 'found', candidateCount: candidates.length, text: candidateText, textBytes: candidateBytes, textSHA256: sha256(Buffer.from(candidateText, 'utf8')) };
}
function readmeRelevantText(text) {
  const proseLines = [];
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (marker) {
      const current = marker[1];
      if (fence === null) fence = { character: current[0], length: current.length };
      else if (current[0] === fence.character && current.length >= fence.length) fence = null;
      continue;
    }
    if (fence === null) proseLines.push(line);
  }
  const excerpts = proseLines.join('\n').split(/\n\s*\n/).map(part => part.trim()).filter(part => {
    if (!part || part.includes('`') || !readmeTerms.test(part)) return false;
    const lines = part.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const codeLike = lines.some(line => /^\s*(?:import\b|export\b|(?:const|let|var|function|class|return)\b|require\s*\(|module\.exports\b|.+\s=>\s.+|[\w$.[\]]+\s*=(?!=))/.test(line));
    return !codeLike;
  });
  return excerpts.join('\n\n');
}
function sourceHeaderCandidates(packageRoot) {
  const files = [];
  const scan = { sourceFilesScanned: 0, entriesVisited: 0, directoriesVisited: 0, headerBytesScanned: 0, skippedSymlinks: 0, complete: true, limitReached: false };
  function visit(directory, depth) {
    if (depth > 5 || scan.directoriesVisited >= 128 || scan.sourceFilesScanned >= 96 || scan.limitReached) {
      scan.complete = false; scan.limitReached ||= depth > 5 || scan.directoriesVisited >= 128 || scan.sourceFilesScanned >= 96; return;
    }
    scan.directoriesVisited++;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (scan.entriesVisited >= 512 || scan.limitReached) { scan.complete = false; scan.limitReached = true; return; }
      scan.entriesVisited++;
      if (entry.isSymbolicLink()) { scan.skippedSymlinks++; scan.complete = false; continue; }
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { visit(file, depth + 1); continue; }
      if (!entry.isFile() || !/\.(?:cjs|mjs|js|cts|mts|ts|jsx|tsx)$/i.test(entry.name)) continue;
      if (scan.sourceFilesScanned >= 96) { scan.complete = false; scan.limitReached = true; return; }
      scan.sourceFilesScanned++;
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) { scan.complete = false; continue; }
      const count = Math.min(stat.size, 16 * 1024);
      if (scan.headerBytesScanned + count > 384 * 1024) { scan.complete = false; continue; }
      const bytes = readPrefix(file, count);
      scan.headerBytesScanned += count;
      const candidate = readLeadingCommentNotice(bytes.subarray(0, Math.min(bytes.length, count)));
      if (candidate.state === 'leading-comment-truncated') scan.complete = false;
      if (candidate.state === 'found' || candidate.state === 'candidate-over-limit' || candidate.state === 'leading-comment-truncated') {
        files.push({ path: safeRelative(packageRoot, file), fileBytes: stat.size, ...candidate });
      }
    }
  }
  visit(packageRoot, 0);
  return { scan, candidates: files };
}
function readPackageEvidence(dependencyDirectory, inventory) {
  const packageRecords = inventory.packages.filter(item => item.name === packageName);
  assert.equal(packageRecords.length, 1, 'PACKAGE_LOCK_ENTRY_MISMATCH');
  const locked = packageRecords[0];
  assert.equal(locked.version, packageVersion, 'PACKAGE_VERSION_MISMATCH');
  assert.equal(locked.integrity, packageIntegrity, 'PACKAGE_INTEGRITY_MISMATCH');
  const realDependencyDirectory = realpathSync(dependencyDirectory);
  const dependencyStat = lstatSync(dependencyDirectory);
  assert.ok(dependencyStat.isDirectory() && !dependencyStat.isSymbolicLink(), 'UNSAFE_PACKAGE_PATH');
  const root = path.join(realDependencyDirectory, packageName);
  const realPackageRoot = realpathSync(root);
  assert.ok(realPackageRoot.startsWith(realDependencyDirectory + path.sep), 'UNSAFE_PACKAGE_PATH');
  const rootStat = lstatSync(root);
  assert.ok(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'UNSAFE_PACKAGE_PATH');

  const packageJsonFile = path.join(root, 'package.json');
  const packageJson = ordinaryFile(packageJsonFile, 64 * 1024);
  assert.ok(packageJson.bytes, 'PACKAGE_METADATA_LIMIT');
  const metadata = JSON.parse(decoder.decode(packageJson.bytes));
  assert.equal(metadata.name, packageName, 'PACKAGE_NAME_MISMATCH');
  assert.equal(metadata.version, packageVersion, 'PACKAGE_VERSION_MISMATCH');

  const readmeEntry = readdirSync(root, { withFileTypes: true }).find(entry => entry.isFile() && /^readme(?:\.md|\.txt)?$/i.test(entry.name));
  let readme = { state: 'not-found' };
  if (readmeEntry) {
    const file = path.join(root, readmeEntry.name);
    const { stat, bytes } = ordinaryFile(file, 64 * 1024);
    if (!bytes) readme = { state: 'over-limit', path: readmeEntry.name, bytes: stat.size };
    else {
      const text = decodeText(bytes);
      let candidateText = null;
      if (text !== null) {
        candidateText = readmeRelevantText(text);
      }
      const candidateBytes = candidateText === null ? null : Buffer.byteLength(candidateText, 'utf8');
      readme = { state: text === null ? 'not-utf8-plain-text' : (candidateBytes > 8 * 1024 ? 'excerpt-over-limit' : 'inspected'),
        path: readmeEntry.name, bytes: stat.size, sha256: sha256(bytes),
        relevantText: candidateBytes !== null && candidateBytes > 0 && candidateBytes <= 8 * 1024 ? candidateText : null,
        relevantTextBytes: candidateBytes,
        relevantTextSHA256: candidateBytes !== null && candidateBytes > 0 && candidateBytes <= 8 * 1024 ? sha256(Buffer.from(candidateText, 'utf8')) : null };
    }
  }

  let sourceMain = { state: 'main-not-declared' };
  if (typeof metadata.main === 'string' && metadata.main.length <= 512) {
    const normalized = metadata.main.replaceAll('\\', '/').replace(/^\.\//, '');
    assert.ok(normalized && !normalized.startsWith('/') && !normalized.split('/').includes('..'), 'UNSAFE_PACKAGE_PATH');
    const sourceFile = path.resolve(root, normalized);
    safeRelative(root, sourceFile);
    assert.ok(realpathSync(sourceFile).startsWith(realPackageRoot + path.sep), 'UNSAFE_PACKAGE_PATH');
    const stat = lstatSync(sourceFile);
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1, 'UNSAFE_PACKAGE_FILE');
    assert.ok(stat.size <= 1024 * 1024, 'SOURCE_HEADER_FILE_LIMIT');
    const bytes = readPrefix(sourceFile, Math.min(stat.size, 16 * 1024));
    sourceMain = { path: normalized, fileBytes: stat.size, inspectedHeaderBytes: bytes.length, ...readLeadingCommentNotice(bytes) };
  }
  const notices = noticeInventory(root);
  const headers = sourceHeaderCandidates(root);
  const registry = inventory.registryPackages.find(item => item.name === packageName && item.version === packageVersion);
  assert.ok(registry, 'REGISTRY_PACKAGE_ENTRY_MISSING');
  assert.equal(registry.integrity, packageIntegrity, 'PACKAGE_INTEGRITY_MISMATCH');
  assert.equal(registry.tarball, packageTarball, 'PACKAGE_TARBALL_MISMATCH');
  assert.equal(registry.license, 'ISC', 'PACKAGE_REGISTRY_LICENSE_MISMATCH');
  assert.deepEqual(registry.installHooks, [], 'PACKAGE_INSTALL_HOOKS_MISMATCH');
  assert.equal(registry.deprecated, false, 'PACKAGE_DEPRECATED_MISMATCH');
  return {
    lockEntry: { name: locked.name, version: locked.version, integrity: locked.integrity, location: locked.location },
    registryMetadata: { license: registry.license, tarball: registry.tarball, installHooks: registry.installHooks, deprecated: registry.deprecated },
    packageJson: {
      path: 'package.json', bytes: packageJson.stat.size, sha256: sha256(packageJson.bytes),
      name: metadata.name, version: metadata.version, license: metadata.license ?? null,
      gitHead: metadata.gitHead ?? null, repository: metadata.repository ?? null, author: metadata.author ?? null
    },
    readme,
    standaloneNotices: notices,
    sourceHeaderCandidates: { ...headers, declaredMain: sourceMain },
    distributionReview: 'pending-owner-review'
  };
}
export { readPackageEvidence, readLeadingCommentNotice, readmeRelevantText };

async function main() {
  let stage = 'hosted-bootstrap-guards';
  const report = {
    schema: 1, kind: 'median-quickselect-installed-notice-inventory', state: 'running', draftStatus: 'pending-owner-review',
    ...identity(), sourceHashes: {}, dependencyHashes: {}, progressStage: stage,
    scope: 'Exact adopted-lock median-quickselect 1.0.1 installed-package notice and leading-comment inventory; no license reconstruction, distribution approval, or scientific/model claim.',
    limitations: [
      'Registry license metadata is reported separately and is not reconstructed as notice text or treated as permission.',
      'A missing or unreadable notice candidate does not establish absence of permission; distribution review remains pending.',
      'README excerpts and source leading comments are bounded candidates only; no executable source body is retained.'
    ]
  };
  try {
    assertHostedEnvironment();
    assertNoRootExtensions(process.cwd());
    assert.equal(process.version, 'v24.22.3', 'NODE_VERSION_REQUIRED');
    assert.ok(process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP), 'RUNNER_TEMP_REQUIRED');
    report.sourceHashes = hashes(sourceFiles);
    report.dependencyHashes = hashes(dependencyFiles);
    const { withReviewedModelLibraries } = await import('../library-pipeline/probe-model-libraries.mjs');
    assert.equal(typeof withReviewedModelLibraries, 'function', 'INSTALL_HELPER_UNAVAILABLE');
    stage = report.progressStage = 'adopted-lock-and-install-gate';
    await withReviewedModelLibraries(async context => {
      assert.equal(context.lockSHA256, expectedLockSHA256, 'LOCK_SHA256_MISMATCH');
      assert.ok(path.resolve(context.temporaryDirectory).startsWith(path.resolve(process.env.RUNNER_TEMP) + path.sep), 'RUNNER_TEMP_REQUIRED');
      assert.ok(path.resolve(context.dependencyDirectory).startsWith(path.resolve(context.temporaryDirectory) + path.sep), 'UNSAFE_PACKAGE_PATH');
      stage = report.progressStage = 'installed-package-notice-inspection';
      report.reviewedLockSHA256 = context.lockSHA256;
      report.closurePackageCount = context.inventory.packages.length;
      report.packageEvidence = readPackageEvidence(context.dependencyDirectory, context.inventory);
      const standalone = report.packageEvidence.standaloneNotices;
      const headerFound = report.packageEvidence.sourceHeaderCandidates.candidates.some(item => ['found', 'candidate-over-limit'].includes(item.state)) ||
        ['found', 'candidate-over-limit'].includes(report.packageEvidence.sourceHeaderCandidates.declaredMain.state);
      report.noticeSummary = {
        standaloneNoticeFilesFound: standalone.standaloneNoticeFilesFound,
        standaloneNoticeTextFound: standalone.noticeTextFound,
        sourceHeaderNoticeCandidatesFound: headerFound,
        sourceHeaderTextIncluded: report.packageEvidence.sourceHeaderCandidates.candidates.some(item => item.state === 'found') ||
          report.packageEvidence.sourceHeaderCandidates.declaredMain.state === 'found',
        readmeRelevantTextIncluded: typeof report.packageEvidence.readme.relevantText === 'string' && report.packageEvidence.readme.relevantText.length > 0,
        scanComplete: standalone.scan.complete && report.packageEvidence.sourceHeaderCandidates.scan.complete &&
          ['inspected', 'not-found'].includes(report.packageEvidence.readme.state),
        noNoticeTextFound: standalone.scan.complete && report.packageEvidence.sourceHeaderCandidates.scan.complete &&
          ['inspected', 'not-found'].includes(report.packageEvidence.readme.state) && !standalone.noticeTextFound &&
          !headerFound && !(report.packageEvidence.readme.relevantTextBytes > 0)
      };
      if (!report.noticeSummary.scanComplete) report.state = 'inventory-incomplete-pending-review';
      else if (standalone.noticeTextFound || headerFound || report.noticeSummary.readmeRelevantTextIncluded) report.state = 'notice-candidate-text-found-pending-review';
      else if (standalone.standaloneNoticeFilesFound) report.state = 'notice-candidates-found-text-unavailable-pending-review';
      else report.state = 'no_notice_text_found-pending-review';
      report.progressStage = 'complete';
      save(report);
    });
  } catch (error) {
    report.failureStage = stage;
    report.progressStage = 'failed';
    report.state = 'review-required';
    const allowed = new Set(['NODE_VERSION_REQUIRED', 'RUNNER_TEMP_REQUIRED', 'PACKAGE_LOCK_ENTRY_MISMATCH', 'PACKAGE_VERSION_MISMATCH',
      'PACKAGE_INTEGRITY_MISMATCH', 'PACKAGE_METADATA_LIMIT', 'PACKAGE_NAME_MISMATCH', 'UNSAFE_PACKAGE_PATH', 'UNSAFE_PACKAGE_FILE',
      'SOURCE_HEADER_FILE_LIMIT', 'REGISTRY_PACKAGE_ENTRY_MISSING', 'PACKAGE_TARBALL_MISMATCH', 'PACKAGE_REGISTRY_LICENSE_MISMATCH',
      'PACKAGE_INSTALL_HOOKS_MISMATCH', 'PACKAGE_DEPRECATED_MISMATCH', 'LOCK_SHA256_MISMATCH', 'REPORT_LIMIT', 'INSTALL_HELPER_UNAVAILABLE']);
    report.failureCode = allowed.has(error?.message) ? error.message : 'INVENTORY_FAILED';
    save(report);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => { process.exitCode = 1; });
}
