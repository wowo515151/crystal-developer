// One explicit hosted public-data acquisition. No raw bodies leave the runner.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { pubchemIdentityPropertyUrl, pubchemIdentitySdfUrl, inspectPubChemIdentityCapture } from '../packages/chains/src/pubchem-identity.ts';
import { ChainAController } from '../packages/chains/src/chain-a-controller.ts';
import { reopenChainAStudy } from '../packages/chains/src/chain-a-study.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profile = JSON.parse(readFileSync('solver-pipeline/hosted-pubchem-distinct-cohort/profile.json'));
for (const item of profile.files) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');

// These are requested identifiers, not asserted chemical or source identities.
const cids = ['180','887','2519'], allowed = new Set(cids.flatMap(cid => [
  pubchemIdentitySdfUrl(cid, 3), pubchemIdentitySdfUrl(cid, 2), pubchemIdentityPropertyUrl(cid)
]));
const seen = new Set(), nativeFetch = globalThis.fetch.bind(globalThis), deadline = AbortSignal.timeout(90000);
globalThis.fetch = async (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url;
  check(allowed.has(address) && !seen.has(address) && seen.size < 9, 'PROVIDER_SCOPE');
  seen.add(address);
  return nativeFetch(address, { ...init, redirect: 'error', credentials: 'omit',
    signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
};
try {
  const capture = await acquirePubChemIdentityCapture(cids, { signal: deadline });
  const inspected = await inspectPubChemIdentityCapture(capture);
  check(inspected.trust === undefined && inspected.status === 'integrity-checked-untrusted' &&
    inspected.authority === 'none' && !inspected.executed && capture.records.length === cids.length &&
    JSON.stringify(capture.cids) === JSON.stringify(cids), 'CAPTURE_BINDING');
  const records = [];
  for (const [index, row] of capture.records.entries()) {
    check(row.cid === cids[index], 'CID_ORDER');
    const sdf = row.sdf;
    if (sdf.status === 'captured') {
      check(sdf.url === pubchemIdentitySdfUrl(row.cid, sdf.dimension) && seen.has(sdf.url) &&
        sdf.sha256 === await sha256Text(sdf.legacyCapture?.sdf ?? sdf.rawText), 'SDF_BINDING');
    }
    if (row.properties.status === 'captured') check(row.properties.url === pubchemIdentityPropertyUrl(row.cid) &&
      seen.has(row.properties.url) && row.properties.sha256 === await sha256Text(row.properties.rawText), 'PROPERTY_BINDING');
    const legacy = sdf.status === 'captured' ? sdf.legacyCapture : null;
    records.push(legacy ?? { cid: row.cid, unavailable: { code: 'SOURCE_UNAVAILABLE',
      message: 'No eligible retained CID representation.' } });
  }
  const controller = new ChainAController();
  check(!deadline.aborted && await controller.run({ schemaVersion: 2, cids, records }), 'STUDY');
  const study = controller.state.study;
  check(study && study.counts.requested === cids.length && study.counts.scientificallyQualified === 0 &&
    study.counts.completed >= 1, 'NO_COMPLETED_3D_RECORD');
  const selected = study.rows.find(row => row.status === 'succeeded');
  check(selected && !('unavailable' in records[cids.indexOf(selected.cid)]) &&
    records[cids.indexOf(selected.cid)].dimension === 3 &&
    records[cids.indexOf(selected.cid)].identityCheck === 'Embedded CID matches the requested CID.', 'SELECTED_SOURCE');
  controller.select(selected.cid);
  const exported = await controller.export(); check(exported, 'EXPORT');
  const reopened = await reopenChainAStudy(exported.text);
  check(reopened.trust === 'integrity-checked-untrusted' && reopened.study.captureSHA256 === study.captureSHA256 &&
    reopened.study.selection.cid === selected.cid && reopened.study.selection.artifactSHA256 === controller.state.study.selection.artifactSHA256, 'REOPEN');
  const imported = new ChainAController(); check(await imported.reopen(exported.text) && imported.state.imported, 'IMPORT');
  let denied = false; try { imported.campaignSnapshot(); } catch { denied = true; }
  check(denied && !deadline.aborted, 'IMPORTED_AUTHORITY');
  // Only aggregate assertions are reported. Provider bodies and chemical values stay on the runner.
  console.log('Distinct genuine PubChem cohort: bounded source, native study and inert reopen assertions passed.');
} finally { globalThis.fetch = nativeFetch; }
