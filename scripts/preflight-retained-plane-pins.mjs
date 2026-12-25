#!/usr/bin/env node
// Read-only pin audit. Reads only committed Git objects; it never trusts worktree bytes.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const repo = process.argv[2] ?? '.';
const commit = process.argv[3] ?? '';
const expected = /^[0-9a-f]{40}$/;
if (!expected.test(commit)) throw new Error('EXPECTED_FULL_COMMIT_REQUIRED: pass one explicit lowercase 40-character commit');

function git(args, input) {
  return execFileSync('git', ['-C', repo, ...args], {
    input, encoding: input ? undefined : 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' },
  });
}
const resolved = git(['rev-parse', '--verify', `${commit}^{commit}`]).trim();
if (resolved !== commit) throw new Error(`COMMIT_IDENTITY_MISMATCH: ${resolved}`);
if (git(['cat-file', '-t', commit]).trim() !== 'commit') throw new Error('COMMIT_OBJECT_REQUIRED');
const listing = git(['ls-tree', '-r', '-z', '--full-tree', commit]);
const tree = new Map();
for (const row of listing.split('\0').filter(Boolean)) {
  const tab = row.indexOf('\t');
  const [mode, type, oid] = row.slice(0, tab).split(' ');
  const path = row.slice(tab + 1);
  if (tree.has(path)) throw new Error(`DUPLICATE_TREE_PATH: ${path}`);
  tree.set(path, { mode, type, oid });
}
function safePath(path) {
  return typeof path === 'string' && /^[A-Za-z0-9_./-]+$/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..');
}
function readBlobs(paths) {
  const unique = [...new Set(paths)];
  if (unique.length !== paths.length) throw new Error('DUPLICATE_REQUESTED_PATH');
  const entries = unique.map(path => {
    if (!safePath(path)) throw new Error(`MALFORMED_PATH: ${path}`);
    const item = tree.get(path);
    if (!item || item.type !== 'blob' || !['100644', '100755'].includes(item.mode))
      throw new Error(`MISSING_OR_NONREGULAR_TRACKED_FILE: ${path}`);
    return { path, ...item };
  });
  const out = git(['--no-lazy-fetch', 'cat-file', '--batch'], Buffer.from(entries.map(e => e.oid + '\n').join('')));
  let offset = 0;
  return entries.map(entry => {
    const end = out.indexOf(10, offset);
    if (end < 0) throw new Error(`CAT_FILE_HEADER_MISSING: ${entry.path}`);
    const header = out.subarray(offset, end).toString('ascii').split(' ');
    if (header.length !== 3 || header[0] !== entry.oid || header[1] !== 'blob' || !/^\d+$/.test(header[2]))
      throw new Error(`CAT_FILE_IDENTITY_MISMATCH: ${entry.path}`);
    const size = Number(header[2]);
    const bodyStart = end + 1, bodyEnd = bodyStart + size;
    if (bodyEnd >= out.length || out[bodyEnd] !== 10) throw new Error(`CAT_FILE_SIZE_MISMATCH: ${entry.path}`);
    const bytes = out.subarray(bodyStart, bodyEnd);
    const gitBlob = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    if (gitBlob !== entry.oid) throw new Error(`GIT_BLOB_MISMATCH: ${entry.path}`);
    offset = bodyEnd + 1;
    return { ...entry, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  });
}
function jsonBlob(path, contents) {
  try { return JSON.parse(contents.find(x => x.path === path).bytes.toString('utf8')); }
  catch (error) { throw new Error(`JSON_INVALID: ${path}: ${error.message}`); }
}
function memberPaths(manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.modules) || !manifest.modules.length)
    throw new Error('WORKBENCH_MANIFEST_SCHEMA');
  const result = [];
  for (const key of ['modules', 'assets', 'browserWorkers', 'notices']) {
    if (manifest[key] !== undefined && !Array.isArray(manifest[key])) throw new Error(`WORKBENCH_${key}_SCHEMA`);
    for (const item of manifest[key] ?? []) {
      if (!item || typeof item.path !== 'string') throw new Error(`WORKBENCH_${key}_PATH_IDENTITY`);
      result.push(item.path);
    }
  }
  for (const key of ['entry', 'html', 'style']) if (manifest[key]) result.push(manifest[key].path);
  for (const value of Object.values(manifest.standalone ?? {})) if (value && typeof value === 'object') result.push(value.path);
  if (Array.isArray(manifest.standaloneChainB)) for (const value of manifest.standaloneChainB) result.push(value.path);
  if (result.some(path => !safePath(path)) || new Set(result).size !== result.length)
    throw new Error('WORKBENCH_MEMBER_MALFORMED_OR_DUPLICATE');
  return result;
}
function memberDefinitions(manifest) {
  const result = [];
  for (const key of ['modules', 'assets', 'browserWorkers', 'notices'])
    for (const item of manifest[key] ?? []) result.push({ path: item.path, sha256: item.sha256 });
  for (const key of ['entry', 'html', 'style']) if (manifest[key]) result.push(manifest[key]);
  for (const value of Object.values(manifest.standalone ?? {}))
    if (value && typeof value === 'object') result.push(value);
  if (Array.isArray(manifest.standaloneChainB)) result.push(...manifest.standaloneChainB);
  return result;
}

