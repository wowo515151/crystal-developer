import { inspectJson } from '../packages/contracts/src/json.ts';
import { cellVolume } from '../packages/core/src/structures.ts';

const code = message => Object.assign(new Error(message), { code: 'VALIDATION_FAILED' });
const elements = new Set(['H','He','Li','Be','B','C','N','O','F','Ne','Na','Mg','Al','Si','P','S','Cl','Ar',
  'K','Ca','Sc','Ti','V','Cr','Mn','Fe','Co','Ni','Cu','Zn','Ga','Ge','As','Se','Br','Kr','Rb','Sr',
  'Y','Zr','Nb','Mo','Tc','Ru','Rh','Pd','Ag','Cd','In','Sn','Sb','Te','I','Xe','Cs','Ba','La','Ce',
  'Pr','Nd','Pm','Sm','Eu','Gd','Tb','Dy','Ho','Er','Tm','Yb','Lu','Hf','Ta','W','Re','Os','Ir','Pt',
  'Au','Hg','Tl','Pb','Bi','Po','At','Rn','Fr','Ra','Ac','Th','Pa','U','Np','Pu','Am','Cm','Bk','Cf',
  'Es','Fm','Md','No','Lr','Rf','Db','Sg','Bh','Hs','Mt','Ds','Rg','Cn','Nh','Fl','Mc','Lv','Ts','Og']);
const exact = (value, names, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== [...names].sort().join(',')) throw code('Invalid ' + label + ' fields.');
};
const string = (value, label, max = 160) => {
  if (typeof value !== 'string' || value.length < 1 || value.length > max ||
      value !== value.trim() || /[\x00-\x1f\x7f]/.test(value)) throw code('Invalid ' + label + '.');
};
const tuple = value => Array.isArray(value) && value.length === 3 &&
  value.every(item => typeof item === 'number' && Number.isFinite(item));
const state = result => Object.freeze({ state: result.state, reasons: Object.freeze(result.reasons) });
const missing = name => ({ state: 'unknown', reasons: [name + ' metadata is absent.'] });

function captureCell(cell, label) {
  exact(cell, ['periodicity','latticeVectorsAngstrom','sites'], label);
  if (!Array.isArray(cell.periodicity) || cell.periodicity.length !== 3 ||
      !cell.periodicity.every(value => typeof value === 'boolean') ||
      !Array.isArray(cell.latticeVectorsAngstrom) || cell.latticeVectorsAngstrom.length !== 3 ||
      !cell.latticeVectorsAngstrom.every(tuple) || !Array.isArray(cell.sites) ||
      !cell.sites.length || cell.sites.length > 256) throw code('Invalid ' + label + ' geometry.');
  const ids = new Set();
  for (const site of cell.sites) {
    exact(site, ['id','element','fractional'], label + ' site');
    string(site.id, label + ' site ID', 160);
    if (ids.has(site.id) || typeof site.element !== 'string' || !/^[A-Z][a-z]?$/.test(site.element) ||
        !tuple(site.fractional) || site.fractional.some(value => Math.abs(value) > 1000))
      throw code('Invalid ' + label + ' site metadata.');
    ids.add(site.id);
  }
}

function compareSites(reference, candidate) {
  if (reference.sites.length !== candidate.sites.length)
    return { state: 'mismatch', reasons: ['Site counts differ.'] };
  const mapping = new Map(), used = new Set();
  for (const site of reference.sites) {
    const matches = candidate.sites.filter(other => other.element === site.element &&
      site.fractional.every((value, axis) => {
        const delta = other.fractional[axis] - value;
        return Math.abs(delta - (reference.periodicity[axis] ? Math.round(delta) : 0)) <= 1e-6;
      }));
    if (matches.length !== 1 || used.has(matches[0]?.id))
      return { state: 'unknown', reasons: ['Site correspondence is missing or ambiguous.'] };
    used.add(matches[0].id);
    mapping.set(site.id, matches[0].id);
  }
  return { state: 'matched', reasons: [], mapping };
}

