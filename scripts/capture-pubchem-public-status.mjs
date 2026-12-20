// One explicitly dispatched public cohort. No raw provider bodies are logged or uploaded.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-pubchem-identity/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const seen = new Set();
for (const item of [...profile.files, ...profile.assets]) {
  check(!seen.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  seen.add(item.path);
}
const prefix = 'pubchem-public-status-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
let result, removed = false;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const { acquirePubChemIdentityCapture } = await import(pathToFileURL(join(built.output, 'packages/chains/src/pubchem-identity-data.js')).href);
  // Public, non-sensitive, predeclared compound identifiers. No user data or credentials.
  const capture = await acquirePubChemIdentityCapture(['962','702']);
  result = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256,
    rawBodiesPublished: false, rawBodiesRetained: false, scientificAdmission: false,
    records: capture.records.map(({ cid, sdf, sdfAttempts, properties }) => ({
      cid, sdf: sdf.status === 'captured' ? { status: sdf.status, url: sdf.url, retrievedAt: sdf.retrievedAt,
        sha256: sdf.sha256, dimension: sdf.dimension, cidCheck: sdf.cidCheck } : sdf,
      sdfAttempts: sdfAttempts.map(({ url, recordedAt, outcome, sha256, selected }) => ({ url, recordedAt, outcome, sha256, selected })),
      properties: properties.status === 'captured' ? { status: properties.status, url: properties.url,
        retrievedAt: properties.retrievedAt, sha256: properties.sha256, cidCheck: properties.cidCheck,
        fieldsPresent: Object.fromEntries(Object.entries(properties.properties ?? {}).map(([key, value]) => [key, value !== null])) }
        : properties
    })) };
} finally {
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); removed = true;
}
console.log('PUBCHEM_PUBLIC_STATUS=' + JSON.stringify({ ...result, tempRemoved: removed }));