const workflowPath = '.github/workflows/retained-plane-workbench.yml';
const manifestPath = 'scripts/owned-workbench-manifest.json';
const campaignPaths = [
  'solver-pipeline/hosted-campaign-cache-browser/profile.json',
  'solver-pipeline/hosted-campaign-retention-browser/profile.json',
  'solver-pipeline/hosted-owned-campaign-cache/profile.json',
];
const fixed = [manifestPath, workflowPath, 'scripts/build-owned-workbench.mjs',
  'scripts/verify-retained-plane-workbench.mjs', 'tests/retained-plane-workbench-fixture.mjs',
  'tests/retained-plane-project-free-fixture.mjs', 'apps/headless/src/retained-structure-host.ts',
  'apps/headless/src/retained-reciprocal-plane.ts',
  'electronic-pipeline/fixtures/baseline-728871/library.json',
  'electronic-pipeline/fixtures/baseline-728871/data/materials-cloud-al-neutral/neutral-density.cube.gz'];
const primary = readBlobs([manifestPath, workflowPath, ...campaignPaths]);
const manifest = jsonBlob(manifestPath, primary);
const workflowText = primary.find(x => x.path === workflowPath).bytes.toString('utf8');
const lines = workflowText.match(/paths=\(([\s\S]*?)\)\s*while IFS= read -r file;/g) ?? [];
if (lines.length !== 1) throw new Error('WORKFLOW_ALLOWLIST_SHAPE');
const fixedFromWorkflow = [...lines[0].matchAll(/'\/([A-Za-z0-9_./-]+)'/g)].map(m => m[1]);
if (new Set(fixedFromWorkflow).size !== fixedFromWorkflow.length) throw new Error('DUPLICATE_WORKFLOW_FIXED_PATH');
const member = memberPaths(manifest);
const requested = [...fixed, ...fixedFromWorkflow, ...member];
if (requested.some(path => !safePath(path))) throw new Error('MALFORMED_ALLOWLIST_PATH');
const source = readBlobs([...new Set(requested)]);
const projectFreeFixturePin = 'c8f206c566f1447e8111a90217425da7960ec03c19ed7cd179ed43f94ceb9904';
if (source.find(item => item.path === 'tests/retained-plane-project-free-fixture.mjs')?.sha256 !== projectFreeFixturePin)
  throw new Error('PROJECT_FREE_FIXTURE_PIN_MISMATCH');
const sourceByPath = new Map(source.map(x => [x.path, x]));
// The headless job also consumes the browser fixture and manifest. Validate
// the enclosing workflow pins before dispatch, including graph-only inputs.
const graphPath = 'solver-pipeline/hosted-retained-reciprocal-plane/runtime-graph.json';
const headlessWorkflow = '.github/workflows/retained-reciprocal-plane.yml';
const runnerPath = 'scripts/check-retained-reciprocal-plane.mjs';
const headless = readBlobs([graphPath, headlessWorkflow, runnerPath]);
const jobText = headless.find(item => item.path === headlessWorkflow).bytes.toString('utf8');
for (const [name, path] of [['PROFILE_SHA256', graphPath], ['RUNNER_SHA256', runnerPath]]) {
  const pins = [...jobText.matchAll(new RegExp(`^ +${name}: +([a-f0-9]{64}) *\\r?$`, 'gm'))];
  if (pins.length !== 1 || pins[0][1] !== headless.find(item => item.path === path).sha256)
    throw new Error('HOSTED_PIN_MISMATCH: ' + path);
}
const graph = jsonBlob(graphPath, headless);
if (graph.schema !== 1 || !graph.files || Array.isArray(graph.files) || typeof graph.files !== 'object')
  throw new Error('RETAINED_GRAPH_SCHEMA');
