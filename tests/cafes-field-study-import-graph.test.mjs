import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { auditCafesFieldStudyImportGraph } from '../scripts/cafes-field-study-import-graph.mjs';

const profilePath = 'solver-pipeline/hosted-native-cafes-field-study/runtime-graph.json';
const projectPackage = 'apps/headless/src/project-research-package.ts';
const record = 'apps/headless/src/retained-plane-record.ts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture() {
  const sources = new Map([
    ['tests/cafes-field-study-native-cases.mjs', "import '../apps/headless/src/project-research-package.ts';\nimport 'node:assert/strict';\n"],
    [projectPackage, "const load = () => import('./retained-plane-record.ts');\n"],
    [record, "import '../../../packages/contracts/src/json.ts';\n"],
    ['packages/contracts/src/json.ts', 'export const inert = true;\n'],
  ]);
  const profile = { schema: 1, roots: ['tests/cafes-field-study-native-cases.mjs'], files: {}, edges: {}, graphNotes: {
    typeOnlyImports: 'TypeScript import type edges are erased and are not runtime imports; they are not admitted by this runtime graph.',
    packagingOnlyFiles: [],
    excludedExecutionFiles: ['apps/headless/src/retained-plane-project.ts','packages/chains/src/retained-reciprocal-plane.ts'],
    executionPolicy: 'Caller-authored inert native CAFES inspection only; no retained-plane operator execution entry is admitted.',
    rightsPolicy: 'No rights determination or notice change; existing rights and publication holds remain in force.'
  } };
  for (const [file, source] of sources) {
    profile.files[file] = 'a'.repeat(64);
    profile.edges[file] = [];
    const re = /^\s*(?:import|export)\s+(?:[\s\S]*?\s+from\s*)?(['"])([^'"]+)\1\s*;?/gm;
    for (const match of source.matchAll(re)) profile.edges[file].push(match[2].startsWith('node:') ? match[2] :
      path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])));
    const dyn = /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
    for (const match of source.matchAll(dyn)) profile.edges[file].push(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2])));
  }
  return { profile, sources };
}

test('native CAFES field-study graph pins exact relative imports and keeps execution entry excluded', () => {
  const root = realpathSync('.');
  const profileBytes = readFileSync(profilePath);
  const profile = JSON.parse(profileBytes.toString('utf8'));
  const workflow = readFileSync('.github/workflows/native-cafes-field-study.yml', 'utf8');
  assert.equal([...workflow.matchAll(/^          PROFILE_SHA256: ([a-f0-9]{64})$/gm)][0]?.[1], sha(profileBytes));
  assert.equal([...workflow.matchAll(/^          RUNNER_SHA256: ([a-f0-9]{64})$/gm)][0]?.[1],
    sha(readFileSync('scripts/check-cafes-field-study-native.mjs')));
  const result = auditCafesFieldStudyImportGraph({ profile, readSource(file) {
    const absolute = path.join(root, file);
    assert.ok(lstatSync(absolute).isFile() && realpathSync(absolute) === absolute);
    const bytes = readFileSync(absolute);
    assert.equal(sha(bytes), profile.files[file], `stale first-party pin: ${file}`);
    return bytes.toString('utf8');
  } });
  assert.equal(result.executionEntryExcluded, true);
  assert.ok(profile.files[record]);
  assert.ok(!profile.files['apps/headless/src/retained-plane-project.ts']);
  assert.ok(!profile.files['packages/chains/src/retained-reciprocal-plane.ts']);
});

test('synthetic graph accepts a closed inert dynamic import path', () => {
  const { profile, sources } = fixture();
  const result = auditCafesFieldStudyImportGraph({ profile, readSource: file => sources.get(file) });
  assert.equal(result.files, 4);
  assert.equal(result.executionEntryExcluded, true);
});

test('rejects a missing pin, a stale edge, or a suppressed declared root', () => {
  for (const mutate of [
    ({ profile }) => { delete profile.files['packages/contracts/src/json.ts']; delete profile.edges['packages/contracts/src/json.ts']; },
    ({ profile }) => { profile.edges[projectPackage] = []; },
    ({ profile }) => { profile.roots = []; },
  ]) {
    const item = fixture(); mutate(item);
    assert.throws(() => auditCafesFieldStudyImportGraph({ profile: item.profile, readSource: file => item.sources.get(file) }));
  }
});

test('rejects nonliteral dynamic imports, path escapes, cycles, and execution graph admission', () => {
  {
    const item = fixture(); item.sources.set(projectPackage, 'const load = name => import(name);\n');
    item.profile.edges[projectPackage] = [];
    assert.throws(() => auditCafesFieldStudyImportGraph({ profile: item.profile, readSource: file => item.sources.get(file) }), /nonliteral/);
  }
  {
    const item = fixture(); item.sources.set(record, "import '../../../../outside.ts';\n");
    item.profile.edges[record] = ['../outside.ts'];
    assert.throws(() => auditCafesFieldStudyImportGraph({ profile: item.profile, readSource: file => item.sources.get(file) }));
  }
  {
    const item = fixture(); item.sources.set('packages/contracts/src/json.ts', "import '../../../apps/headless/src/project-research-package.ts';\n");
    item.profile.edges['packages/contracts/src/json.ts'] = ['apps/headless/src/project-research-package.ts'];
    assert.throws(() => auditCafesFieldStudyImportGraph({ profile: item.profile, readSource: file => item.sources.get(file) }), /cycle/);
  }
  {
    const item = fixture();
    item.profile.files['apps/headless/src/retained-plane-project.ts'] = 'a'.repeat(64);
    item.profile.edges['apps/headless/src/retained-plane-project.ts'] = [];
    item.sources.set('apps/headless/src/retained-plane-project.ts', 'export const blocked = true;\n');
    assert.throws(() => auditCafesFieldStudyImportGraph({ profile: item.profile, readSource: file => item.sources.get(file) }), /reachable|execution entry/);
  }
});
