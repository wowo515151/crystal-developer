// One explicitly dispatched, selected-CID PubChem structure status cohort.
// Raw provider text is validated in memory and never logged or uploaded.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectPubChemIdentityStructureSummary } from './project-pubchem-identity-structure-summary.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');

const profilePath = 'solver-pipeline/hosted-pubchem-identity-structure/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
check(profile.version === 1 && profile.scope === 'pubchem-identity-structure-selected-cid' &&
  profile.sourceMode?.entryPath === 'packages/chains/src/pubchem-identity-data.ts' &&
  profile.sourceMode?.typescript === 'node-experimental-strip-types' &&
  Array.isArray(profile.files) && profile.files.length === 15 && Array.isArray(profile.assets) && profile.assets.length === 0 &&
  Array.isArray(profile.cohort) && profile.cohort.length === 8, 'PROFILE_SCOPE');
const seen = new Set();
for (const item of [...profile.files, ...profile.assets]) {
  check(!seen.has(item.path) && /^[a-f0-9]{64}$/.test(item.sha256) && sha(readFileSync(item.path)) === item.sha256,
    'SOURCE_PIN_' + item.path);
  seen.add(item.path);
}
let result;
const nativeFetch = globalThis.fetch.bind(globalThis), requestedUrls = [];
const deadline = AbortSignal.timeout(120000);
try {
  const { acquirePubChemIdentityCapture } = await import(pathToFileURL(resolve(profile.sourceMode.entryPath)).href);
  const allowed = new Set(profile.cohort.flatMap(({ cid }) => [
    `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=3d`,
    `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=2d`,
    `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/property/SMILES,ConnectivitySMILES,InChIKey,MolecularFormula,Charge/JSON`
  ]));
  globalThis.fetch = async (url, init = {}) => {
    const address = typeof url === 'string' ? url : url?.url;
    check(allowed.has(address) && !requestedUrls.includes(address) && requestedUrls.length < 24 &&
      init.method === undefined && init.body === undefined, 'PROVIDER_SCOPE');
    requestedUrls.push(address);
    return nativeFetch(address, { ...init, redirect: 'error', credentials: 'omit',
      signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
  };
  const capture = await acquirePubChemIdentityCapture(profile.cohort.map(row => row.cid), { signal: deadline });
  check(!deadline.aborted && capture.records.length === profile.cohort.length &&
    JSON.stringify(capture.cids) === JSON.stringify(profile.cohort.map(row => row.cid)), 'CAPTURE_BINDING');
  const projected = projectPubChemIdentityStructureSummary(capture, profile);
  result = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    profileSHA256: sha(readFileSync(profilePath)), sourceMode: profile.sourceMode,
    requestCount: requestedUrls.length, maximumRequests: 24, ...projected };
  capture.records.length = 0;
} finally {
  globalThis.fetch = nativeFetch;
}
check(result, 'CAPTURE_RESULT');
console.log('PUBCHEM_IDENTITY_STRUCTURE=' + JSON.stringify(result));
