import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectQuantumEspressoProjwfc, dispatchQuantumEspressoProjwfcAgent, pinQeProjwfcSelection } from '../packages/sdk/src/quantum-espresso-projwfc.mjs';

const source = `Program PROJWFC
state # 1: atom 1 (P ), wfc 1 (l=0 m=1)
state # 5: atom 1 (P ), wfc 2 (l=1 m=0)
state # 9: atom 1 (P ), wfc 3 (l=1 m=1)
k = 0.0000 0.0000 0.0000
==== e(   1) = -2.5000 eV ====
psi = 0.8*[# 5]+
      0.2*[# 1]
|psi|^2 = 0.997
`;
const binding = Object.freeze({ siteOrder: ['site-1'], cellRows: [[4, 0, 0], [0, 4, 0], [0, 0, 4]], cellUnit: 'angstrom',
  positionMode: 'fractional', positions: [[0, 0, 0]], parentInputSHA256: 'a'.repeat(64), pseudopotentialSHA256: 'b'.repeat(64) });
const chosen = { spin: 'scalar', kIndex: 0, bandNumber: 1, stateNumber: 5 };
const selection = await pinQeProjwfcSelection(source, binding, chosen);
const pass = await inspectQuantumEspressoProjwfc({ sourceText: source, binding, selection });
assert.equal(pass.occurrence.printedWeightText, '0.8');
assert.equal(pass.occurrence.printedWeight, 0.8);
assert.equal(Object.hasOwn(pass.occurrence, 'coefficient'), false);
assert.equal(pass.occurrence.printedNormText, '0.997');
assert.equal(pass.sourceVerified, false);
assert.equal(pass.rightsVerified, false);
assert.equal(pass.physicalQualification, false);
assert.match(pass.scope, /not renormalized/);
const secondSelection = await pinQeProjwfcSelection(source, binding, { ...chosen, stateNumber: 1 });
const second = await inspectQuantumEspressoProjwfc({ sourceText: source, binding, selection: secondSelection });
assert.equal(second.occurrence.printedWeightText, '0.2');
assert.equal(second.occurrence.printedWeight, 0.2);
const omittedSelection = await pinQeProjwfcSelection(source, binding, { ...chosen, stateNumber: 9 });
const omitted = await inspectQuantumEspressoProjwfc({ sourceText: source, binding, selection: omittedSelection });
assert.equal(omitted.occurrence.printedWeight, null);
assert.equal(omitted.occurrence.projectionStatus, 'unknown-omitted-sparse-term');

async function reject(text, code, currentBinding = binding, currentSelection = null) {
  currentSelection ??= await pinQeProjwfcSelection(text, currentBinding, chosen);
  await assert.rejects(() => inspectQuantumEspressoProjwfc({ sourceText: text, binding: currentBinding, selection: currentSelection }), error => error.code === code);
}
await reject(source + 'tail psi = broken\n', 'MALFORMED_RECORD');
await reject(source.replace('      0.2*[# 1]', '      0.2*[# 99]'), 'INVALID_PSI_TERMS');
await reject(source.replace('0.8*[# 5]', '-0.001*[# 5]'), 'INVALID_PSI_TERMS');
await reject(source.replace('0.8*[# 5]', '-0.0*[# 5]'), 'INVALID_PSI_TERMS');
await reject(source.replace('0.8*[# 5]', '1.001*[# 5]'), 'INVALID_PSI_TERMS');
await reject(source.replace('|psi|^2 = 0.997', '|psi|^2 = -0.1'), 'INVALID_NORM');
await reject(source.replace('|psi|^2 = 0.997', '|psi|^2 = 1.1'), 'INVALID_NORM');
await reject(source.replace('state # 5:', 'state # 1:'), 'AMBIGUOUS_STATE_MAP');
await reject(source.replace('state # 5: atom 1', 'state # 5: atom 2'), 'AMBIGUOUS_STATE_MAP');
await reject(source.replace('0.8*[# 5]+', '0.8*[# 5]+0.1*[# 5]+'), 'INVALID_PSI_TERMS');
await reject(source.replace('0.8*[# 5]+', '0.8*[# 5]++'), 'INVALID_PSI_TERMS');
await reject(source.replace('==== e(   1)', '==== e(   2)'), 'STALE_SELECTION');
await reject(source.replace('k = 0.0000 0.0000 0.0000', 'k = 0.0000 0.0000 nope'), 'INVALID_K_POINT');
await reject(source.replace('|psi|^2 = 0.997\n', ''), 'INCOMPLETE_RECORD');
await reject(source.replace('      0.2*[# 1]\n', ''), 'INCOMPLETE_RECORD');
await reject(source + 'spinor j = 1/2\n', 'UNSUPPORTED_SPINOR');
await reject(source + 'k = 1.0e999 0 0\n', 'INVALID_K_POINT');
await reject(source, 'INCOMPATIBLE_STATE_MAP', { ...binding, siteElements: ['Si'] });
await reject(source, 'BINDING_REQUIRED', { ...binding, siteElements: ['P', 'Si'] });
await assert.rejects(() => inspectQuantumEspressoProjwfc({ sourceText: source + ' ', binding, selection }), error => error.code === 'STALE_SELECTION');
await assert.rejects(() => inspectQuantumEspressoProjwfc({ sourceText: source, binding: { ...binding, siteOrder: ['other'] }, selection }), error => error.code === 'STALE_SELECTION');
const controller = new AbortController(); controller.abort();
await assert.rejects(() => inspectQuantumEspressoProjwfc({ sourceText: source, binding, selection }, controller.signal), error => error.code === 'CANCELLED');