const paths = Object.keys(graph.files);
for (const required of [manifestPath, 'tests/retained-plane-project-free-fixture.mjs',
  'apps/web/owned-workbench/retained-plane-view.mjs', 'tests/retained-reciprocal-plane/cases.mjs'])
  if (!Object.hasOwn(graph.files, required)) throw new Error('RETAINED_GRAPH_MISSING: ' + required);
const graphSources = new Map(sourceByPath);
for (const item of readBlobs(paths.filter(path => !sourceByPath.has(path)))) graphSources.set(item.path, item);
for (const path of paths) {
  if (graphSources.get(path).sha256 !== graph.files[path]) throw new Error('RETAINED_GRAPH_PIN_MISMATCH: ' + path);
}
const memberMismatches = memberDefinitions(manifest).flatMap(item => {
  const actual = sourceByPath.get(item.path);
  if (!actual) throw new Error(`MISSING_MANIFEST_MEMBER: ${item.path}`);
  if (!/^[a-f0-9]{64}$/.test(item.sha256 ?? '')) throw new Error(`MANIFEST_PIN_IDENTITY: ${item.path}`);
  return actual.sha256 === item.sha256 ? [] : [{ path: item.path, declaredSHA256: item.sha256, actualSHA256: actual.sha256 }];
});
const manifestAudit = {
  path: manifestPath,
  rawSHA256: primary.find(x => x.path === manifestPath).sha256,
  rawBytes: primary.find(x => x.path === manifestPath).bytes.length,
  gitBlob: primary.find(x => x.path === manifestPath).oid,
  members: member.length,
  verifiedMembers: member.length,
  staleMemberDefinitions: memberMismatches.length,
  staleMemberExamples: memberMismatches.slice(0, 8),
};
const consumers = campaignPaths.map(path => {
  const profile = jsonBlob(path, primary);
  if (!expected.test(profile.sourceBase ?? '') || !Array.isArray(profile.files))
    throw new Error(`PROFILE_IDENTITY_OR_SCHEMA: ${path}`);
  const seen = new Set();
  const changedMembers = [];
  for (const entry of profile.files) {
    if (!entry || !safePath(entry.path) || seen.has(entry.path)) throw new Error(`PROFILE_MALFORMED_OR_DUPLICATE: ${path}`);
    seen.add(entry.path);
    if (!expected.test(entry.gitBlob ?? '') || !/^[a-f0-9]{64}$/.test(entry.sha256 ?? '') ||
      (entry.bytes !== undefined && !Number.isSafeInteger(entry.bytes)))
      throw new Error(`PROFILE_PIN_IDENTITY: ${path}:${entry.path}`);
    const actual = sourceByPath.get(entry.path);
    if (actual && (entry.gitBlob !== actual.oid || entry.sha256 !== actual.sha256 ||
      (entry.bytes !== undefined && entry.bytes !== actual.bytes.length)))
      changedMembers.push({ path: entry.path, expectedGitBlob: entry.gitBlob, actualGitBlob: actual.oid,
        expectedSHA256: entry.sha256, actualSHA256: actual.sha256, expectedBytes: entry.bytes, actualBytes: actual.bytes.length });
  }
  return { path, sourceBase: profile.sourceBase, pinnedFiles: profile.files.length,
    overlappingWorkbenchMembers: profile.files.filter(x => sourceByPath.has(x.path)).length,
    changedAgainstRequestedCommit: changedMembers.length,
    changedPathExamples: changedMembers.slice(0, 8).map(x => x.path) };
});
const state = memberMismatches.length ? 'HELD_STALE_MANIFEST_MEMBER' : 'PASS';
console.log(JSON.stringify({ schema: 1, state,
  commit, gitTreeFiles: tree.size, workflowAllowlistPaths: fixedFromWorkflow.length,
  retainedGraph: { path: graphPath, verifiedFiles: paths.length, workflow: headlessWorkflow, runner: runnerPath },
  workbenchManifest: manifestAudit, campaignConsumers: consumers,
  limitations: ['Static committed-object metadata only; does not run the workbench, solver, browser or GitHub workflow.',
    'Campaign overlap differences are reported as bounded historical drift; their independent sourceBase contract is preserved and no profile pins are rewritten.'] }, null, 2));
if (state !== 'PASS') process.exitCode = 2;