function validLattice(cell) {
  try {
    return cellVolume({ unit:'angstrom', convention:'row_vectors', vectors:cell.latticeVectorsAngstrom }) > 0;
  } catch {
    return false;
  }
}

function compareCell(reference, candidate, expectedPeriodicity) {
  if (candidate && expectedPeriodicity.some((value, axis) => value !== candidate.periodicity[axis]))
    return { state: 'mismatch', reasons: ['Cell periodicity differs from the declared reference.'] };
  if (!reference) return missing('Reference cell');
  if (!candidate) return missing('Cell');
  if (!validLattice(reference) || !validLattice(candidate))
    return { state: 'mismatch', reasons: ['Cell fails the project lattice validity contract.'] };
  if (reference.periodicity.some((value, axis) => value !== candidate.periodicity[axis]) ||
      reference.periodicity.some((value, axis) => value !== expectedPeriodicity[axis]))
    return { state: 'mismatch', reasons: ['Periodicity differs.'] };
  const differences = reference.latticeVectorsAngstrom.flatMap((row, i) =>
    row.flatMap((value, j) => Math.abs(value - candidate.latticeVectorsAngstrom[i][j]) <= 1e-6 ? [] : [`Cell component [${i},${j}] differs.`]));
  if (differences.length) return { state: 'mismatch', reasons: differences };
  const sites = compareSites(reference, candidate);
  if (sites.state !== 'matched') return sites;
  return { state: 'matched', reasons: [], siteMap: Object.fromEntries(sites.mapping) };
}

function captureProjection(projection, cell, label) {
  exact(projection, ['method','assignments'], label);
  string(projection.method, label + ' method');
  if (!Array.isArray(projection.assignments) || projection.assignments.length !== cell.sites.length)
    throw code('Projection must assign every site.');
  const siteIds = new Set(), orbitalIds = new Set(cell.sites.map(site => site.id));
  for (const assignment of projection.assignments) {
    exact(assignment, ['siteId','orbitals'], label + ' assignment');
    string(assignment.siteId, label + ' assignment site ID', 160);
    if (!orbitalIds.has(assignment.siteId) || siteIds.has(assignment.siteId) ||
        !Array.isArray(assignment.orbitals) || !assignment.orbitals.length || assignment.orbitals.length > 256)
      throw code('Invalid projection site coverage.');
    siteIds.add(assignment.siteId);
    for (const orbital of assignment.orbitals) string(orbital, label + ' orbital label', 80);
  }
}

function compareProjection(reference, candidate, cellState, candidateCell) {
  if (!reference) return missing('Reference projection');
  if (!candidate) return missing('Projection');
  exact(candidate, ['method','assignments'], 'candidate projection');
  string(candidate.method, 'candidate projection method');
  if (!Array.isArray(candidate.assignments) || candidate.assignments.length > 4096)
    throw code('Invalid candidate projection assignments.');
  const candidateSites = candidateCell ? new Set(candidateCell.sites.map(site => site.id)) : null;
  const candidateIds = new Set();
  for (const assignment of candidate.assignments) {
    exact(assignment, ['siteId','orbitals'], 'candidate assignment');
    string(assignment.siteId, 'candidate assignment site ID', 160);
    if (candidateIds.has(assignment.siteId) || !Array.isArray(assignment.orbitals) ||
        !assignment.orbitals.length || assignment.orbitals.length > 256 ||
        assignment.orbitals.some(orbital => typeof orbital !== 'string' || !orbital.trim() || orbital.length > 80))
      throw code('Invalid candidate projection assignment.');
    candidateIds.add(assignment.siteId);
  }
  if (candidateCell && (candidate.assignments.length !== candidateCell.sites.length ||
      candidate.assignments.some(assignment => !candidateSites.has(assignment.siteId))))
    return { state: 'mismatch', reasons: ['Projection site coverage differs from the candidate cell.'] };
  const map = cellState.siteMap;
  if (!map) return { state: 'unknown', reasons: ['Projection sites cannot be bound until the cell and site map match.'] };
  const bySite = new Map(candidate.assignments.map(row => [row.siteId, row.orbitals]));
  if (bySite.size !== candidate.assignments.length)
    return { state: 'mismatch', reasons: ['Projection assignments repeat a site ID.'] };
  const matched = reference.assignments.every(row => map[row.siteId] &&
    JSON.stringify(bySite.get(map[row.siteId])) === JSON.stringify(row.orbitals));
  if (!matched || bySite.size !== reference.assignments.length)
    return { state: 'mismatch', reasons: ['Ordered site orbital assignments differ.'] };
  if (candidate.method !== reference.method)
    return { state: 'mismatch', reasons: ['Projection methods differ.'] };
  return { state: 'matched', reasons: [] };
}

