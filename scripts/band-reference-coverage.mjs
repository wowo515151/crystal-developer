const failure = message => Object.assign(new Error(message), { code: 'VALIDATION_FAILED' });

function object(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== [...keys].sort().join(','))
    throw failure(`Invalid ${label} fields.`);
}

function hasFields(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      keys.some(key => !Object.hasOwn(value, key))) throw failure(`Invalid ${label} fields.`);
}

function point(value, label) {
  if (!Array.isArray(value) || value.length !== 3 ||
      [0,1,2].some(index => !(index in value) || typeof value[index] !== 'number' ||
        !Number.isFinite(value[index]) || value[index] < -0.5 || value[index] >= 0.5))
    throw failure(`Invalid ${label} fractional reciprocal point.`);
}

const pointKey = value => value.map(axis => Object.is(axis, -0) ? 0 : axis).join(',');
const key = (id, value) => id + '/8/' + value.map(axis => 8 * (Object.is(axis, -0) ? 0 : axis)).join(',');
const coverageStatus = (energies, observation, transformStatus) => energies
  ? transformStatus === 'verified-transform' ? 'declared-point-coverage' : 'unmapped-point-evidence'
  : observation?.scalarGapEV !== null && observation?.scalarGapEV !== undefined
    ? 'scalar-only' : 'no-point-evidence';

function edgeStatus(value) {
  if (value === null) return 'unavailable-edge-evidence';
  object(value, ['valenceMaximum','conductionMinimum'], 'edge evidence');
  for (const [label, edge] of Object.entries(value)) {
    object(edge, ['fractionalReciprocal','bandIndex','spin','energyEV'], label);
    point(edge.fractionalReciprocal, label);
    if (!Number.isSafeInteger(edge.bandIndex) || edge.bandIndex < 0 ||
        typeof edge.spin !== 'string' || !edge.spin || !Number.isFinite(edge.energyEV))
      throw failure(`Invalid ${label} evidence.`);
  }
  return 'declared-edge-evidence';
}

/** Select only the frozen coordinate identities bound to one exact retained reference. */
export function selectFrozenBandReferencePoints(holdout, selection) {
  hasFields(holdout, ['referenceBasis','sampling','cases'], 'holdout');
  object(selection, ['materialId','structureId','referenceSHA256'], 'selected retained reference');
  if (typeof selection.materialId !== 'string' || typeof selection.structureId !== 'string' ||
      typeof selection.referenceSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(selection.referenceSHA256))
    throw failure('Invalid selected retained reference.');
  if (!Array.isArray(holdout.sampling?.fractionalPoints) || !Array.isArray(holdout.cases))
    throw failure('Invalid holdout metadata.');
  const matches=holdout.cases.filter(entry=>entry?.id===selection.materialId &&
    entry.retainedStructureId===selection.structureId && entry.referenceSHA256===selection.referenceSHA256);
  if (matches.length!==1) throw failure('Selected reference does not exactly match one frozen retained geometry.');
  const requests=holdout.sampling.fractionalPoints.map(entry=>{
    object(entry,['fractionalReciprocal'],'requested point');
    point(entry.fractionalReciprocal,'requested point');
    if (!entry.fractionalReciprocal.every(axis=>Number.isInteger(8*axis)))
      throw failure('Frozen point requests must preserve rational eighth coordinates.');
    return {key:key(selection.materialId,entry.fractionalReciprocal),fractionalReciprocal:entry.fractionalReciprocal};
  });
  if (!requests.length || new Set(requests.map(row=>row.key)).size!==requests.length)
    throw failure('Frozen point requests must be nonempty and unique.');
  return {schema:'frozen-band-reference-selection@1',materialId:selection.materialId,
    structureId:selection.structureId,referenceSHA256:selection.referenceSHA256,
    requested:requests.length,requests,independentObservedEnergyCount:0,scoreComputed:false,
    disposition:'coordinate-identities-only; no independent observed energies are available for scoring'};
}

