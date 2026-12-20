// Hosted-only DOM exercise of the maintained views. No numerical implementation here.
import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { SyntheticSLMEController } from '/packages/chains/src/chain-slme-controller.js';
import { mountSyntheticSLME } from '/apps/web/chain-slme/view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const hash = value => sha256Text(canonical(value));
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status')?.textContent ?? '';
let phase = 'INIT', fetchCount = 0;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
async function wait(predicate) {
  const deadline = performance.now() + 20000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function click(root, name, expected) {
  part(root,name).click();
  await wait(() => status(root).startsWith(expected) || status(root).startsWith('Operation rejected:'));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
async function cases(root) {
  const rows = [];
  for (const [name, reason] of [['complete',null],['missing-coverage','OUTSIDE_COVERAGE'],
    ['context-mismatch','ABSORPTION_CONTEXT_MISMATCH']]) {
    phase = name; part(root,'fixture').value = name;
    await click(root,'run','Synthetic screening retained.');
    const source = JSON.parse(part(root,'source').textContent);
    const outcome = JSON.parse(part(root,'outcome').textContent);
    const binding = JSON.parse(part(root,'binding').textContent);
    check(source.input.preset === name && source.input.alpha.axis === 'eV' &&
      source.input.alpha.unit === '1/m' && source.input.scenario.temperatureK === 300 &&
      source.input.scenario.thicknessM === 5e-7 && outcome.illumination.scope === 'synthetic-fixture' &&
      outcome.illumination.fullReferencePowerWPerM2 === 199884 && outcome.scientificAdmission === false &&
      outcome.achievedDeviceEfficiency === false && outcome.experimentalUncertainty === null &&
      binding.receipt.inputSHA256 === await hash(source.input) &&
      binding.receipt.outputSHA256 === binding.outputSHA256 &&
      binding.receipt.method === 'referenced-slme-screening@2', 'SOURCE_METHOD');
    if (reason) check(outcome.status === 'unknown' && outcome.reason === reason &&
      outcome.efficiencyFractionFiniteEstimate === null, 'UNKNOWN_REASON');
    else check(outcome.status === 'calculated-reference-screening' &&
      Math.abs(outcome.shortCircuitCurrentAPerM2 - 388.4641100415724) <= 1e-8 &&
      Math.abs(outcome.finiteRadiativeCurrentAPerM2 - 4.326039965791188e-11) <= 1e-20, 'REFERENCE');
    part(root,'project').value = ''; await click(root,'export','Evidence JSON ready');
    const text = part(root,'project').value, envelope = JSON.parse(text), result = envelope.result;
    const node = result.results[0];
    check(canonical(result.inputs.bundle) === canonical(source.input) &&
      await hash(result.inputs) === source.inputsSHA256 && await hash(result.definition) === binding.definitionSHA256 &&
      await hash(node.artifact.value) === binding.outputSHA256 && canonical(node.receipt) === canonical(binding.receipt) &&
      await hash(node.artifact.value.illumination) === await hash(outcome.illumination), 'EXPORT_BINDING');
    const controller = new SyntheticSLMEController();
    check(await controller.reopen(text) && controller.state.imported && await controller.export() === text, 'INERT_REOPEN');
    controller.cancel();
    await click(root,'reopen','Imported evidence inspected.');
    check(part(root,'identity').textContent.startsWith('Imported, integrity checked only'), 'IMPORT_TRUST');
    part(root,'project').value = ''; await click(root,'export','Evidence JSON ready');
    check(part(root,'project').value === text, 'EXACT_REEXPORT');
    rows.push({ fixture:name, status:outcome.status, reason:outcome.reason, sourceSHA256:source.input.alpha.source.sha256,
      inputsSHA256:source.inputsSHA256, definitionSHA256:binding.definitionSHA256, outputSHA256:binding.outputSHA256,
      projectSHA256:await sha256Text(text), method:binding.receipt.method, scope:outcome.illumination.scope });
  }
  const tampered = JSON.parse(part(root,'project').value), r = tampered.result;
  r.inputs.bundle.scenario.thicknessM = 1e-6; r.inputsSHA256 = await hash(r.inputs);
  const n = r.results[0]; n.artifact.value.scenario.thicknessM = 1e-6;
  n.artifact.sha256 = await hash(n.artifact.value); n.receipt.outputSHA256 = n.artifact.sha256;
  n.receipt.inputSHA256 = await hash(r.inputs.bundle); r.outputs = structuredClone(r.results);
  const { sha256:old, ...body } = tampered; tampered.sha256 = await hash(body);
  part(root,'project').value = JSON.stringify(tampered); part(root,'reopen').click();
  await wait(() => status(root).startsWith('Operation rejected:'));
  check(part(root,'identity').textContent.includes('context-mismatch'), 'PRIOR_RETAINED');
  part(root,'fixture').value = ''; part(root,'run').click();
  check(status(root) === 'Choose a declared synthetic case.', 'UNKNOWN_CASE');
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountSyntheticSLME(a,{prefix:'fixture-a-'}), second = mountSyntheticSLME(b,{prefix:'fixture-b-'});
  const old = a.firstElementChild; part(a,'run').click(); first.dispose();
  const replacement = mountSyntheticSLME(a,{prefix:'fixture-new-'});
  await new Promise(resolve => setTimeout(resolve,250));
  check(!old.isConnected && status(a) === 'Ready for a declared synthetic case.' &&
    status(b) === 'Ready for a declared synthetic case.' && part(a,'run').id !== part(b,'run').id, 'DISPOSAL');
  replacement.dispose(); second.dispose(); a.remove(); b.remove();
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    await wait(() => status(document.getElementById('chain-slme-panel')) === 'Ready for a declared synthetic case.');
    // The independent Chain F mount opens its catalogue during workbench startup.
    await wait(() => status(document.getElementById('chain-f-panel')) === 'Source studies loaded.');
    const before = fetchCount; phase = 'EMBEDDED'; await isolation();
    const rows = await cases(document.getElementById('chain-slme-panel'));
    check(fetchCount === before, 'INERT_NETWORK');
    sessionStorage.setItem('synthetic-slme-fixture',JSON.stringify(rows));
    location.href = '/apps/web/chain-slme/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    phase = 'STANDALONE';
    await wait(() => status(document.getElementById('chain-slme-root')) === 'Ready for a declared synthetic case.');
    const embedded = JSON.parse(sessionStorage.getItem('synthetic-slme-fixture'));
    sessionStorage.removeItem('synthetic-slme-fixture');
    const before = fetchCount, standalone = await cases(document.getElementById('chain-slme-root'));
    check(fetchCount === before && embedded?.length === 3 && standalone.length === 3, 'STANDALONE_NETWORK');
    for (const [i,row] of standalone.entries()) check(canonical(row) === canonical(embedded[i]), 'CROSS_VIEW_BINDING');
    report = { ok:true, embedded, standalone, isolated:true, disposalObservationMs:250,
      inertNetworkRequests:0, resealedTamperRejected:true };
  }
} catch (error) { report = { ok:false, phase, code:String(error.message).slice(0,96) }; }
if (report) await realFetch('/__synthetic_slme_result',{ method:'POST', headers:{ 'Content-Type':'application/json',
  'X-Fixture-Nonce':nonce }, body:JSON.stringify(report) });