function compareBandCount(minimum, count) {
  if (count === null) return missing('Band count');
  if (!Number.isSafeInteger(count) || count < 1 || count > 100000)
    throw code('Invalid band count.');
  return count >= minimum ? { state: 'matched', reasons: [] } :
    { state: 'mismatch', reasons: ['Band count is below the declared minimum.'] };
}

function reducedComposition(formula) {
  if (!formula) return null;
  const counts = new Map();
  let offset = 0;
  const token = /([A-Z][a-z]?)([1-9][0-9]*)?/gy;
  while (offset < formula.length) {
    token.lastIndex = offset;
    const match = token.exec(formula);
    if (!match || !elements.has(match[1])) return null;
    const count = Number(match[2] ?? 1);
    if (!Number.isSafeInteger(count)) return null;
    const combined = (counts.get(match[1]) ?? 0) + count;
    if (!Number.isSafeInteger(combined)) return null;
    counts.set(match[1], combined);
    offset = token.lastIndex;
  }
  const divisor = [...counts.values()].reduce((a, b) => {
    while (b) [a, b] = [b, a % b];
    return a;
  });
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
    .map(([element, count]) => `${element}${count / divisor}`).join('');
}

function cellComposition(cell) {
  const counts = new Map();
  for (const site of cell.sites) counts.set(site.element, (counts.get(site.element) ?? 0) + 1);
  const divisor = [...counts.values()].reduce((a, b) => {
    while (b) [a, b] = [b, a % b];
    return a;
  });
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
    .map(([element, count]) => `${element}${count / divisor}`).join('');
}

function compareFormula(referenceFormula, candidateFormula, referenceCell, candidateCell) {
  const declaredReference = reducedComposition(referenceFormula);
  const declaredCandidate = reducedComposition(candidateFormula);
  if (referenceCell && declaredReference && declaredReference !== cellComposition(referenceCell))
    return { state: 'mismatch', reasons: ['Reference formula disagrees with its declared cell composition.'] };
  if (candidateCell && declaredCandidate && declaredCandidate !== cellComposition(candidateCell))
    return { state: 'mismatch', reasons: ['Candidate formula disagrees with its declared cell composition.'] };
  if ((referenceCell && !declaredReference) || (candidateCell && !declaredCandidate))
    return missing('Unsupported formula notation');
  const referenceComposition = declaredReference;
  const candidateComposition = declaredCandidate;
  if (!referenceComposition || !candidateComposition) return missing('Unsupported formula notation');
  return referenceComposition === candidateComposition ? { state: 'matched', reasons: [] } :
    { state: 'mismatch', reasons: ['Reduced formula compositions differ.'] };
}

