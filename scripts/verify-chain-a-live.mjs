// One fixed, read-only public-data cohort. No raw source payloads are logged or persisted.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { acquireSelectedChainACohort } from '../packages/chains/src/chain-a-data.ts';
import { ChainAController } from '../packages/chains/src/chain-a-controller.ts';
import { reopenChainAStudy } from '../packages/chains/src/chain-a-study.ts';

const check = (v, code) => { if (!v) throw Error(code); };
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f-]{36}$/.test(probe) && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.versions.node === '24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
const profilePath = 'solver-pipeline/hosted-chain-a-live/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const hash = b => createHash('sha256').update(b).digest('hex');
for (const item of [...profile.files, ...profile.assets]) check(hash(readFileSync(item.path)) === item.sha256, 'PIN');
const cids = ['962','241','51323161'], seen = new Set(), fetchNative = globalThis.fetch.bind(globalThis);
const deadline = AbortSignal.timeout(60000);
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url);
  const match = /^\/rest\/pug\/compound\/cid\/(962|241|51323161)\/SDF$/.exec(u.pathname);
  check(u.origin === 'https://pubchem.ncbi.nlm.nih.gov' && match &&
    ['3d','2d'].includes(u.searchParams.get('record_type')) && [...u.searchParams.keys()].length === 1 &&
    !seen.has(u.href) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(u.href);
  return fetchNative(u, { ...init, redirect: 'error', signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline });
};
let report;
try {
  const capture = await acquireSelectedChainACohort(cids, deadline);
  const controller = new ChainAController();
  check(await controller.run(capture), 'RUN');
  const study = controller.state.study;
  check(study && study.counts.requested === 3 && study.counts.scientificallyQualified === 0, 'COUNTS');
  const selected = study.rows.find(r => r.status === 'succeeded')?.cid ?? cids[0];
  controller.select(selected);
  const exported = await controller.export(); check(exported, 'EXPORT');
  const reopened = await reopenChainAStudy(exported.text);
  check(reopened.trust === 'integrity-checked-untrusted' && reopened.study.selection.cid === selected &&
    reopened.study.selection.artifactSHA256 === controller.state.study.selection.artifactSHA256 &&
    reopened.study.captureSHA256 === study.captureSHA256, 'BINDING');
  report = { counts: study.counts, selected, selection: reopened.study.selection, captureSHA256: study.captureSHA256,
    projectSHA256: hash(exported.text), trust: reopened.trust, requests: [...seen].map(x => {
      const u = new URL(x); return { cid: u.pathname.split('/')[5], dimension: u.searchParams.get('record_type') };
    }), rows: study.rows.map((r, i) => ({ cid: r.cid, status: r.status,
      sourceSHA256: capture.records[i].sha256 ?? null, unavailableCode: capture.records[i].unavailable?.code ?? null,
      artifactSHA256: r.result?.outputs[0]?.artifact?.sha256 ?? null })) };
} catch (error) {
  report = { failure: /^[A-Z_]+$/.test(error.message) ? error.message : 'HANDOFF_FAILED', requests: seen.size };
} finally { globalThis.fetch = fetchNative; }
const qualified = report.counts?.completed >= 2 && report.counts.requested === 3 &&
  report.counts.rejected + report.counts.unavailable >= 1;
console.log('CHAIN_A_LIVE_DATA_RESULT=' + JSON.stringify({ sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID,
  profileSHA256: hash(readFileSync(profilePath)), qualified: Boolean(qualified), report,
  scope: 'One fixed public CID cohort; provider claims and rights unverified. No raw SDF retained in logs or artifacts.' }));
if (!qualified) process.exitCode = 1;
