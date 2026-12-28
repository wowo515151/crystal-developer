import { readFile, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { validateResearchPackageJSON } from '../packages/projects/src/research-package.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { parseV2000, hillFormula } from '../packages/chains/src/retained-pubchem-graph.mjs';
import { sdfCidCheck } from '../packages/chains/src/pubchem-identity.ts';
import { assertMolecularSourceCoordinateExtraction, checkMolecularAtomMapSelection } from '../packages/chains/src/molecular-atom-map-selection.mjs';
import { listNativeCafesCatalogue, inspectNativeCafesCatalogue } from '../apps/headless/src/native-cafes-catalogue.mjs';
import { reserveManagedHandoff } from './prepare-managed-handoff.mjs';

const gunzipAsync = promisify(gunzip);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = resolve(sourceRoot, '..');
function requireValue(value, message) { if (!value) throw new Error(message); }

const priorPackagePath = '.runtime/goal-20261219-1010-abt/chain-a-acquisition/study-package-final.json';
const priorCapturePath = '.runtime/goal-20261219-1010-abt/chain-a-acquisition/pubchem-capture.json';
const selectedReceiptPath = '.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json';
const packageBytes = await readFile(resolve(workspace, priorPackagePath));
const priorPackage = (await validateResearchPackageJSON(packageBytes.toString('utf8'), sha256Text)).manifest;
const sourceEntry = priorPackage.entries.find(entry => entry.id === 'source');
requireValue(sourceEntry?.availability === 'included' && sourceEntry.data?.schemaVersion === 1 && Array.isArray(sourceEntry.data.records), 'PRIOR_PUBCHEM_PACKAGE_SOURCE_INVALID');
const standaloneCapture = JSON.parse(await readFile(resolve(workspace, priorCapturePath), 'utf8'));
const standaloneByCid = new Map(Object.values(standaloneCapture).map(item => [item.cid, item]));
const pubchemStructures = [];
for (const item of sourceEntry.data.records) {
  const sdf = item.sdf;
  requireValue(typeof sdf === 'string' && item.cid && item.dimension === 3 && await sha256Text(sdf) === item.sha256 && sdfCidCheck(sdf, item.cid) === 'matched', 'RETAINED_PUBCHEM_RECORD_INVALID');
  const standalone = standaloneByCid.get(item.cid);
  requireValue(standalone?.record?.data === sdf, 'PUBCHEM_CAPTURE_PACKAGE_CROSSCHECK_FAILED');
  const parsed = parseV2000(sdf, item.cid);
  const sourceRecordSHA256 = await sha256Text(sdf);
  const sourceCoordinateBinding = assertMolecularSourceCoordinateExtraction({ source: 'PubChem', recordId: 'CID-' + item.cid,
    recordSHA256: sourceRecordSHA256, atomNumbers: parsed.atomNumbers, atomLabels: parsed.atoms, bonds: parsed.bonds,
    coordinates: { kind: 'source-record', recordSHA256: sourceRecordSHA256, unit: 'angstrom', atomOrder: 'record-order', values: parsed.coordinates },
    missingFields: [] }, { recordSHA256: sourceRecordSHA256, atomNumbers: parsed.atomNumbers, coordinates: parsed.coordinates });
  pubchemStructures.push({ cid: item.cid, recordSHA256: sourceRecordSHA256, formula: parsed.formula,
    dimension: item.dimension, atomCount: parsed.atomCount, bondCount: parsed.bondCount, atomNumbers: parsed.atomNumbers, sourceCoordinateBinding,
    graph: { source: 'PubChem', recordId: 'CID-' + item.cid, recordSHA256: await sha256Text(sdf), atomNumbers: parsed.atomNumbers,
      atomLabels: parsed.atoms, bonds: parsed.bonds,
      coordinates: { kind: 'source-record', recordSHA256: sourceRecordSHA256, unit: 'angstrom', atomOrder: 'record-order', values: parsed.coordinates },
      missingFields: [] } });
}
const catalogue = await listNativeCafesCatalogue();
requireValue(catalogue.samples.length === 100, 'CAFES_RETAINED_COUNT_CHANGED');
const catalogueBytes = await readFile(resolve(sourceRoot, 'electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json'));
const rawCatalogue = JSON.parse(catalogueBytes.toString('utf8'));
const formulaCounts = Object.fromEntries([...new Set(catalogue.samples.map(row => row.formula))].sort().map(formula =>
  [formula, catalogue.samples.filter(row => row.formula === formula).length]));
const pairRows = [];
for (const structure of pubchemStructures) {
  const candidates = catalogue.samples.filter(row => row.formula === structure.formula);
  for (const candidate of candidates) {
    const row = rawCatalogue.samples.find(item => item.sample_id === candidate.sampleId);
    requireValue(row && row.formula === structure.formula && /^samples\/qm9_\d{6}__frame-\d{6}\.json\.gz$/.test(row.artifact), 'CAFES_ROW_IDENTITY_INVALID');
    const retained = await inspectNativeCafesCatalogue({ sampleId: candidate.sampleId, field: { kind: 'ccsd-density' } });
    const path = resolve(sourceRoot, 'electronic-pipeline/fixtures/cafes-qm9/catalogue', row.artifact);
    const real = await realpath(path), root = await realpath(resolve(sourceRoot, 'electronic-pipeline/fixtures/cafes-qm9/catalogue'));
    const local = relative(root, real);
    if (!local || local === '..' || local.startsWith('..' + sep) || isAbsolute(local)) throw new Error('CAFES_PAYLOAD_PATH_INVALID');
    const info = await lstat(real);
    if (!info.isFile() || info.isSymbolicLink() || info.size !== row.gzip_bytes || info.size > 6 * 1024 * 1024) throw new Error('CAFES_PAYLOAD_SIZE_INVALID');
    const compressed = await readFile(real), raw = await gunzipAsync(compressed, { maxOutputLength: 6 * 1024 * 1024 });
    if (sha256(compressed) !== row.gzip_sha256 || sha256(raw) !== row.raw_json_sha256 || raw.length !== row.raw_json_bytes ||
        retained.sourceRecordSHA256 !== row.raw_json_sha256 || retained.compressedSHA256 !== row.gzip_sha256) throw new Error('CAFES_SOURCE_DIGEST_MISMATCH');
    const data = JSON.parse(raw.toString('utf8'));
    requireValue(data.sample_id === candidate.sampleId && data.molecule_id === candidate.moleculeId && data.formula === candidate.formula &&
      Array.isArray(data.atomic_numbers) && data.atomic_numbers.length === data.natom && hillFormula(data.atomic_numbers) === candidate.formula, 'CAFES_ATOM_ORDER_INVALID');
    const coordinatesValid = Array.isArray(data.coordinates_angstrom) && data.coordinates_angstrom.length === data.natom &&
      data.coordinates_angstrom.every(point => Array.isArray(point) && point.length === 3 && point.every(component =>
        typeof component === 'number' && Number.isFinite(component) && Math.abs(component) <= 1_000_000));
    const observedKeys = Object.keys(data);
    const missing = ['atomLabels', 'bondGraph', 'formalCharge', 'isotope', 'stereo'].filter(field => {
      if (field === 'atomLabels') return true;
      if (field === 'bondGraph') return !observedKeys.some(key => /^(bonds|bond_orders|connectivity|smiles|inchi)$/i.test(key));
      if (field === 'formalCharge') return !observedKeys.some(key => /^(charge|formal_charge)$/i.test(key));
      if (field === 'isotope') return !observedKeys.some(key => /^(isotopes|isotope_numbers)$/i.test(key));
      return !observedKeys.some(key => /^(stereo|stereochemistry)$/i.test(key));
    });
    if (!coordinatesValid) missing.push('coordinateProvenance');
    const candidateGraph = { source: 'CAFES-QM9', recordId: candidate.sampleId, recordSHA256: row.raw_json_sha256,
      atomNumbers: data.atomic_numbers, atomLabels: null, bonds: null,
      coordinates: coordinatesValid ? { kind: 'source-record', recordSHA256: row.raw_json_sha256,
        unit: 'angstrom', atomOrder: 'record-order', values: data.coordinates_angstrom } : null, missingFields: missing };
    const cafesCoordinateBinding = coordinatesValid ? assertMolecularSourceCoordinateExtraction(candidateGraph,
      { recordSHA256: sha256(raw), atomNumbers: data.atomic_numbers, coordinates: data.coordinates_angstrom }) : null;
    const mappingCheck = checkMolecularAtomMapSelection({ schema: 'molecular-atom-map-selection@2',
      reference: structure.graph, candidate: candidateGraph, mappingCandidates: [],
      mappingEnumeration: { state: 'not-run', evidenceSHA256: null } });
    pairRows.push({ cid: structure.cid, pubchemFormula: structure.formula, pubchemRecordSHA256: structure.recordSHA256,
      pubchemAtoms: structure.atomCount, pubchemBonds: structure.bondCount, cafesSampleId: candidate.sampleId,
      cafesMoleculeId: candidate.moleculeId, cafesFormula: candidate.formula, cafesSourceRecordSHA256: row.raw_json_sha256,
      cafesCompressedSHA256: row.gzip_sha256,
      coordinateProvenance: { pubchem: { kind: 'source-record', unit: 'angstrom', atomOrder: 'record-order',
        atomCount: structure.atomCount, recordSHA256: structure.recordSHA256 }, cafes: coordinatesValid ?
        { kind: 'source-record', unit: 'angstrom', atomOrder: 'record-order', atomCount: data.coordinates_angstrom.length,
          recordSHA256: row.raw_json_sha256 } : { state: 'withheld', reason: 'COORDINATE_PROVENANCE_INCOMPLETE' },
        byteExtraction: { pubchem: structure.sourceCoordinateBinding, cafes: cafesCoordinateBinding },
        crossSourceAtomIdentityEstablished: false },
      atomOrderPatternMatches: structure.atomNumbers.length === data.atomic_numbers.length &&
        structure.atomNumbers.every((number, index) => number === data.atomic_numbers[index]),
      candidateSourceMissingFields: missing, mappingCheck });
  }
}
const selectedReceipt = JSON.parse(await readFile(resolve(workspace, selectedReceiptPath), 'utf8'));
requireValue(selectedReceipt.custody?.rawProviderPayloadStored === false && selectedReceipt.custody?.rawProviderPayloadPublished === false, 'SELECTED_PUBCHEM_CUSTODY_CHANGED');
const selected = selectedReceipt.cohort.records.map(row => ({ priorPosition: row.priorPosition, cid: row.cid, queryClass: row.queryClass,
  dimension: row.sdf.dimension, sdfSHA256: row.sdf.sha256, identityMatched: row.identityMatched,
  localStructureBytesAvailable: false, mappingDisposition: 'withheld-provider-payload-not-retained-locally' }));
const report = {
  schema: 'retained-pubchem-cafes-atom-map-cohort@2',
  sources: {
    priorPubChemPackage: { path: priorPackagePath, integrity: priorPackage.integrity.sha256,
      sourceEntrySHA256: sourceEntry.sha256, standaloneCapturePath: priorCapturePath, standaloneCaptureFileSHA256: sha256(await readFile(resolve(workspace, priorCapturePath))),
      retainedStructures: pubchemStructures.map(({ cid, recordSHA256, formula, dimension, atomCount, bondCount }) => ({ cid, recordSHA256, formula, dimension, atomCount, bondCount })) },
    cafes: { catalogueSHA256: catalogue.catalogueSHA256, retainedSamples: catalogue.samples.length,
      distinctFormulas: Object.keys(formulaCounts).length, formulaCounts, license: catalogue.rights?.license,
      stagedRawGeometryAndAtomNumbersOnly: true }
  },
  formulaCandidatePairs: pairRows,
  locallyUnavailableCurrentPubChemPayloads: { sourceReceipt: selectedReceiptPath, runId: selectedReceipt.run.id,
    requested: selected.length, dimensionCounts: selected.reduce((counts, row) => ({ ...counts, [row.dimension]: (counts[row.dimension] ?? 0) + 1 }), {}), records: selected },
  summary: { formulaCandidatePairs: pairRows.length, sourceCoordinateProvenancePairs: pairRows.filter(row =>
      row.coordinateProvenance.pubchem.kind === 'source-record' && row.coordinateProvenance.cafes.kind === 'source-record').length,
    completeGraphPairs: 0, mappingAttempts: 0, uniqueMapsVerified: 0,
    selectedCurrentPubChemPayloadsWithLocalBytes: 0,
    actualGaps: ['CAFES retained molecule records include atomic_numbers and coordinates but no explicit bond graph, formal charge, isotope or stereo fields.',
      'Prior PubChem package retains exact SDF bodies for CIDs 962 and 241; formula matches H2O and C6H6 occur once each in CAFES. Coordinate values and atom order are independently extracted from each hash-verified source record, but that does not establish cross-source atom identity.',
      'The eight newer selected PubChem receipt rows preserve identity, dimension and hashes only; raw provider payloads are explicitly not retained, so they cannot enter a real atom-map check.'] },
  guard: { module: '.source/packages/chains/src/molecular-atom-map-selection.mjs', behavior: 'validates only externally proposed bijections against complete source-labeled atom/bond graphs and hash-bound source-record coordinates in record order; generated conformers do not satisfy coordinate provenance; never searches or automatically selects',
    blocks: ['unavailable source graphs', 'missing or mismatched source-coordinate provenance', 'incomplete mapping enumeration', 'multiple symmetric maps', 'non-bijective atom order', 'element, charge, isotope, stereo and bond conflicts'] },
  scientificStatus: 'No source pair was admitted; formula candidates are not chemical identity or atom mapping. No solver or provider request was run.'
};
const reportText = JSON.stringify(report, null, 2) + '\n';
const reportDigest = sha256(Buffer.from(reportText, 'utf8'));
const handoff = reserveManagedHandoff(workspace, 'molecular-atom-coordinate-provenance-20261228-v4');
handoff.writeNew('cohort.json', reportText);
const sourcePaths = [
  'scripts/verify-retained-molecular-atom-map-cohort.mjs',
  'packages/chains/src/retained-pubchem-graph.mjs',
  'packages/contracts/src/json.ts',
  'packages/chains/src/pubchem-identity.ts',
  'tests/retained-pubchem-graph.test.mjs',
  'packages/chains/src/molecular-atom-map-selection.mjs',
  'tests/molecular-atom-map-selection.test.mjs'
];
const sourceHashes = {};
for (const path of sourcePaths) sourceHashes[path] = sha256(await readFile(resolve(sourceRoot, path)));
const receipt = { schema: 'molecular-atom-coordinate-provenance-receipt@2', cohort: '.runtime/molecular-atom-coordinate-provenance-20261228-v4/cohort.json',
  cohortSHA256: reportDigest, sourceHashes, checks: { focusedTests: 'not-run-by-this-script', localSolver: false, providerRequest: false },
  scientificStatus: report.scientificStatus };
handoff.writeNew('receipt.json', JSON.stringify(receipt, null, 2) + '\n');
process.stdout.write(JSON.stringify({ handoff: handoff.directory, cohortSHA256: reportDigest, pairCount: pairRows.length,
  pairDispositions: pairRows.map(row => ({ cid: row.cid, sampleId: row.cafesSampleId, disposition: row.mappingCheck.reason })),
  currentSelectedPayloads: selected.length, completePairs: 0 }, null, 2) + '\n');
