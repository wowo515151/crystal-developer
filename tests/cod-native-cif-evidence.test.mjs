import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { load as loadNativeCod } from '../dataviewer/clients/cod.mjs';
import { inspectCifFile } from '../dataviewer/cif-inspection.mjs';
import { inspectCodNativeCifEvidence } from '../packages/data/src/cod-native-cif-evidence.mjs';
import { dispatchCodDataAgent } from '../packages/sdk/src/cod-data-agent.mjs';

const cif = `data_1000001
_database_code_cod 1000001
_chemical_formula_sum MgO
_cell_length_a 4.213(2)
_cell_length_b 4.213(2)
_cell_length_c 4.213(2)
_cell_angle_alpha 90.0(1)
_cell_angle_beta 90.0(1)
_cell_angle_gamma 90.0(1)
_space_group_name_H-M_alt 'P 1'
loop_
_atom_site.type_symbol
_atom_site.fract_x
_atom_site.fract_y
_atom_site.fract_z
Mg 0 0 0
O 0.5 0.5 0.5
`;

const json = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

test('local native CIF preserves exact text, uncertainty tokens, source digest, and parsed order', async () => {
  const evidence = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'local.cif', text: cif });
  assert.equal(evidence.schema, 'cod-native-cif-evidence/v1');
  assert.equal(evidence.nativeSource.sourceText, cif);
  assert.equal(evidence.nativeSource.sourceSHA256, createHash('sha256').update(cif).digest('hex'));
  assert.equal(evidence.nativeSource.sourceBytes, Buffer.byteLength(cif));
  assert.deepEqual(evidence.nativeSource.cellTokenLines.slice(0, 3), [
    '_cell_length_a 4.213(2)', '_cell_length_b 4.213(2)', '_cell_length_c 4.213(2)',
  ]);
  assert.deepEqual(evidence.nativeSource.orderedSites.map(site => [site.sourceIndex, site.element]), [[0, 'Mg'], [1, 'O']]);
  assert.equal(evidence.nativeSource.rights, 'unassessed');
  assert.equal(evidence.nativeSource.identityStatus, 'declared-id-assertion-matches-selection-unverified');
  assert.equal(evidence.nativeSource.sourceUrl, null);
  assert.match(evidence.limitations.join(' '), /not authenticated/u);
});

test('source atom-site order stays distinct from symmetry-expanded parser order', async () => {
  const symmetryCif = cif.replace("'P 1'", "'P -1'")
    .replace('loop_\n_atom_site.type_symbol', "loop_\n_space_group_symop.operation_xyz\n'-x,-y,-z'\n'x,y,z'\nloop_\n_atom_site.type_symbol")
    .replace('Mg 0 0 0', 'Mg 0.1 0.2 0.3').replace('O 0.5 0.5 0.5', 'O 0.2 0.3 0.4');
  const evidence = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'symmetry.cif', text: symmetryCif });
  assert.deepEqual(evidence.nativeSource.orderedSites.map(site => [site.element, site.fractional]), [
    ['Mg', [0.1, 0.2, 0.3]], ['O', [0.2, 0.3, 0.4]],
  ]);
  assert.notDeepEqual(evidence.structure.sites.map(site => site.fractional), evidence.nativeSource.orderedSites.map(site => site.fractional));
});

test('declared ID, declared formula, and selected record mismatches are rejected', async () => {
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000002', formula: 'MgO', fileName: 'wrong.cif', text: cif }), /declared COD ID differs/u);
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'SiO2', fileName: 'wrong.cif', text: cif }), /declared formula differs/u);
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'wrong.cif',
    text: cif, record: { id: '1000002', source: 'cod', data: cif } }), /record identity/u);
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'large.cif', text: 'x'.repeat(2 * 1024 * 1024 + 1) }), /2 MiB/u);
  const spaced = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'spaced.cif',
    text: cif.replace('_chemical_formula_sum MgO', "_chemical_formula_sum 'Mg 1 O 1'") });
  assert.equal(spaced.nativeSource.formulaStatus, 'declared-formula-matches-selection');
});

test('identity scalars use CIF tokens, reject duplicates, and ignore multiline embedded tags', async () => {
  const deferred = cif.replace('_database_code_cod 1000001', '_database_code_cod\n1000001');
  assert.equal((await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'deferred.cif', text: deferred }))
    .nativeSource.declaredCodId, '1000001');
  const duplicate = cif.replace('_database_code_cod 1000001', '_database_code_cod 1000001\n_database_code_cod 1000002');
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'duplicate.cif', text: duplicate }), /duplicated or appear in a loop/u);
  const embedded = cif.replace('_database_code_cod 1000001', "_audit_creation_method\n;\n_database_code_cod 1000001\n;\n_database_code_cod 1000002");
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'embedded.cif', text: embedded }), /declared COD ID differs/u);
  const embeddedOnly = cif.replace('_database_code_cod 1000001', "_audit_creation_method\n;\n_database_code_cod 1000002\n;");
  assert.equal((await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'embedded-only.cif', text: embeddedOnly }))
    .nativeSource.declaredCodId, null);
  const unknown = cif.replace('_database_code_cod 1000001', '_database_code_cod ?');
  const unknownEvidence = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'unknown.cif', text: unknown });
  assert.equal(unknownEvidence.nativeSource.declaredCodIdStatus, 'unknown');
  const fakeCell = cif.replace('_cell_length_a 4.213(2)',
    "_audit_creation_method\n;\n_cell_length_a 99.9(9)\n;\n_cell_length_a 4.213(2)");
  const cellEvidence = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'fake-cell.cif', text: fakeCell });
  assert.equal(cellEvidence.nativeSource.cellTokenLines[0], '_cell_length_a 4.213(2)');
  const duplicateCell = cif.replace('_cell_length_a 4.213(2)', '_cell_length_a 5.0\n_cell_length_a 4.213(2)');
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'duplicate-cell.cif', text: duplicateCell }), /cell scalars are duplicated/u);
  const preData = cif.replace('data_1000001\n', '_database_code_cod 1000002\n_cell_length_a 99.9\ndata_1000001\n');
  const scoped = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'scoped.cif', text: preData });
  assert.equal(scoped.nativeSource.declaredCodId, '1000001');
  assert.equal(scoped.nativeSource.cellTokenLines[0], '_cell_length_a 4.213(2)');
});

