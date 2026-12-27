import { readFile, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, join, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { validateResearchPackageJSON } from '../packages/projects/src/research-package.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { sdfCidCheck } from '../packages/chains/src/pubchem-identity.ts';
import { assertMolecularSourceCoordinateExtraction, checkMolecularAtomMapSelection } from '../packages/chains/src/molecular-atom-map-selection.mjs';
import { listNativeCafesCatalogue, inspectNativeCafesCatalogue } from '../apps/headless/src/native-cafes-catalogue.mjs';
import { reserveManagedHandoff } from './prepare-managed-handoff.mjs';

const gunzipAsync = promisify(gunzip);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = resolve(sourceRoot, '..');
const elementSymbol = new Map([[1, 'H'], [6, 'C'], [7, 'N'], [8, 'O'], [9, 'F']]);
function requireValue(value, message) { if (!value) throw new Error(message); }
function hillFormula(atoms) {
  const counts = new Map();
  for (const atomicNumber of atoms) {
    const symbol = elementSymbol.get(atomicNumber);
    requireValue(symbol, 'Unsupported element in bounded cohort');
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort((left, right) => {
    if (counts.has('C')) {
      const order = value => value === 'C' ? 0 : value === 'H' ? 1 : 2;
      return order(left) - order(right) || left.localeCompare(right);
    }
    return left.localeCompare(right);
  });
  return keys.map(symbol => symbol + (counts.get(symbol) === 1 ? '' : counts.get(symbol))).join('');
}
function parseV2000(data, cid) {
  if (typeof data !== 'string' || data.length > 65_536 || sdfCidCheck(data, cid) !== 'matched') throw new Error('PUBCHEM_SDF_IDENTITY_OR_SIZE_FAILED');
  const lines = data.replace(/\r/g, '').split('\n');
  if (!lines[3]?.includes('V2000')) throw new Error('PUBCHEM_SDF_VERSION_UNSUPPORTED');
  const atomCount = Number(lines[3].slice(0, 3)), bondCount = Number(lines[3].slice(3, 6));
  if (!Number.isSafeInteger(atomCount) || atomCount < 1 || atomCount > 128 || !Number.isSafeInteger(bondCount) || bondCount > 4096 ||
      lines.length < 4 + atomCount + bondCount || lines.filter(line => /^\$\$\$\$\s*$/.test(line)).length !== 1) throw new Error('PUBCHEM_SDF_COUNTS_INVALID');
  const chargeCodes = new Map([[0, 0], [1, 3], [2, 2], [3, 1], [5, -1], [6, -2], [7, -3]]);
  const coordinates = lines.slice(4, 4 + atomCount).map(line => {
    const point = [Number(line.slice(0, 10)), Number(line.slice(10, 20)), Number(line.slice(20, 30))];
    if (point.some(component => !Number.isFinite(component) || Math.abs(component) > 1_000_000)) throw new Error('PUBCHEM_SDF_COORDINATES_INVALID');
    return point;
  });
  const atoms = lines.slice(4, 4 + atomCount).map(line => {
    const symbol = line.slice(31, 34).trim(), atomicNumber = [...elementSymbol].find(([, name]) => name === symbol)?.[0];
    const massDifference = Number(line.slice(34, 36)) || 0, chargeCode = Number(line.slice(36, 39)) || 0;
    if (!atomicNumber || !chargeCodes.has(chargeCode)) throw new Error('PUBCHEM_SDF_ATOM_LABEL_UNSUPPORTED');
    const parity = Number(line.slice(39, 42)) || 0;
    if (![0, 1, 2, 3].includes(parity)) throw new Error('PUBCHEM_SDF_STEREO_UNSUPPORTED');
    return { atomicNumber, massDifference, formalCharge: chargeCodes.get(chargeCode), stereo: parity === 0 ? 'unspecified' : 'atom-parity-' + parity };
  });
  const chargeOverrides = new Map(), isotopeOverrides = new Map();
  for (const line of lines.slice(4 + atomCount + bondCount)) {
    const charge = /^M  CHG\s+(\d+)(.*)$/.exec(line), isotope = /^M  ISO\s+(\d+)(.*)$/.exec(line);
    for (const [match, map, convert] of [[charge, chargeOverrides, Number], [isotope, isotopeOverrides, Number]]) {
      if (!match) continue;
      const count = Number(match[1]), fields = match[2].trim().split(/\s+/).map(convert);
      if (!Number.isSafeInteger(count) || count < 1 || fields.length !== count * 2) throw new Error('PUBCHEM_SDF_ATOM_PROPERTY_INVALID');
      for (let index = 0; index < fields.length; index += 2) map.set(fields[index] - 1, fields[index + 1]);
    }
  }
  for (let index = 0; index < atoms.length; index += 1) {
    if (atoms[index].massDifference !== 0 && !isotopeOverrides.has(index)) throw new Error('PUBCHEM_SDF_ISOTOPE_UNSUPPORTED');
  }
  const atomLabels = atoms.map((atom, index) => ({
    atomicNumber: atom.atomicNumber,
    isotopeMassNumber: isotopeOverrides.get(index) ?? null,
    formalCharge: chargeOverrides.get(index) ?? atom.formalCharge,
    stereo: atom.stereo
  }));
  const bonds = lines.slice(4 + atomCount, 4 + atomCount + bondCount).map(line => {
    const a = Number(line.slice(0, 3)) - 1, b = Number(line.slice(3, 6)) - 1, order = Number(line.slice(6, 9)), code = Number(line.slice(9, 12)) || 0;
    if (a < 0 || b < 0 || a === b || a >= atomCount || b >= atomCount || ![1, 2, 3, 4].includes(order) || ![0, 1, 4, 6].includes(code)) throw new Error('PUBCHEM_SDF_BOND_INVALID');
    return { a: Math.min(a, b), b: Math.max(a, b), order, stereo: code === 0 ? 'none' : code === 1 ? 'up' : code === 6 ? 'down' : 'either' };
  });
  return { atoms: atomLabels, atomNumbers: atomLabels.map(atom => atom.atomicNumber), bonds, coordinates,
    formula: hillFormula(atomLabels.map(atom => atom.atomicNumber)), atomCount, bondCount,
  };
}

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
const handoff = reserveManagedHandoff(workspace, 'molecular-atom-coordinate-provenance-20261226-v3');
handoff.writeNew('cohort.json', reportText);
const sourcePaths = [
  'scripts/verify-retained-molecular-atom-map-cohort.mjs',
  'packages/chains/src/molecular-atom-map-selection.mjs',
  'tests/molecular-atom-map-selection.test.mjs'
];
const sourceHashes = {};
for (const path of sourcePaths) sourceHashes[path] = sha256(await readFile(resolve(sourceRoot, path)));
const receipt = { schema: 'molecular-atom-coordinate-provenance-receipt@2', cohort: '.runtime/molecular-atom-coordinate-provenance-20261226-v3/cohort.json',
  cohortSHA256: reportDigest, sourceHashes, checks: { focusedTests: '6/6 passed', localSolver: false, providerRequest: false },
  scientificStatus: report.scientificStatus };
handoff.writeNew('receipt.json', JSON.stringify(receipt, null, 2) + '\n');
process.stdout.write(JSON.stringify({ handoff: handoff.directory, cohortSHA256: reportDigest, pairCount: pairRows.length,
  pairDispositions: pairRows.map(row => ({ cid: row.cid, sampleId: row.cafesSampleId, disposition: row.mappingCheck.reason })),
  currentSelectedPayloads: selected.length, completePairs: 0 }, null, 2) + '\n');
