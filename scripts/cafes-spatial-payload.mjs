import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const SYMBOLS = ['', 'H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar','K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr','Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce','Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt','Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf','Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og'];
const SHARD_SHA256 = '235936b82a65f8b7f6ae3baa9f563b9e1e7100f59bdbbd47171be5e40f844bb8';
const RECORD_URL = 'https://zenodo.org/records/23068308';
const DOI = '10.5281/zenodo.23068308';
const LICENSE = 'CC BY 4.0';
const BOHR_ANGSTROM = 0.529177210903;

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function exactFormula(numbers) {
  const counts = new Map();
  for (const number of numbers) {
    if (!Number.isSafeInteger(number) || number < 1 || number >= SYMBOLS.length || !SYMBOLS[number]) throw new TypeError('CAFES sample contains an invalid atomic number.');
    counts.set(SYMBOLS[number], (counts.get(SYMBOLS[number]) || 0) + 1);
  }
  const elements = [...counts.keys()].sort((a, b) => a === 'C' ? -1 : b === 'C' ? 1 : a === 'H' ? -1 : b === 'H' ? 1 : a.localeCompare(b));
  return elements.map(symbol => `${symbol}${counts.get(symbol) === 1 ? '' : counts.get(symbol)}`).join('');
}

function finiteArray(value, label) {
  if (!Array.isArray(value) || value.some(item => !Number.isFinite(item))) throw new TypeError(`CAFES ${label} must be a finite JSON number array.`);
  return value;
}

function shellRows(record, ccsd) {
  const basis = ccsd.resolved_basis_definition;
  const labels = ccsd.ao_labels;
  if (!basis || typeof basis !== 'object' || Array.isArray(basis) || !Array.isArray(labels) || labels.length !== record.nao) {
    throw new TypeError('CAFES resolved basis definition and AO labels are required.');
  }
  const groups = new Map();
  const radial = new Map();
  const labelPattern = /^(\d+):([A-Z][a-z]?):(\d+)([spd])([xyz^0-9-]*)$/u;
  for (let aoIndex = 0; aoIndex < labels.length; aoIndex++) {
    const label = labels[aoIndex];
    if (typeof label !== 'string' || label.length > 64) throw new TypeError(`CAFES AO label ${aoIndex} is malformed.`);
    const match = labelPattern.exec(label);
    if (!match) throw new TypeError(`CAFES AO label ${label} is unsupported.`);
    const center = Number(match[1]);
    const element = match[2];
    const principal = Number(match[3]);
    const angular = ({ s: 'S', p: 'P', d: 'D' })[match[4]];
    const suffix = match[5];
    const atom = record.atomic_numbers[center];
    if (!Number.isSafeInteger(center) || center < 0 || center >= record.natom || SYMBOLS[atom] !== element) throw new TypeError(`CAFES AO label ${label} has a wrong atom center or element.`);
    if (!Number.isSafeInteger(principal) || principal < 1) throw new TypeError(`CAFES AO label ${label} has an invalid shell index.`);
    const key = `${center}:${element}:${angular}:${principal}`;
    if (!groups.has(key)) groups.set(key, { center, element, angular, principal, components: [] });
    groups.get(key).components.push({ aoIndex, suffix });
    const radialKey = `${center}:${angular}`;
    if (!radial.has(radialKey)) radial.set(radialKey, new Set());
    radial.get(radialKey).add(principal);
  }
  const shells = [];
  for (const group of groups.values()) {
    const l = ({ S: 0, P: 1, D: 2 })[group.angular];
    const elementDefinitions = basis[group.element];
    if (!Array.isArray(elementDefinitions)) throw new TypeError(`CAFES basis definition for ${group.element} is missing.`);
    const candidates = elementDefinitions.filter(item => Array.isArray(item) && Number(item[0]) === l);
    const radialPrincipal = [...radial.get(`${group.center}:${group.angular}`)].sort((a, b) => a - b);
    const shellIndex = radialPrincipal.indexOf(group.principal);
    const definition = candidates[shellIndex];
    if (!definition || definition.length < 2) throw new TypeError(`CAFES basis shell ${group.center}:${group.principal}${group.angular} is missing.`);
    let ordered = [...group.components].sort((a, b) => a.aoIndex - b.aoIndex);
    if (group.angular === 'P') {
      const byAxis = new Map(ordered.map(item => [item.suffix, item]));
      if (byAxis.size !== 3 || !['x', 'y', 'z'].every(axis => byAxis.has(axis))) throw new TypeError(`CAFES QH9 p shell at atom ${group.center} is incomplete.`);
      ordered = ['x', 'y', 'z'].map(axis => byAxis.get(axis));
    }
    const components = group.angular === 'D' ? ['xy', 'yz', 'z^2', 'xz', 'x2-y2'] : null;
    if (group.angular === 'D' && ordered.map(item => item.suffix).join('|') !== components.join('|')) throw new TypeError(`CAFES QH9 d component order at atom ${group.center} is unsupported.`);
    const primitives = definition.slice(1).map(pair => {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(Number.isFinite) || pair[0] <= 0) throw new TypeError('CAFES basis primitive is malformed.');
      return { exponent: Number(pair[0]), coefficient: Number(pair[1]) };
    });
    shells.push({ atomIndex: group.center, angular: group.angular,
      aoIndices: ordered.map(item => item.aoIndex), ...(components ? { components: ['dxy', 'dyz', 'dz2', 'dxz', 'dx2-y2'] } : {}), primitives });
  }
  shells.sort((a, b) => a.atomIndex - b.atomIndex || Math.min(...a.aoIndices) - Math.min(...b.aoIndices));
  const covered = shells.flatMap(shell => shell.aoIndices).sort((a, b) => a - b);
  if (covered.length !== record.nao || covered.some((value, index) => value !== index)) throw new TypeError('CAFES resolved basis does not cover each source AO index exactly once.');
  return shells;
}

