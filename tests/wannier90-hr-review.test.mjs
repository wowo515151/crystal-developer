import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectWannier90Hr } from '../packages/data/src/wannier90-hr-review.mjs';
import { inspectWannier90HrNative } from '../packages/sdk/src/wannier90-hr-review-native.mjs';
import { inspectWannier90HrAgent } from '../packages/sdk/src/wannier90-hr-review-agent.mjs';
import { dispatchWannier90HrReview } from '../packages/sdk/src/wannier90-hr-review-dispatch.mjs';
import { mountWannier90HrReview } from '../apps/web/owned-workbench/wannier90-hr-view.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const fixture = (reverseTranslation = false) => {
  const header = 'synthetic control\n2\n3\n1 2 1\n';
  const rows = [
    '0 0 0 1 1 1 0', '0 0 0 1 2 0.25 0.5', '0 0 0 2 1 0.25 -0.5', '0 0 0 2 2 2 0',
    '1 0 0 1 1 0.5 0', '1 0 0 1 2 0.1 0.2', '1 0 0 2 1 -0.3 0.4', '1 0 0 2 2 0.75 0',
    '-1 0 0 1 1 0.5 0', '-1 0 0 1 2 -0.3 -0.4', '-1 0 0 2 1 0.1 -0.2', '-1 0 0 2 2 0.75 0'
  ];
  const ordered = reverseTranslation ? [...rows.slice(4, 8), ...rows.slice(0, 4), ...rows.slice(8)] : rows;
  return header + ordered.join('\n') + '\n';
};
const bindingFor = text => ({ sourceSHA256: hash(text), siteOrder: ['site-A', 'site-B'],
  basisCentres: [{ index: 1, siteId: 'site-A', centre: [0, 0, 0] }, { index: 2, siteId: 'site-B', centre: [0.5, 0.5, 0.5] }],
  cellRows: [[2, 0, 0], [0, 2, 0], [0, 0, 2]], method: 'synthetic-tight-binding', spin: 'spinless',
  basisOrder: [{ index: 1, siteId: 'site-A', centre: [0, 0, 0], orbital: 's' },
    { index: 2, siteId: 'site-B', centre: [0.5, 0.5, 0.5], orbital: 'p' }], translationConvention: 'raw-degeneracy' });

test('digest-pinned original matrix axes preserve reordered translations and expose exact coverage', async () => {
  const text = fixture(true), result = await inspectWannier90Hr(text, bindingFor(text));
  assert.equal(result.sourceVerified, true);
  assert.deepEqual(result.degeneracies, [1, 2, 1]);
  assert.deepEqual(result.rows[4], { R: [0, 0, 0], m: 1, n: 1, re: 1, im: 0 });
  assert.equal(result.matrixCoverage.complete, true);
  assert.equal(result.degeneracyTreatment, 'reported-only; raw degeneracies retained for one downstream application; no matrix evaluation here');
  assert.equal(result.solverExecuted, false);
  assert.equal(result.rights.redistribution, false);
});

test('15 degeneracies per line and final short line are checked without axis reordering', async () => {
  const lines = ['fixture', '1', '16', '1 1 1 1 1 1 1 1 1 1 1 1 1 1 1', '7'];
  for (let r = 1; r <= 8; r++) lines.push(`${r} 0 0 1 1 1 0`);
  for (let r = 1; r <= 8; r++) lines.push(`${-r} 0 0 1 1 1 0`);
  const text = lines.join('\n') + '\n', request = { ...bindingFor(fixture()), sourceSHA256: hash(text),
    siteOrder: ['site-A'], basisCentres: [{ index: 1, siteId: 'site-A', centre: [0, 0, 0] }],
    basisOrder: [{ index: 1, siteId: 'site-A', centre: [0, 0, 0], orbital: 's' }] };
  const result = await inspectWannier90Hr(text, request);
  assert.equal(result.degeneracies.length, 16);
  assert.deepEqual(result.degeneracies.slice(-1), [7]);
});