const agentRequest = JSON.stringify({ protocolVersion: 1, requestId: 'qe-synthetic-1', method: 'catalogue.quantum-espresso-projwfc-printed',
  arguments: [{ sourceText: source, binding, selection }] });
const agentResponse = JSON.parse(await dispatchQuantumEspressoProjwfcAgent(agentRequest));
assert.equal(agentResponse.ok, true);
assert.equal(agentResponse.value.sourceSHA256, pass.sourceSHA256);

const [workbench, entry, html, manifestText] = await Promise.all([
  readFile(new URL('../apps/web/owned-workbench/qe-projwfc-view.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../apps/web/owned-workbench/entry.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../apps/web/owned-workbench/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../scripts/owned-workbench-manifest.json', import.meta.url), 'utf8'),
]);
const manifest = JSON.parse(manifestText), pins = new Map(manifest.modules.map(row => [row.path, row.sha256]));
for (const path of ['apps/web/owned-workbench/qe-projwfc-view.mjs', 'packages/sdk/src/quantum-espresso-projwfc.mjs', 'packages/data/src/qe-projwfc-printed.mjs']) {
  const body = (await readFile(new URL('../' + path, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.equal(pins.get(path), createHash('sha256').update(body).digest('hex'), `manifest pin for ${path}`);
}
assert.equal(manifest.entry.sha256, createHash('sha256').update(entry.replace(/\r\n/g, '\n')).digest('hex'));
assert.equal(manifest.html.sha256, createHash('sha256').update(html.replace(/\r\n/g, '\n')).digest('hex'));
assert.match(workbench, /packages\/sdk\/src\/quantum-espresso-projwfc\.mjs/);
assert.match(workbench, /await inspectQuantumEspressoProjwfc/);
assert.match(workbench, /new TextDecoder\('utf-8',\{fatal:true,ignoreBOM:true\}\)/);
assert.match(workbench, /active\?\.abort\(\)/);
assert.match(entry, /mountQeProjwfc\(byId\('qe-projwfc'\)\)/);
assert.match(html, /data-qe="output"/);
assert.match(html, /data-qe="selection"/);
console.log(JSON.stringify({ status: 'PASS', fixture: 'synthetic only', sourceSHA256: pass.sourceSHA256,
  bindingSHA256: pass.bindingSHA256, checked: ['wrapped terms', 'rounded sparse output', 'malformed tails', 'unknown states',
  'negative and over-one printed weights', 'invalid norms', 'duplicate states and terms', 'incompatible state-to-site binding',
    'malformed and nonfinite k axis', 'spinor rejection',
    'source and binding pins', 'cancellation', 'agent dispatch', 'workbench syntax graph'] }, null, 2));