/** Screen declared candidate metadata only. Every missing scientific identity stays unknown. */
export function screenPdwfMetadata(request) {
  inspectJson(request, { maxBytes: 262144, maxDepth: 16, maxNodes: 30000, maxArrayLength: 4096, maxProperties: 32 });
  exact(request, ['reference','candidates'], 'screen request');
  exact(request.reference, ['phase','formula','siteCount','periodicity','minimumBands','cell','projection'], 'reference');
  string(request.reference.phase, 'reference phase');
  string(request.reference.formula, 'reference formula');
  if (!Number.isSafeInteger(request.reference.siteCount) || request.reference.siteCount < 1 ||
      request.reference.siteCount > 256) throw code('Invalid reference site count.');
  if (!Array.isArray(request.reference.periodicity) || request.reference.periodicity.length !== 3 ||
      !request.reference.periodicity.every(value => typeof value === 'boolean')) throw code('Invalid reference periodicity.');
  if (!Number.isSafeInteger(request.reference.minimumBands) || request.reference.minimumBands < 1)
    throw code('Invalid band minimum.');
  const reference = request.reference;
  if (reference.cell !== null) {
    captureCell(reference.cell, 'reference');
    if (reference.siteCount !== reference.cell.sites.length)
      throw code('Declared site count differs from reference cell.');
    if (reference.cell.periodicity.some((value, axis) => value !== reference.periodicity[axis]))
      throw code('Reference periodicity disagrees with the direct cell.');
  }
  if (reference.projection !== null && reference.cell !== null)
    captureProjection(reference.projection, reference.cell, 'reference projection');
  else if (reference.projection !== null)
    throw code('Reference orbital assignments require a direct cell.');
  const ids = new Set();
  if (!Array.isArray(request.candidates) || request.candidates.length > 256) throw code('Invalid candidate list.');
  const rows = request.candidates.map((input, index) => {
    exact(input, ['id','phase','formula','siteCount','cell','projection','bandCount','workflow'], 'candidate');
    string(input.id, 'candidate ID');
    if (ids.has(input.id)) throw code('Duplicate candidate ID.');
    ids.add(input.id);
    string(input.workflow, 'workflow');
    if (input.phase !== null) string(input.phase, 'candidate phase');
    if (input.formula !== null) string(input.formula, 'candidate formula');
    const phase = input.phase === null ? missing('Phase') :
      input.phase === reference.phase ? { state: 'matched', reasons: [] } :
        { state: 'mismatch', reasons: ['Phase differs.'] };
    if (input.cell !== null) captureCell(input.cell, 'candidate');
    const formula = input.formula === null ? missing('Formula') :
      compareFormula(reference.formula, input.formula, reference.cell, input.cell);
    if (input.siteCount !== null && (!Number.isSafeInteger(input.siteCount) || input.siteCount < 1 || input.siteCount > 256))
      throw code('Invalid candidate site count.');
    const siteCount = input.siteCount === null ? missing('Site count') :
      input.siteCount === reference.siteCount ? { state: 'matched', reasons: [] } :
        { state: 'mismatch', reasons: ['Site count differs.'] };
    if (input.cell && input.siteCount !== null && input.siteCount !== input.cell.sites.length)
      throw code('Declared site count differs from candidate cell.');
    const cell = compareCell(reference.cell, input.cell, reference.periodicity);
    const projection = compareProjection(reference.projection, input.projection, cell, input.cell);
    const bandCount = compareBandCount(reference.minimumBands, input.bandCount);
    const checks = { phase: state(phase), formula: state(formula), siteCount: state(siteCount),
      cell: state(cell), projection: state(projection), bandCount: state(bandCount) };
    const mismatches = Object.values(checks).some(value => value.state === 'mismatch');
    const unresolved = Object.values(checks).some(value => value.state === 'unknown');
    return Object.freeze({ id: input.id, workflow: input.workflow, checks: Object.freeze(checks),
      disposition: mismatches ? 'exclude' : unresolved ? 'unresolved' : 'candidate-for-independent-reference-review',
      modelAdmissionCount: 0, physicalValidationCount: 0, candidateIndex: index });
  });
  return Object.freeze({ schema: 'pdwf-candidate-metadata-screen@1', rows: Object.freeze(rows),
    scope: 'Declared metadata comparison only. No archive bytes or electronic results inspected. No model admitted.' });
}
