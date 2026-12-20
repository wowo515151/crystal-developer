import { createOptimadeClient, optimadeProviders } from '../dataviewer/clients/optimade.mjs';
import { createExternalStructureReference } from '../packages/data/src/external-periodic-structure.ts';
import { prepareExternalChainERecord, chainEDefinition, runChainE, exportChainEProject, reopenChainEProject } from '../packages/chains/src/chain-e.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// One previously reviewed public entry. No raw provider data or geometry is printed.
const entry = '-0PErIpuBxg6lWmUYMB9KfppzNF5', upload = 'JhbxQD1lRlKWk6RvU779Lg';
const profilePath = 'solver-pipeline/hosted-chain-e-public-nomad/profile.json';
const sha = b => createHash('sha256').update(b).digest('hex');
const check = (condition, code) => { if (!condition) throw Object.assign(Error(), { safeCode: code }); };
const expected = process.env.EXPECTED_SHA, probe = process.env.PROBE_ID;
let phase = 'identity', requests = [];
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    /^[0-9a-f]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe ?? '') &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
    process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
  const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
  check(profile.version === 1, 'PROFILE');
  for (const item of profile.files) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
  const fetchPublic = async (url, init) => {
    const u = new URL(url), body = JSON.parse(init.body);
    check(u.origin === 'https://nomad-lab.eu' && !u.search && !u.hash && init.method === 'POST' &&
      init.credentials === 'omit' && init.redirect === 'error' && requests.length < 2, 'REQUEST_POLICY');
    const route = u.pathname === '/prod/v1/api/v1/entries/query' ? 'entries' :
      u.pathname === '/prod/v1/api/v1/graph/query' ? 'graph' : '';
    check(route && (route === 'entries' ? requests.length === 0 && body.owner === 'public' && body.query?.entry_id === entry
      : requests.length === 1 && Object.keys(body.entries ?? {}).length === 1 && Object.hasOwn(body.entries, entry)), 'REQUEST_SCOPE');
    const observation = { route, status: null }; requests.push(observation);
    const response = await fetch(url, init); observation.status = response.status; return response;
  };
  phase = 'acquisition';
  const client = createOptimadeClient(optimadeProviders['optimade-nomad']);
  const record = await client.loadSelectedNomadEntry(entry, 'OZn', { expectedUploadId: upload, fetchImpl: fetchPublic, signal: AbortSignal.timeout(30000) });
  phase = 'source';
  const meta = record.metadata;
  check(record.id === entry && meta.nativeEntryId === entry && meta.nativeUploadId === upload &&
    meta.chemicalFormulaReduced === 'OZn' && meta.siteCount === 2 && meta.coordinateUnits === 'angstrom' &&
    Array.isArray(meta.dimensionTypes) && meta.dimensionTypes.join(',') === '1,1,1' && record.license === 'CC BY 4.0' &&
    meta.sourceLicense === record.license && requests.length === 2 && requests.every(r => r.status === 200), 'SOURCE_CRITERIA');
  const projectId = 'project:chain-e-public-qualification';
  const reference = await createExternalStructureReference({ projectId, expectedRevision: 1, capturedAt: new Date().toISOString(), clientRecord: record, hashText: sha256Text });
  phase = 'chain';
  const input = await prepareExternalChainERecord(reference, projectId);
  const result = await runChainE(chainEDefinition([1,0,0]), input);
  check(result.results.length === 2 && result.results.every(n => n.status === 'succeeded') &&
    result.results[0].artifact.value.siteMapping.length === 2 && Number.isFinite(result.results[1].artifact.value.plane.dSpacingAngstrom) &&
    result.results[1].artifact.value.plane.dSpacingAngstrom > 0, 'CHAIN_OUTCOME');
  phase = 'inspection';
  const portable = await exportChainEProject(result), reopened = await reopenChainEProject(portable);
  check(reopened.trust === 'integrity-checked-untrusted' && reopened.result.inputs.record.externalReference.recordSHA256 === reference.recordSHA256 &&
    reopened.result.inputs.record.record.data === record.data, 'INERT_BINDING');
  console.log('CHAIN_E_PUBLIC_RESULT=' + JSON.stringify({ ok: true, sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID,
    attempt: '1', node: process.versions.node, imageVersion: process.env.ImageVersion, profileSHA256: sha(profileBytes), requests,
    sourceId: entry, uploadId: upload, declaredLicense: record.license, rights: 'source-declared-not-independently-verified',
    siteCount: 2, dimensionTypes: [1,1,1], units: 'angstrom', dataSHA256: reference.representation.dataSHA256,
    referenceSHA256: reference.recordSHA256, resultSHA256: await sha256Text(portable), trust: reopened.trust,
    sourcePrecision: 'adapter uses six decimals when exact, otherwise preserves parsed number', rawBodyRetained: false,
    scientificAdmission: false, scope: 'In-memory public-entry handoff; no physical or independent rights qualification.' }));
} catch (error) {
  console.log('CHAIN_E_PUBLIC_RESULT=' + JSON.stringify({ ok: false, phase, code: error?.safeCode ?? 'OPERATION_UNAVAILABLE', requests }));
  process.exitCode = 1;
}
