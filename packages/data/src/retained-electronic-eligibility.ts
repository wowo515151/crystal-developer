import { inspectJson } from '../../contracts/src/json.ts';
import { compareRetainedCellGeometry } from './retained-cell-correspondence.ts';
import { retainedElectronicCandidates, retainedElectronicMethod } from './retained-electronic-candidates.ts';

const fail = (code: string): never => { throw Object.assign(Error('Retained electronic eligibility unavailable'), { code }); };
const hash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const clean = (value: unknown) => typeof value === 'string' && value.trim() === value && value.length > 0 && !/[\x00-\x1f]/.test(value);

// The retained filename index cannot establish any of these candidate-file
// prerequisites. Keep the exclusion explicit even when a caller supplies
// syntactically plausible claims: those claims remain unverified below.
const referenceOnlyPrerequisites = Object.freeze([
  Object.freeze({ id: 'member-integrity-rights', state: 'unavailable',
    detail: 'Candidate archive SHA-256, embedded member notices, calculation binding, and member reuse terms are unavailable; the archive remains unopened.' }),
  Object.freeze({ id: 'candidate-cell-site-map', state: 'unavailable',
    detail: 'Candidate-cell lattice transform, periodicity, and ordered site correspondence have not been verified against the retained geometry.' }),
  Object.freeze({ id: 'orbital-definition', state: 'unavailable',
    detail: 'Ordered orbital dimensions, basis or projector identifiers, and overlap convention are unavailable; a site order claim alone is insufficient.' }),
  Object.freeze({ id: 'spin-energy-window', state: 'unavailable',
    detail: 'Candidate spin convention, energy units and zero, usable energy window, and complete band records are unavailable.' }),
  Object.freeze({ id: 'reciprocal-coverage', state: 'unavailable',
    detail: 'A complete reciprocal k-point mesh, normalized weights, and band coverage have not been established.' }),
  Object.freeze({ id: 'wannier-specific', state: 'unavailable',
    detail: 'If the candidate is Wannier based, consistent dimensions, orbital centres, real-space translations, and degeneracy factors remain unverified.' })
]);

