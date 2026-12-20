// Hosted only. One predeclared public data cohort, using the existing native
// Chain A study and acquired campaign. No raw bodies or chemical values are logged.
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
const profilePath = 'solver-pipeline/hosted-pubchem-chain-a/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const seen = new Set();
for (const item of [...profile.files, ...profile.assets]) {
  check(!seen.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
  seen.add(item.path);
}
const cohort = JSON.parse(readFileSync('scripts/pubchem-chain-a-cohort.json', 'utf8'));
const expectedCids = ['962','702','241','5234','223','123591'];
check(cohort.format === 'pubchem-chain-a-predeclared-cohort@1' && cohort.selectedCID === '962' &&
  cohort.cacheEnabled === false && JSON.stringify(cohort.records.map(row => row.cid)) === JSON.stringify(expectedCids),
  'COHORT_IDENTITY');

const prefix = 'pubchem-chain-a-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 120000);
let report, failure = false, removed = false;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const at = path => import(pathToFileURL(join(built.output, path)).href);
  const { acquirePubChemIdentityCapture } = await at('packages/chains/src/pubchem-identity-data.js');
  const { ChainAController } = await at('packages/chains/src/chain-a-controller.js');
  const { CampaignController } = await at('packages/chains/src/chain-campaign-controller.js');
  const { acquiredCampaignReport } = await at('packages/chains/src/chain-campaign-coverage.js');
  const { canonical } = await at('packages/imports/src/json.js');
  const { sha256Text } = await at('packages/chains/src/sha256.js');
  const study = new ChainAController(), campaign = new CampaignController();
  const cancel = () => { study.cancel(); campaign.cancel(); };
  controller.signal.addEventListener('abort', cancel, { once: true });
  let capture = null, retainedStudy = null, evidence = null, phase = 'capture', issue = null;
  try {
    capture = await acquirePubChemIdentityCapture(expectedCids, { signal: controller.signal });
    // The existing Chain A capture format is bounded separately from the companion.
    // Every original CID remains represented when a source cannot be projected.
    const records = [];
    for (const row of capture.records) {
      let record;
      if (row.sdf.status === 'captured' && row.sdf.legacyCapture) record = row.sdf.legacyCapture;
      else {
        const reason = row.sdf.status === 'unavailable' ? row.sdf.reason : row.sdf.cidCheck;
        record = { cid: row.cid, unavailable: { code: String(reason).toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          message: 'Source representation unavailable for Chain A projection.' } };
      }
      if (!('unavailable' in record) && new TextEncoder().encode(JSON.stringify({
        schemaVersion: 2, cids: expectedCids, records: [...records, record]
      })).length > 240000) record = { cid: row.cid, unavailable: {
        code: 'CAPTURE_LIMIT', message: 'Source exceeded the bounded Chain A capture budget.' } };
      records.push(record);
    }
    const chainCapture = { schemaVersion: 2, cids: expectedCids, records };
    if (!controller.signal.aborted) {
      phase = 'study';
      check(await study.run(chainCapture), 'STUDY_NOT_PUBLISHED');
      retainedStudy = study.campaignSnapshot();
    }
    if (!controller.signal.aborted && retainedStudy) {
      phase = 'campaign';
      campaign.setCacheEnabled(false);
      check(await campaign.runAcquired(retainedStudy), 'CAMPAIGN_NOT_PUBLISHED');
      evidence = campaign.state.evidence;
      check(evidence && evidence.schemaVersion === 2, 'CAMPAIGN_NOT_AVAILABLE');
    }
    phase = controller.signal.aborted ? 'cancelled' : 'settled';
  } catch {
    issue = phase === 'capture' ? 'CAPTURE_FAILED' : phase === 'study' ? 'STUDY_FAILED' : 'CAMPAIGN_FAILED';
    phase = controller.signal.aborted ? 'cancelled' : 'failed';
  } finally {
    controller.signal.removeEventListener('abort', cancel);
    campaign.clearCache();
  }
  const coverage = evidence ? acquiredCampaignReport(evidence) : null;
  const safeReason = value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(value)
    ? value : value ? 'SOURCE_PROJECTION_REJECTED' : null;
  const sourceSummary = row => {
    if (!row) return null;
    const { sdf, sdfAttempts, properties } = row;
    return {
      sdf: sdf.status === 'captured' ? { status: sdf.status, url: sdf.url, retrievedAt: sdf.retrievedAt,
        sha256: sdf.sha256, dimension: sdf.dimension, cidCheck: sdf.cidCheck } : sdf,
      sdfAttempts: sdfAttempts.map(({ url, recordedAt, outcome, sha256, selected }) =>
        ({ url, recordedAt, outcome, sha256, selected })),
      properties: properties.status === 'captured' ? { status: properties.status, url: properties.url,
        retrievedAt: properties.retrievedAt, sha256: properties.sha256, cidCheck: properties.cidCheck,
        fieldsPresent: Object.fromEntries(Object.entries(properties.properties ?? {}).map(([key, value]) => [key, value !== null])) }
        : properties
    };
  };
  const records = cohort.records.map(({ cid, class: declaredClass }, index) => {
    const row = retainedStudy?.rows.find(item => item.cid === cid);
    const result = evidence?.acquiredCoverage?.find(item => item.cid === cid);
    const projected = coverage?.rows.find(item => item.cid === cid);
    return { cid, declaredClass, source: sourceSummary(capture?.records[index]),
      study: row ? { status: row.status, reason: safeReason(row.reason), geometryPresent: !!row.geometry,
        definitionSHA256: row.result?.definitionSHA256 ?? null, inputsSHA256: row.result?.inputsSHA256 ?? null,
        artifactSHA256: row.result?.outputs[0]?.artifact?.sha256 ?? null } : null,
      campaign: result ? { status: result.status, reason: safeReason(result.reason), selected: result.selected,
        sourceSHA256: result.sourceSHA256, inputSHA256: result.inputSHA256,
        definitionSHA256: result.definitionSHA256, artifactSHA256: result.artifactSHA256,
        acquisition: projected?.acquisition ?? null, executionCode: safeReason(projected?.executionCode) } : null,
      qualification: 'not-scientifically-qualified' };
  });
  const allRequestedAccounted = records.length === expectedCids.length &&
    records.every((row, index) => row.cid === expectedCids[index] && row.source !== null);
  const campaignSettled = !!coverage && coverage.stages.requested === expectedCids.length &&
    records.every(row => row.study !== null && row.campaign !== null) &&
    Object.values(coverage.terminal).reduce((sum, count) => sum + count, 0) === expectedCids.length;
  if (phase === 'settled' && !(allRequestedAccounted && campaignSettled)) {
    phase = 'failed'; issue = 'COVERAGE_MISMATCH';
  }
  report = { format: 'pubchem-chain-a-public-summary@1', sourceCommit: expected, probe,
    runId: process.env.GITHUB_RUN_ID, profileSHA256: sha(readFileSync(profilePath)),
    buildManifestSHA256: built.manifestSHA256, node: process.versions.node, phase, issue,
    requested: expectedCids.length, selectedCID: cohort.selectedCID, cacheEnabled: false,
    companionSHA256: capture ? await sha256Text(JSON.stringify(capture)) : null,
    companionHashConvention: 'SHA-256 of UTF-8 compact JSON.stringify capture',
    chainCaptureSHA256: retainedStudy?.captureSHA256 ?? null,
    studySHA256: retainedStudy ? await sha256Text(canonical(retainedStudy)) : null,
    manifestSHA256: evidence?.manifestSHA256 ?? null, evidenceSHA256: evidence?.evidenceSHA256 ?? null,
    methodBundleSHA256: evidence?.manifest.methodBundleSHA256 ?? null,
    projectionBundleSHA256: evidence?.manifest.acquisition?.projectionBundleSHA256 ?? null,
    studyCounts: retainedStudy?.counts ?? null, campaignStages: coverage?.stages ?? null,
    campaignTerminal: coverage?.terminal ?? null, records,
    acceptance: { allRequestedAccounted, campaignSettled,
      atLeastOneCompleted: (coverage?.stages.completed ?? 0) > 0, scientificQualification: false },
    rawBodiesRetained: false, rawBodiesPublished: false, chemicalValuesPublished: false,
    replayComplete: false, scientificQualification: false };
  failure = phase === 'failed' || phase === 'cancelled';
} catch {
  failure = true;
  report = { format: 'pubchem-chain-a-public-summary@1', sourceCommit: expected, probe,
    runId: process.env.GITHUB_RUN_ID, phase: 'host-failed', issue: 'HOST_PREPARATION_FAILED',
    requested: expectedCids.length, records: cohort.records.map(({ cid, class: declaredClass }) =>
      ({ cid, declaredClass, source: null, study: null, campaign: null, qualification: 'not-scientifically-qualified' })),
    rawBodiesRetained: false, rawBodiesPublished: false, chemicalValuesPublished: false, replayComplete: false,
    scientificQualification: false };
} finally {
  clearTimeout(timer);
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); removed = true;
}
console.log('PUBCHEM_CHAIN_A_PUBLIC_SUMMARY=' + JSON.stringify({ ...report, tempRemoved: removed }));
if (failure) process.exitCode = 1;