/** Compare declared point metadata only. This function never interpolates or scores energies. */
export function analyzeBandReferenceCoverage(holdout, observations) {
  hasFields(holdout, ['referenceBasis','sampling','cases'], 'holdout');
  hasFields(holdout.referenceBasis, ['functional'], 'reference basis');
  hasFields(holdout.sampling, ['fractionalPoints'], 'sampling');
  if (typeof holdout.referenceBasis.functional !== 'string' || !holdout.referenceBasis.functional ||
      !Array.isArray(holdout.sampling.fractionalPoints) || !Array.isArray(holdout.cases))
    throw failure('Invalid holdout metadata.');
  if (holdout.sampling.fractionalPoints.length === 0 ||
      Array.from({length:holdout.sampling.fractionalPoints.length}, (_, index) => index)
        .some(index => !(index in holdout.sampling.fractionalPoints)))
    throw failure('Requested fractional reciprocal points must be a nonempty dense list.');
  const requested = holdout.sampling.fractionalPoints.map((entry, index) => {
    object(entry, ['fractionalReciprocal'], `requested point ${index}`);
    point(entry.fractionalReciprocal, `requested point ${index}`);
    return entry.fractionalReciprocal;
  });
  if (!requested.length || new Set(requested.map(pointKey)).size !== requested.length)
    throw failure('Requested fractional reciprocal points must be unique.');
  if (!holdout.cases.length) throw failure('Holdout must contain at least one case.');
  const cases = new Map(), structures = new Set();
  for (const entry of holdout.cases) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || cases.has(entry.id) ||
        typeof entry.retainedStructureId !== 'string' || !entry.retainedStructureId ||
        structures.has(entry.retainedStructureId))
      throw failure('Holdout material IDs and retained structure IDs must be unique and declared.');
    cases.set(entry.id, entry);
    structures.add(entry.retainedStructureId);
  }
  if (!Array.isArray(observations)) throw failure('Invalid observation list.');
  const byId = new Map();
  for (const observation of observations) {
    object(observation, ['materialId','structureId','functional','rightsStatus','transformStatus',
      'pointEnergies','scalarGapEV','edgeEvidence'], 'observation');
    if (typeof observation.materialId !== 'string' || !observation.materialId || byId.has(observation.materialId))
      throw failure('Observation material IDs must be unique.');
    if (observation.structureId !== null && typeof observation.structureId !== 'string')
      throw failure('Invalid observation structure ID.');
    if (observation.functional !== null && typeof observation.functional !== 'string')
      throw failure('Invalid observation functional.');
    if (!['verified','unknown','missing'].includes(observation.rightsStatus) ||
        !['verified','unknown','missing'].includes(observation.transformStatus))
      throw failure('Invalid rights or transform status.');
    if (!Array.isArray(observation.pointEnergies)) throw failure('Point energy records must be an array.');
    if (observation.scalarGapEV !== null && !Number.isFinite(observation.scalarGapEV))
      throw failure('Invalid scalar gap.');
    const energies = new Map();
    for (const record of observation.pointEnergies) {
      object(record, ['fractionalReciprocal','bandEnergiesEV'], 'point energy record');
      point(record.fractionalReciprocal, 'point energy record');
      if (!Array.isArray(record.bandEnergiesEV) || !record.bandEnergiesEV.length ||
          Array.from({length:record.bandEnergiesEV.length}, (_, index) => index)
            .some(index => !(index in record.bandEnergiesEV) || !Number.isFinite(record.bandEnergiesEV[index])))
        throw failure('Point energy arrays must contain finite values.');
      const key = pointKey(record.fractionalReciprocal);
      if (energies.has(key)) throw failure('Duplicate point energy record.');
      energies.set(key, record.bandEnergiesEV);
    }
    const edges = edgeStatus(observation.edgeEvidence);
    byId.set(observation.materialId, { observation, energies, edges });
  }

  const rows = [];
  for (const [materialId, holdoutCase] of cases) {
    const found = byId.get(materialId);
    for (const fractionalReciprocal of requested) {
      const observation = found?.observation;
      const matchedStructure = observation?.structureId === holdoutCase.retainedStructureId;
      const energies = found?.energies.get(pointKey(fractionalReciprocal));
      const methodStatus = !observation?.functional ? 'missing-method' :
        observation.functional === holdout.referenceBasis.functional ? 'matching-method' : 'wrong-method';
      const rightsStatus = observation?.rightsStatus === 'verified' ? 'verified-rights' : 'no-rights';
      const transformStatus = observation?.transformStatus === 'verified' && matchedStructure
        ? 'verified-transform' : 'no-transform';
      const pointCoverage = coverageStatus(energies, observation, transformStatus);
      const edge = found?.edges ?? 'unavailable-edge-evidence';
      const eligibleForReview = Boolean(observation && matchedStructure && methodStatus === 'matching-method' &&
        rightsStatus === 'verified-rights' && transformStatus === 'verified-transform' && energies &&
        edge === 'declared-edge-evidence');
      rows.push(Object.freeze({ materialId, fractionalReciprocal: Object.freeze([...fractionalReciprocal]),
        idStatus: observation && matchedStructure ? 'matched-id' : 'unmatched-id',
        methodStatus, rightsStatus, transformStatus, pointCoverage, edgeEvidence: edge,
        status: eligibleForReview ? 'metadata-ready-for-separate-review' : 'withheld',
        scoreComputed: false }));
    }
  }
  for (const [materialId, { observation }] of byId) {
    if (cases.has(materialId)) continue;
    for (const fractionalReciprocal of requested) rows.push(Object.freeze({ materialId,
      fractionalReciprocal: Object.freeze([...fractionalReciprocal]), idStatus: 'unmatched-id',
      methodStatus: observation.functional ? observation.functional === holdout.referenceBasis.functional
        ? 'matching-method' : 'wrong-method' : 'missing-method',
      rightsStatus: observation.rightsStatus === 'verified' ? 'verified-rights' : 'no-rights',
      transformStatus: 'no-transform', pointCoverage: coverageStatus(observation.pointEnergies.some(record =>
        pointKey(record.fractionalReciprocal) === pointKey(fractionalReciprocal)), observation, 'no-transform'),
      edgeEvidence: 'unavailable-edge-evidence', status: 'withheld', scoreComputed: false }));
  }
  return Object.freeze({ schema: 'band-reference-coverage@1', referenceMethod: holdout.referenceBasis.functional,
    requestedPointCount: requested.length, materialCount: cases.size, observationCount: observations.length,
    rows: Object.freeze(rows), scoreComputed: false,
    scope: 'Exact metadata coverage only. No interpolation, energy comparison, gap scoring or model admission.' });
}
