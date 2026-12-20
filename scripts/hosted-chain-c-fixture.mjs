import { selectFixedH2Reference, runFixedH2Reference, inspectFixedH2Reference } from '../packages/chains/src/chain-c.mjs';

const nonce = new URL(location.href).searchParams.get('nonce');
const check = (ok, code) => { if (!ok) throw Error(code); };
const reject = async operation => { let rejected = false; try { await operation(); } catch { rejected = true; } check(rejected, 'EXPECTED_REJECTION'); };
let report;
try {
  const token = selectFixedH2Reference();
  await reject(() => runFixedH2Reference({ ...token }));
  const run = await runFixedH2Reference(token);
  check(run.results.length === 1 && run.results[0].status === 'succeeded', 'NATIVE_RESULT_' + run.results[0]?.code);
  const node = run.results[0], value = node.artifact.value;
  const total = value.metrics.find(m => m.label === 'RHF total energy (electronic + nuclear)')?.value;
  check(Number.isFinite(total) && Math.abs(total - -1.116998996754004) <= 2e-5, 'REFERENCE');
  const packet = JSON.parse(JSON.stringify(run));
  const inspection = await inspectFixedH2Reference(packet);
  check(inspection.trust === 'integrity-checked-untrusted', 'TRUST');
  await reject(() => runFixedH2Reference(inspection));
  const bad = structuredClone(packet); bad.inputs.reference.charge = 1;
  await reject(() => inspectFixedH2Reference(bad));
  const abort = new AbortController(); abort.abort();
  const cancelled = await runFixedH2Reference(token, abort.signal);
  check(cancelled.results[0].status === 'cancelled', 'PRE_ABORT');
  await inspectFixedH2Reference(JSON.parse(JSON.stringify(cancelled)));
  report = { ok: true, totalEh: total, inputSHA256: run.inputsSHA256, definitionSHA256: run.definitionSHA256,
    outputSHA256: node.artifact.sha256, receipt: node.receipt, trust: inspection.trust,
    forgedTokenRejected: true, tamperedInputRejected: true, preAbort: cancelled.results[0].status,
    scope: 'fixed-H2-reference-input-only; no B candidate or independently observed evaluated XYZ' };
} catch (error) {
  report = { ok: false, reason: String(error?.message || error).slice(0, 160) };
}
await fetch('/result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce },
  body: JSON.stringify(report) });
