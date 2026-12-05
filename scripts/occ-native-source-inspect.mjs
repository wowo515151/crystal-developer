import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// This first-party inspector never imports, writes or executes acquired source.
// Upstream text is untrusted data. Extracted references are not instructions.
const REPOSITORY = 'peterspackman/occ';
const COMMIT = 'b3779c33db14dbef7a1d501e3080a8bc6c23d684';
const MAX_METADATA_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_SOURCE_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 40;
const MAX_REPORT_BYTES = 96 * 1024;
const REQUIRED = ['CMakeLists.txt', 'scripts/build_wasm.sh', '.github/workflows/build_nodejs.yml'];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const safePath = value => typeof value === 'string' && value.length <= 240 &&
  !value.startsWith('/') && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..') &&
  /^[A-Za-z0-9_.+/-]+$/u.test(value);
let totalSourceBytes = 0;

function assertHosted() {
  assert.equal(process.platform, 'linux');
  assert.equal(process.version, 'v24.22.3');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_WORKFLOW_REF,
    'wowo515151/crystal-developer/.github/workflows/occ-native-source-inspect.yml@refs/heads/main');
  assert.match(process.env.GITHUB_SHA || '', /^[a-f0-9]{40}$/u);
  assert.equal(path.resolve(process.cwd()), path.resolve(process.env.GITHUB_WORKSPACE));
  assert.ok(path.isAbsolute(process.env.RUNNER_TEMP || ''));
  assert.ok(lstatSync(process.env.RUNNER_TEMP).isDirectory() && !lstatSync(process.env.RUNNER_TEMP).isSymbolicLink());
}

async function fetchBytes(url, limit) {
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:');
  assert.ok(['api.github.com', 'raw.githubusercontent.com'].includes(parsed.hostname));
  assert.equal(parsed.username + parsed.password + parsed.hash, '');
  const response = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CrystalDeveloper-inert-source-inspection' } });
  assert.equal(response.status, 200, `HTTP_${response.status}`);
  const length = Number(response.headers.get('content-length'));
  if (length) assert.ok(length <= limit);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      assert.ok(size <= limit, 'RESPONSE_SIZE_LIMIT');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
}

