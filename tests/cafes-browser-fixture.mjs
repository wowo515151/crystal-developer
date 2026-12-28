import { mountCafesField } from '../apps/web/cafes-field/view.mjs';
import { inspectBrowserCafesFieldParity } from '../packages/data/src/cafes-browser-catalogue.mjs';
const root = document.getElementById('cafes-field');
mountCafesField(root);
const el = name => root.querySelector('[data-part="' + name + '"]');
const wait = async predicate => {
  const deadline = Date.now() + 45000;
  while (!predicate()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
let phase = 'load';
try {
  el('load').click(); await wait(() => el('sample').options.length === 100);
  const results = [];
  const parityResults = [];
  for (const [sampleId, field, index] of [
    ['qm9_000001:frame-000217', 'rhf-mo', 1], ['qm9_000002:frame-000226', 'ccsd-density', null],
    ['qm9_000014:frame-000270', 'rhf-mo', 1], ['qm9_000014:frame-000270', 'rhf-mo', 14],
    ['qm9_000014:frame-000270', 'ccsd-density', null], ['qm9_000015:frame-000254', 'rhf-mo', 1],
    ['qm9_000015:frame-000254', 'rhf-mo', 14], ['qm9_000015:frame-000254', 'ccsd-density', null]
  ]) {
    phase = field;
    el('sample').value = sampleId; el('field').value = field; el('mo').value = String(index ?? 1);
    el('sample').dispatchEvent(new Event('change'));
    el('inspect').click(); await wait(() => el('result').textContent.length > 0);
    results.push(JSON.parse(el('result').textContent));
    if (sampleId.startsWith('qm9_000014:') || sampleId.startsWith('qm9_000015:')) {
      const parity = await inspectBrowserCafesFieldParity({ sampleId, field, ...(index === null ? {} : { index }), indices: [0, 1] });
      parityResults.push({ sampleId: parity.sampleId, field: parity.field, sourceOrbitalIndex: parity.sourceOrbitalIndex,
        sourceOrbitalOccupation: parity.sourceOrbitalOccupation, sourceSpin: parity.sourceSpin,
        spinSemantics: parity.spinSemantics, fieldSemantics: parity.fieldSemantics,
        geometryFrameSHA256: parity.source.geometryFrameSHA256,
        gridComparisonSHA256: parity.parityEvidence.gridComparisonSHA256,
        gridDefinitionSHA256: parity.parityEvidence.gridDefinitionSHA256,
        voxelVolumeBohr3: parity.parityEvidence.voxelVolumeBohr3,
        ...(field === 'ccsd-density' ? {
          rawSampleSum: parity.parityEvidence.rawSampleSum,
          finiteGridIntegralElectronCount: parity.parityEvidence.finiteGridIntegralElectronCount,
          nestedQuadrature: parity.parityEvidence.nestedQuadrature,
          normalizationStatus: parity.parityEvidence.normalizationStatus
        } : {}) });
    }
  }
  phase = 'cancel';
  el('sample').value = 'qm9_000001:frame-000217'; el('field').value = 'rhf-mo';
  el('sample').dispatchEvent(new Event('change')); el('inspect').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 250));
  const cancelled = el('status').textContent === 'Inspection cancelled.' && !el('result').textContent;
  phase = 'unprovisioned';
  el('sample').value = 'qm9_000003:frame-000322'; el('sample').dispatchEvent(new Event('change')); el('inspect').click();
  await wait(() => el('status').textContent === 'Selected field assets unavailable.');
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: true, results,
      parityResults, cancelled, unavailable: true }) });
} catch {
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: false, phase }) });
}
