import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { acquirePubChemIdentityCapture } from '../packages/chains/src/pubchem-identity-data.ts';
import { dispatchPubChemMMFF94Agent } from '../packages/sdk/src/pubchem-mmff94-agent.mjs';

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.GITHUB_WORKFLOW_REF,
  'wowo515151/crystal-developer/.github/workflows/pubchem-mmff94-agent.yml@refs/heads/main');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
const capture = await acquirePubChemIdentityCapture(['4133']);
const command = (method, arg) => JSON.stringify({ protocolVersion: 1, requestId: 'mmff94-hosted', method, arguments: [arg] });
const invoke = async (method, arg, signal) => JSON.parse(await dispatchPubChemMMFF94Agent(command(method, arg), signal));
const arg = { capture, cid: '4133' };
const selected = await invoke('pubchem.mmff94.select', arg);
assert.equal(selected.ok, true);
assert.equal(selected.value.status, 'input-ready');
assert.equal(selected.value.executed, false);
const invalid = await invoke('pubchem.mmff94.run', { ...arg, runtime: 'external' });
assert.equal(invalid.error.code, 'VALIDATION_FAILED');
const wrongCid = await invoke('pubchem.mmff94.run', { capture, cid: '1' });
assert.equal(wrongCid.error.code, 'VALIDATION_FAILED');
const preCancelled = await invoke('pubchem.mmff94.run', arg, AbortSignal.abort());
assert.equal(preCancelled.error.code, 'CANCELLED');
const completed = await invoke('pubchem.mmff94.run', arg);
assert.equal(completed.ok, true);
assert.equal(completed.value.cleanup.status, 'worker-exit-acknowledged');
assert.equal(completed.value.binding.cid, '4133');
assert.equal(completed.value.binding.propertiesSHA256, selected.value.provenance.propertiesSha256);
assert.ok(completed.value.result.metrics.some(m => m.label === 'Minimized MMFF94 total energy' && Number.isFinite(m.value)));
const controller = new AbortController();
const pending = invoke('pubchem.mmff94.run', arg, controller.signal);
const timer = setTimeout(() => controller.abort(), 5);
let cancelled;
try { cancelled = await pending; } finally { clearTimeout(timer); }
assert.equal(cancelled.error.code, 'CANCELLED');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
console.log(JSON.stringify({ cid: '4133', selectedWithoutExecution: true, explicitRun: true,
  binding: completed.value.binding, resultSHA256: hash(completed.value.result),
  cleanup: completed.value.cleanup.status, invalid: invalid.error.code, wrongCid: wrongCid.error.code,
  preCancelled: preCancelled.error.code, delayedCancellation: cancelled.error.code,
  cancellationWorkerStartProved: false, rawBodiesPublished: false, scientificQualification: false }));