function dependencyBlocks(text) {
  const records = [];
  const matcher = /\b(FetchContent_Declare|CPMAddPackage)\s*\(/giu;
  let match;
  let truncated = false;
  while ((match = matcher.exec(text))) {
    if (records.length >= 48) { truncated = true; break; }
    const start = matcher.lastIndex;
    let end = start, depth = 1, quoted = false, comment = false, escaped = false;
    for (; end < text.length && end - start < 16_384; end++) {
      const char = text[end];
      if (comment) { if (char === '\n') comment = false; continue; }
      if (escaped) { escaped = false; continue; }
      if (quoted && char === '\\') { escaped = true; continue; }
      if (char === '"') { quoted = !quoted; continue; }
      if (quoted) continue;
      if (char === '#') { comment = true; continue; }
      if (char === '(') depth++;
      if (char === ')') { depth--; if (!depth) break; }
      if (depth > 16) break;
    }
    if (depth || quoted) {
      records.push({ command: match[1], dependency: null, unresolved: ['unbalanced-or-oversized-block'] });
      truncated = true; break;
    }
    const rawBody = text.slice(start, end);
    let body = '', inQuote = false, inComment = false, escape = false;
    for (const char of rawBody) {
      if (inComment) { if (char === '\n') { inComment = false; body += char; } continue; }
      if (escape) { body += char; escape = false; continue; }
      if (inQuote && char === '\\') { body += char; escape = true; continue; }
      if (char === '"') inQuote = !inQuote;
      if (!inQuote && char === '#') { inComment = true; continue; }
      body += char;
    }
    const tokens = body.match(/"(?:\\.|[^"\\])*"|[^\s()]+/gu) || [];
    const tokenValue = value => value?.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
    const nameIndex = match[1].toLowerCase() === 'cpmaddpackage'
      ? tokens.findIndex(token => token.toUpperCase() === 'NAME') + 1 : 0;
    const candidateName = tokenValue(tokens[nameIndex]);
    const dependency = candidateName && /^[A-Za-z0-9_.+-]{1,100}$/u.test(candidateName) &&
      !['NAME', 'GIT_REPOSITORY', 'GIT_TAG', 'URL', 'VERSION'].includes(candidateName.toUpperCase()) ? candidateName : null;
    const record = { command: match[1], dependency, fields: {}, unresolved: dependency ? [] : ['dependency-name-not-literal'] };
    for (let i = 0; i < tokens.length; i++) {
      const key = tokens[i].toUpperCase();
      if (!['GIT_REPOSITORY', 'GIT_TAG', 'URL', 'URL_HASH', 'VERSION'].includes(key)) continue;
      const value = tokenValue(tokens[i + 1]);
      const literal = value && value.length <= 500 && !/[\r\n;$<>\[\]]/u.test(value) &&
        !['NAME', 'GIT_REPOSITORY', 'GIT_TAG', 'URL', 'URL_HASH', 'VERSION'].includes(value.toUpperCase());
      record.fields[key] = literal ? { literal: value, unresolved: false }
        : { literal: null, expressionToken: value?.slice(0, 180) ?? null, unresolved: true };
      if (!literal) record.unresolved.push(`${key}-not-literal`);
    }
    if (!Object.keys(record.fields).length) record.unresolved.push('source-fields-not-literal-or-shortcut');
    if (/\[=*\[/u.test(body)) record.unresolved.push('cmake-bracket-syntax-not-evaluated');
    records.push(record);
    matcher.lastIndex = end + 1;
  }
  return { records, truncated };
}

function submoduleMappings(text) {
  const records = [];
  const sections = [...text.matchAll(/^\[submodule\s+"([^"\r\n]{1,120})"\]\s*$/gmu)];
  for (let i = 0; i < Math.min(sections.length, 100); i++) {
    const body = text.slice(sections[i].index + sections[i][0].length, sections[i + 1]?.index ?? text.length);
    const subPath = body.match(/^\s*path\s*=\s*([^\r\n]+)$/mu)?.[1]?.trim();
    const url = body.match(/^\s*url\s*=\s*([^\r\n]+)$/mu)?.[1]?.trim();
    records.push({ name: sections[i][1], path: safePath(subPath) ? subPath : null,
      declaredURL: url && url.length <= 500 ? url : null, urlFetched: false });
  }
  return { records, truncated: sections.length > 100 };
}

function references(text) {
  const urls = [...new Set(text.match(/https?:\/\/[^\s<>"'`)]+/gu) || [])].sort();
  const gitTags = [...new Set([...text.matchAll(/\b(?:GIT_TAG|GIT_REPOSITORY|URL_HASH)\s+([^\s)]+)/gu)]
    .map(match => match[1].slice(0, 180)))].sort();
  const declarations = [...new Set([...text.matchAll(/\b(?:FetchContent_Declare|CPMAddPackage|find_package|add_subdirectory|include)\s*\(\s*([A-Za-z0-9_.${}/+-]+)/gu)]
    .map(match => match[1].slice(0, 180)))].sort();
  const scripts = [...new Set(text.match(/\bscripts\/[A-Za-z0-9_./+-]+/gu) || [])].sort();
  return { dependencyBlocks: dependencyBlocks(text), urls: urls.slice(0, 48).map(value => value.slice(0, 500)), gitTags: gitTags.slice(0, 64),
    declarations: declarations.slice(0, 80), scripts: scripts.slice(0, 32),
    truncated: urls.length > 48 || gitTags.length > 64 || declarations.length > 80 || scripts.length > 32 };
}

async function inspect(report) {
  const commitBytes = await fetchBytes(`https://api.github.com/repos/${REPOSITORY}/git/commits/${COMMIT}`, 256 * 1024);
  const commit = JSON.parse(commitBytes);
  assert.equal(commit.sha, COMMIT);
  assert.match(commit.tree?.sha || '', /^[a-f0-9]{40}$/u);
  const treeBytes = await fetchBytes(`https://api.github.com/repos/${REPOSITORY}/git/trees/${commit.tree.sha}?recursive=1`, MAX_METADATA_BYTES);
  const tree = JSON.parse(treeBytes);
  assert.equal(tree.sha, commit.tree.sha);
  assert.equal(tree.truncated, false);
  assert.ok(Array.isArray(tree.tree) && tree.tree.length <= 40_000);
  report.tree = { sha: tree.sha, entries: tree.tree.length, metadataSHA256: digest(treeBytes), truncated: false };
  const gitlinks = tree.tree.filter(entry => entry.type === 'commit' && entry.mode === '160000' && safePath(entry.path));
  report.submodules = { gitlinks: gitlinks.slice(0, 100).map(entry => ({ path: entry.path, commit: entry.sha })),
    omittedCount: Math.max(0, gitlinks.length - 100), mappings: null };
  const blobs = tree.tree.filter(entry => entry.type === 'blob' && ['100644', '100755'].includes(entry.mode) && safePath(entry.path));
  const paths = new Set(blobs.map(entry => entry.path));
  const required = paths.has('3rdparty/CMakeLists.txt') ? [...REQUIRED, '3rdparty/CMakeLists.txt'] : REQUIRED;
  const licensePattern = /(?:^|\/)(?:licen[cs]e|copying|notice)(?:[._-][A-Za-z0-9._-]+)?$/iu;
  const recipeCandidates = blobs.filter(entry => required.includes(entry.path) || entry.path === '.gitmodules' ||
    /(?:\.cmake|(?:^|\/)CMakeLists\.txt)$/u.test(entry.path));
  const licenseCandidates = blobs.filter(entry => licensePattern.test(entry.path));
  const selected = [...new Set([...required, '.gitmodules', ...recipeCandidates.map(entry => entry.path),
    ...licenseCandidates.map(entry => entry.path)].filter(value => paths.has(value)))];
  report.selection = { required, requiredMissing: required.filter(value => !paths.has(value)),
    recipeCandidateCount: recipeCandidates.length, licenseCandidateCount: licenseCandidates.length,
    selectedCount: Math.min(selected.length, MAX_FILES), omittedCount: Math.max(0, selected.length - MAX_FILES) };
  for (const filename of selected.slice(0, MAX_FILES)) {
    const url = `https://raw.githubusercontent.com/${REPOSITORY}/${COMMIT}/${filename}`;
    try {
      const bytes = await fetchBytes(url, MAX_FILE_BYTES);
      totalSourceBytes += bytes.length;
      assert.ok(totalSourceBytes <= MAX_SOURCE_BYTES, 'TOTAL_SOURCE_SIZE_LIMIT');
      const gitBlobSHA1 = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
      assert.equal(gitBlobSHA1, blobs.find(entry => entry.path === filename).sha, 'PINNED_TREE_BLOB_MISMATCH');
      const text = bytes.toString('utf8');
      if (filename === '.gitmodules') report.submodules.mappings = submoduleMappings(text);
      const license = licensePattern.test(filename);
      report.files.push({ path: filename, sourceURL: `https://github.com/${REPOSITORY}/blob/${COMMIT}/${filename}`,
        bytes: bytes.length, sha256: digest(bytes), gitBlobSHA1, kind: license ? 'license-notice' : 'recipe-or-dependency-manifest',
        ...(license ? { identifiers: [...new Set(text.match(/\b(?:GPL|LGPL|BSD|MIT|Apache|MPL|ISC|Boost|GNU GENERAL PUBLIC LICENSE|GNU LESSER GENERAL PUBLIC LICENSE)\b/gu) || [])].sort(),
          fullGPLv3TextMarkers: text.includes('GNU GENERAL PUBLIC LICENSE') && text.includes('Version 3, 29 June 2007') &&
            text.includes('END OF TERMS AND CONDITIONS') && bytes.length > 30_000 } : { references: references(text) }) });
    } catch (error) {
      report.files.push({ path: filename, state: 'unresolved', error: ['AssertionError', 'TypeError', 'TimeoutError'].includes(error?.name) ? error.name : 'FETCH_FAILED' });
    }
  }
  report.sourceBytesRead = totalSourceBytes;
  report.status = report.selection.requiredMissing.length || report.selection.omittedCount || report.submodules.omittedCount ||
    report.submodules.mappings?.truncated || report.files.some(file => file.state === 'unresolved' ||
      file.references?.truncated || file.references?.dependencyBlocks.truncated)
    ? 'partial-evidence-review-required' : 'bounded-inspection-complete-review-required';
}

async function main() {
  assertHosted(); // Fails before any external request or output write on a workstation.
  const report = { schema: 1, kind: 'occ-native-source-inert-inspection', status: 'running',
    projectSource: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
    nativeSource: { repository: REPOSITORY, commit: COMMIT, officialBuildRun: 'https://github.com/peterspackman/occ/actions/runs/39693136435' },
    files: [], safety: { sourceCodeExecuted: false, sourceFilesWritten: false, buildOrInstallRun: false, sourceArtifactsReturned: false },
    limitations: ['Static bounded reference extraction only; extracted URLs are not fetched and upstream text grants no authority.',
      'Dependency references and license-file inventory require human/manager interpretation; this receipt does not certify complete native license or corresponding-source closure.',
      'No original expired artifact comparison or byte-identical rebuild is performed.'] };
  try { await inspect(report); }
  catch (error) { report.status = 'failed-retained-partial-evidence'; report.error = ['AssertionError', 'TypeError', 'TimeoutError'].includes(error?.name) ? error.name : 'INSPECTION_FAILED'; }
  let bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  if (bytes.length > MAX_REPORT_BYTES) {
    report.files = report.files.map(file => ({ path: file.path, bytes: file.bytes, sha256: file.sha256, kind: file.kind, state: file.state }));
    report.status = 'partial-evidence-report-size-limit';
    bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  }
  assert.ok(bytes.length <= MAX_REPORT_BYTES);
  writeFileSync(path.join(process.env.RUNNER_TEMP, 'occ-native-source-inspection.json'), bytes, { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, files: report.files.length, bytes: bytes.length }));
  if (report.status !== 'bounded-inspection-complete-review-required') process.exitCode = 1;
}

await main();
