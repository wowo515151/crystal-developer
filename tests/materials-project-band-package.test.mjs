import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonical } from '../packages/imports/src/json.ts';
import { createMaterialsProjectBandPairSelectionPackage, dispatchMaterialsProjectBandPackageAgent,
  reopenMaterialsProjectBandPairSelectionPackage } from '../packages/sdk/src/materials-project-band-package.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
function selection({ materialId = 'mp-149', taskId = 'mp-987654321', energy = 1, source = 'shared', projected = false } = {}) {
  const sourceText = JSON.stringify({ schema: 'mp-projected-band-slice@1', materialId, taskId,
    structureSHA256: sha('ordered structure'), methodSHA256: sha('synthetic method'),
    sourceSHA256: sha(source), rightsSHA256: sha('rights declaration'), sampling: 'line', spin: 'nonpolarized',
    energyUnit: 'eV', energyZero: 'synthetic-zero', coordinateConvention: 'fractional-reciprocal-includes-2pi',
    siteIds: projected ? ['site-a', 'site-b'] : ['site-a'], orbitals: projected ? ['s'] : null,
    kpoints: [[0, 0, 0]], bands: { 1: [[energy]] }, sourceIndices: { bands: [20], kpoints: [70],
      sites: projected ? [2, 7] : [2], orbitals: projected ? [0] : null },
    projections: projected ? { 1: [[[[0.25, 0.75]]]] } : null });
  return { sourceText,
    expected: { materialId, taskId, structureSHA256: sha('ordered structure'), exportSHA256: sha(sourceText) },
    selection: { spin: 'nonpolarized', bandIndex: 0, kIndex: 0,
      siteId: projected ? 'site-a' : null, orbital: projected ? 's' : null } };
}
function ambiguousGroupSelection() {
  const data = { schema: 'mp-projected-band-slice@1', materialId: 'mp-149', taskId: 'mp-987654321',
    structureSHA256: sha('ordered structure'), methodSHA256: sha('synthetic method'), sourceSHA256: sha('group source'),
    rightsSHA256: sha('rights declaration'), sampling: 'line', spin: 'nonpolarized', energyUnit: 'eV',
    energyZero: 'synthetic-zero', coordinateConvention: 'fractional-reciprocal-includes-2pi',
    siteIds: ['site-a', 'site-b'], orbitals: ['s', 'p'], kpoints: [[0, 0, 0]],
    bands: { 1: [[1], [1]] }, sourceIndices: { bands: [20, 21], kpoints: [70], sites: [2, 7], orbitals: [0, 3] },
    projectorDefinition: 'synthetic-projector', projections: { 1: [
      [[[0.1, 0.2], [0.2, 0.3]]], [[[0.4, 0.5], [0.5, 0.6]]]
    ] } };
  const sourceText = JSON.stringify(data);
  const sourceChecks = [
    { siteId: 'site-a', orbital: 's', siteIndex: 0, orbitalIndex: 0, sourceSiteIndex: 2,
      sourceOrbitalIndex: 0, energyEV: 1, rawValue: 0.1 },
    { siteId: 'site-b', orbital: 'p', siteIndex: 1, orbitalIndex: 1, sourceSiteIndex: 7,
      sourceOrbitalIndex: 3, energyEV: 1, rawValue: 0.3 }
  ];
  return { sourceText, expected: { materialId: data.materialId, taskId: data.taskId,
    structureSHA256: data.structureSHA256, exportSHA256: sha(sourceText), sourceSHA256: data.sourceSHA256,
    methodSHA256: data.methodSHA256, rightsSHA256: data.rightsSHA256, sourceChecks,
    projectorDefinition: data.projectorDefinition,
    sourcePoint: { spin: 'nonpolarized', bandIndex: 20, kIndex: 70, sampling: 'line',
      kFractional: [0, 0, 0], energyEV: 1, energyZero: 'synthetic-zero' },
    sourceGroup: { groupId: 'synthetic-doublet', spin: 'nonpolarized', kIndex: 70, siteIndex: 2,
      orbitalIndex: 0, multiplicity: 2, members: [
        { bandIndex: 20, energyEV: 1, rawValue: 0.1 }, { bandIndex: 21, energyEV: 1, rawValue: 0.4 }
      ] } },
    selection: { spin: 'nonpolarized', bandIndex: 0, kIndex: 0, siteId: 'site-a', orbital: 's' } };
}
function structuredSelection({ id = 'structure-a', materialId = 'mp-149', taskId = 'mp-987654321',
  formula = 'SiO', source = 'structured source' } = {}) {
  const structure = { id: id + ':record', kind: 'structure', phaseId: id + ':phase',
    lattice: { vectors: [[3,0,0],[0,3,0],[0,0,3]], unit: 'angstrom', convention: 'row_vectors' },
    sites: [
      { id: id + ':site-a', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 0.5 }, { element: 'O', occupancy: 0.5 }] },
      { id: id + ':site-b', fractional: [0.5,0.5,0.5], species: [{ element: 'Si', occupancy: 1 }] }
    ], periodic: [true,true,true], symmetry: { kind: 'synthetic-fixture', formula } ,
    provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved',
      sources: [], methodId: 'fixture:ordered-structure', methodVersion: '1', inputIds: [],
      limitations: ['Synthetic local geometry control only.'] } };
  const structureText = canonical(structure), structureSHA256 = sha(structureText);
  const sourceText = JSON.stringify({ schema: 'mp-projected-band-slice@1', materialId, taskId,
    structureSHA256, methodSHA256: sha('method ' + id), sourceSHA256: sha(source), rightsSHA256: sha('rights ' + id),
    sampling: 'line', spin: 'nonpolarized', energyUnit: 'eV', energyZero: 'synthetic-zero',
    coordinateConvention: 'fractional-reciprocal-includes-2pi', siteIds: ['ion-a'], orbitals: ['s'],
    kpoints: [[0,0,0]], bands: { 1: [[2]] }, sourceIndices: { bands: [20], kpoints: [70], sites: [5], orbitals: [0] },
    projections: { 1: [[[[0.4]]]] } });
  return { structure, structureText, sourceText, receipt: {
    expected: { materialId, taskId, structureSHA256, exportSHA256: sha(sourceText) },
    selection: { spin: 'nonpolarized', bandIndex: 0, kIndex: 0, siteId: 'ion-a', orbital: 's' } } };
}
async function packageFor(left = selection(), right = selection({ source: 'second' })) {
  return await createMaterialsProjectBandPairSelectionPackage([left, right]);
}
function forgePackage(base, transform) {
  const parsed = JSON.parse(base.text);
  transform(parsed);
  const { integrity, ...body } = parsed;
  parsed.integrity.sha256 = sha(canonical(body));
  return canonical(parsed);
}
const commandPath = fileURLToPath(new URL('../apps/headless/commands/materials-project-bands.mjs', import.meta.url));
function cli(command) {
  return spawnSync(process.execPath, [commandPath, 'agent'], { input: JSON.stringify(command), encoding: 'utf8',
    windowsHide: true, timeout: 10000, env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
}

test('one bounded package exports two checked selection receipts without either raw slice', async () => {
  const first = selection({ projected: true }), second = selection({ materialId: 'mp-302', taskId: 'mp-991122',
    energy: 3, source: 'second', projected: true });
  const exported = await packageFor(first, second);
  assert.ok(exported.bytes <= 65536);
  const body = JSON.parse(exported.text);
  assert.equal(body.sourceInputsIncluded, false);
  assert.deepEqual(body.slots.map(slot => slot.slot), ['first', 'second']);
  assert.equal(JSON.stringify(body).includes(first.sourceText), false);
  assert.equal(JSON.stringify(body).includes(second.sourceText), false);
  assert.equal(JSON.stringify(body).includes('0.75'), false);
  assert.equal(body.slots[0].receipt.expected.exportSHA256, sha(first.sourceText));
  assert.equal(body.slots[1].receipt.expected.exportSHA256, sha(second.sourceText));
  const source = JSON.parse(first.sourceText), receipt = body.slots[0].receipt;
  assert.equal(receipt.expected.sourceSHA256, source.sourceSHA256);
  assert.equal(receipt.expected.methodSHA256, source.methodSHA256);
  assert.equal(receipt.expected.rightsSHA256, source.rightsSHA256);
  assert.deepEqual(receipt.expected.sourcePoint, { spin: 'nonpolarized', bandIndex: 20, kIndex: 70,
    sampling: 'line', kFractional: [0, 0, 0], energyEV: 1, energyZero: 'synthetic-zero' });
  assert.equal(receipt.selection.siteId, 'site-a');
  assert.equal(receipt.selection.orbital, 's');
});

test('cold reopen rebinds each exact source independently and keeps energy, structure and rights limits when projection is absent', async () => {
  const first = selection({ projected: false, energy: 1 });
  const second = selection({ materialId: 'mp-302', taskId: 'mp-991122', projected: false, energy: 3, source: 'second' });
  const exported = await packageFor(first, second);
  const reopened = await reopenMaterialsProjectBandPairSelectionPackage(exported.text, [first.sourceText, second.sourceText]);
  assert.deepEqual(reopened.phases.map(phase => phase.status), ['reopened', 'reopened']);
  assert.deepEqual(reopened.phases.map(phase => phase.energyEV), [1, 3]);
  assert.ok(reopened.phases.every(phase => phase.geometry.structureSHA256 === sha('ordered structure')));
  assert.ok(reopened.phases.every(phase => phase.projection.status === 'unavailable-not-supplied'));
  assert.ok(reopened.phases.every(phase => phase.occupancy.reason === 'NO_OCCUPANCY_AXIS_IN_SLICE'));
  assert.ok(reopened.phases.every(phase => phase.rights.status === 'unverified'));
  assert.ok(reopened.phases.every(phase => phase.motion.velocity.status === 'withheld' && phase.motion.transport.status === 'withheld'));
  assert.equal(reopened.comparison.physicalAgreement, 'not-performed');
  assert.equal(JSON.stringify(reopened).includes(first.sourceText), false);
  assert.equal(JSON.stringify(reopened).includes('projection tensor'), false);
});

test('missing or changed local bytes hold only their slot and preserve a valid sibling', async () => {
  const first = selection({ projected: false }), second = selection({ source: 'second' });
  const exported = await packageFor(first, second);
  const missing = await reopenMaterialsProjectBandPairSelectionPackage(exported.text, [first.sourceText, null]);
  assert.equal(missing.phases[0].status, 'reopened');
  assert.equal(missing.phases[0].energyEV, 1);
  assert.deepEqual(missing.phases[1], { slot: 'second', status: 'held', code: 'SOURCE_NOT_REBOUND',
    sourceBound: false, rights: 'unverified', authority: 'none' });
  const wrong = await reopenMaterialsProjectBandPairSelectionPackage(exported.text, [first.sourceText, second.sourceText + ' ']);
  assert.equal(wrong.phases[0].status, 'reopened');
  assert.equal(wrong.phases[1].status, 'held');
  assert.equal(wrong.phases[1].code, 'STALE_SELECTION');
  const swapped = await reopenMaterialsProjectBandPairSelectionPackage(exported.text, [second.sourceText, first.sourceText]);
  assert.ok(swapped.phases.every(phase => phase.status === 'held' && phase.code === 'STALE_SELECTION'));
});

test('ambiguous degenerate projection group is withheld while both energy and original site/orbital axes survive', async () => {
  const first = ambiguousGroupSelection(), second = selection({ source: 'energy sibling', projected: false });
  const exported = await packageFor(first, second);
  const result = await reopenMaterialsProjectBandPairSelectionPackage(exported.text, [first.sourceText, second.sourceText]);
  assert.equal(result.phases[0].status, 'reopened');
  assert.equal(result.phases[0].energyEV, 1);
  assert.deepEqual(result.phases[0].sourcePosition, { spin: 'nonpolarized', bandIndex: 20, kIndex: 70,
    siteIndex: 2, orbitalIndex: 0 });
  assert.deepEqual(result.phases[0].siteBinding, { siteId: 'site-a', originalSiteIndex: 2,
    species: 'not-supplied-by-band-slice' });
  assert.deepEqual(result.phases[0].group, { status: 'withheld', reason: 'AMBIGUOUS_PROJECTION_ORDER', matched: 2, declared: 2 });
  assert.equal(result.phases[0].projection.axisOrder, 'ambiguous-square');
  assert.equal(result.phases[0].motion.velocity.reason, 'AMBIGUOUS_PROJECTION_ORDER_AND_NO_INDEPENDENT_DERIVATIVE');
  assert.equal(result.phases[0].motion.transport.reason, 'NO_TRANSPORT_MESH_OR_TRANSPORT_METHOD_EVIDENCE');
  assert.equal(result.phases[1].energyEV, 1);
});

test('package digest, slot order, source identity and original selection are closed against edits', async () => {
  const first = selection(), second = selection({ source: 'second' });
  const exported = await packageFor(first, second);
  const whitespace = await reopenMaterialsProjectBandPairSelectionPackage(exported.text + ' ', [first.sourceText, second.sourceText]);
  assert.equal(whitespace.packageIntegrity.status, 'digest-matched');
  const tampered = exported.text.replace('sourceInputsIncluded', 'sourceInputsIncludedEd');
  await assert.rejects(reopenMaterialsProjectBandPairSelectionPackage(tampered, [first.sourceText, second.sourceText]),
    { code: 'PACKAGE_SHAPE' });
  const reordered = forgePackage(exported, value => value.slots.reverse());
  await assert.rejects(reopenMaterialsProjectBandPairSelectionPackage(reordered, [first.sourceText, second.sourceText]),
    { code: 'PACKAGE_SHAPE' });
  const duplicate = forgePackage(exported, value => { value.slots[1] = structuredClone(value.slots[0]); });
  await assert.rejects(reopenMaterialsProjectBandPairSelectionPackage(duplicate, [first.sourceText, second.sourceText]),
    { code: 'PACKAGE_SHAPE' });
  const changed = forgePackage(exported, value => { value.slots[0].receipt.expected.inspectionSHA256 = sha('stale inspected selection'); });
  const stale = await reopenMaterialsProjectBandPairSelectionPackage(changed, [first.sourceText, second.sourceText]);
  assert.equal(stale.phases[0].status, 'held');
  assert.equal(stale.phases[0].code, 'STALE_SELECTION');
  assert.equal(stale.phases[1].status, 'reopened');
});

test('cold reopen renders only digest-bound local cell and ordered sites, with explicit mapped occupancy', async () => {
  const first = structuredSelection(), second = structuredSelection({ id: 'structure-b', materialId: 'mp-302',
    taskId: 'mp-991122', source: 'second' });
  const exported = await packageFor({ ...first.receipt, sourceText: first.sourceText },
    { ...second.receipt, sourceText: second.sourceText });
  const geometry = entry => ({ structureText: entry.structureText,
    siteMappings: [{ sourceSiteIndex: 5, structureSiteIndex: 0, structureSiteId: entry.structure.sites[0].id }] });
  const result = await reopenMaterialsProjectBandPairSelectionPackage(exported.text,
    [first.sourceText, second.sourceText], undefined, [geometry(first), geometry(second)]);
  assert.deepEqual(result.phases.map(phase => phase.status), ['reopened', 'reopened']);
  assert.deepEqual(result.phases.map(phase => phase.energyEV), [2, 2]);
  assert.equal(result.phases[0].geometry.status, 'verified-local-structure-digest');
  assert.equal(result.phases[0].geometry.ordered, false);
  assert.deepEqual(result.phases[0].geometry.cell.vectors, first.structure.lattice.vectors);
  assert.deepEqual(result.phases[0].geometry.sites[0], { index: 0, id: first.structure.sites[0].id,
    fractional: [0,0,0], species: [{ element: 'Si', occupancy: 0.5 }, { element: 'O', occupancy: 0.5 }] });
  assert.deepEqual(result.phases[0].geometry.siteAttribution,
    { status: 'caller-mapping-matched', sourceSiteIndex: 5, structureSiteIndex: 0,
      siteId: first.structure.sites[0].id, mappingAuthority: 'caller-declared-only' });
  assert.deepEqual(result.phases[0].siteBinding.species, first.structure.sites[0].species);
  assert.deepEqual(result.phases[0].occupancy.values, first.structure.sites[0].species);
  assert.equal(JSON.stringify(result).includes(first.structureText), false);
  assert.equal(exported.text.includes(first.structureText), false);
  const command = { protocolVersion: 1, requestId: 'geometry-reopen', method: 'catalogue.materials-project-band-package',
    arguments: [{ operation: 'reopen', packageText: exported.text, sourceTexts: [first.sourceText, second.sourceText],
      structureEvidence: [geometry(first), geometry(second)] }] };
  const agent = JSON.parse(await dispatchMaterialsProjectBandPackageAgent(JSON.stringify(command)));
  assert.equal(agent.ok, true);
  assert.deepEqual(agent.value, result);
  const commandLine = cli(command);
  assert.equal(commandLine.status, 0, commandLine.stderr);
  assert.deepEqual(JSON.parse(commandLine.stdout), agent);
});

test('same-species site reordering, wrong explicit mapping, and cross-phase structure substitution are withheld per slot', async () => {
  const first = structuredSelection(), second = structuredSelection({ id: 'structure-b', materialId: 'mp-302',
    taskId: 'mp-991122', source: 'second' });
  first.structure.sites.forEach(site => { site.species = [{ element: 'Si', occupancy: 1 }]; });
  first.structureText = canonical(first.structure);
  const firstSlice = JSON.parse(first.sourceText);
  firstSlice.structureSHA256 = sha(first.structureText);
  first.sourceText = JSON.stringify(firstSlice);
  first.receipt.expected.structureSHA256 = firstSlice.structureSHA256;
  first.receipt.expected.exportSHA256 = sha(first.sourceText);
  const exported = await packageFor({ ...first.receipt, sourceText: first.sourceText },
    { ...second.receipt, sourceText: second.sourceText });
  const map = entry => ({ structureText: entry.structureText,
    siteMappings: [{ sourceSiteIndex: 5, structureSiteIndex: 0, structureSiteId: entry.structure.sites[0].id }] });
  const reordered = structuredClone(first.structure);
  reordered.sites.reverse();
  const moved = { structureText: canonical(reordered), siteMappings: map(first).siteMappings };
  const wrongSite = { structureText: first.structureText,
    siteMappings: [{ sourceSiteIndex: 5, structureSiteIndex: 1, structureSiteId: first.structure.sites[0].id }] };
  const substituted = await reopenMaterialsProjectBandPairSelectionPackage(exported.text,
    [first.sourceText, second.sourceText], undefined, [moved, map(first)]);
  assert.equal(substituted.phases[0].energyEV, 2);
  assert.equal(substituted.phases[0].geometry.reason, 'ORDERED_STRUCTURE_DIGEST_MISMATCH');
  assert.equal(substituted.phases[1].geometry.status, 'withheld');
  const disputed = await reopenMaterialsProjectBandPairSelectionPackage(exported.text,
    [first.sourceText, second.sourceText], undefined, [wrongSite, map(second)]);
  assert.equal(disputed.phases[0].energyEV, 2);
  assert.equal(disputed.phases[0].geometry.status, 'verified-local-structure-digest');
  assert.equal(disputed.phases[0].geometry.siteAttribution.reason, 'MAPPED_SITE_INDEX_ID_DISAGREEMENT');
  assert.equal(disputed.phases[1].geometry.status, 'verified-local-structure-digest');
});

test('bounded serialized agent and existing headless command share export and cold reopen behavior', async () => {
  const first = selection({ projected: false }), second = selection({ source: 'second', projected: false });
  const exportCommand = { protocolVersion: 1, requestId: 'pair-export', method: 'catalogue.materials-project-band-package',
    arguments: [{ operation: 'export', requests: [first, second] }] };
  const direct = JSON.parse(await dispatchMaterialsProjectBandPackageAgent(JSON.stringify(exportCommand)));
  assert.equal(direct.ok, true);
  const cliOutput = cli(exportCommand);
  assert.equal(cliOutput.status, 0, cliOutput.stderr);
  assert.deepEqual(JSON.parse(cliOutput.stdout), direct);
  const packageText = direct.value.text;
  const reopenCommand = { protocolVersion: 1, requestId: 'pair-reopen', method: 'catalogue.materials-project-band-package',
    arguments: [{ operation: 'reopen', packageText, sourceTexts: [first.sourceText, null] }] };
  const agent = JSON.parse(await dispatchMaterialsProjectBandPackageAgent(JSON.stringify(reopenCommand)));
  assert.equal(agent.ok, true);
  assert.deepEqual(agent.value.phases.map(phase => phase.status), ['reopened', 'held']);
  const reopenedCli = cli(reopenCommand);
  assert.equal(reopenedCli.status, 0, reopenedCli.stderr);
  assert.deepEqual(JSON.parse(reopenedCli.stdout), agent);
});