test('changed local bytes and partial occupancy cannot enter retained evidence', async () => {
  const changed = { name: 'changed.cif', size: Buffer.byteLength(cif) + 1,
    arrayBuffer: async () => new TextEncoder().encode(cif).buffer };
  await assert.rejects(() => inspectCifFile(changed), /file size changed/u);
  const partial = cif.replace('Mg 0 0 0', 'Mg 0 0 0 0.5').replace('O 0.5 0.5 0.5', 'O 0.5 0.5 0.5 1')
    .replace('_atom_site.fract_z\n', '_atom_site.fract_z\n_atom_site.occupancy\n');
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'partial.cif', text: partial }), /partial occupancy/u);
  await assert.rejects(() => inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'surrogate.cif', text: cif + '\ud800' }), /unpaired UTF-16 surrogate/u);
  const replacement = cif + "\n_audit_creation_method '�'\n";
  const validReplacement = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'replacement.cif', text: replacement });
  assert.equal(validReplacement.nativeSource.sourceSHA256, createHash('sha256').update(replacement).digest('hex'));
});

test('COD client CIF result shape can be inspected without another fetch', async () => {
  let requests = 0;
  const record = await loadNativeCod('1000001', { fetchImpl: async url => {
    requests++;
    assert.equal(String(url), 'https://www.crystallography.net/cod/1000001.cif');
    return new Response(cif, { headers: { 'content-type': 'text/plain' } });
  } });
  assert.equal(requests, 1);
  const evidence = await inspectCodNativeCifEvidence({ id: record.id, formula: 'MgO',
    fileName: '1000001.cif', record });
  assert.equal(requests, 1);
  assert.equal(evidence.nativeSource.kind, 'cod');
  assert.equal(evidence.nativeSource.identityStatus, 'caller-labelled-cod-id-matches-selection-unverified');
  assert.equal(evidence.nativeSource.provenanceStatus, 'caller-supplied-cod-client-record-unverified');
  assert.equal(evidence.nativeSource.sourceUrl, record.sourceUrl);
  assert.match(evidence.nativeSource.rights, /verify record-level rights/u);
});

test('SDK and agent preserve native CIF as a separate bounded inspection method', async () => {
  const command = { protocolVersion: 1, requestId: 'native-cif-1', method: 'cod.data.inspect-native-cif',
    arguments: [{ id: '1000001', formula: 'MgO', fileName: 'local.cif', text: cif }] };
  const response = JSON.parse(await dispatchCodDataAgent(JSON.stringify(command)));
  const direct = await inspectCodNativeCifEvidence({ id: '1000001', formula: 'MgO', fileName: 'local.cif', text: cif });
  assert.equal(response.ok, true);
  assert.equal(response.method, 'cod.data.inspect-native-cif');
  assert.deepEqual(response.value, direct);
  assert.equal(response.value.nativeSource.sourceText, cif);
  assert.equal(response.value.nativeSource.identityStatus, 'declared-id-assertion-matches-selection-unverified');
  assert.equal(response.value.nativeSource.orderedSites[1].element, 'O');

  const bad = { ...command, requestId: 'native-cif-2', arguments: [{ ...command.arguments[0], id: '1000002' }] };
  assert.equal(JSON.parse(await dispatchCodDataAgent(JSON.stringify(bad))).error.code, 'VALIDATION_FAILED');
  const cancelled = new AbortController(); cancelled.abort();
  assert.equal(JSON.parse(await dispatchCodDataAgent(JSON.stringify(command), { signal: cancelled.signal })).error.code, 'CANCELLED');
});

test('owned workbench attaches only a local CIF to the still-selected COD row', () => {
  const entry = readFileSync('apps/web/owned-workbench/entry.mjs', 'utf8');
  const html = readFileSync('apps/web/owned-workbench/index.html', 'utf8');
  assert.match(entry, /cod-native-file'\)\.addEventListener\('change'/u);
  assert.match(entry, /await file\.arrayBuffer\(\)/u);
  assert.match(entry, /token === codNativeGeneration && byId\('cod-result'\)\.value === id/u);
  assert.match(entry, /inspectCodNativeCifEvidence\(\{ id,/u);
  assert.match(entry, /clearCodNative\(\)/u);
  assert.match(html, /id="cod-native-file" type="file" accept="\.cif,\.mmcif"/u);
  assert.match(html, /does not fetch a CIF/u);
  assert.match(html, /Exact retained native CIF source text/u);
});

console.log('CD072_NATIVE_CIF=passed');