/** Pure prerequisite evaluator over a caller-verified retained selection. Claims remain unverified. */
export function assessRetainedElectronicEligibility(selection: { structure: any; structureSHA256: string; pack: unknown }, request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 32768, maxDepth: 12, maxNodes: 2400 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
  if (Object.keys(input).sort().join(',') !== 'candidateFileId,electronicInputs,externalCell,sourceArticle' ||
      (input.candidateFileId !== null && (!Number.isSafeInteger(input.candidateFileId) || (input.candidateFileId as number) < 1)) || input.sourceArticle !== 12473168 ||
      !input.electronicInputs || typeof input.electronicInputs !== 'object' || Array.isArray(input.electronicInputs)) fail('VALIDATION_FAILED');
  const recordId = selection.structure.provenance.sources[0]?.originalRecord;
  const candidate = retainedElectronicCandidates.find(row => row.id === recordId);
  const progress: { prerequisite: string; state: string; detail: string }[] = [];
  const push = (prerequisite: string, state: string, detail: string) => progress.push(Object.freeze({ prerequisite, state, detail }));
  if (!candidate) {
    push('method-first selection', 'unavailable', 'The selected retained source ID has no exact JARVIS-WTB candidate; no same-formula candidate is substituted.');
    return Object.freeze({ schema: 'retained-electronic-eligibility@1', selection: { structureId: selection.structure.id,
      structureSHA256: selection.structureSHA256, pack: selection.pack, sourceRecord: recordId }, method: retainedElectronicMethod,
      candidateFileId: input.candidateFileId, progress: Object.freeze(progress), blockerCount: 1, modelAdmissionCount: 0,
      decision: 'ineligible', scope: 'prerequisite inspection only; archives unopened and electronic models never admitted' });
  }
  const fileMatches = input.candidateFileId === candidate.fileId;
  push('method-first selection', fileMatches ? 'matched' : 'incompatible', fileMatches
    ? `${retainedElectronicMethod} indexes file ${candidate.fileId} in source article 12473168 for exact record ${recordId}.`
    : `Expected indexed file ${candidate.fileId} from source article 12473168; another file cannot fall through to a same-formula record.`);
  let cellState = 'unavailable';
  let cellDetail = 'External cell evidence was not accepted.';
  let siteCorrespondenceMatched = false;
  try {
    const compared = compareRetainedCellGeometry(selection.structure, input.externalCell, signal);
    cellState = compared.state === 'matched' ? 'matched' : 'incompatible';
    siteCorrespondenceMatched = compared.state === 'matched';
    cellDetail = compared.state === 'matched' ? 'External cell identity, species and unique site mapping match the selected retained cell.'
      : `External cell correspondence failed: ${String(compared.reason ?? compared.state)}; no candidate substitution.`;
  } catch (error) {
    if (signal?.aborted) fail('CANCELLED');
    cellDetail = `External cell evidence was not accepted (${error?.code ?? 'invalid'}).`;
  }
  push('unique site correspondence', cellState, cellDetail);
  const evidence = input.electronicInputs as Record<string, unknown>;
  // Version 1 never interprets supplemental validation or admission claims.
  const fields = new Map([
    ['archive', ['fileId', 'sourceArticle', 'bytes', 'sha256']],
    ['orbitalOrder', ['siteIds', 'evidence']],
    ['energySpin', ['energyUnit', 'energyZero', 'spinConvention', 'evidence']],
    ['grid', ['definition', 'points', 'evidence']],
    ['rights', ['license', 'evidence']]
  ]);
  const required = [...fields.keys()];
  const exact = (value: object, keys: string[]) =>
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  const extras = Object.keys(evidence).filter(key => !required.includes(key));
  const missing = required.filter(key => !Object.hasOwn(evidence, key));
  for (const name of required) {
    const value = evidence[name];
    if (value === undefined) { push(name, 'missing', 'No independent evidence supplied.'); continue; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) { push(name, 'incompatible', 'Evidence must be a structured object.'); continue; }
    const row = value as Record<string, unknown>;
    const allowed = fields.get(name)!;
    if (Object.keys(row).some(key => !allowed.includes(key))) {
      push(name, 'incompatible', 'Unexpected field in this version of the claim. Allowed fields: ' + allowed.join(', ') + '.');
      continue;
    }
    if (name === 'archive') {
      const conflicts = [];
      if (row.sourceArticle !== candidate.rights.sourceArticle) conflicts.push('sourceArticle must match ' + candidate.rights.sourceArticle);
      if (row.fileId !== candidate.fileId) conflicts.push('fileId must match ' + candidate.fileId);
      if (row.bytes !== candidate.bytes) conflicts.push('bytes must match ' + candidate.bytes);
      if (!hash(row.sha256)) conflicts.push('sha256 requires 64 lowercase hexadecimal digits');
      push(name, conflicts.length ? 'incompatible' : 'unverified', conflicts.length
        ? conflicts.join('. ') + '. Check the original evidence before revising the claim.'
        : 'The indexed article, file ID and byte count match. Only SHA-256 syntax was checked. The index lists MD5, which cannot verify this SHA-256 claim.');
    } else if (name === 'orbitalOrder') {
      const retainedIds = selection.structure.sites.map((site: { id: string }) => site.id);
      const claims = Array.isArray(row.siteIds) ? row.siteIds : [];
      const compatible = siteCorrespondenceMatched && claims.length === retainedIds.length && claims.every(clean) &&
        new Set(claims).size === claims.length && retainedIds.every((id: string) => claims.includes(id)) && clean(row.evidence);
      push(name, compatible ? 'unverified' : 'incompatible', compatible
        ? 'Ordered orbital site claims bijectively cover matched retained site IDs; orbital basis and physical mapping remain unverified.'
        : 'Ordered orbital site claims do not bijectively cover the matched retained site IDs.');
    } else if (name === 'energySpin') {
      if (row.energyUnit !== 'eV') {
        push(name, 'incompatible', 'Version 1 requires energyUnit exactly eV. Unsupported or missing units cannot be converted here.');
        continue;
      }
      const compatible = clean(row.energyZero) && clean(row.spinConvention) && clean(row.evidence);
      push(name, compatible ? 'unverified' : 'incompatible', compatible
        ? 'Energy and spin conventions are declared but not independently validated.'
        : 'Energy units, reference, spin convention or evidence are absent.');
    } else if (name === 'grid') {
      const points = row.points;
      // This input is a weighted mesh, not an ordered band path. Within the
      // half-open fractional cell, identical triples (including +/-0) repeat
      // a sample. Keep nearby but distinct coordinates separate.
      const coordinates = new Set<string>();
      const validPoints = Array.isArray(points) && points.length > 0 && points.length <= 100000 && points.every(point =>
        point && typeof point === 'object' && !Array.isArray(point) && exact(point, ['fractional', 'weight']) &&
        Array.isArray(point.fractional) && point.fractional.length === 3 &&
        point.fractional.every((x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= -0.5 && x < 0.5) &&
        typeof point.weight === 'number' && Number.isFinite(point.weight) && point.weight > 0);
      if (validPoints) for (const point of points) coordinates.add(point.fractional.join(','));
      const repeated = validPoints && coordinates.size !== points.length;
      const weightSum = validPoints ? (points as { weight: number }[]).reduce((sum, point) => sum + point.weight, 0) : 0;
      const compatible = row.definition === 'explicit-weighted-kpoints' && validPoints && !repeated && Math.abs(weightSum - 1) <= 1e-8 && clean(row.evidence);
      push(name, compatible ? 'unverified' : 'incompatible', compatible
        ? 'Distinct explicit fractional k-points have positive normalized weights; normalization source and convergence remain unverified.'
        : repeated ? 'Repeated fractional k-point coordinates require one combined weight per distinct point.'
        : 'Only explicit fractional k-points with positive normalized weights are recognized; unsupported grids are not interpreted.');
    } else {
      const compatible = clean(row.license) && clean(row.evidence);
      push(name, compatible ? 'unverified' : 'incompatible', compatible
        ? 'Caller claim is retained as unverified. DataCite declares cc-by-4.0 for article 12473168 v1, but Figshare licence fields are null and no member notice, carry-through terms, redistribution right, or archive identity is verified.'
        : 'A non-empty licence claim and its evidence are required. Article/member reuse and export terms remain unverified.');
    }
  }
  if (extras.length) push('input schema', 'incompatible', 'Unexpected electronic input evidence fields were supplied.');
  if (missing.length) push('input completeness', 'missing', `Missing prerequisites: ${missing.join(', ')}.`);
  if (signal?.aborted) fail('CANCELLED');
  const blockers = progress.filter(row => row.state !== 'matched' && row.state !== 'unverified');
  const reviewReady = fileMatches && cellState === 'matched' && !missing.length && !extras.length &&
    progress.filter(row => required.includes(row.prerequisite)).every(row => row.state === 'unverified');
  return Object.freeze({ schema: 'retained-electronic-eligibility@1', selection: { structureId: selection.structure.id,
    structureSHA256: selection.structureSHA256, pack: selection.pack, sourceRecord: recordId }, method: retainedElectronicMethod,
    candidateFileId: candidate.fileId, rights: candidate.rights, progress: Object.freeze(progress), blockerCount: blockers.length, modelAdmissionCount: 0,
    referenceOnlyPrerequisites,
    decision: reviewReady ? 'claims-ready-for-independent-review' : 'prerequisites-incomplete',
    scope: 'prerequisite inspection only; archives unopened and electronic models never admitted' });
}
