#!/usr/bin/env node
// Read-only audit of the retained reciprocal-plane workflow's pinned Git objects.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const repo = process.argv[2] ?? '.';
const commit = process.argv[3] ?? '';
if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('EXPECTED_FULL_COMMIT_REQUIRED');
function git(args, input) {
  return execFileSync('git', ['-C', repo, ...args], { input,
    encoding: input ? undefined : 'utf8', maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' } });
}
const resolved = git(['rev-parse', '--verify', `${commit}^{commit}`]).trim();
if (resolved !== commit || git(['cat-file', '-t', commit]).trim() !== 'commit') throw new Error('COMMIT_OBJECT_IDENTITY');
const tree = new Map();
for (const row of git(['ls-tree', '-r', '-z', '--full-tree', commit]).split('\0').filter(Boolean)) {
  const tab = row.indexOf('\t'); const [mode, type, oid] = row.slice(0, tab).split(' '); const path = row.slice(tab + 1);
  if (tree.has(path)) throw new Error(`DUPLICATE_TREE_PATH:${path}`);
  tree.set(path, { mode, type, oid });
}
const safe = p => typeof p === 'string' && /^[A-Za-z0-9_./-]+$/.test(p) &&
  p.split('/').every(part => part && part !== '.' && part !== '..');
const sha256 = b => createHash('sha256').update(b).digest('hex');
function assertUniqueJSONKeys(source, label) {
  let i = 0;
  const ws = () => { while (/\s/.test(source[i] ?? '')) i++; };
  const string = () => {
    const start = i++;
    while (i < source.length) {
      if (source[i] === '\\') { i += 2; continue; }
      if (source[i++] === '"') return JSON.parse(source.slice(start, i));
    }
    throw new Error(`JSON_STRING_TRUNCATED:${label}`);
  };
  const value = () => {
    ws();
    if (source[i] === '"') { string(); return; }
    if (source[i] === '{') {
      i++; ws(); const keys = new Set();
      if (source[i] === '}') { i++; return; }
      while (true) {
        ws(); if (source[i] !== '"') throw new Error(`JSON_OBJECT_KEY:${label}`);
        const key = string(); if (keys.has(key)) throw new Error(`JSON_DUPLICATE_KEY:${label}:${key}`); keys.add(key);
        ws(); if (source[i++] !== ':') throw new Error(`JSON_OBJECT_COLON:${label}`);
        value(); ws(); const sep = source[i++]; if (sep === '}') return; if (sep !== ',') throw new Error(`JSON_OBJECT_SEPARATOR:${label}`);
      }
    }
    if (source[i] === '[') {
      i++; ws(); if (source[i] === ']') { i++; return; }
      while (true) { value(); ws(); const sep = source[i++]; if (sep === ']') return; if (sep !== ',') throw new Error(`JSON_ARRAY_SEPARATOR:${label}`); }
    }
    const rest = source.slice(i), match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(rest);
    if (!match) throw new Error(`JSON_VALUE:${label}`); i += match[0].length;
  };
  value(); ws(); if (i !== source.length) throw new Error(`JSON_TRAILING_DATA:${label}`);
}
function read(paths) {
  if (new Set(paths).size !== paths.length) throw new Error('DUPLICATE_REQUESTED_PATH');
  const entries = paths.map(path => {
    if (!safe(path)) throw new Error(`UNSAFE_PATH:${path}`);
    const e = tree.get(path);
    if (!e || e.type !== 'blob' || !['100644', '100755'].includes(e.mode)) throw new Error(`MISSING_OR_NONREGULAR:${path}`);
    return { path, ...e };
  });
  const out = git(['--no-lazy-fetch', 'cat-file', '--batch'], Buffer.from(entries.map(e => `${e.oid}\n`).join('')));
  let pos = 0;
  return entries.map(e => {
    const nl = out.indexOf(10, pos); if (nl < 0) throw new Error(`TRUNCATED_HEADER:${e.path}`);
    const h = out.subarray(pos, nl).toString('ascii').split(' ');
    if (h.length !== 3 || h[0] !== e.oid || h[1] !== 'blob' || !/^\d+$/.test(h[2])) throw new Error(`OBJECT_HEADER:${e.path}`);
    const n = Number(h[2]), start = nl + 1, end = start + n;
    if (!Number.isSafeInteger(n) || end >= out.length || out[end] !== 10) throw new Error(`TRUNCATED_OBJECT:${e.path}`);
    const bytes = out.subarray(start, end);
    if (createHash('sha1').update(`blob ${n}\0`).update(bytes).digest('hex') !== e.oid) throw new Error(`BLOB_IDENTITY:${e.path}`);
    pos = end + 1; return { ...e, bytes, digest: sha256(bytes) };
  });
}
const workflow = '.github/workflows/retained-reciprocal-plane.yml';
const profilePath = 'solver-pipeline/hosted-retained-reciprocal-plane/runtime-graph.json';
const runner = 'scripts/check-retained-reciprocal-plane.mjs';
const required = [
  'tests/retained-reciprocal-plane/cases.mjs',
  'packages/sdk/src/retained-cell-correspondence-agent.mjs',
  'packages/sdk/src/retained-cell-correspondence-native.mjs',
  'packages/sdk/src/retained-reciprocal-plane-agent.mjs',
  'packages/sdk/src/retained-reciprocal-plane-native.mjs',
  'packages/sdk/src/retained-geometry-native.mjs',
  'packages/sdk/src/retained-structure-native.mjs',
  'apps/headless/src/retained-cell-correspondence.ts',
  'apps/headless/src/retained-geometry-projection.ts',
  'apps/headless/src/retained-reciprocal-plane.ts',
  'apps/headless/src/retained-structure-host.ts',
  'packages/data/src/retained-cell-correspondence.ts',
  'apps/headless/src/retained-electronic-eligibility.ts',
  'packages/data/src/retained-electronic-eligibility.ts',
  'packages/sdk/src/retained-electronic-eligibility-agent.mjs',
  'packages/sdk/src/retained-electronic-eligibility-native.mjs',
  'apps/headless/src/retained-electronic-chooser.ts',
  'packages/sdk/src/retained-electronic-chooser-agent.mjs',
  'packages/sdk/src/retained-electronic-chooser-native.mjs',
  'packages/data/src/retained-electronic-chooser.ts',
  'tests/retained-state-density.test.mjs',
];
const primary = read([workflow, profilePath, runner]);
const text = primary[0].bytes.toString('utf8');
const pinLines = key => [...text.matchAll(new RegExp(`^\\s*${key}\\s*:\\s*(\\S+)\\s*$`, 'gm'))];
const profilePinLines = pinLines('PROFILE_SHA256'), runnerPinLines = pinLines('RUNNER_SHA256');
if (profilePinLines.length !== 1 || runnerPinLines.length !== 1 ||
  !/^[a-f0-9]{64}$/.test(profilePinLines[0]?.[1] ?? '') || !/^[a-f0-9]{64}$/.test(runnerPinLines[0]?.[1] ?? '') ||
  profilePinLines[0][1] !== primary[1].digest || runnerPinLines[0][1] !== primary[2].digest)
  throw new Error('WORKFLOW_PROFILE_OR_RUNNER_PIN_MISMATCH');
const graphText = primary[1].bytes.toString('utf8');
const consumer = primary[2].bytes.toString('utf8');
const registration = consumer.indexOf('await fn(); cases.push(name);');
const comparison = consumer.indexOf('assert.deepEqual(cases, profile.cases)');
if (registration < 0 || comparison <= registration)
  throw new Error('RUNNER_ORDERED_CASE_ASSERTION_MISSING');
assertUniqueJSONKeys(graphText, profilePath);
const graph = JSON.parse(graphText);
if (graph.schema !== 1 || !graph.files || typeof graph.files !== 'object' || Array.isArray(graph.files) ||
  !graph.edges || typeof graph.edges !== 'object' || !Array.isArray(graph.roots) || !Array.isArray(graph.cases))
  throw new Error('RUNTIME_GRAPH_SCHEMA');
const names = Object.keys(graph.files);
if (names.length !== new Set(names).size || names.some(p => !safe(p))) throw new Error('RUNTIME_GRAPH_PATHS');
for (const [path, pin] of Object.entries(graph.files)) if (!/^[a-f0-9]{64}$/.test(pin)) throw new Error(`INVALID_PIN:${path}`);
if (graph.roots.length !== 1 || graph.roots[0] !== required[0]) throw new Error('RUNTIME_GRAPH_ROOT_INVENTORY');
for (const path of required) if (!Object.hasOwn(graph.files, path)) throw new Error(`REQUIRED_CONSUMER_MISSING:${path}`);
const edgeSet = new Set(Object.entries(graph.edges).flatMap(([from, tos]) => {
  if (!Array.isArray(tos)) throw new Error(`EDGE_SCHEMA:${from}`);
  return tos.map(to => `${from}\0${to}`);
}));
const expectedEdges = [
  ...required.slice(1, 7).map(to => [required[0], to]),
  [required[0], required[20]],
  [required[20], 'apps/web/owned-workbench/electron-motion-inspector.mjs'],
  ['tests/retained-reciprocal-plane/cases.mjs', 'packages/contracts/src/json.ts'],
  ['packages/sdk/src/retained-cell-correspondence-native.mjs', required[7]],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', required[9]],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', 'packages/chains/src/sha256.ts'],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', 'packages/sdk/src/retained-structure-native.mjs'],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', 'packages/sdk/src/retained-geometry-native.mjs'],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', 'packages/contracts/src/json.ts'],
  ['packages/sdk/src/retained-reciprocal-plane-native.mjs', 'packages/imports/src/json.ts'],
  ['packages/sdk/src/retained-geometry-native.mjs', required[8]],
  ['packages/sdk/src/retained-structure-native.mjs', required[10]],
  ['apps/headless/src/retained-cell-correspondence.ts', required[11]],
  ['tests/retained-reciprocal-plane/cases.mjs', required[14]],
  ['tests/retained-reciprocal-plane/cases.mjs', required[15]],
  [required[12], 'packages/contracts/src/json.ts'],
  [required[12], 'packages/data/src/pack.ts'],
  [required[12], required[13]],
  [required[13], 'packages/contracts/src/json.ts'],
  [required[13], required[11]],
  [required[13], 'packages/data/src/retained-electronic-candidates.ts'],
  [required[14], 'packages/contracts/src/json.ts'],
  [required[14], required[15]],
  [required[15], required[12]],
  ['tests/retained-reciprocal-plane/cases.mjs', required[16]],
  ['tests/retained-reciprocal-plane/cases.mjs', required[17]],
  [required[17], 'packages/contracts/src/json.ts'],
  [required[17], required[18]],
  [required[18], required[16]],
  [required[16], required[19]],
  [required[19], 'packages/contracts/src/json.ts'],
  [required[19], 'packages/data/src/retained-electronic-candidates.ts'],
  ['apps/web/owned-workbench/retained-plane-view.mjs', required[19]],
  [required[16], 'apps/headless/src/retained-structure-host.ts'],
];
for (const [from, to] of expectedEdges) if (!edgeSet.has(`${from}\0${to}`)) throw new Error(`CONSUMER_EDGE_MISSING:${from}:${to}`);
const files = read(names);
const caseSource = files.find(f => f.path === required[0]).bytes.toString('utf8');
const caseNames = [...caseSource.matchAll(/^\s*await step\('([^'\\\r\n]+)', async \(\) => \{/gm)].map(m => m[1]);
// The reviewed suite has one step parameter and a fixed list of awaited calls.
// Reject additional references instead of guessing how aliases or loops emit cases.
const stepTokens = [...caseSource.matchAll(/\bstep\b/g)].length;
const contractErrors = [];
if (!caseSource.includes('export async function runRetainedReciprocalPlaneCases(step)') ||
    stepTokens !== caseNames.length + 1)
  contractErrors.push('CASE_PRODUCER_SHAPE_UNREVIEWED');
if (!caseNames.length || caseNames.some(name => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) ||
  new Set(caseNames).size !== caseNames.length ||
  JSON.stringify(caseNames) !== JSON.stringify(graph.cases)) {
  const firstDiff = caseNames.findIndex((name, i) => name !== graph.cases[i]);
  const index = firstDiff < 0 ? caseNames.length : firstDiff;
  contractErrors.push(`CASE_INVENTORY_SHAPE_OR_ORDER_MISMATCH:index=${index},emitted=${caseNames.length},declared=${graph.cases.length}`);
}
// This workflow consumes a stricter subset of the workbench's file inventory.
const allowedSource = /^(packages|tests|apps|scripts|dataviewer|recipe-pipeline|literature-pipeline|reference-pipeline)\/[A-Za-z0-9_./-]+\.(ts|mjs|json)$/;
const sourceRules = text.split('\n').map(line => line.trim()).filter(line => line.includes('"$file" =~'));
if (sourceRules.length !== 1 ||
    sourceRules[0] !== '[[ ( "$file" =~ ' + allowedSource.source.replaceAll('\\/', '/') + ' ) && "$file" != *..* ]]' ||
    !text.includes("jq -r '.files | keys[]'"))
  throw new Error('WORKFLOW_PATH_RULE_UNREVIEWED');
const excluded = names.filter(path => !allowedSource.test(path) || path.includes('..'));
if (excluded.length) contractErrors.push('WORKFLOW_REJECTED_PATH:' + excluded[0].slice(0, 240) + ':count=' + excluded.length);
if (contractErrors.length) throw new Error(contractErrors.join(' / '));
const mismatches = files.filter(f => f.digest !== graph.files[f.path]).map(f => ({ path: f.path,
  expected: graph.files[f.path], actual: f.digest, gitBlob: f.oid,
  lineEndingOnly: sha256(Buffer.from(f.bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'))) === graph.files[f.path] ||
    (f.bytes.includes(Buffer.from('\r\n')) && sha256(Buffer.from(f.bytes.toString('utf8').replace(/\r\n/g, '\n'))) === graph.files[f.path]) }));
const state = mismatches.length ? 'HELD_PIN_MISMATCH' : 'PASS';
console.log(JSON.stringify({ schema: 1, state, commit, workflow: { path: workflow, sha256: primary[0].digest },
  runtimeGraph: { path: profilePath, sha256: primary[1].digest, files: names.length, roots: graph.roots,
    cases: graph.cases, orderedCasesVerified: true, workflowPathsVerified: names.length, requiredConsumerSources: required.length },
  runner: { path: runner, sha256: primary[2].digest }, pinnedFileCount: files.length,
  matched: files.length - mismatches.length, mismatches: mismatches.slice(0, 8),
  limitations: ['Reads committed Git object bytes only; no checkout, import, execution, solver, browser or workflow dispatch.'] }, null, 2));
if (state !== 'PASS') process.exitCode = 2;
