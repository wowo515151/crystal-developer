import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inspectRetainedStructure } from '../../packages/sdk/src/retained-structure-native.mjs';
import { projectRetainedGeometry } from '../../packages/sdk/src/retained-geometry-native.mjs';
import { executeRetainedReciprocalPlane, recheckRetainedPlaneHistory,
  recheckRetainedPlaneHistoryEnvelope } from '../../packages/sdk/src/retained-reciprocal-plane-native.mjs';
import { dispatchRetainedReciprocalPlaneAgent } from '../../packages/sdk/src/retained-reciprocal-plane-agent.mjs';
import { compareRetainedCell, inspectDeclaredOrbitalBasis, inspectSuppliedBandRows } from '../../packages/sdk/src/retained-cell-correspondence-native.mjs';
import { dispatchRetainedCellCorrespondenceAgent, dispatchDeclaredOrbitalBasisAgent, dispatchSuppliedBandRowsAgent } from '../../packages/sdk/src/retained-cell-correspondence-agent.mjs';
import { inspectRetainedElectronicCandidates } from '../../packages/sdk/src/retained-electronic-candidates-native.mjs';
import { dispatchRetainedElectronicCandidatesAgent } from '../../packages/sdk/src/retained-electronic-candidates-agent.mjs';
import { inspectRetainedElectronicEligibility } from '../../packages/sdk/src/retained-electronic-eligibility-native.mjs';
import { dispatchRetainedElectronicEligibilityAgent } from '../../packages/sdk/src/retained-electronic-eligibility-agent.mjs';
import { inspectRetainedElectronicChooser } from '../../packages/sdk/src/retained-electronic-chooser-native.mjs';
import { dispatchRetainedElectronicChooserAgent } from '../../packages/sdk/src/retained-electronic-chooser-agent.mjs';
import { validateRetainedElectronicChooserCatalogue } from '../../apps/headless/src/retained-electronic-chooser.ts';
import { planRetainedElectronicInputEdit, retainedElectronicFreshnessForIdentity } from '../../apps/web/owned-workbench/retained-electronic-invalidation.mjs';
import { canonicalPackJson } from '../../packages/data/src/pack.ts';
import { inspectJson } from '../../packages/contracts/src/json.ts';
const sha = x => createHash('sha256').update(x).digest('hex');
const command = value => JSON.stringify({ protocolVersion: 1, requestId: 'plane-test', method: 'catalogue.reciprocal-plane', arguments: [value] });
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const close = (a, b) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), 'reciprocal duality tolerance');