test('rejects stale digest, duplicate/omitted entries, transposed complex axes and reordered site bindings', async () => {
  const text = fixture(), binding = bindingFor(text);
  await assert.rejects(inspectWannier90Hr(text + '# changed\n', binding), { code: 'SOURCE_DIGEST_MISMATCH' });
  const lines = text.trimEnd().split('\n');
  const duplicate = [...lines]; duplicate[duplicate.length - 1] = duplicate[duplicate.length - 2];
  const duplicateText = duplicate.join('\n') + '\n';
  await assert.rejects(inspectWannier90Hr(duplicateText, { ...binding, sourceSHA256: hash(duplicateText) }), { code: 'DUPLICATE_HR_ROW' });
  const omittedText = lines.slice(0, -1).join('\n') + '\n';
  await assert.rejects(inspectWannier90Hr(omittedText, { ...binding, sourceSHA256: hash(omittedText) }), { code: 'INCOMPLETE_HR' });
  const transposed = [...lines];
  transposed[9] = '1 0 0 1 2 -0.3 0.4';
  const transposedText = transposed.join('\n') + '\n';
  await assert.rejects(inspectWannier90Hr(transposedText, { ...binding, sourceSHA256: hash(transposedText) }), { code: 'HERMITICITY_FAILED' });
  const swapped = { ...binding, sourceSHA256: hash(text), siteOrder: ['site-B', 'site-A'] };
  assert.equal((await inspectWannier90Hr(text, swapped)).requestBinding.siteOrder[0], 'site-B');
  const centreMismatch = { ...binding, sourceSHA256: hash(text), basisCentres: [...binding.basisCentres].reverse() };
  await assert.rejects(inspectWannier90Hr(text, centreMismatch), { code: 'BASIS_BINDING_MISMATCH' });
  const transposedSites = { ...binding, sourceSHA256: hash(text), basisOrder: [
    { ...binding.basisOrder[0], siteId: 'site-B' }, { ...binding.basisOrder[1], siteId: 'site-A' }
  ] };
  await assert.rejects(inspectWannier90Hr(text, transposedSites), { code: 'BASIS_BINDING_MISMATCH' });
});

test('wsvec accepts only exact per-entry counts, unique integer T vectors and explicit convention', async () => {
  const text = fixture(), binding = bindingFor(text), base = binding;
  const parsed = await inspectWannier90Hr(text, base, { wsvec: { schema: 'wannier90-wsvec-entry-review@1',
    useWsDistance: true, convention: 'added-to-R-before-mesh-phase', entries: [
      ...[0, 1, -1].flatMap((x, index) => [
        { R: [x, 0, 0], m: 1, n: 1, shiftCount: 1, T: [[0, 0, 0]] },
        { R: [x, 0, 0], m: 1, n: 2, shiftCount: 1, T: [[0, 0, 0]] },
        { R: [x, 0, 0], m: 2, n: 1, shiftCount: 1, T: [[0, 0, 0]] },
        { R: [x, 0, 0], m: 2, n: 2, shiftCount: 1, T: [[0, 0, 0]] }
      ])] } });
  assert.equal(parsed.wsvec.entries.length, parsed.rows.length);
  assert.equal(parsed.wsvec.applied, false);
  const badCount = { ...binding, sourceSHA256: hash(text) };
  const badWsvec = { schema: 'wannier90-wsvec-entry-review@1', useWsDistance: true,
    convention: 'added-to-R-before-mesh-phase', entries: Array.from({ length: 12 }, (_, i) => ({
      R: [0, 0, 0], m: i % 2 + 1, n: Math.floor(i / 2) % 2 + 1, shiftCount: 2, T: [[0, 0, 0], [0, 0, 0]]
    })) };
  await assert.rejects(inspectWannier90Hr(text, badCount, { wsvec: badWsvec }), { code: 'WSVEC_UNSUPPORTED' });
  await assert.rejects(inspectWannier90Hr(text, base, { wsvecText: 'unsupported raw form' }), { code: 'WSVEC_UNSUPPORTED' });
});

test('withholds missing rights claims and all three interfaces retain the same bounded evidence', async () => {
  const text = fixture(), input = { text, binding: bindingFor(text) };
  const direct = await inspectWannier90Hr(text, input.binding), native = await inspectWannier90HrNative(input),
    agent = await inspectWannier90HrAgent(input);
  const wire = JSON.parse(await dispatchWannier90HrReview(JSON.stringify({ protocolVersion: 1, requestId: 'w90-control-1',
    method: 'studies.inspectWannier90Hr', arguments: [input] })));
  assert.equal(native.sourceSHA256, direct.sourceSHA256);
  assert.equal(agent.sourceSHA256, direct.sourceSHA256);
  assert.equal(wire.ok, true);
  assert.equal(wire.value.sourceSHA256, direct.sourceSHA256);
  assert.equal(agent.rightsVerified, false);
  assert.equal(agent.modelAdmission, false);
  assert.equal(agent.solverExecuted, false);
});

test('owned workbench mounts the same inspection and keeps rights/model qualification withheld', async () => {
  const controls = new Map();
  for (const name of ['source', 'binding', 'wsvec', 'status', 'output', 'inspect', 'clear'])
    controls.set(name, { value: '', textContent: '', onclick: null });
  const root = { innerHTML: '', querySelector(selector) { return controls.get(selector.match(/"([^"]+)"/u)[1]); } };
  mountWannier90HrReview(root);
  const text = fixture(), binding = bindingFor(text);
  controls.get('source').value = text;
  controls.get('binding').value = JSON.stringify(binding);
  await controls.get('inspect').onclick();
  const result = JSON.parse(controls.get('output').textContent);
  assert.equal(result.sourceSHA256, binding.sourceSHA256);
  assert.equal(result.rights.redistribution, false);
  assert.equal(result.solverExecuted, false);
  controls.get('clear').onclick();
  assert.equal(controls.get('output').textContent, '');
});