/** Build a bounded viewer payload from one exact CAFES extraction record without a solver. */
export function buildCafesSpatialPayload(record) {
  if (!record || typeof record !== 'object' || !/^qm9_\d{6}:frame-\d{6}$/u.test(String(record.sample_id || ''))
    || record.molecule_id !== record.sample_id.split(':')[0] || record.source?.shard_sha256 !== SHARD_SHA256
    || record.source?.record_id !== '23068308' || record.source?.dataset_license !== LICENSE) throw new TypeError('CAFES sample identity, source shard, or license is invalid.');
  const metadataText = record.basis_metadata?.raw_basis_metadata_json;
  if (typeof metadataText !== 'string' || Buffer.byteLength(metadataText, 'utf8') > 500_000) throw new TypeError('CAFES source basis metadata is missing or oversized.');
  let metadata;
  try { metadata = JSON.parse(metadataText); } catch { throw new TypeError('CAFES source basis metadata is not inert JSON.'); }
  const ccsd = metadata?.ccsd;
  if (!ccsd || ccsd.ao_convention !== 'qh9' || ccsd.reference !== 'rhf' || ccsd.basis_name !== 'def2-svp'
    || !Number.isSafeInteger(ccsd.electron_count) || !Number.isSafeInteger(ccsd.charge) || !Number.isSafeInteger(ccsd.spin)
    || ccsd.orbital_energy_unit !== 'Hartree' || ccsd.nao !== record.nao || ccsd.nmo !== record.nmo) throw new TypeError('CAFES source calculation metadata does not match the retained coefficient arrays.');
  const numbers = finiteArray(record.atomic_numbers, 'atomic-number');
  const positions = record.coordinates_angstrom;
  if (numbers.length !== record.natom || !Array.isArray(positions) || positions.length !== record.natom
    || positions.some(row => !Array.isArray(row) || row.length !== 3 || row.some(value => !Number.isFinite(value)))) throw new TypeError('CAFES source geometry arrays are malformed.');
  const formula = exactFormula(numbers);
  if (record.formula !== formula) throw new TypeError('CAFES source formula does not equal the exact atom counts.');
  const aoCount = record.nao;
  if (!Number.isSafeInteger(aoCount) || aoCount < 1 || aoCount > 256 || record.nmo !== aoCount) throw new TypeError('CAFES AO/MO matrix size exceeds supported bounds.');
  const coefficients = record.C_HF_AO_rows_MO_columns;
  const density = record.D_CCSD_spin_summed_unrelaxed;
  if (!Array.isArray(coefficients) || coefficients.length !== aoCount || coefficients.some(row => !Array.isArray(row) || row.length !== aoCount || row.some(value => !Number.isFinite(value)))) throw new TypeError('CAFES RHF coefficient matrix dimensions are malformed.');
  if (!Array.isArray(density) || density.length !== aoCount || density.some(row => !Array.isArray(row) || row.length !== aoCount || row.some(value => !Number.isFinite(value)))) throw new TypeError('CAFES CCSD density matrix dimensions are malformed.');
  const energies = finiteArray(record.epsilon_HF_Hartree, 'energy');
  const occupations = finiteArray(record.mo_occ_source_values, 'occupation');
  if (energies.length !== aoCount || occupations.length !== aoCount) throw new TypeError('CAFES energy or occupation vector does not match the source MO count.');
  const aoLabels = ccsd.ao_labels;
  const shells = shellRows(record, ccsd);
  if (!Array.isArray(record.ao_source_indices) || record.ao_source_indices.length !== aoCount
    || new Set(record.ao_source_indices).size !== aoCount || record.ao_source_indices.some(value => !Number.isSafeInteger(value) || value < 0 || value >= aoCount)) throw new TypeError('CAFES source AO index mapping is malformed.');
  if (!Array.isArray(record.ao_phase_signs) || record.ao_phase_signs.length !== aoCount || record.ao_phase_signs.some(value => value !== 1 && value !== -1)) throw new TypeError('CAFES source AO phase mapping is malformed.');
  const sampleId = record.sample_id;
  const geometryFingerprint = { moleculeId: record.molecule_id, sampleId, shardSHA256: SHARD_SHA256,
    atomicNumbers: numbers, coordinatesAngstrom: positions };
  const geometryFrameSHA256 = sha256(Buffer.from(canonical(geometryFingerprint), 'utf8'));
  const sourceSpinInfo = `Source restricted RHF with source spin=${ccsd.spin}; source spatial MO coefficients, per-orbital alpha/beta labels not supplied.`;
  const payload = {
    schema: 'crystal-developer.stored-qh9-spatial-molecular.v1',
    source: { provider: 'CAFES-QM9', moleculeId: record.molecule_id, sampleId, recordId: '23068308', doi: DOI,
      license: LICENSE, licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', sourceUrl: RECORD_URL,
      shardFile: 'dataset_part_01_of_05.h5', shardSHA256: SHARD_SHA256,
      ccsdArraySHA256: ccsd.artifact_sha256, geometryBinding: `Source HF/CCSD position array for ${sampleId}; DFT coordinates are not used.`,
      basisName: ccsd.basis_name, referenceMethod: ccsd.reference, densityConvention: ccsd.density_convention,
      electronCount: ccsd.electron_count, charge: ccsd.charge, sourceSpin: ccsd.spin, spinSemantics: sourceSpinInfo,
      geometryFrameSHA256 },
    formula, coordinateUnits: 'angstrom', basisFunctions: aoCount, aoConvention: 'qh9',
    basisName: ccsd.basis_name, basisDefinition: ccsd.resolved_basis_definition,
    aoLabels, aoSourceIndices: record.ao_source_indices, aoPhaseSigns: record.ao_phase_signs,
    atoms: numbers.map((atomicNumber, index) => ({ atomicNumber, positionAngstrom: positions[index] })),
    shells,
    molecularOrbitals: Array.from({ length: aoCount }, (_, moIndex) => ({ sourceIndex: moIndex + 1,
      sourceOccupation: occupations[moIndex], energyHartree: energies[moIndex],
      coefficients: coefficients.map(row => row[moIndex]) })),
    densityMatrixCCSD: density,
    densityConvention: 'Source spin-summed unrelaxed CCSD 1-RDM, includes reference; evaluated as φᵀ D_CCSD φ without an added spin factor.',
    sourceIntegrity: { sourceSampleRawSHA256: record.source?.raw_json_sha256 || null,
      maxAbsCtSCMinusIdentity: record.integrity_metrics?.max_abs_CtSC_minus_identity ?? null,
      traceDensityOverlap: record.integrity_metrics?.trace_D_CCSD_S ?? null },
  };
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  if (payloadBytes.byteLength > 6 * 1024 * 1024) throw new TypeError('Normalized CAFES viewer payload exceeds the 6 MiB cap.');
  assert.equal(payload.schema, 'crystal-developer.stored-qh9-spatial-molecular.v1');
  return Object.freeze({ payload, geometryFrameSHA256, formula, sampleId, moleculeId: record.molecule_id });
}

export const CAFES_SPATIAL_PAYLOAD_LIMITS = Object.freeze({ maxRawPayloadBytes: 6 * 1024 * 1024, maxAtoms: 200, maxBasisFunctions: 256, maxSamples: 100 });