export async function runRetainedReciprocalPlaneCases(step) {
  const listing = await inspectRetainedStructure({ operation: 'list' });
  const id = name => {
    const matches = listing.structures.filter(x => x.structureId.endsWith(':' + name + ':structure'));
    assert.equal(matches.length, 1); return matches[0].structureId;
  };
  const selections = [['JVASP-1002',[1,0,0]],['JVASP-10076',[0,1,0]],['JVASP-1219',[1,1,1]]];
  await step('retained-electronic-candidate-browse-lookup-and-method-filter', async () => {
    const browse = await inspectRetainedElectronicCandidates({ operation: 'browse' });
    assert.equal(browse.rows.length, 28);
    assert.deepEqual(browse.coverage, { requested: 28, retained: 28, filenameMatches: 3, missingFilenames: 25,
      archivesInspected: 0, orbitalEvidenceVerified: 0, modelsAdmitted: 0, physicallyValidated: 0 });
    assert.equal(new Set(browse.rows.map(row => row.structureId)).size, 28);
    for (const row of browse.rows) assert.match(row.blocker, row.candidate ? /Archive unopened/ : /No exact filename/);
    const routedBrowse = JSON.parse(await dispatchRetainedElectronicCandidatesAgent(JSON.stringify({
      protocolVersion: 1, requestId: 'method-coverage', method: 'catalogue.electronic-candidates',
      arguments: [{ operation: 'browse' }] })));
    assert.equal(routedBrowse.ok, true);
    assert.deepEqual(routedBrowse.value, browse);
    assert.equal(browse.modelAdmissionCount, 0);
    assert.deepEqual(browse.rows.filter(row => row.candidate).map(row => row.id).sort(), ['JVASP-1002','JVASP-48','JVASP-5']);
    assert.equal(browse.rows.filter(row => !row.candidate).length, 25);
    const filtered = await inspectRetainedElectronicCandidates({ operation: 'filter', method: 'JARVIS-WTB 3D v1', candidatesOnly: true });
    assert.deepEqual(filtered.rows.map(row => row.id), ['JVASP-1002','JVASP-48','JVASP-5']);
    assert.equal(filtered.rows[0].candidate.referenceUrl, 'https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html');
    assert.equal(filtered.rows[0].candidate.referenceSHA256, '5fd22f8c754d2803a8992baf4f49465d5267ea647a5dd2a2dd3ed42ac2319b6b');
    assert.equal(filtered.rows[0].candidate.functional, 'optB88-vdW');
    assert.equal(filtered.rows[0].candidate.md5, '654b4324d65abeb58c013c1ef19db582');
    assert.deepEqual(filtered.rows.map(row => row.candidate.rights.sourceArticle), [12473168, 12473168, 12473168]);
    assert.deepEqual(filtered.rows.map(row => row.candidate.rights.dataCiteDeclaration.identifier), ['cc-by-4.0', 'cc-by-4.0', 'cc-by-4.0']);
    assert.deepEqual(filtered.rows.map(row => row.candidate.rights.figshareLicense.licenseId), [null, null, null]);
    assert.deepEqual(filtered.rows.map(row => row.candidate.rights.articleTitle), [null, null, null]);
    const unsupported = await inspectRetainedElectronicCandidates({ operation: 'filter', method: 'unregistered-method', candidatesOnly: true });
    assert.equal(unsupported.status, 'unsupported-method');
    assert.deepEqual(unsupported.rows, []);
    await assert.rejects(inspectRetainedElectronicCandidates({ operation: 'browse', modelAdmissionCount: 1 }), { code: 'VALIDATION_FAILED' });
    const missing = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-404' });
    assert.equal(missing.status, 'no-match');
    assert.equal(missing.row, null);
    const sameFormulaControl = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-104' });
    const listedTiO2 = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-5' });
    assert.equal(sameFormulaControl.row.formula, listedTiO2.row.formula);
    assert.equal(sameFormulaControl.row.sites, listedTiO2.row.sites);
    assert.equal(sameFormulaControl.row.candidate, null);
    assert.equal(listedTiO2.row.candidate.id, 'JVASP-5');
    const unlistedSilicon = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-7577' });
    const listedSilicon = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-1002' });
    assert.equal(unlistedSilicon.row.formula, listedSilicon.row.formula);
    assert.equal(unlistedSilicon.row.candidate, null);
    const search = async (text, availability = 'all', formula = '') => {
      const request = { operation:'search', text, availability, formula };
      const direct = await inspectRetainedElectronicCandidates(request);
      const response = JSON.parse(await dispatchRetainedElectronicCandidatesAgent(JSON.stringify({
        protocolVersion: 1, requestId: 'crystal-search', method: 'catalogue.electronic-candidates', arguments: [request]
      })));
      assert.equal(response.ok, true);
      assert.deepEqual(response.value, direct);
      assert.equal(direct.schema, 'retained-electronic-search@1');
      assert.equal(direct.catalogueSize, 28);
      assert.equal(direct.modelAdmissionCount, 0);
      assert.equal(direct.coverage.retained, direct.rows.length);
      assert.equal(direct.coverage.filenameMatches, direct.rows.filter(row => row.candidate).length);
      assert.deepEqual(direct.rows, browse.rows.filter(row => direct.rows.some(hit => hit.structureId === row.structureId)));
      return direct.rows.map(row => row.id);
    };
    for (const row of filtered.rows) {
      const number = String(row.candidate.fileId);
      assert.deepEqual(await search('file: ' + number), [row.id]);
      assert.deepEqual(await search('file:' + number, 'absent'), []);
      assert.deepEqual(await search('file:' + number.slice(0,-1)), []);
    }
    assert.deepEqual(await search('elements:Ti O', 'listed'), [listedTiO2.row.id]);
    assert.deepEqual(await search('elements:o Ti Ti', 'absent', listedTiO2.row.formula), [sameFormulaControl.row.id]);
    assert.equal((await search('elements:C')).length, 2);
    assert.equal((await search('elements:Ca Ti')).length, 2);
    assert.equal((await search('elements:O Ti')).length, 6);
    assert.deepEqual(await search('elements:Ti O', 'listed', listedSilicon.row.formula), []);
    assert.deepEqual(await search('elements:TiO2'), []);
    assert.deepEqual(await search('elements:ſi'), []);
    assert.deepEqual(await search('elements:Ti O', 'absent', 'TiO2-missing'), []);
    assert.deepEqual(await search('elements:'), []);
    const small = browse.rows.filter(row => row.sites >= 2 && row.sites <= 6);
    assert.deepEqual(await search('sites:2..6'), small.map(row => row.id));
    assert.deepEqual(await search('sites:2', 'listed'), browse.rows.filter(row => row.sites === 2 && row.candidate).map(row => row.id));
    assert.deepEqual(await search('sites: 1..12', 'absent'), browse.rows.filter(row => row.sites <= 12 && !row.candidate).map(row => row.id));
    assert.deepEqual(await search('only:Si', 'listed'), [listedSilicon.row.id]);
    assert.deepEqual(await search('only: ti O ti', 'listed'), [listedTiO2.row.id]);
    const binary = await search('only:O Ti');
    assert.ok(binary.includes(listedTiO2.row.id) && binary.includes(sameFormulaControl.row.id));
    assert.ok(binary.length < (await search('elements:Ti O')).length);
    assert.deepEqual(await search('only:O Ti', 'absent'), binary.filter(id => !filtered.rows.some(row => row.id === id)));
    for (const bad of ['sites:', 'sites:0', 'sites:1.2', 'sites:0002', 'sites:4..1', 'sites:2..',
        'sites:1e1', 'sites:1..3..4', 'only:', 'only:TiO2', 'only:Si 2']) assert.deepEqual(await search(bad), [], bad);
    assert.deepEqual(await search(''), browse.rows.map(row => row.id));
    const example = { operation:'search', text:'elements:Si', availability:'all', formula:'' };
    for (const invalid of [{ ...example, url:'https://invalid.example' }, { ...example, text:'x'.repeat(65) },
        { ...example, availability:'qualified' }, { ...example, formula:null }, { ...example, text:['Ti'] },
        { ...example, modelAdmissionCount:1 }, { operation:'search', text:'elements:Si' }]) {
      await assert.rejects(inspectRetainedElectronicCandidates(invalid), { code:'VALIDATION_FAILED' });
      const denied = JSON.parse(await dispatchRetainedElectronicCandidatesAgent(JSON.stringify({
        protocolVersion:1, requestId:'invalid-search', method:'catalogue.electronic-candidates', arguments:[invalid] })));
      assert.equal(denied.ok, false);
      assert.equal(denied.error.code, 'VALIDATION_FAILED');
    }
    await assert.rejects(inspectRetainedElectronicCandidates(example, AbortSignal.abort()), { code:'CANCELLED' });
    const command = JSON.stringify({ protocolVersion: 1, requestId: 'electronic-test', method: 'catalogue.electronic-candidates',
      arguments: [{ operation: 'filter', method: 'JARVIS-WTB 3D v1', candidatesOnly: true }] });
    const agent = JSON.parse(await dispatchRetainedElectronicCandidatesAgent(command));
    assert.equal(agent.ok, true);
    assert.deepEqual(agent.value, filtered);
  });
  await step('retained-electronic-method-and-record-first-agent-chooser', async () => {
    const scope = { text: '', formula: '', availability: 'all' };
    const browse = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'orbital', structureId: null, scope });
    assert.equal(browse.schema, 'retained-electronic-chooser@1');
    assert.equal(browse.choices.length, 28);
    const retainedRows = await inspectRetainedStructure({ operation: 'list' });
    assert.deepEqual(browse.choices.map(row => [row.structureId,row.id,row.formula,row.sites]),
      retainedRows.structures.map(row => [row.structureId,row.structureId.split(':').at(-2),row.formula,row.sites]));
    assert.equal(browse.coverage.methodMatches, 3);
    assert.equal(browse.controls.modelAdmissionCount, 0);
    assert.equal(browse.controls.archiveAcquisition, false);
    assert.equal(browse.output.availability, 'needs-supplied-metadata');
    assert.match(browse.selection.firstMissing, /Select an exact retained structure ID/);
    assert.equal(browse.controls.callerProof, 'not-provided-by-discovery; separate source-bound validation required');
    assert.match(browse.scope, /First missing prerequisite: Select an exact retained structure ID/);
    assert.equal(browse.methodIdentity.id, 'JARVIS-WTB 3D v1');
    const method = await inspectRetainedElectronicChooser({ mode: 'method-first', output: 'orbital', structureId: null, scope });
    assert.deepEqual(method.choices.map(row => row.id).sort(), ['JVASP-1002', 'JVASP-48', 'JVASP-5']);
    for (const { id, candidate } of method.choices) {
      assert.equal(candidate.article.doi, '10.6084/m9.figshare.12473168.v1');
      assert.equal(candidate.article.memberScopeStatus, 'unverified');
      assert.equal(candidate.article.redistribution, 'not-established');
      assert.deepEqual(candidate.evidence, {
        directory: id === 'JVASP-1002' ? 'redirect-withheld' : 'uninspected',
        calculationId: null, siteMapping: null, orbitalBasis: null, spinConvention: null,
        eligibility: 'reference-only'
      });
    }
    const selected = browse.choices.find(row => row.id === 'JVASP-1002');
    const exact = await inspectRetainedElectronicChooser({ mode: 'method-first', output: 'spectrum', structureId: selected.structureId, scope });
    assert.equal(exact.selection.status, 'exact-match');
    assert.equal(exact.selection.record.structureId, selected.structureId);
    assert.equal(exact.output.unit, 'eV interval; state counts');
    assert.match(exact.selection.firstMissing, /site- and orbital-resolved energies and state counts/);
    assert.match(exact.selection.firstMissing, /no archive bytes have been verified/);
    assert.match(exact.selection.firstMissing, /Member rights and reuse terms are independently unverified/);
    assert.equal(exact.controls.callerProof, 'not-provided-by-discovery; separate source-bound validation required');
    assert.match(exact.scope, /First missing prerequisite: .*no archive bytes have been verified/);
    assert.doesNotMatch(exact.scope, /First missing prerequisite: First missing input:/);
    const wrongMethodSelection = await inspectRetainedElectronicChooser({ mode: 'method-first', output: 'orbital',
      structureId: browse.choices.find(row => row.id === 'JVASP-104').structureId, scope });
    assert.equal(wrongMethodSelection.selection.status, 'method-not-listed-for-exact-record');
    assert.match(wrongMethodSelection.selection.firstMissing, /no JARVIS-WTB 3D v1 filename match/);
    assert.match(wrongMethodSelection.selection.firstMissing, /record-first supplied-input route still accepts this exact record/);
    assert.match(wrongMethodSelection.selection.firstMissing, /calculation-bound band energies and per-state orbital projections/);
    assert.doesNotMatch(wrongMethodSelection.selection.firstMissing, /Choose an exact listed record or use record-first selection/);
    const recordFirstNoncandidate = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'orbital',
      structureId: browse.choices.find(row => row.id === 'JVASP-104').structureId, scope });
    assert.match(recordFirstNoncandidate.selection.firstMissing, /no indexed JARVIS-WTB 3D v1 candidate/);
    assert.match(recordFirstNoncandidate.selection.firstMissing, /record-first supplied-input route still accepts it/);
    assert.match(recordFirstNoncandidate.selection.firstMissing, /calculation-bound band energies and per-state orbital projections/);
    assert.doesNotMatch(recordFirstNoncandidate.selection.firstMissing, /choose an exact listed record or use record-first selection/);
    const unavailableRecord = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'orbital',
      structureId: 'jarvis:v11:missing:JVASP-404:structure', scope });
    assert.equal(unavailableRecord.selection.status, 'exact-record-not-in-current-scope');
    const unsupported = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'transport', structureId: selected.structureId, scope });
    assert.equal(unsupported.output.availability, 'scoped-unsupported');
    assert.equal(unsupported.selection.status, 'exact-match');
    assert.match(unsupported.selection.firstMissing, /No supported input route is defined/);
    const availableNow = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'catalogue', structureId: null, scope });
    assert.equal(availableNow.output.availability, 'available-now');
    assert.equal(availableNow.choices.length, 28);
    const structureRoute = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'catalogue', structureId: selected.structureId, scope });
    assert.match(structureRoute.selection.firstMissing, /verified structure geometry/);
    assert.match(structureRoute.selection.firstMissing, /no electronic calculation route/);
    const filtered = await inspectRetainedElectronicChooser({ mode: 'record-first', output: 'density', structureId: selected.structureId,
      scope: { text: '', formula: 'TiO2', availability: 'absent' } });
    assert.equal(filtered.selection.status, 'exact-record-not-in-current-scope');
    const methodScoped = await inspectRetainedElectronicChooser({ mode: 'method-first', output: 'orbital', structureId: selected.structureId,
      scope: { text: '', formula: '', availability: 'listed' } });
    assert.equal(methodScoped.selection.status, 'exact-match');
    const request = { mode: 'method-first', output: 'orbital', structureId: null, scope };
    for (const text of ['  only: Ti O ', '\telements:O Ti']) {
      const titanium = await inspectRetainedElectronicChooser({ ...request, scope: { ...scope, text } });
      assert.deepEqual(titanium.choices.map(row => row.id), ['JVASP-5']);
    }
    const response = JSON.parse(await dispatchRetainedElectronicChooserAgent(JSON.stringify({ protocolVersion: 1,
      requestId: 'chooser-agent', method: 'catalogue.electronic-chooser', arguments: [request] })));
    assert.equal(response.ok, true);
    assert.deepEqual(response.value, method);
    const denied = async command => JSON.parse(await dispatchRetainedElectronicChooserAgent(JSON.stringify(command)));
    for (const invalid of [
      { ...request, mode: ['method-first'] },
      { ...request, output: 'unknown' }, { ...request, structureId: 'JVASP/1002' },
      JSON.parse('{"mode":"method-first","output":"orbital","structureId":null,"scope":{"availability":"all","formula":"","text":"","__proto__":{"bad":true}}}'),
      { ...request, scope: { ...scope, extra: true } }
    ]) assert.equal((await denied({ protocolVersion: 1, requestId: 'bad', method: 'catalogue.electronic-chooser', arguments: [invalid] })).ok, false);
    assert.equal((await dispatchRetainedElectronicChooserAgent(' '.repeat(8193))).includes('RESOURCE_LIMIT'), true);
    assert.equal(JSON.parse(await dispatchRetainedElectronicChooserAgent(JSON.stringify({ protocolVersion: 1, requestId: 'cancel',
      method: 'catalogue.electronic-chooser', arguments: [request] }), AbortSignal.abort())).error.code, 'CANCELLED');
    assert.throws(() => validateRetainedElectronicChooserCatalogue({ structures: [] }), { code: 'DATA_CORRUPT' });
    assert.throws(() => validateRetainedElectronicChooserCatalogue({ pack: {}, structures: null }), { code: 'DATA_CORRUPT' });
  });
  await step('owned-workbench-electronic-typed-invalidation-preview', async () => {
    const identity = { projectId: 'hosted-synthetic-study', projectRevision: 3,
      structureId: id('JVASP-5'), structureSHA256: 'a'.repeat(64), packSHA256: 'b'.repeat(64) };
    const edit = { beforeSHA256: 'c'.repeat(64), afterSHA256: 'd'.repeat(64) };
    const projection = await planRetainedElectronicInputEdit(identity, { ...edit, input: 'projectionInput' });
    assert.equal(projection.studyIdentity.structureId, identity.structureId);
    assert.deepEqual(projection.plan.invalidated.map(row => row.nodeId),
      ['projection', 'density', 'densityView', 'spectrum', 'spectrumView', 'motion']);
    assert.equal(projection.retention.plane.status, 'independent-of-declared-input-changes');
    assert.equal(projection.retention.density.status, 'stale');
    assert.deepEqual(retainedElectronicFreshnessForIdentity(identity, { ...identity }), { status: 'freshly-rechecked' });
    assert.equal(retainedElectronicFreshnessForIdentity(identity,
      { ...identity, projectRevision: identity.projectRevision + 1 }).code, 'STALE_SELECTION');
    const density = await planRetainedElectronicInputEdit(identity, { ...edit, input: 'stateDensityInput' });
    assert.deepEqual(density.plan.invalidated.map(row => row.nodeId), ['density', 'densityView']);
    assert.equal(density.retention.spectrum.integrityRecheckRequired, true);
    const structure = await planRetainedElectronicInputEdit(identity, { ...edit, input: 'structure' });
    assert.equal(structure.plan.invalidated.length, 10);
  });
  await step('installed-sdk-example-projection-and-plane', async () => {
    const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-104:structure';
    const catalogue = await inspectRetainedStructure({ operation: 'list' });
    assert.equal(catalogue.pack.id, 'crystal:real:curated-v1');
    assert.equal(catalogue.structures.filter(value => value.structureId === structureId).length, 1);
    const selected = await inspectRetainedStructure({ operation: 'inspect', structureId });
    assert.equal(selected.structure.id, structureId);
    assert.equal(selected.structure.sites.length, 6);
    assert.match(selected.structureSHA256, /^[a-f0-9]{64}$/);
    assert.equal(selected.sources.some(source => source.id === 'jarvis-dft-6815699-v11'
      && source.license === 'CC BY 4.0'
      && source.licenseURL === 'https://creativecommons.org/licenses/by/4.0/'), true);
    const millerIndices = [0, 1, 0];
    const screen = await projectRetainedGeometry({ structureIds: [structureId], millerIndices });
    assert.equal(screen.scope, 'operator-input-projection-only');
    assert.equal(screen.operatorExecution, 'not-run');
    assert.equal(screen.entries.length, 1);
    assert.equal(screen.entries[0].status, 'projected');
    assert.equal(screen.entries[0].structureId, structureId);
    assert.deepEqual(screen.entries[0].operatorInput.millerIndices, millerIndices);
    const observation = await executeRetainedReciprocalPlane({ structureId, millerIndices });
    assert.equal(observation.operatorExecution, 'completed');
    assert.equal(observation.measuredPropertyInheritance, false);
    const result = observation.result;
    const projection = result.inputs.projection;
    const node = result.outputs[0];
    assert.equal(projection.source.structureId, structureId);
    assert.equal(projection.source.structureSHA256, selected.structureSHA256);
    assert.deepEqual(projection.source.pack, selected.pack);
    assert.equal(projection.bindingSHA256, sha(canonicalPackJson({ source: projection.source,
      operatorInput: projection.operatorInput, mapping: projection.geometry.siteMapping })));
    assert.equal(node.status, 'succeeded');
    assert.equal(node.receipt.method, 'first-party-cell-reciprocal-plane@1');
    assert.equal(node.receipt.projectionSHA256, projection.bindingSHA256);
    assert.deepEqual(node.artifact.value.plane.millerIndices, millerIndices);
    assert.equal(node.artifact.sha256, sha(canonicalPackJson(node.artifact.value)));
    assert.equal(node.artifact.value.projectionSHA256, projection.bindingSHA256);
    const agent = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(command({ structureId, millerIndices })));
    assert.equal(agent.ok, true);
    assert.deepEqual(agent.value, observation);
  });
  await step('source-bound-plane-and-sdk-agent', async () => {
    for (const [name, millerIndices] of selections) {
      const request = { structureId: id(name), millerIndices };
      const response = await executeRetainedReciprocalPlane(request);
      const result = response.result, node = result.outputs[0], input = result.inputs.projection;
      assert.equal(response.operatorExecution, 'completed'); assert.equal(response.measuredPropertyInheritance, false);
      assert.equal(node.status, 'succeeded');
      assert.equal(node.receipt.method, 'first-party-cell-reciprocal-plane@1');
      assert.equal(node.receipt.projectionSHA256, input.bindingSHA256);
      assert.equal(input.bindingSHA256, sha(canonicalPackJson({ source: input.source, operatorInput: input.operatorInput, mapping: input.geometry.siteMapping })));
      const original = await inspectRetainedStructure({ operation: 'inspect', structureId: request.structureId });
      assert.equal(input.source.structureSHA256, original.structureSHA256);
      assert.deepEqual(input.source.pack, original.pack);
      const plane = node.artifact.value.plane;
      assert.deepEqual(plane.millerIndices, millerIndices);
      for (const [axis, vector] of original.structure.lattice.vectors.entries())
        close(dot(vector, plane.reciprocalVectorAngstromInv), millerIndices[axis]);
      close(plane.dSpacingAngstrom * plane.reciprocalMagnitudeAngstromInv, 1);
      assert.equal(node.artifact.sha256, sha(canonicalPackJson(node.artifact.value)));
      const agent = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(command(request)));
      assert.equal(agent.ok, true); assert.deepEqual(agent.value, response);
    }
  });
  await step('explicit-retained-history-recheck-native-and-agent', async () => {
    const structureId = id('JVASP-104'), millerIndices = [0, 1, 0];
    const live = await executeRetainedReciprocalPlane({ structureId, millerIndices });
    const projection = live.result.inputs.projection, artifact = live.result.outputs[0].artifact;
    const pack = { id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
      manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
    const retained = { structureId, millerIndices, sourceBinding: projection.bindingSHA256, state: 'completed',
      distance: artifact.value.plane.dSpacingAngstrom, unit: 'angstrom', digest: artifact.sha256, pack };
    const request = { current: { structureId, millerIndices }, retained };
    const matched = await recheckRetainedPlaneHistory(request);
    assert.equal(matched.state, 'matched'); assert.equal(matched.executed, true);
    assert.equal(matched.trust, 'caller-unverified'); assert.equal(matched.current.digest, artifact.sha256);
    const envelope = JSON.stringify({ protocolVersion: 1, requestId: 'history-test',
      method: 'catalogue.retained-plane-history-recheck', arguments: [request] });
    const commandValue = JSON.parse(envelope);
    assert.equal(inspectJson(commandValue, { maxBytes: 4096, maxDepth: 6, maxNodes: 32 }).nodes, 27);
    const agent = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(envelope));
    assert.equal(agent.ok, true); assert.deepEqual(agent.value, matched);
    const overBudget = structuredClone(commandValue);
    overBudget.arguments[0].retained.padding = [null, null, null, null, null];
    const rejected = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(JSON.stringify(overBudget)));
    assert.equal(rejected.ok, false); assert.equal(rejected.method, commandValue.method);
    assert.equal(rejected.error.code, 'RESOURCE_LIMIT');

    const alteredArtifact = structuredClone(artifact);
    alteredArtifact.value.plane.dSpacingAngstrom += 0.125;
    const altered = await recheckRetainedPlaneHistory({ current: request.current, retained: { ...retained,
      distance: alteredArtifact.value.plane.dSpacingAngstrom, digest: sha(canonicalPackJson(alteredArtifact.value)) } });
    assert.equal(altered.state, 'different'); assert.equal(altered.reason, 'distance-or-artifact-differs');
    assert.equal(altered.previous.digest, sha(canonicalPackJson(alteredArtifact.value)));

    const pending = await recheckRetainedPlaneHistory({ current: request.current, retained: { ...retained,
      state: 'pending', distance: null, unit: null, digest: null } });
    assert.equal(pending.state, 'unknown'); assert.equal(pending.executed, false); assert.equal(pending.reason, 'previous-pending');
    const excluded = await recheckRetainedPlaneHistory({ current: request.current, retained: { ...retained,
      state: 'excluded', distance: null, unit: null, digest: null } });
    assert.equal(excluded.state, 'unknown'); assert.equal(excluded.executed, false);
    const mismatch = await recheckRetainedPlaneHistory({ current: request.current, retained: { ...retained,
      millerIndices: [1, 0, 0] } });
    assert.equal(mismatch.state, 'unknown'); assert.equal(mismatch.executed, false);
    const changedBinding = await recheckRetainedPlaneHistory({ current: request.current, retained: { ...retained,
      sourceBinding: '0'.repeat(64) } });
    assert.equal(changedBinding.state, 'unknown'); assert.equal(changedBinding.executed, true);
    assert.equal(changedBinding.reason, 'source-selection-binding-changed');
  });
  await step('owned-history-envelope-recheck-current-only-and-bounded-agent', async () => {
    const millerIndices = [0, 1, 0];
    const listing = await inspectRetainedStructure({ operation: 'list' });
    const screen = await projectRetainedGeometry({ structureIds: listing.structures.map(row => row.structureId), millerIndices });
    const chosenId = id('JVASP-104');
    const live = await executeRetainedReciprocalPlane({ structureId: chosenId, millerIndices });
    const artifact = live.result.outputs[0].artifact;
    const rows = await Promise.all(screen.entries.map(async entry => {
      const applicable = entry.status === 'projected';
      const selected = entry.structureId === chosenId;
      const distance = selected ? artifact.value.plane.dSpacingAngstrom : null;
      const digest = selected ? artifact.sha256 : null;
      return { structureId: entry.structureId, sites: listing.structures.find(row => row.structureId === entry.structureId).sites,
        applicable, reason: applicable ? null : entry.reason ?? null, binding: entry.bindingSHA256 ?? null,
        state: selected ? 'completed' : applicable ? 'pending' : 'excluded', distance,
        digest, unit: selected ? 'angstrom' : null,
        valueBindingSHA256: selected ? sha(canonicalPackJson({ schema: 'retained-plane-history-result@2',
          distance, unit: 'angstrom', artifactSHA256: digest })) : null };
    }));
    const body = { schema: 'retained-plane-history@3', projectId: null,
      pack: { id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
        manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' }, millerIndices, rows };
    const envelopeText = JSON.stringify({ body, sha256: sha(canonicalPackJson(body)) });
    assert.ok(envelopeText.length <= 65536);
    const rechecked = await recheckRetainedPlaneHistoryEnvelope(envelopeText, { structureId: chosenId, millerIndices });
    assert.equal(rechecked.schema, 'retained-plane-history-recheck@2');
    assert.equal(rechecked.envelopeSchema, 'retained-plane-history@3');
    assert.equal(rechecked.state, 'matched'); assert.equal(rechecked.executed, true);
    assert.equal(rechecked.trust, 'caller-unverified'); assert.equal(rechecked.current.structureId, chosenId);
    const selected = rows.find(row => row.structureId === chosenId);
    const selectedSummary = { current: { structureId: chosenId, millerIndices }, retained: {
      structureId: selected.structureId, millerIndices, sourceBinding: selected.binding, state: selected.state,
      distance: selected.distance, unit: selected.unit, digest: selected.digest, pack: body.pack } };
    const commandText = JSON.stringify({ protocolVersion: 1, requestId: 'history-envelope-test',
      method: 'catalogue.retained-plane-history-recheck', arguments: [selectedSummary] });
    assert.equal(inspectJson(JSON.parse(commandText), { maxBytes: 4096, maxDepth: 6, maxNodes: 32 }).nodes, 27);
    const agent = JSON.parse(await dispatchRetainedReciprocalPlaneAgent(commandText));
    assert.equal(agent.ok, true); assert.equal(agent.value.state, 'matched');
    assert.equal(agent.value.trust, 'caller-unverified'); assert.equal(agent.value.current.digest, artifact.sha256);

    const tampered = JSON.parse(envelopeText); tampered.body.rows.find(row => row.structureId === chosenId).distance *= 2;
    await assert.rejects(recheckRetainedPlaneHistoryEnvelope(JSON.stringify(tampered), { structureId: chosenId, millerIndices }));
    const different = JSON.parse(envelopeText);
    const differentRow = different.body.rows.find(row => row.structureId === chosenId);
    differentRow.distance *= 2;
    differentRow.valueBindingSHA256 = sha(canonicalPackJson({ schema: 'retained-plane-history-result@2',
      distance: differentRow.distance, unit: differentRow.unit, artifactSHA256: differentRow.digest }));
    different.sha256 = sha(canonicalPackJson(different.body));
    const differentResult = await recheckRetainedPlaneHistoryEnvelope(JSON.stringify(different), { structureId: chosenId, millerIndices });
    assert.equal(differentResult.state, 'different'); assert.equal(differentResult.executed, true);
    await assert.rejects(recheckRetainedPlaneHistoryEnvelope(envelopeText, { structureId: chosenId, millerIndices: [1, 0, 0] }));

    const partial = JSON.parse(envelopeText);
    const partialRow = partial.body.rows.find(row => row.structureId === chosenId);
    Object.assign(partialRow, { state: 'pending', distance: null, digest: null, unit: null, valueBindingSHA256: null });
    partial.sha256 = sha(canonicalPackJson(partial.body));
    const partialResult = await recheckRetainedPlaneHistoryEnvelope(JSON.stringify(partial), { structureId: chosenId, millerIndices });
    assert.equal(partialResult.state, 'unknown'); assert.equal(partialResult.executed, false);
    const excluded = JSON.parse(envelopeText).body.rows.find(row => !row.applicable);
    const excludedResult = await recheckRetainedPlaneHistoryEnvelope(envelopeText, { structureId: excluded.structureId, millerIndices });
    assert.equal(excludedResult.state, 'unknown'); assert.equal(excludedResult.executed, false);

    const duplicate = JSON.parse(envelopeText);
    duplicate.body.rows[1] = structuredClone(duplicate.body.rows[0]);
    duplicate.sha256 = sha(canonicalPackJson(duplicate.body));
    await assert.rejects(recheckRetainedPlaneHistoryEnvelope(JSON.stringify(duplicate), { structureId: chosenId, millerIndices }));
    await assert.rejects(recheckRetainedPlaneHistoryEnvelope('x'.repeat(65537), { structureId: chosenId, millerIndices }), { code: 'RESOURCE_LIMIT' });
    await assert.rejects(recheckRetainedPlaneHistoryEnvelope(envelopeText, { structureId: chosenId, millerIndices: [0, 1] }));
  });
  await step('unsupported-invalid-cancelled', async () => {
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: id('JVASP-42723'), millerIndices: [1,0,0] }), { code: 'UNSUPPORTED_CAPABILITY' });
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: 'missing', millerIndices: [1,0,0] }), { code: 'NOT_FOUND' });
    await assert.rejects(executeRetainedReciprocalPlane({ structureId: id('JVASP-1002'), millerIndices: [2,0,0] }), { code: 'VALIDATION_FAILED' });
    const abort = new AbortController(); abort.abort();
    const request = { structureId: id('JVASP-1002'), millerIndices: [1,0,0] };
    await assert.rejects(executeRetainedReciprocalPlane(request, abort.signal), { code: 'CANCELLED' });
    assert.equal(JSON.parse(await dispatchRetainedReciprocalPlaneAgent(command(request), abort.signal)).error.code, 'CANCELLED');
    assert.equal(JSON.parse(await dispatchRetainedReciprocalPlaneAgent('{}')).ok, false);
  });
  await step('verified-cell-correspondence-sdk-and-agent', async () => {
    const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-104') });
    const source = selected.structure;
    const periodicAxis = source.periodic.findIndex(Boolean);
    assert.ok(periodicAxis >= 0);
    const externalCell = { structureId: source.id, sourceRecord: source.provenance.sources[0].originalRecord,
      periodic: source.periodic, lattice: source.lattice,
      sites: [...source.sites].reverse().map(site => ({ element: site.species[0].element,
        fractional: site.fractional.map((value, axis) => value + (axis === periodicAxis ? 1 : 0)) })) };
    const request = { structureId: source.id, structureSHA256: selected.structureSHA256,
      pack: selected.pack, externalCell };
    const compared = await compareRetainedCell(request);
    const declarations = [...source.sites].reverse().map((site,i) => ({ orbitalIndex: i+1, siteId: site.id,
      externalSite: i+1, label: 's', evidence: 'Authored metadata check' }));
    declarations.push({ ...declarations[0], label: 'px', orbitalIndex: declarations.length+1 });
    const basisCheck = async (assignments, patch = {}) => {
      const args = { ...request, assignments, ...patch };
      const result = await inspectDeclaredOrbitalBasis(args);
      const routed = JSON.parse(await dispatchDeclaredOrbitalBasisAgent(JSON.stringify({ protocolVersion: 1,
        requestId: 'assigned-basis', method: 'catalogue.inspect-orbital-basis', arguments: [args] })));
      assert.equal(routed.ok, true);
      assert.deepEqual(routed.value, result);
      assert.equal(result.modelAdmissionCount, 0);
      return result;
    };
    const full = await basisCheck([...declarations].reverse());
    assert.equal(full.decision, 'complete-unverified');
    assert.equal(full.sites.at(-1).count, 2);
    const inspectRows = async (payload, error) => {
      const answer = JSON.parse(await dispatchSuppliedBandRowsAgent(JSON.stringify({
        protocolVersion: 1, requestId: 'authored-projections', method: 'catalogue.inspect-supplied-bands', arguments: [payload] })));
      if (error) {
        await assert.rejects(inspectSuppliedBandRows(payload), e => e.code === error);
        assert.equal(answer.ok, false);
        assert.equal(answer.error.code, error);
        return;
      }
      const direct = await inspectSuppliedBandRows(payload);
      assert.equal(answer.ok, true);
      assert.deepEqual(answer.value, direct);
      assert.equal(direct.modelAdmissionCount, 0);
      return direct;
    };
    const pinned = { ...request, assignments: [...declarations].reverse() };
    const authorizedOrder = await inspectRows(pinned);
    assert.equal(authorizedOrder.status, 'binding-only');
    const weights = declarations.map((_,i) => i === 0 ? 0.25 : i === declarations.length - 1 ? 0.5 : 0);
    const sample = { k: [0,0,0], spin: 'up', band: 1, energy: -2.25, weights };
    const projection = { binding: authorizedOrder.binding, convention: 'exclusive-diagonal-fractions@1',
      energyUnit: 'eV', energyZero: 'Declared zero', evidence: 'Authored caller control only',
      rows: [sample, { ...sample, band: 2, energy: 3 }, { ...sample, spin: 'down' }, { ...sample, k: [-0.5,0,0] }] };
    const reviewed = await inspectRows({ ...pinned, projection });
    assert.equal(reviewed.entries[0].remainder, 0.25);
    assert.equal(reviewed.entries[0].energy, -2.25);
    assert.equal(reviewed.entries.length, 4);
    const selection = { k: [0,0,0], spin: 'up', band: 2, siteId: declarations[0].siteId, orbitalIndex: declarations.length };
    const selectedShare = (await inspectRows({ ...pinned, projection, selection })).selectedShare;
    assert.deepEqual([selectedShare.weight, selectedShare.siteTotal, selectedShare.remainder, selectedShare.energy],
      [0.5,0.75,0.25,3]);
    for (const changed of [{ k:[1e-12,0,0] },{ band: 17 },{ siteId: 'unknown' },{ orbitalIndex: 0 },{ spin:'unspecified' }])
      await inspectRows({ ...pinned, projection, selection: { ...selection, ...changed } }, 'VALIDATION_FAILED');
    assert.equal(reviewed.basis.ordered[0].siteId, source.sites.at(-1).id);
    for (const row of [{...sample,weights:[1]}, {...sample,weights:weights.map(() => 1)},
      {...sample,weights:weights.map(() => -1)}, {...sample,band:0}, {...sample,spin:'mixed'},
      {...sample,k:[0.5,0,0]}, {...sample,energy:'NaN'}, {...sample,unit:'Ry'}])
      await inspectRows({ ...pinned, projection: { ...projection, rows:[row] } },'VALIDATION_FAILED');
    for (const patch of [{energyUnit:'meV'}, {energyZero:' '}, {rows:[sample,{...sample,k:[-0,0,0]}]},
      {rights:'granted'}, {convention:'overlapping'}, {rows:[]}])
      await inspectRows({ ...pinned, projection:{...projection,...patch} },'VALIDATION_FAILED');
    await inspectRows({ ...pinned, projection, assignments: declarations },'STALE_SELECTION');
    const relabeled = structuredClone(pinned);
    relabeled.assignments[0].label = 'different';
    await inspectRows({ ...relabeled, projection },'STALE_SELECTION');
    await inspectRows({ ...pinned, projection, structureSHA256:'0'.repeat(64) },'STALE_SELECTION');
    await inspectRows({ ...pinned, projection, assignments: declarations.slice(0,1) },'VALIDATION_FAILED');
    assert.equal((await inspectRows({ ...pinned, assignments: declarations.slice(0,1) })).binding, null);
    assert.deepEqual(full.ordered.map(row => row.orbitalIndex), declarations.map(row => row.orbitalIndex));
    const partial = await basisCheck(declarations.slice(0,1));
    assert.equal(partial.decision, 'blocked');
    assert.equal(partial.sites.filter(site => !site.count).length, source.sites.length - 1);
    assert.equal(partial.assigned, 1);
    for (const [patch,reason] of [[{ orbitalIndex: 2 },'duplicate-orbital-index'],
      [{ siteId: source.sites[0].id },'unmatched-site-claim'], [{ externalSite: 0 },'unmatched-site-claim'],
      [{ evidence: ' ' },'invalid-index-label-site-or-evidence'], [{ admitted: true },'invalid-index-label-site-or-evidence']]) {
      const changed = structuredClone(declarations);
      Object.assign(changed[0],patch);
      const checked = await basisCheck(changed);
      assert.equal(checked.decision, 'blocked');
      assert.ok(checked.issues.some(item => item.reason === reason));
    }
    const reused = structuredClone(externalCell);
    reused.sites[1] = structuredClone(reused.sites[0]);
    assert.equal((await basisCheck(declarations, { externalCell: reused })).assigned, 0);
    assert.equal((await basisCheck(declarations, { externalCell: { ...externalCell, structureId: 'foreign' } })).assigned, 0);
    await assert.rejects(inspectDeclaredOrbitalBasis({ ...request, assignments: declarations, structureSHA256: '0'.repeat(64) }),
      error => error.code === 'STALE_SELECTION');
    assert.equal(compared.comparison.state, 'matched');
    assert.equal(compared.comparison.cell, 'matched');
    assert.equal(compared.comparison.species, 'matched');
    assert.equal(compared.comparison.sites.length, source.sites.length);
    assert.equal(compared.modelAvailable, false);
    const command = value => JSON.stringify({ protocolVersion: 1, requestId: 'cell-map-test',
      method: 'catalogue.compare-cell', arguments: [value] });
    const agent = JSON.parse(await dispatchRetainedCellCorrespondenceAgent(command(request)));
    assert.equal(agent.ok, true);
    assert.deepEqual(agent.value, compared);
    const race = structuredClone(request);
    const pending = compareRetainedCell(race);
    race.externalCell.sites[0].element = race.externalCell.sites[0].element === 'H' ? 'He' : 'H';
    assert.equal((await pending).comparison.state, 'matched');

    const wrongSpecies = structuredClone(request);
    const target = source.sites[0];
    const sameSite = wrongSpecies.externalCell.sites.find(site =>
      site.fractional.every((value, axis) => Math.abs(value - target.fractional[axis] -
        (axis === periodicAxis ? 1 : 0)) < 1e-8));
    sameSite.element = sameSite.element === 'H' ? 'He' : 'H';
    const speciesResult = await compareRetainedCell(wrongSpecies);
    assert.equal(speciesResult.comparison.reason, 'site-species-mismatch');
    assert.equal(speciesResult.comparison.species, 'mismatch');

    const otherCandidate = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-5') });
    const countElements = structure => structure.sites.reduce((counts, site) => {
      const species = site.species[0];
      counts[species.element] = (counts[species.element] ?? 0) + 1;
      return counts;
    }, {});
    assert.equal(source.sites.length, 6);
    assert.equal(otherCandidate.structure.sites.length, 6);
    assert.deepEqual(countElements(source), countElements(otherCandidate.structure));
    const differentRetainedRecord = await compareRetainedCell({ structureId: otherCandidate.structure.id,
      structureSHA256: otherCandidate.structureSHA256, pack: otherCandidate.pack,
      externalCell: { ...externalCell, sourceRecord: otherCandidate.structure.provenance.sources[0].originalRecord } });
    assert.equal(differentRetainedRecord.comparison.state, 'unsupported');
    assert.equal(differentRetainedRecord.comparison.reason, 'source-identity-mismatch');

    const wrongCell = structuredClone(request);
    wrongCell.externalCell.lattice.vectors[0][0] += 0.01;
    assert.equal((await compareRetainedCell(wrongCell)).comparison.reason, 'cell-basis-mismatch');

    const offLattice = structuredClone(request);
    offLattice.externalCell.sites[0].fractional[periodicAxis] += 0.01;
    assert.equal((await compareRetainedCell(offLattice)).comparison.reason, 'site-position-mismatch');

    const ambiguous = structuredClone(request);
    ambiguous.externalCell.sites[1].fractional = [...ambiguous.externalCell.sites[0].fractional];
    assert.equal((await compareRetainedCell(ambiguous)).comparison.state, 'ambiguous');

    const malformed = JSON.parse(await dispatchRetainedCellCorrespondenceAgent(command({ ...request,
      externalCell: { ...externalCell, unexpected: true } })));
    assert.equal(malformed.ok, false);
    assert.equal(malformed.error.code, 'VALIDATION_FAILED');
    const stale = JSON.parse(await dispatchRetainedCellCorrespondenceAgent(command({ ...request,
      structureSHA256: '0'.repeat(64) })));
    assert.equal(stale.ok, false);
    assert.equal(stale.error.code, 'STALE_SELECTION');
    const abort = new AbortController(); abort.abort();
    const cancelled = JSON.parse(await dispatchRetainedCellCorrespondenceAgent(command(request), abort.signal));
    assert.equal(cancelled.ok, false);
    assert.equal(cancelled.error.code, 'CANCELLED');
  });
  await step('source-bound-electronic-eligibility-and-negative-controls', async () => {
    const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-1002') });
    const source = selected.structure;
    const externalCell = { structureId: source.id, sourceRecord: source.provenance.sources[0].originalRecord,
      periodic: source.periodic, lattice: source.lattice,
      sites: source.sites.map(site => ({ element: site.species[0].element, fractional: site.fractional })) };
    const request = { structureId: source.id, structureSHA256: selected.structureSHA256, pack: selected.pack,
      candidateFileId: 23102750, sourceArticle: 12473168, externalCell, electronicInputs: {} };
    const report = await inspectRetainedElectronicEligibility(request);
    assert.equal(report.method, 'JARVIS-WTB 3D v1');
    assert.equal(report.modelAdmissionCount, 0);
    assert.equal(report.decision, 'prerequisites-incomplete');
    assert.equal(report.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'matched');
    assert.equal(report.progress.filter(row => row.state === 'missing').length >= 5, true);
    const unsupportedGrid = structuredClone(request);
    unsupportedGrid.electronicInputs = { grid: { definition: 'unknown-grid-v9', points: [[0,0,0]], evidence: 'retained-claim' } };
    const gridReport = await inspectRetainedElectronicEligibility(unsupportedGrid);
    assert.equal(gridReport.progress.find(row => row.prerequisite === 'grid').state, 'incompatible');
    const wrongFile = await inspectRetainedElectronicEligibility({ ...request, candidateFileId: 23102543 });
    assert.equal(wrongFile.progress.find(row => row.prerequisite === 'method-first selection').state, 'incompatible');
    const claimedInputs = { archive: { fileId: 23102750, sourceArticle: 12473168, bytes: 1670211, sha256: 'a'.repeat(64) },
      orbitalOrder: { siteIds: source.sites.map(site => site.id), evidence: 'retained-order-claim' },
      energySpin: { energyUnit: 'eV', energyZero: 'Fermi-level', spinConvention: 'non-spin-polarized', evidence: 'retained-energy-claim' },
      grid: { definition: 'explicit-weighted-kpoints', points: [{ fractional: [0,0,0], weight: 1 }], evidence: 'retained-grid-claim' },
      rights: { license: 'CC BY 4.0', evidence: 'retained-rights-claim' } };
    const claims = await inspectRetainedElectronicEligibility({ ...request, electronicInputs: claimedInputs });
    assert.equal(claims.decision, 'claims-ready-for-independent-review');
    assert.equal(claims.rights.articleTermsStatus, 'unverified');
    assert.equal(claims.rights.redistribution, 'not-established');
    assert.equal(claims.progress.find(row => row.prerequisite === 'rights').state, 'unverified');
    assert.match(claims.progress.find(row => row.prerequisite === 'rights').detail, /Figshare licence fields are null/);
    assert.equal(claims.progress.every(row => row.state === 'matched' || row.state === 'unverified'), true);
    assert.equal(claims.modelAdmissionCount, 0);
    const orderReport = async (inputs, cell = externalCell) => {
      const value = await inspectRetainedElectronicEligibility({ ...request, externalCell: cell, electronicInputs: inputs });
      const routed = JSON.parse(await dispatchRetainedElectronicEligibilityAgent(JSON.stringify({ protocolVersion: 1,
        requestId: 'orbital-order-test', method: 'catalogue.electronic-eligibility',
        arguments: [{ ...request, externalCell: cell, electronicInputs: inputs }] })));
      assert.equal(routed.ok, true);
      assert.deepEqual(routed.value, value);
      assert.equal(value.modelAdmissionCount, 0);
      return value;
    };
    const archiveCheck = claims.progress.find(row => row.prerequisite === 'archive');
    assert.equal(archiveCheck.state, 'unverified');
    assert.match(archiveCheck.detail, /Only SHA-256 syntax was checked/);
    for (const [patch, expectedFields] of [
      [{ sourceArticle: 0 }, ['sourceArticle']], [{ fileId: 23102543 }, ['fileId']],
      [{ bytes: '1670211' }, ['bytes']], [{ sha256: 'a'.repeat(32) }, ['sha256']],
      [{ fileId: -1, bytes: 1, sha256: 'F'.repeat(64), sourceArticle: 'incorrect' },
        ['sourceArticle','fileId','bytes','sha256']]
    ]) {
      const rejected = await orderReport({ ...claimedInputs, archive: { ...claimedInputs.archive, ...patch } });
      const detail = rejected.progress.find(row => row.prerequisite === 'archive');
      assert.equal(rejected.decision, 'prerequisites-incomplete');
      assert.equal(detail.state, 'incompatible');
      assert.deepEqual(['sourceArticle','fileId','bytes','sha256'].filter(key => detail.detail.includes(key)), expectedFields);
      assert.ok(!detail.detail.includes('incorrect'));
    }
    const permutedOrder = structuredClone(claimedInputs);
    for (const energyUnit of ['kg', '°C', 'unknown', 'EV', 'meV', 'eV ', null, 1]) {
      const draft = structuredClone(claimedInputs);
      draft.energySpin.energyUnit = energyUnit;
      const rejected = await orderReport(draft);
      assert.equal(rejected.decision, 'prerequisites-incomplete');
      const energy = rejected.progress.find(row => row.prerequisite === 'energySpin');
      assert.equal(energy.state, 'incompatible');
      assert.match(energy.detail, /exactly eV/);
    }
    const absentEnergy = structuredClone(claimedInputs);
    delete absentEnergy.energySpin;
    assert.equal((await orderReport(absentEnergy)).progress.find(row => row.prerequisite === 'energySpin').state, 'missing');
    assert.equal((await orderReport(claimedInputs)).decision, 'claims-ready-for-independent-review');
    for (const [name, key, value] of [
      ['archive', 'solverApproved', true], ['orbitalOrder', 'admissionCount', 1],
      ['energySpin', 'validated', true], ['grid', 'converged', true], ['rights', 'redistribution', 'approved']
    ]) {
      const extra = structuredClone(claimedInputs);
      extra[name][key] = value;
      const rejected = await orderReport(extra);
      assert.equal(rejected.decision, 'prerequisites-incomplete');
      assert.equal(rejected.progress.find(row => row.prerequisite === name).state, 'incompatible');
    }
    const conflictingPoint = structuredClone(claimedInputs);
    conflictingPoint.grid.points[0].alternativeWeight = -1;
    const pointReport = await orderReport(conflictingPoint);
    assert.equal(pointReport.decision, 'prerequisites-incomplete');
    assert.equal(pointReport.progress.find(row => row.prerequisite === 'grid').state, 'incompatible');
    permutedOrder.orbitalOrder.siteIds.reverse();
    assert.equal((await orderReport(permutedOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'unverified');
    const foreignOrder = structuredClone(claimedInputs);
    foreignOrder.orbitalOrder.siteIds[0] = 'unrelated-site-name';
    assert.equal((await orderReport(foreignOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'incompatible');
    const omittedOrder = structuredClone(claimedInputs);
    omittedOrder.orbitalOrder.siteIds.pop();
    assert.equal((await orderReport(omittedOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'incompatible');
    const duplicateOrder = structuredClone(claimedInputs);
    duplicateOrder.orbitalOrder.siteIds[1] = duplicateOrder.orbitalOrder.siteIds[0];
    assert.equal((await orderReport(duplicateOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'incompatible');
    const unresolvedOrder = structuredClone(claimedInputs);
    unresolvedOrder.orbitalOrder.siteIds[0] = 'missing-retained-site';
    assert.equal((await orderReport(unresolvedOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'incompatible');
    const missingOrder = structuredClone(claimedInputs);
    delete missingOrder.orbitalOrder;
    assert.equal((await orderReport(missingOrder)).progress.find(row => row.prerequisite === 'orbitalOrder').state, 'missing');
    const wrongSameCountCell = structuredClone(externalCell);
    wrongSameCountCell.sites[0].fractional[0] += 0.125;
    const sameCountMismatch = await orderReport(claimedInputs, wrongSameCountCell);
    assert.equal(sameCountMismatch.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'incompatible');
    assert.equal(sameCountMismatch.progress.find(row => row.prerequisite === 'orbitalOrder').state, 'incompatible');
    const blankRights = structuredClone(claimedInputs);
    blankRights.rights = {};
    const blankRightsReport = await inspectRetainedElectronicEligibility({ ...request, electronicInputs: blankRights });
    assert.equal(blankRightsReport.progress.find(row => row.prerequisite === 'rights').state, 'incompatible');
    assert.equal(blankRightsReport.decision, 'prerequisites-incomplete');
    assert.equal(blankRightsReport.modelAdmissionCount, 0);
    const malformedRights = structuredClone(claimedInputs);
    malformedRights.rights.license = ' ';
    const malformedRightsReport = await inspectRetainedElectronicEligibility({ ...request, electronicInputs: malformedRights });
    assert.equal(malformedRightsReport.progress.find(row => row.prerequisite === 'rights').state, 'incompatible');
    assert.equal(malformedRightsReport.decision, 'prerequisites-incomplete');
    const badWeights = structuredClone(claimedInputs);
    badWeights.grid.points[0].weight = 0.7;
    const badWeightReport = await inspectRetainedElectronicEligibility({ ...request, electronicInputs: badWeights });
    assert.equal(badWeightReport.progress.find(row => row.prerequisite === 'grid').state, 'incompatible');
    const gridClaims = structuredClone(claimedInputs);
    gridClaims.grid.points = [{ fractional: [0,0,0], weight: 0.25 }, { fractional: [-0,0,0], weight: 0.75 }];
    const repeatedGrid = await orderReport(gridClaims);
    assert.equal(repeatedGrid.decision, 'prerequisites-incomplete');
    assert.equal(repeatedGrid.progress.find(row => row.prerequisite === 'grid').state, 'incompatible');
    assert.match(repeatedGrid.progress.find(row => row.prerequisite === 'grid').detail, /Repeated fractional/);
    for (const x of [-0.5, 1e-12, 0.499999999999]) {
      gridClaims.grid.points[1].fractional[0] = x;
      const distinctGrid = await orderReport(gridClaims);
      assert.equal(distinctGrid.decision, 'claims-ready-for-independent-review');
      assert.equal(distinctGrid.progress.find(row => row.prerequisite === 'grid').state, 'unverified');
    }
    gridClaims.grid.points[1].fractional[0] = 0.5;
    assert.equal((await orderReport(gridClaims)).progress.find(row => row.prerequisite === 'grid').state, 'incompatible');
    const duplicate = structuredClone(request);
    duplicate.externalCell.sites[1].fractional = [...duplicate.externalCell.sites[0].fractional];
    const duplicateReport = await inspectRetainedElectronicEligibility(duplicate);
    assert.equal(duplicateReport.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'incompatible');
    const wrongFormulaCell = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-5') });
    const wrongFormula = await inspectRetainedElectronicEligibility({ ...request, externalCell: {
      structureId: wrongFormulaCell.structure.id,
      sourceRecord: wrongFormulaCell.structure.provenance.sources[0].originalRecord,
      periodic: wrongFormulaCell.structure.periodic, lattice: wrongFormulaCell.structure.lattice,
      sites: wrongFormulaCell.structure.sites.map(site => ({ element: site.species[0].element, fractional: site.fractional }))
    } });
    assert.equal(wrongFormula.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'incompatible');
    const sameFormulaUnlisted = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-104') });
    assert.equal(sameFormulaUnlisted.structure.sites.length, wrongFormulaCell.structure.sites.length);
    const noFallback = await inspectRetainedElectronicEligibility({ structureId: sameFormulaUnlisted.structure.id,
      structureSHA256: sameFormulaUnlisted.structureSHA256, pack: sameFormulaUnlisted.pack,
      candidateFileId: null, sourceArticle: 12473168, externalCell: { structureId: sameFormulaUnlisted.structure.id,
        sourceRecord: sameFormulaUnlisted.structure.provenance.sources[0].originalRecord,
        periodic: sameFormulaUnlisted.structure.periodic, lattice: sameFormulaUnlisted.structure.lattice,
        sites: sameFormulaUnlisted.structure.sites.map(site => ({ element: site.species[0].element, fractional: site.fractional })) },
      electronicInputs: {} });
    assert.equal(noFallback.decision, 'ineligible');
    assert.equal(noFallback.blockerCount, 1);
    const command = JSON.stringify({ protocolVersion: 1, requestId: 'eligibility-test',
      method: 'catalogue.electronic-eligibility', arguments: [request] });
    const agent = JSON.parse(await dispatchRetainedElectronicEligibilityAgent(command));
    assert.equal(agent.ok, true);
    assert.deepEqual(agent.value, report);
    const bad = JSON.parse(await dispatchRetainedElectronicEligibilityAgent(JSON.stringify({ protocolVersion: 1,
      requestId: 'wrong-method', method: 'catalogue.electronic-eligibility', arguments: [{ ...request, structureSHA256: '0'.repeat(64) }] })));
    assert.equal(bad.ok, false);
    assert.equal(bad.error.code, 'STALE_SELECTION');
  });
  await step('three-source-bound-reference-only-candidate-exclusions', async () => {
    const expected = [
      ['JVASP-1002', 23102750],
      ['JVASP-48', 23102561],
      ['JVASP-5', 23102543]
    ];
    const requiredProgress = ['archive', 'orbitalOrder', 'energySpin', 'grid', 'rights'];
    const requiredExclusions = ['member-integrity-rights', 'candidate-cell-site-map', 'orbital-definition',
      'spin-energy-window', 'reciprocal-coverage', 'wannier-specific'];
    for (const [name, fileId] of expected) {
      const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: id(name) });
      const source = selected.structure;
      const lookup = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: name });
      const candidate = lookup.row?.candidate;
      assert.equal(candidate?.fileId, fileId);
      assert.equal(candidate?.rights.sourceArticle, 12473168);
      const retainedReference = { structureId: source.id, periodic: source.periodic, lattice: source.lattice,
        sites: source.sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional })) };
      assert.equal(sha(JSON.stringify(retainedReference)), candidate.referenceSHA256, `${name} retained geometry changed`);
      const externalCell = { ...retainedReference, sourceRecord: name };
      const report = await inspectRetainedElectronicEligibility({ structureId: source.id,
        structureSHA256: selected.structureSHA256, pack: selected.pack, candidateFileId: fileId,
        sourceArticle: 12473168, externalCell, electronicInputs: {} });
      assert.equal(report.selection.sourceRecord, name);
      assert.equal(report.candidateFileId, fileId);
      assert.equal(report.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'matched');
      assert.deepEqual(report.progress.filter(row => requiredProgress.includes(row.prerequisite)).map(row => row.prerequisite), requiredProgress);
      assert.ok(report.progress.filter(row => requiredProgress.includes(row.prerequisite)).every(row => row.state === 'missing'));
      assert.deepEqual(report.referenceOnlyPrerequisites.map(row => row.id), requiredExclusions);
      assert.ok(report.referenceOnlyPrerequisites.every(row => row.state === 'unavailable'));
      assert.equal(report.modelAdmissionCount, 0);
      assert.equal(report.decision, 'prerequisites-incomplete');
      assert.match(report.scope, /archives unopened and electronic models never admitted/);
    }
    const ti = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-5') });
    const wrongPhase = await inspectRetainedStructure({ operation: 'inspect', structureId: id('JVASP-104') });
    assert.equal(ti.structure.sites.length, wrongPhase.structure.sites.length);
    assert.deepEqual(ti.structure.sites.map(site => site.species[0].element).sort(),
      wrongPhase.structure.sites.map(site => site.species[0].element).sort());
    const wrongCell = { structureId: wrongPhase.structure.id,
      sourceRecord: wrongPhase.structure.provenance.sources[0].originalRecord,
      periodic: wrongPhase.structure.periodic, lattice: wrongPhase.structure.lattice,
      sites: wrongPhase.structure.sites.map(site => ({ id: site.id, element: site.species[0].element, fractional: site.fractional })) };
    const phaseChallenge = await inspectRetainedElectronicEligibility({ structureId: ti.structure.id,
      structureSHA256: ti.structureSHA256, pack: ti.pack, candidateFileId: 23102543,
      sourceArticle: 12473168, externalCell: wrongCell, electronicInputs: {} });
    assert.equal(phaseChallenge.progress.find(row => row.prerequisite === 'unique site correspondence').state, 'incompatible');
    assert.equal(phaseChallenge.modelAdmissionCount, 0);
    const unlisted = await inspectRetainedElectronicCandidates({ operation: 'lookup', id: 'JVASP-104' });
    assert.equal(unlisted.row.candidate, null);
    const noFallback = await inspectRetainedElectronicEligibility({ structureId: wrongPhase.structure.id,
      structureSHA256: wrongPhase.structureSHA256, pack: wrongPhase.pack, candidateFileId: null,
      sourceArticle: 12473168, externalCell: wrongCell, electronicInputs: {} });
    assert.equal(noFallback.decision, 'ineligible');
    assert.equal(noFallback.modelAdmissionCount, 0);
  });
  await step('owned-workbench-supplied-state-density-plane', async () => {
    await import('../retained-state-density.test.mjs');
  });
  await step('retained-state-density-agent-bounded-summary', async () => {
    await import('../retained-state-density-agent.test.mjs');
  });
  await step('retained-spectral-density-agent-bounded-summary', async () => {
    await import('../retained-spectral-density-agent.test.mjs');
  });
  return { walkthrough: { structureId: 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-104:structure', millerIndices: [0,1,0],
      projection: 'projected', operatorExecution: 'completed', agentParity: true },
    selected: selections.map(([name, millerIndices]) => ({ name, millerIndices })),
    requested: 3, completed: 3, relativeTolerance: 1e-9, operator: 'first-party-cell-reciprocal-plane@1' };
}
